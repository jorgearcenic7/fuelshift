"""Salida opcional por la UE para las fuentes de MITECO (docs/salida-ue.md).

Desde el 9-12-2026, ``energia.serviciosmin.gob.es`` solo acepta conexiones desde
la UE y los runners de GitHub salen desde EE. UU. Si ``FUELSHIFT_EGRESS_URL`` está
definida, la petición se envía al Worker ``fuelshift-salida-ue`` con la misma ruta
y el token de ``FUELSHIFT_EGRESS_TOKEN``. Sin la variable, la petición va directa.

Solo cambia por dónde viaja la petición: quien llama sigue registrando la URL
oficial de MITECO como ``source_url``.
"""

import os
from collections.abc import Mapping
from urllib.parse import urlsplit
from urllib.request import Request

OFFICIAL_HOST = "energia.serviciosmin.gob.es"
EGRESS_URL_ENV = "FUELSHIFT_EGRESS_URL"
EGRESS_TOKEN_ENV = "FUELSHIFT_EGRESS_TOKEN"
MIN_TOKEN_LENGTH = 32
REVE_HOST = "www.mapareve.es"
REVE_API_PATH = "/api/external/v1/"


def official_request(
    url: str,
    *,
    headers: Mapping[str, str],
    data: bytes | None = None,
    method: str | None = None,
    environ: Mapping[str, str] | None = None,
) -> Request:
    """Construir la petición a MITECO, por la salida UE si está configurada."""

    env = os.environ if environ is None else environ
    base = env.get(EGRESS_URL_ENV, "").strip()
    if not base:
        return Request(url, data=data, headers=dict(headers), method=method)

    official = urlsplit(url)
    path = official.path
    if official.scheme == "https" and official.hostname == REVE_HOST:
        # REVE (ADR 0009) va por la ruta /reve/ del Worker, que reenvía x-api-key.
        if not path.startswith(REVE_API_PATH):
            raise ValueError("La salida UE solo admite la API externa de REVE")
        path = "/reve/" + path[len(REVE_API_PATH) :]
    elif official.scheme != "https" or official.hostname != OFFICIAL_HOST:
        raise ValueError(f"La salida UE solo admite URLs de {OFFICIAL_HOST} y REVE")

    egress = urlsplit(base)
    if (
        egress.scheme != "https"
        or not egress.hostname
        or egress.username
        or egress.password
        or egress.path not in ("", "/")
        or egress.query
        or egress.fragment
    ):
        raise ValueError(f"{EGRESS_URL_ENV} debe ser un origen https sin ruta ni credenciales")

    token = env.get(EGRESS_TOKEN_ENV, "").strip()
    if len(token) < MIN_TOKEN_LENGTH:
        raise ValueError(f"{EGRESS_TOKEN_ENV} debe tener al menos {MIN_TOKEN_LENGTH} caracteres")

    target = f"https://{egress.netloc}{path}"
    if official.query:
        target += f"?{official.query}"
    return Request(
        target,
        data=data,
        headers={**headers, "Authorization": f"Bearer {token}"},
        method=method,
    )
