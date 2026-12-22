"""Cliente de la API externa de REVE (Red Eléctrica) y registro persistente de cuota.

Contrato verificado el 30/11/2026 en la especificación pública
`https://www.mapareve.es/api/external/v1/docs/api-docs.json` (Swagger 2.0, v1.0.0):

- Autenticación con la cabecera `x-api-key`.
- «Clientes con rol normal: 5 peticiones por consulta y hora, y 1.000 peticiones en total
  por hora» (la consulta es la URL canónica). Al superarlo, HTTP 429 hasta la nueva ventana.
- Listados paginados con `page` (desde 1) y `limit` (máximo 100), sin recuento total, y
  `date_from` para pedir solo los cambios desde una fecha.

La clave nunca se escribe en registros, errores, estado ni salidas. Los errores se lanzan
fuera del marco que construye la petición, para que ni la cadena de excepciones ni las
variables locales de un traceback la contengan.
"""

import json
import logging
import os
import re
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from http.client import HTTPException
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from fuelshift_data.download import DEFAULT_USER_AGENT, ResponseLike, _media_type
from fuelshift_data.egress import official_request
from fuelshift_data.exceptions import FuelShiftDataError, SourceContractError

REVE_BASE_URL = "https://www.mapareve.es/api/external/v1"
REVE_DOCS_URL = "https://www.mapareve.es/docs/api/external/v1"
REVE_PAGE_LIMIT = 100
API_KEY_ENV = "REVE_API_KEY"
ENABLED_ENV = "FUELSHIFT_REVE_ENABLED"
STATE_VERSION = 1
# Caracteres ASCII visibles: evita cabeceras inválidas y errores de codificación que
# repetirían parte de la clave en su mensaje.
API_KEY_PATTERN = re.compile(r"^[\x21-\x7e]{1,512}$")
DEFAULT_429_BLOCK = timedelta(hours=1)
LOGGER = logging.getLogger(__name__)


class ReveError(FuelShiftDataError):
    """Fallo controlado de REVE; el mensaje nunca contiene la clave."""


class ReveTemporaryError(ReveError):
    """Fallo transitorio (red, 5xx, cerrojo ocupado): reintentar en otra ejecución."""


class ReveQuotaError(ReveTemporaryError):
    """La cuota local o la de REVE no permiten más peticiones ahora."""

    def __init__(self, message: str, retry_after: timedelta | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class ReveAuthError(ReveError):
    """REVE rechazó la clave: requiere revisión del propietario, no reintentos."""


class ReveContractError(ReveError, SourceContractError):
    """La respuesta no cumple el contrato documentado; repetirla no lo arreglará."""


class ReveResource(StrEnum):
    LOCATIONS = "locations"
    CONNECTOR_TARIFFS = "connectors/tariffs"
    OPERATIONAL_STATUS = "evses/operational_status"


@dataclass(frozen=True, slots=True)
class ReveQuota:
    """Límites locales por debajo de los publicados.

    Por ejecución se usan 5 peticiones hasta que REE confirme el rol de la clave: la concesión
    hablaba de 5 por hora y la especificación, de 5 por URL y 1000 en total.
    """

    per_query_per_hour: int = 4
    total_per_hour: int = 900
    per_run: int = 5

    def __post_init__(self) -> None:
        if not 1 <= self.per_query_per_hour <= 5:
            raise ValueError("per_query_per_hour debe estar entre 1 y 5 (límite de REVE)")
        if not 1 <= self.total_per_hour <= 1000:
            raise ValueError("total_per_hour debe estar entre 1 y 1000 (límite de REVE)")
        if not 1 <= self.per_run <= self.total_per_hour:
            raise ValueError("per_run debe ser positivo y no superar total_per_hour")


class RequestLedger:
    """Peticiones de las dos últimas horas y bloqueo tras un 429, sin cabeceras ni clave."""

    def __init__(
        self,
        entries: list[tuple[datetime, str]] | None = None,
        blocked_until: datetime | None = None,
    ) -> None:
        self._entries = list(entries or [])
        self.blocked_until = blocked_until

    @classmethod
    def load(cls, path: Path) -> "RequestLedger":
        if not path.exists():
            return cls()
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            if payload.get("version") != STATE_VERSION:
                raise ValueError("versión no admitida")
            entries = [(parse_utc(item["at"]), str(item["query"])) for item in payload["requests"]]
            blocked = payload.get("blocked_until")
            blocked_until = parse_utc(blocked) if blocked else None
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            raise ReveError(f"El registro de cuota {path.name} no es válido") from error
        return cls(entries, blocked_until)

    def save(self, path: Path, now: datetime) -> None:
        self._prune(now)
        atomic_write_json(
            path,
            {
                "blocked_until": iso_utc(self.blocked_until) if self.blocked_until else None,
                "requests": [{"at": iso_utc(at), "query": query} for at, query in self._entries],
                "version": STATE_VERSION,
            },
        )

    def check(self, query: str, now: datetime, quota: ReveQuota) -> None:
        if self.blocked_until and now < self.blocked_until:
            raise ReveQuotaError(
                f"REVE respondió 429; no se consulta hasta {iso_utc(self.blocked_until)}"
            )
        self._prune(now)
        window = now - timedelta(hours=1)
        recent = [entry for entry in self._entries if entry[0] > window]
        if len(recent) >= quota.total_per_hour:
            raise ReveQuotaError("Se alcanzó el máximo local de peticiones por hora")
        if sum(1 for _, seen in recent if seen == query) >= quota.per_query_per_hour:
            raise ReveQuotaError("Se alcanzó el máximo local de peticiones por consulta y hora")

    def record(self, query: str, now: datetime) -> None:
        self._entries.append((now, query))

    def block(self, until: datetime) -> None:
        if self.blocked_until is None or until > self.blocked_until:
            self.blocked_until = until

    def _prune(self, now: datetime) -> None:
        # Se conservan dos horas para poder diagnosticar un 429 inesperado.
        self._entries = [entry for entry in self._entries if entry[0] > now - timedelta(hours=2)]
        if self.blocked_until and now >= self.blocked_until:
            self.blocked_until = None


class _Secret:
    """Contenedor opaco: `repr`, `str` y los depuradores muestran «<oculta>»."""

    __slots__ = ("_value",)

    def __init__(self, value: str) -> None:
        self._value = value

    def reveal(self) -> str:
        return self._value

    def __repr__(self) -> str:
        return "<oculta>"

    __str__ = __repr__


class RefuseRedirects(HTTPRedirectHandler):
    """urllib copia las cabeceras al seguir una redirección, incluida `x-api-key`, aunque
    cambie el host o pase a http://. Ninguna redirección es válida: se trata como error."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ReveContractError(f"REVE respondió con una redirección HTTP {code}; no se sigue")


def _open_without_redirects(request: Request, timeout: float) -> ResponseLike:
    return build_opener(RefuseRedirects).open(request, timeout=timeout)


class ReveHttpClient:
    """Una página por llamada, con la clave solo en la cabecera de la petición."""

    def __init__(
        self,
        api_key: str,
        *,
        timeout_seconds: float = 60.0,
        maximum_response_bytes: int = 20 * 1024 * 1024,
        opener: Callable[..., ResponseLike] = _open_without_redirects,
    ) -> None:
        if not isinstance(api_key, str) or not API_KEY_PATTERN.fullmatch(api_key):
            raise ReveAuthError("La clave de REVE no tiene un formato válido")
        self._secret = _Secret(api_key)
        self._timeout = timeout_seconds
        self._maximum = maximum_response_bytes
        self._opener = opener

    def __repr__(self) -> str:
        return "ReveHttpClient(api_key=<oculta>)"

    def fetch(self, query: str) -> list[dict[str, Any]]:
        # `_send` no lanza: devuelve el error, y este marco, que no contiene la petición
        # ni la clave, es el que lo lanza sin excepciones encadenadas.
        outcome = self._send(query)
        if isinstance(outcome, ReveError):
            raise outcome
        return _parse_page(outcome)

    def _send(self, query: str) -> bytes | ReveError:
        # Por la salida UE si está configurada: REVE rechaza con 401 desde los
        # runners de GitHub (EE. UU.), como MITECO con su bloqueo geográfico.
        try:
            request = official_request(
                query,
                headers={
                    "Accept": "application/json",
                    "User-Agent": DEFAULT_USER_AGENT,
                    "x-api-key": self._secret.reveal(),
                },
                method="GET",
            )
        except ValueError as error:
            # Configuración de la salida UE incorrecta; el mensaje no incluye la clave.
            return ReveTemporaryError(f"Salida UE mal configurada: {error}")
        try:
            with self._opener(request, timeout=self._timeout) as response:
                if getattr(response, "status", None) != 200:
                    return ReveTemporaryError("REVE respondió con un estado HTTP inesperado")
                if _media_type(response.headers) != "application/json":
                    return ReveContractError("REVE no devolvió JSON")
                content = response.read(self._maximum + 1)
        except ReveError as error:
            return type(error)(str(error))
        except HTTPError as error:
            return _http_error(error.code, error.headers)
        except (TimeoutError, URLError, OSError, HTTPException, ValueError) as error:
            # Solo el tipo: el texto de algunos errores de red repite la petición.
            return ReveTemporaryError(f"No se pudo contactar con REVE: {type(error).__name__}")
        if len(content) > self._maximum:
            return ReveContractError("La respuesta de REVE supera el tamaño máximo configurado")
        return content


def _http_error(code: int, headers: Any) -> ReveError:
    if code == 429:
        return ReveQuotaError(
            "REVE respondió 429: cuota horaria agotada", retry_after=_retry_after(headers)
        )
    if code in (401, 403):
        return ReveAuthError(f"REVE rechazó la clave (HTTP {code})")
    if 500 <= code < 600:
        return ReveTemporaryError(f"REVE respondió con HTTP {code}")
    return ReveContractError(f"REVE respondió con HTTP {code}")


def _retry_after(headers: Any) -> timedelta:
    value = headers.get("Retry-After") if hasattr(headers, "get") else None
    try:
        seconds = int(str(value).strip())
    except (TypeError, ValueError):
        return DEFAULT_429_BLOCK
    # Se acota entre 1 y 2 horas: la ventana documentada es horaria.
    return min(max(timedelta(seconds=seconds), DEFAULT_429_BLOCK), timedelta(hours=2))


def _parse_page(content: bytes) -> list[dict[str, Any]]:
    try:
        payload = json.loads(content, parse_constant=_reject_constant)
    except (ValueError, RecursionError) as error:
        # Incluye JSON mal formado, UTF-8 inválido, NaN/Infinity y anidamiento excesivo.
        raise ReveContractError(f"REVE devolvió JSON no válido ({type(error).__name__})") from None
    if not isinstance(payload, list) or not all(isinstance(item, dict) for item in payload):
        raise ReveContractError("REVE debía devolver una lista de objetos")
    if len(payload) > REVE_PAGE_LIMIT:
        raise ReveContractError(
            f"REVE devolvió {len(payload)} elementos en una página de {REVE_PAGE_LIMIT}"
        )
    return payload


def _reject_constant(name: str) -> Any:
    raise ValueError(f"constante JSON no admitida: {name}")


def canonical_query(resource: ReveResource, page: int, date_from: datetime | None) -> str:
    """URL estable y en segundos enteros: REVE limita peticiones por URL canónica."""

    params: dict[str, str] = {"limit": str(REVE_PAGE_LIMIT), "page": str(page)}
    if date_from is not None:
        params["date_from"] = iso_utc(date_from)
    return f"{REVE_BASE_URL}/{resource.value}?{urlencode(sorted(params.items()))}"


def client_from_environment(environ: Mapping[str, str] | None = None) -> ReveHttpClient:
    """Crear el cliente solo si el propietario lo ha habilitado expresamente."""

    env = os.environ if environ is None else environ
    require_enabled(env)
    api_key = env.get(API_KEY_ENV, "")
    if not api_key:
        raise ReveAuthError(f"Falta {API_KEY_ENV} en el entorno")
    return ReveHttpClient(api_key)


def require_enabled(env: Mapping[str, str]) -> None:
    if env.get(ENABLED_ENV) != "true":
        raise ReveError(
            f"REVE está desactivado. Requiere {ENABLED_ENV}=true tras la autorización (ADR 0009)"
        )


# --- Utilidades compartidas ----------------------------------------------------------------


def iso_utc(value: datetime) -> str:
    """ISO 8601 en UTC con «Z» y segundos enteros (sin microsegundos)."""

    return value.astimezone(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_utc(value: Any) -> datetime:
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        # REVE declara UTC en sus marcas de actualización.
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def atomic_write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(content + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
