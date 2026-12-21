"""Catálogo oficial RIPREE de MITECO: descarga pública, lectura y normalización.

Verificado el 30/11/2026: la exportación pública responde a un POST con un CSV de unos
45 MB en UTF-16LE sin BOM, separado por «;», con una fila por conector. Algunas celdas
llevan el escape de Excel `="..."`, los decimales usan coma y las fechas no declaran zona
horaria.
"""

import csv
import io
import re
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from pydantic import ValidationError

from fuelshift_data.charging.models import (
    ChargingSite,
    Connector,
    Evse,
    OpeningHours,
    OpeningKind,
    OpeningPeriod,
    Operator,
    evse_match_key,
)
from fuelshift_data.charging.provinces import INE_PROVINCES, province_code
from fuelshift_data.download import DEFAULT_USER_AGENT, ResponseLike, _media_type
from fuelshift_data.egress import official_request
from fuelshift_data.exceptions import DownloadError, QualityGateError, SourceContractError
from fuelshift_data.models import Coordinates

RIPREE_EXPORT_PAGE_URL = "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/Export"
RIPREE_EXPORT_URL = "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/GenerarExcel"
RIPREE_CATALOG_URL = (
    "https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/"
    "6ee8d46f-93bd-478f-8e29-3ba4f6d8405c"
)
# Cuerpo que envía la propia página pública: sin filtros y solo instalaciones consolidadas.
RIPREE_EXPORT_BODY = b'{"soloConsolidado":true}'

COLUMNS = (
    "COMUNIDAD AUTONOMA",
    "PROVINCIA",
    "MUNICIPIO",
    "LATITUD",
    "LONGITUD",
    "NOMBRE INSTALACION",
    "DIRECCIÓN",
    "CODIGO POSTAL",
    "LOCALIZACION",
    "TIPO HORARIO APERTURA",
    "HORARIO APERTURA",
    "NOMBRE OPERADOR",
    "COD.OPERADOR",
    "TIPOS DE SERVICIOS",
    "COD.INSTALACION",
    "ID. PUNTO DE RECARGA",
    "ACCESIBILIDAD",
    "ESTATUS",
    "METODOS DE PAGOS",
    "RESTRICCIONES DE PARKING",
    "COD. PUNTO DE RECARGA",
    "ID. CONECTOR",
    "TIPO CONECTOR",
    "TIPO DE CARGA",
    "FORMATO",
    "POTENCIA MAXIMA",
    "VOLTAJE",
    "INTENSIDAD",
    "FECHA DE ULTIMA MODIFICACION",
)
SITE_FIELDS = (
    "PROVINCIA",
    "MUNICIPIO",
    "LATITUD",
    "LONGITUD",
    "NOMBRE INSTALACION",
    "DIRECCIÓN",
    "CODIGO POSTAL",
    "LOCALIZACION",
    "TIPO HORARIO APERTURA",
    "HORARIO APERTURA",
    "NOMBRE OPERADOR",
    "COD.OPERADOR",
    "TIPOS DE SERVICIOS",
)
EVSE_FIELDS = (
    "COD.INSTALACION",
    "ACCESIBILIDAD",
    "ESTATUS",
    "METODOS DE PAGOS",
    "COD. PUNTO DE RECARGA",
)

SPAIN_LATITUDE = (Decimal("27.5"), Decimal("44.0"))
SPAIN_LONGITUDE = (Decimal("-18.5"), Decimal("4.5"))
WEEKDAYS = {
    "LUNES": 1,
    "MARTES": 2,
    "MIERCOLES": 3,
    "MIÉRCOLES": 3,
    "JUEVES": 4,
    "VIERNES": 5,
    "SABADO": 6,
    "SÁBADO": 6,
    "DOMINGO": 7,
}
PERIOD_PATTERN = re.compile(r"(?:([^\W\d_]+)\s*)?\((\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\)")
DECIMAL_UNIT_PATTERN = re.compile(r"^(\d+(?:,\d+)?)\s*(kW|V|A)$")
UNKNOWN_LABELS = {"", "DESCONOCIDO", "NODISPONIBLE", "NO DISPONIBLE"}


@dataclass(frozen=True, slots=True)
class RipreeExport:
    """Contenido bruto de una exportación y su procedencia."""

    content: bytes
    source_url: str
    retrieved_at: datetime
    file_name: str | None = None


class RipreeHttpClient:
    """Descarga la exportación pública completa, sin credenciales y con reintentos acotados."""

    def __init__(
        self,
        *,
        timeout_seconds: float = 180.0,
        max_attempts: int = 2,
        maximum_response_bytes: int = 150 * 1024 * 1024,
        opener: Callable[..., ResponseLike] = urlopen,
        sleeper: Callable[[float], None] = time.sleep,
        now: Callable[[], datetime] | None = None,
    ) -> None:
        if timeout_seconds <= 0 or not 1 <= max_attempts <= 3 or maximum_response_bytes <= 0:
            raise ValueError("configuración de descarga RIPREE no válida")
        self._timeout = timeout_seconds
        self._attempts = max_attempts
        self._maximum = maximum_response_bytes
        self._opener = opener
        self._sleeper = sleeper
        self._now = now or (lambda: datetime.now(UTC))

    def download(self) -> RipreeExport:
        request = official_request(
            RIPREE_EXPORT_URL,
            data=RIPREE_EXPORT_BODY,
            headers={
                "Accept": "text/csv",
                "Content-Type": "application/json",
                "User-Agent": DEFAULT_USER_AGENT,
            },
            method="POST",
        )
        for attempt in range(1, self._attempts + 1):
            try:
                return self._perform(request)
            except HTTPError as error:
                if error.code < 500 or attempt == self._attempts:
                    raise DownloadError(f"RIPREE respondió con HTTP {error.code}") from error
            except (TimeoutError, URLError, OSError) as error:
                if attempt == self._attempts:
                    raise DownloadError(f"No se pudo descargar RIPREE: {error}") from error
            self._sleeper(5.0 * attempt)
        raise AssertionError("bucle de reintentos inalcanzable")

    def _perform(self, request: Request) -> RipreeExport:
        with self._opener(request, timeout=self._timeout) as response:
            if getattr(response, "status", None) != 200:
                raise DownloadError("RIPREE respondió con un estado HTTP inesperado")
            media_type = _media_type(response.headers)
            # Si falla, el servidor devuelve la página HTML con estado 200.
            if media_type != "text/csv":
                raise DownloadError(f"RIPREE devolvió {media_type or 'un tipo ausente'}, no CSV")
            content = response.read(self._maximum + 1)
            disposition = (
                response.headers.get("Content-Disposition")
                if hasattr(response.headers, "get")
                else None
            )
        if len(content) > self._maximum:
            raise DownloadError("La exportación RIPREE supera el tamaño máximo configurado")
        if not content:
            raise DownloadError("RIPREE devolvió una exportación vacía")
        return RipreeExport(
            content=content,
            source_url=RIPREE_EXPORT_URL,
            retrieved_at=self._now().astimezone(UTC),
            file_name=_file_name(disposition),
        )


@dataclass(frozen=True, slots=True)
class Rejection:
    reason: str
    detail: str


@dataclass(frozen=True, slots=True)
class RipreeNormalization:
    sites: tuple[ChargingSite, ...]
    source_row_count: int
    rejections: tuple[Rejection, ...]
    discarded_site_count: int = 0

    @property
    def rejection_reasons(self) -> dict[str, int]:
        return dict(sorted(Counter(item.reason for item in self.rejections).items()))


@dataclass(frozen=True, slots=True)
class RipreeQualityThresholds:
    minimum_site_count: int = 8_000
    maximum_rejection_ratio: Decimal = Decimal("0.02")
    maximum_site_drop_ratio: Decimal = Decimal("0.20")

    def __post_init__(self) -> None:
        if self.minimum_site_count < 1:
            raise ValueError("minimum_site_count debe ser positivo")
        for ratio in (self.maximum_rejection_ratio, self.maximum_site_drop_ratio):
            if not Decimal("0") <= ratio < Decimal("1"):
                raise ValueError("los umbrales deben estar entre 0 y 1")


@dataclass(frozen=True, slots=True)
class RipreeQuality:
    source_row_count: int
    rejected_row_count: int
    rejection_ratio: Decimal
    rejection_reasons: dict[str, int]
    site_count: int
    evse_count: int
    connector_count: int
    previous_site_count: int | None
    site_drop_ratio: Decimal | None
    discarded_site_count: int = 0


class _RowError(ValueError):
    def __init__(self, reason: str, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason


def parse_export(content: bytes) -> list[dict[str, str]]:
    """Leer el CSV oficial comprobando exactamente las columnas verificadas."""

    try:
        if content.startswith((b"\xff\xfe", b"\xfe\xff")):
            text = content.decode("utf-16")
        elif len(content) >= 2 and content[0] != 0 and content[1] == 0:
            # Así llega hoy: UTF-16LE sin BOM («C\0O\0M\0...»).
            text = content.decode("utf-16-le")
        else:
            text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise SourceContractError("La exportación RIPREE no es UTF-16 ni UTF-8") from error
    if text.lstrip().startswith("<"):
        raise SourceContractError("RIPREE devolvió HTML en lugar del CSV")

    reader = csv.reader(io.StringIO(text, newline=""), delimiter=";")
    try:
        header = [column.strip() for column in next(reader)]
    except StopIteration as error:
        raise SourceContractError("La exportación RIPREE está vacía") from error
    if tuple(header) != COLUMNS:
        missing = sorted(set(COLUMNS) - set(header))
        extra = sorted(set(header) - set(COLUMNS))
        raise SourceContractError(
            "Columnas RIPREE inesperadas; "
            f"faltan {missing or 'ninguna'}, sobran {extra or 'ninguna'}"
        )
    rows: list[dict[str, str]] = []
    for line_number, values in enumerate(reader, start=2):
        if not values or values == [""]:
            continue
        if len(values) != len(COLUMNS):
            raise SourceContractError(f"La fila {line_number} de RIPREE no tiene 29 columnas")
        rows.append({column: _cell(value) for column, value in zip(COLUMNS, values, strict=True)})
    if not rows:
        raise SourceContractError("La exportación RIPREE no contiene instalaciones")
    return rows


def normalize_export(
    rows: Sequence[Mapping[str, str]], *, exact_decimals: bool = False
) -> RipreeNormalization:
    """Agrupar filas de conector en emplazamientos y EVSE sin fusiones ambiguas.

    1.2.0 conserva los decimales originales antes de comprobar la potencia;
    el valor por defecto mantiene la normalización heredada de 1.1.0."""

    rejections: list[Rejection] = []
    by_site: dict[str, list[Mapping[str, str]]] = defaultdict(list)
    for row in rows:
        site_id = row["COD.INSTALACION"]
        if not site_id:
            rejections.append(Rejection("instalacion_sin_codigo", row["ID. PUNTO DE RECARGA"]))
            continue
        by_site[site_id].append(row)

    sites: list[ChargingSite] = []
    discarded = 0
    # Un EVSE declarado en varias instalaciones se rechaza en todas: elegir una sería
    # una fusión arbitraria.
    owners: dict[str, set[str]] = defaultdict(set)
    for site_id, site_rows in by_site.items():
        for row in site_rows:
            owners[evse_match_key(row["ID. PUNTO DE RECARGA"])].add(site_id)
    shared_evses = {key for key, sites in owners.items() if len(sites) > 1}
    for site_id in sorted(by_site):
        site_rows = by_site[site_id]
        # Rechazos locales: si después falla el emplazamiento entero, se sustituyen por uno
        # por fila para no contar dos veces la misma fila.
        site_rejections: list[Rejection] = []
        try:
            site = _normalize_site(
                site_id, site_rows, site_rejections, shared_evses, exact_decimals=exact_decimals
            )
        except _RowError as error:
            rejections.extend(Rejection(error.reason, f"{site_id}: {error}") for _ in site_rows)
            discarded += 1
            continue
        rejections.extend(site_rejections)
        if site is None:
            discarded += 1
            continue
        sites.append(site)
    return RipreeNormalization(
        sites=tuple(sites),
        source_row_count=len(rows),
        rejections=tuple(rejections),
        discarded_site_count=discarded,
    )


def assess_quality(
    result: RipreeNormalization,
    *,
    previous_site_count: int | None,
    thresholds: RipreeQualityThresholds,
) -> RipreeQuality:
    """Bloquear publicaciones con demasiados rechazos o una caída brusca de cobertura."""

    rejected = len(result.rejections)
    ratio = Decimal(rejected) / Decimal(result.source_row_count)
    site_count = len(result.sites)
    if site_count < thresholds.minimum_site_count:
        raise QualityGateError(
            f"RIPREE solo aporta {site_count} emplazamientos válidos; "
            f"mínimo {thresholds.minimum_site_count}"
        )
    if ratio > thresholds.maximum_rejection_ratio:
        raise QualityGateError(f"RIPREE rechaza el {ratio:.2%} de las filas")
    drop: Decimal | None = None
    if previous_site_count:
        drop = max(Decimal(0), Decimal(previous_site_count - site_count) / previous_site_count)
        if drop > thresholds.maximum_site_drop_ratio:
            raise QualityGateError(
                f"Los emplazamientos caen de {previous_site_count} a {site_count} ({drop:.2%})"
            )
    return RipreeQuality(
        source_row_count=result.source_row_count,
        rejected_row_count=rejected,
        rejection_ratio=ratio.quantize(Decimal("0.000001")),
        rejection_reasons=result.rejection_reasons,
        site_count=site_count,
        evse_count=sum(len(site.evses) for site in result.sites),
        connector_count=sum(len(evse.connectors) for site in result.sites for evse in site.evses),
        previous_site_count=previous_site_count,
        site_drop_ratio=drop.quantize(Decimal("0.000001")) if drop is not None else None,
        discarded_site_count=result.discarded_site_count,
    )


# --- Normalización ------------------------------------------------------------------------


def _normalize_site(
    site_id: str,
    rows: Sequence[Mapping[str, str]],
    rejections: list[Rejection],
    shared_evses: set[str],
    *,
    exact_decimals: bool = False,
) -> ChargingSite | None:
    _require_consistent(rows, SITE_FIELDS, "instalacion_inconsistente")
    first = rows[0]

    province_id = province_code(first["PROVINCIA"])
    if province_id is None:
        raise _RowError("provincia_desconocida", first["PROVINCIA"])
    coordinates = _coordinates(first["LATITUD"], first["LONGITUD"])

    by_evse: dict[str, list[Mapping[str, str]]] = defaultdict(list)
    for row in rows:
        by_evse[row["ID. PUNTO DE RECARGA"]].append(row)

    evses: list[Evse] = []
    for evse_id in sorted(by_evse):
        evse_rows = by_evse[evse_id]
        if evse_match_key(evse_id) in shared_evses:
            rejections.extend(Rejection("evse_en_varias_instalaciones", evse_id) for _ in evse_rows)
            continue
        evse_rejections: list[Rejection] = []
        try:
            evse = _normalize_evse(
                evse_id, evse_rows, evse_rejections, exact_decimals=exact_decimals
            )
        except (_RowError, ValidationError) as error:
            reason = error.reason if isinstance(error, _RowError) else "evse_invalido"
            rejections.extend(Rejection(reason, f"{evse_id}: {error}") for _ in evse_rows)
            continue
        rejections.extend(evse_rejections)
        if evse is not None:
            evses.append(evse)
    if not evses:
        return None

    try:
        return ChargingSite(
            site_id=site_id,
            name=first["NOMBRE INSTALACION"],
            address=first["DIRECCIÓN"],
            postal_code=_postal_code(first["CODIGO POSTAL"], province_id),
            municipality=first["MUNICIPIO"],
            province_id=province_id,
            province=INE_PROVINCES[province_id],
            coordinates=coordinates,
            operator=Operator(code=first["COD.OPERADOR"].upper(), name=first["NOMBRE OPERADOR"]),
            parking_type=_optional_label(first["LOCALIZACION"]),
            opening_hours=_opening_hours(first["TIPO HORARIO APERTURA"], first["HORARIO APERTURA"]),
            facilities=_labels(first["TIPOS DE SERVICIOS"]),
            evses=tuple(evses),
        )
    except ValidationError as error:
        raise _RowError("instalacion_invalida", str(error.errors()[0]["msg"])) from error


def _normalize_evse(
    evse_id: str,
    rows: Sequence[Mapping[str, str]],
    rejections: list[Rejection],
    *,
    exact_decimals: bool = False,
) -> Evse | None:
    _require_consistent(rows, EVSE_FIELDS, "evse_inconsistente")
    first = rows[0]
    connectors: list[Connector] = []
    seen: set[str] = set()
    for row in rows:
        connector_id = row["ID. CONECTOR"]
        if connector_id in seen:
            rejections.append(Rejection("conector_duplicado", f"{evse_id}/{connector_id}"))
            continue
        seen.add(connector_id)
        try:
            connectors.append(_connector(row, exact_decimals=exact_decimals))
        except (_RowError, ValidationError) as error:
            reason = error.reason if isinstance(error, _RowError) else "conector_invalido"
            rejections.append(Rejection(reason, f"{evse_id}/{connector_id}: {error}"))
    if not connectors:
        return None
    return Evse(
        evse_id=evse_id,
        registry_code=first["COD. PUNTO DE RECARGA"],
        accessible=_accessibility(first["ACCESIBILIDAD"]),
        capabilities=_labels(first["METODOS DE PAGOS"]),
        registry_status=_optional_label(first["ESTATUS"]),
        updated_at_local=max(_local_datetime(row["FECHA DE ULTIMA MODIFICACION"]) for row in rows),
        connectors=tuple(connectors),
    )


def _connector(row: Mapping[str, str], *, exact_decimals: bool = False) -> Connector:
    power = _unit_decimal(row["POTENCIA MAXIMA"], "kW", exact=exact_decimals)
    if power is None:
        raise _RowError("potencia_invalida", row["POTENCIA MAXIMA"] or "vacía")
    voltage = _unit_decimal(row["VOLTAJE"], "V", exact=exact_decimals)
    amperage = _unit_decimal(row["INTENSIDAD"], "A", exact=exact_decimals)
    return Connector(
        connector_id=row["ID. CONECTOR"],
        standard=row["TIPO CONECTOR"],
        format=row["FORMATO"].upper(),
        power_type=row["TIPO DE CARGA"],
        max_power_kw=power,
        max_voltage_v=int(voltage) if voltage and voltage == voltage.to_integral() else None,
        max_amperage_a=amperage,
    )


# --- Conversión de celdas -----------------------------------------------------------------


def _cell(value: str) -> str:
    value = value.replace("\xa0", " ").strip()
    if value.startswith('="') and value.endswith('"'):
        value = value[2:-1]
    return " ".join(value.split())


def _canonical(name: str, value: str) -> object:
    # La exportación repite los datos del emplazamiento y del EVSE en cada conector, pero
    # enumera días, servicios y métodos de pago en orden variable: se comparan como conjuntos.
    if name == "HORARIO APERTURA":
        return _periods(value)
    if name in {"TIPOS DE SERVICIOS", "METODOS DE PAGOS"}:
        return _labels(value)
    return value


def _require_consistent(
    rows: Sequence[Mapping[str, str]], fields: Iterable[str], reason: str
) -> None:
    for name in fields:
        values = {_canonical(name, row[name]) for row in rows}
        if len(values) > 1:
            raise _RowError(reason, f"{name} con {len(values)} valores distintos")


def _coordinates(latitude: str, longitude: str) -> Coordinates:
    try:
        lat, lon = Decimal(latitude), Decimal(longitude)
    except InvalidOperation as error:
        raise _RowError("coordenadas_invalidas", f"{latitude}, {longitude}") from error
    if not (lat.is_finite() and lon.is_finite()):
        raise _RowError("coordenadas_invalidas", f"{latitude}, {longitude}")
    if not (
        SPAIN_LATITUDE[0] <= lat <= SPAIN_LATITUDE[1]
        and SPAIN_LONGITUDE[0] <= lon <= SPAIN_LONGITUDE[1]
    ):
        raise _RowError("coordenadas_fuera_de_espana", f"{latitude}, {longitude}")
    return Coordinates(latitude=lat, longitude=lon)


def _postal_code(value: str, province_id: str) -> str | None:
    # La exportación pierde el cero inicial (Ávila «5001»). Solo se restituye si el resultado
    # empieza por el código de la provincia, como ocurre con todos los códigos postales.
    if re.fullmatch(r"\d{4}", value):
        value = f"0{value}"
    if re.fullmatch(r"\d{5}", value) and value.startswith(province_id):
        return value
    return None


def _unit_decimal(value: str, unit: str, *, exact: bool = False) -> Decimal | None:
    if not value:
        return None
    match = DECIMAL_UNIT_PATTERN.fullmatch(value)
    if match is None or match.group(2) != unit:
        raise _RowError("unidad_invalida", value)
    amount = Decimal(match.group(1).replace(",", "."))
    if amount <= 0:
        return None
    # Construir Decimal desde el texto es exacto; normalize() aplica el contexto
    # y solo se conserva en el camino heredado, nunca antes de la coherencia 1.2.0.
    return amount if exact else amount.normalize()


def _local_datetime(value: str) -> datetime:
    try:
        return datetime.strptime(value, "%d/%m/%Y %H:%M:%S")
    except ValueError as error:
        raise _RowError("fecha_invalida", value) from error


def _accessibility(value: str) -> bool | None:
    return {"SI": True, "SÍ": True, "NO": False}.get(value.upper())


def _optional_label(value: str) -> str | None:
    return None if value.upper() in UNKNOWN_LABELS else value


def _labels(value: str) -> tuple[str, ...]:
    return tuple(sorted({item.strip() for item in value.split(",") if item.strip()}))


def _opening_hours(kind: str, text: str) -> OpeningHours:
    normalized = kind.strip().upper()
    if normalized == "24/7":
        return OpeningHours(kind=OpeningKind.ALWAYS)
    if normalized != "HORARIO HABITUAL":
        return OpeningHours(kind=OpeningKind.UNKNOWN)
    parsed = _periods(text)
    if not parsed:
        return OpeningHours(kind=OpeningKind.UNKNOWN)
    try:
        periods = tuple(
            OpeningPeriod(weekday=weekday, begin=begin, end=end) for weekday, begin, end in parsed
        )
    except ValidationError:
        return OpeningHours(kind=OpeningKind.UNKNOWN)
    return OpeningHours(kind=OpeningKind.REGULAR, periods=periods)


def _periods(text: str) -> tuple[tuple[int, str, str], ...] | None:
    """Leer «Lunes (07:00 - 23:59)  (00:00 - 01:00) Martes (...)».

    Un tramo sin nombre pertenece al último día citado. Si queda texto sin reconocer, se
    devuelve None para no publicar un horario incompleto.
    """

    periods: list[tuple[int, str, str]] = []
    weekday: int | None = None
    position = 0
    for match in PERIOD_PATTERN.finditer(text):
        if text[position : match.start()].strip():
            return None
        position = match.end()
        day, begin, end = match.groups()
        if day:
            weekday = WEEKDAYS.get(day.upper())
        if weekday is None:
            return None
        periods.append((weekday, begin.zfill(5), end.zfill(5)))
    if text[position:].strip() or not periods:
        return None
    return tuple(sorted(set(periods)))


def _file_name(disposition: str | None) -> str | None:
    if not disposition:
        return None
    match = re.search(r"filename=([^;]+)", disposition)
    return match.group(1).strip().strip('"') if match else None
