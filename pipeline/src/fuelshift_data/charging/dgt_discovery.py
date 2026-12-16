"""Vista reducida DATEX para el mapa, sin identidad de EVSE o de conector."""

import hashlib
import json
import unicodedata
from collections import Counter
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from fuelshift_data.charging.datex_dgt import (
    DgtDatexError,
    DgtPublication,
    DgtSite,
    connector_classification,
)
from fuelshift_data.charging.models import ChargingSite


def _province(value: str) -> str:
    folded = unicodedata.normalize("NFKD", value.casefold())
    return " ".join("".join(c for c in folded if not unicodedata.combining(c)).split())


def _compatible_site(site: DgtSite, baseline: ChargingSite) -> bool:
    return (
        site.site_id == baseline.site_id
        and _province(site.province) == _province(baseline.province)
        and abs(site.latitude - baseline.coordinates.latitude) <= Decimal("0.001")
        and abs(site.longitude - baseline.coordinates.longitude) <= Decimal("0.001")
    )


def _technical_groups(site: DgtSite) -> list[dict[str, Any]]:
    # Solo se publican firmas técnicas observadas en una misma toma. No se
    # asignan IDs ni se cuenta una firma repetida como número de conectores.
    groups = set()
    for point in site.points:
        for item in point.connectors:
            standard, power = connector_classification(item)
            if not standard or not power or not 0 < item.max_power_w <= 4_000_000:
                continue
            groups.add((standard, power, item.max_power_w / 1000))
    return [
        {"standard": standard, "power_type": power, "max_power_kw": float(kw)}
        for standard, power, kw in sorted(groups)
    ]


def build_dgt_discovery(
    feed: DgtPublication,
    baseline: Mapping[str, ChargingSite],
    *,
    now: datetime,
    minimum_sites: int = 8_000,
) -> dict[str, Any]:
    """Produce un candidato en memoria leído de XML y un RIPREE ya verificado.

    No publica, no afirma disponibilidad y no muta el último conjunto RIPREE.
    Una alta DGT no obtiene un ID persistente hasta verificar su continuidad.
    """
    if feed.publication_time.utcoffset() is None or now.utcoffset() is None:
        raise DgtDatexError("No se puede ordenar la fecha DATEX")
    if not timedelta() <= now - feed.publication_time <= timedelta(hours=48):
        raise DgtDatexError("Fecha DATEX fuera de la ventana permitida")
    if not baseline or any(key != site.site_id for key, site in baseline.items()):
        raise DgtDatexError("Referencia RIPREE no acreditada")
    incoming = {item.site_id: item for item in feed.sites}
    if len(incoming) != len(feed.sites):
        raise DgtDatexError("IDs DATEX repetidos en candidato")
    sites = []
    covered: Counter[str] = Counter()
    totals = Counter(item.province_id for item in baseline.values())
    for identifier in sorted(incoming.keys() & baseline.keys()):
        site, old = incoming[identifier], baseline[identifier]
        if not _compatible_site(site, old):
            continue
        covered[old.province_id] += 1
        sites.append(
            {
                "id": identifier,
                "province_id": old.province_id,
                "latitude": float(site.latitude),
                "longitude": float(site.longitude),
                "name": site.name,
                "operator": site.operator_name,
                "municipality": site.municipality,
                "address": site.address,
                "groups": _technical_groups(site),
            }
        )
    if len(sites) < minimum_sites or len(sites) * 100 < len(baseline) * 95:
        raise DgtDatexError("Cobertura nacional DATEX insuficiente")
    if any(covered[province] * 100 < n * 95 for province, n in totals.items()):
        raise DgtDatexError("Cobertura provincial DATEX insuficiente")
    result = {
        "schema_version": "1.0.0",
        "source": "dgt-datex-ii",
        "reported_at": feed.publication_time.astimezone(UTC).isoformat().replace("+00:00", "Z"),
        "provinces": dict(
            sorted({site.province_id: site.province for site in baseline.values()}.items())
        ),
        "sites": sites,
    }
    digest = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
    return {**result, "generation": digest[:20]}
