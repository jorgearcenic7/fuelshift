"""Publicación determinista y transaccional del conjunto de recarga (`recarga/`).

El catálogo procede de RIPREE (CC BY 4.0). Si se aporta un estado de REVE con
sincronizaciones completas, cada EVSE añade un bloque `reve` con tarifas y estado operativo,
siempre con su fecha y sin fusiones ambiguas: el cruce se hace solo por el identificador
oficial del EVSE. Las condiciones de reutilización de cada fuente se declaran por separado.
"""

import hashlib
import json
import re
import shutil
import tempfile
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from pathlib import Path
from typing import Any

from fuelshift_data.charging.models import (
    ChargingSite,
    Connector,
    ConnectorTariffs,
    Evse,
    EvseOperationalStatus,
    PowerConsistency,
    Price,
    PriceComponent,
    ReveConnector,
    Tariff,
    TariffRestrictions,
    evse_match_key,
    power_consistency_of,
)
from fuelshift_data.charging.reve import REVE_DOCS_URL, iso_utc
from fuelshift_data.charging.ripree import (
    RIPREE_CATALOG_URL,
    RIPREE_EXPORT_PAGE_URL,
    RipreeQuality,
)
from fuelshift_data.exceptions import PublicationError
from fuelshift_data.generation import LICENSE_URL, replace_directory, write_json

# Versión que se exporta por defecto. 1.2.0 (ADR 0011, D3) añade power_consistency;
# el productor la sabe generar, pero la exportación sigue en 1.1.0 hasta que el
# propietario autorice la promoción (docs/ripree-automation.md).
SCHEMA_VERSION = "1.1.0"
SCHEMA_VERSIONS = ("1.1.0", "1.2.0")
# Forma sin estado de tres valores. No depende de la versión por defecto: cambiar
# SCHEMA_VERSION no altera lo que contiene cada formato.
LEGACY_SCHEMA_VERSION = "1.1.0"
INDEX_FILE = "index.json"
# Coordenadas del índice con 5 decimales (≈1 m): suficiente para el mapa y la
# lista; la ficha usa las del archivo provincial.
INDEX_COORDINATE_DECIMALS = 5
RIPREE_ATTRIBUTION = (
    "Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO), Registro de "
    "Instalaciones de Puntos de Recarga de Energía Eléctrica (RIPREE)"
)
REVE_ATTRIBUTION = "Red Eléctrica de España (REE), Mapa REVE"
REVE_CONDITIONS = (
    "Uso no comercial con mención de la fuente y de la fecha de actualización, sin alterar "
    "el sentido de los datos (acceso a la API concedido el 30/11/2026)."
)
# CC BY 4.0 exige indicar si se han modificado los datos.
RIPREE_MODIFICATIONS = (
    "Filas por conector agrupadas en emplazamientos, EVSE y conectores.",
    "Código INE de provincia derivado del nombre oficial.",
    "Cero inicial restituido en el código postal solo si coincide con la provincia; si no, null.",
    "Tensión o intensidad 0 o vacías publicadas como null (no informadas).",
    "Horarios convertidos a tramos por día; los no interpretables, como desconocidos.",
    "Filas que no superan la validación excluidas; véanse los motivos en quality.",
)
OFFICIAL_EXPORT_NAME = re.compile(r"^InstalacionesPublicas_\d{8}_\d{6}\.csv$")


class TariffStatus(StrEnum):
    """Qué se sabe de las tarifas de un EVSE: no confundir «desconocido» con «sin tarifa»."""

    REPORTED = "reported"  # hay al menos una tarifa vigente o futura publicada
    NONE_REPORTED = "none_reported"  # REVE tiene el conector y no comunica ninguna tarifa
    EXPIRED = "expired"  # REVE solo comunica tarifas ya caducadas
    AMBIGUOUS = "ambiguous"  # varios EVSE de REVE con el mismo identificador oficial
    UNKNOWN = "unknown"  # REVE no tiene información de tarifas para este EVSE


@dataclass(frozen=True, slots=True)
class RipreeProvenance:
    retrieved_at: datetime
    source_url: str
    file_name: str | None


@dataclass(frozen=True, slots=True)
class ReveSnapshot:
    """Registros de REVE de sincronizaciones completas, ya validados."""

    connectors: Sequence[ReveConnector]
    tariffs: Sequence[ConnectorTariffs]
    statuses: Sequence[EvseOperationalStatus]
    synced_at: Mapping[str, str | None]
    # Momento de referencia para descartar tarifas cuyo `end_at` ya pasó.
    as_of: datetime


@dataclass(frozen=True, slots=True)
class TariffAttachment:
    connector: ReveConnector | None
    ripree_connector_id: str | None
    record: ConnectorTariffs


@dataclass(slots=True)
class ReveEnrichment:
    as_of: datetime
    tariffs: dict[str, list[TariffAttachment]] = field(default_factory=dict)
    statuses: dict[str, EvseOperationalStatus] = field(default_factory=dict)
    tariff_status: dict[str, TariffStatus] = field(default_factory=dict)
    ambiguous: set[str] = field(default_factory=set)
    coverage: dict[str, int] = field(default_factory=dict)

    def status_for(self, key: str) -> TariffStatus:
        if key in self.ambiguous:
            return TariffStatus.AMBIGUOUS
        if key in self.tariffs:
            return TariffStatus.REPORTED
        return self.tariff_status.get(key, TariffStatus.UNKNOWN)

    def data_updated_at(self) -> dict[str, str | None]:
        tariffs = [a.record.updated_at for items in self.tariffs.values() for a in items]
        statuses = [status.updated_at for status in self.statuses.values()]
        return {
            "connectors/tariffs": _iso(max(tariffs)) if tariffs else None,
            "evses/operational_status": _iso(max(statuses)) if statuses else None,
        }


@dataclass(frozen=True, slots=True)
class ChargingPublicationSummary:
    destination: Path
    province_file_count: int
    total_bytes: int
    reve_included: bool


def build_reve_enrichment(sites: Sequence[ChargingSite], snapshot: ReveSnapshot) -> ReveEnrichment:
    """Asociar datos de REVE a EVSE de RIPREE solo cuando el cruce es inequívoco."""

    evses: dict[str, Evse] = {
        evse_match_key(evse.evse_id): evse for site in sites for evse in site.evses
    }
    connectors = {item.connector_sgv_id: item for item in snapshot.connectors}
    # Un identificador oficial que REVE asigna a varios EVSE propios (uid SGV distintos) es
    # ambiguo: ni sus tarifas ni su estado se publican.
    reve_evses: dict[str, set[str]] = defaultdict(set)
    for item in snapshot.connectors:
        reve_evses[evse_match_key(item.evse_id)].add(item.evse_sgv_id)
    for item in snapshot.statuses:
        reve_evses[evse_match_key(item.evse_id)].add(item.evse_sgv_id)
    ambiguous = {key for key, uids in reve_evses.items() if len(uids) > 1}
    public_ids_by_sgv: dict[str, set[str]] = defaultdict(set)
    for public_id, uids in reve_evses.items():
        for uid in uids:
            public_ids_by_sgv[uid].add(public_id)
    for public_ids in public_ids_by_sgv.values():
        if len(public_ids) > 1:
            ambiguous.update(public_ids)
    # Conectores REVE equivalentes en un mismo EVSE: ninguno se atribuye a un conector
    # concreto de RIPREE aunque allí sea único.
    reve_signatures = Counter(
        (evse_match_key(item.evse_id), _signature(item)) for item in snapshot.connectors
    )
    coverage: Counter[str] = Counter()
    enrichment = ReveEnrichment(as_of=snapshot.as_of)
    enrichment.ambiguous = ambiguous & set(evses)

    for record in snapshot.tariffs:
        descriptor = connectors.get(record.connector_sgv_id)
        if descriptor is None:
            # Sin locations no podemos distinguir un identificador interno de uno público.
            coverage["tarifas_sin_descriptor"] += 1
            continue
        key = evse_match_key(descriptor.evse_id)
        if record.evse_id is not None:
            # /connectors/tariffs usa el ID SGV del EVSE (ver diagnóstico real del 22/12).
            # También se admite la referencia pública si coincide con el descriptor y no
            # identifica otro EVSE interno. El cruce con RIPREE siempre usa el ID público.
            internal_match = record.evse_id == descriptor.evse_sgv_id
            public_match = (
                evse_match_key(record.evse_id) == key
                and record.evse_id not in public_ids_by_sgv
            )
            if not (internal_match or public_match):
                coverage["tarifas_con_evse_contradictorio"] += 1
                continue
        evse = evses.get(key)
        if evse is None:
            coverage["tarifas_de_evse_fuera_de_ripree"] += 1
            continue
        if key in ambiguous:
            coverage["tarifas_de_evse_ambiguo"] += 1
            continue
        if not record.tariffs:
            coverage["conectores_reve_sin_tarifa"] += 1
            enrichment.tariff_status.setdefault(key, TariffStatus.NONE_REPORTED)
            continue
        live = tuple(t for t in record.tariffs if not t.end_at or t.end_at > snapshot.as_of)
        if len(live) < len(record.tariffs):
            coverage["tarifas_caducadas"] += len(record.tariffs) - len(live)
        if not live:
            enrichment.tariff_status[key] = TariffStatus.EXPIRED
            continue
        ripree_connector_id = _unique_connector(evse.connectors, descriptor)
        if reve_signatures[(key, _signature(descriptor))] > 1:
            ripree_connector_id = None
        if ripree_connector_id is None:
            coverage["conectores_sin_correspondencia_unica"] += 1
        enrichment.tariffs.setdefault(key, []).append(
            TariffAttachment(
                descriptor, ripree_connector_id, record.model_copy(update={"tariffs": live})
            )
        )

    for status in snapshot.statuses:
        key = evse_match_key(status.evse_id)
        if key not in evses:
            coverage["estados_de_evse_fuera_de_ripree"] += 1
            continue
        if key in ambiguous:
            coverage["estados_de_evse_ambiguo"] += 1
            continue
        previous = enrichment.statuses.get(key)
        if previous is None or previous.updated_at <= status.updated_at:
            enrichment.statuses[key] = status

    coverage["evse_ambiguos"] = len(enrichment.ambiguous)
    coverage["evse_con_tarifa"] = len(enrichment.tariffs)
    coverage["evse_con_estado_operativo"] = len(enrichment.statuses)
    coverage["evse_ripree"] = len(evses)
    enrichment.coverage = dict(sorted(coverage.items()))
    return enrichment


def publish_charging_dataset(
    sites: Sequence[ChargingSite],
    quality: RipreeQuality,
    provenance: RipreeProvenance,
    destination: Path,
    *,
    reve: ReveSnapshot | None = None,
    schema_version: str = SCHEMA_VERSION,
) -> ChargingPublicationSummary:
    """Generar y validar en un directorio provisional; sustituir el anterior si todo va bien."""

    if schema_version not in SCHEMA_VERSIONS:
        raise PublicationError(f"Versión de contrato de recarga no admitida: {schema_version}")
    if provenance.retrieved_at.tzinfo is None:
        raise PublicationError("retrieved_at debe incluir zona horaria")
    if destination.is_symlink():
        raise PublicationError("El destino de publicación no puede ser un enlace simbólico")
    enrichment = build_reve_enrichment(sites, reve) if reve is not None else None

    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{destination.name}-staging-", dir=destination.parent))
    try:
        province_count = _write(
            sites, quality, provenance, reve, enrichment, staging, schema_version
        )
        _validate(staging, schema_version)
        total_bytes = sum(path.stat().st_size for path in staging.rglob("*.json"))
        replace_directory(staging, destination)
    except Exception:
        if staging.exists():
            shutil.rmtree(staging)
        raise
    return ChargingPublicationSummary(destination, province_count, total_bytes, reve is not None)


def read_previous_site_count(destination: Path) -> int | None:
    manifest = destination / "manifest.json"
    if not manifest.exists():
        return None
    try:
        value = json.loads(manifest.read_text(encoding="utf-8")).get("site_count")
    except (OSError, json.JSONDecodeError) as error:
        # Sin el recuento anterior no se puede aplicar el control de caída: mejor no publicar.
        raise PublicationError("El manifiesto de recarga anterior no se puede leer") from error
    if not isinstance(value, int) or value <= 0:
        raise PublicationError("El manifiesto de recarga anterior no tiene site_count válido")
    return value


# --- Escritura ------------------------------------------------------------------------------


def _write(
    sites: Sequence[ChargingSite],
    quality: RipreeQuality,
    provenance: RipreeProvenance,
    reve: ReveSnapshot | None,
    enrichment: ReveEnrichment | None,
    staging: Path,
    version: str,
) -> int:
    grouped: dict[str, list[ChargingSite]] = defaultdict(list)
    for site in sites:
        grouped[site.province_id].append(site)

    (staging / "provinces").mkdir()
    # Primero los documentos provinciales sin huella: la generación se calcula
    # sobre su contenido y después se escribe en todos los archivos. Así índice,
    # manifiesto y detalles de una misma publicación se reconocen entre sí.
    documents: list[tuple[str, list[ChargingSite], dict[str, object]]] = []
    for province_id in sorted(grouped):
        province_sites = sorted(grouped[province_id], key=lambda site: site.site_id)
        documents.append(
            (
                province_id,
                province_sites,
                {
                    "province": {"id": province_id, "name": province_sites[0].province},
                    "schema_version": version,
                    "sites": [_site(site, enrichment, version) for site in province_sites],
                },
            )
        )
    generation = _generation(documents)

    entries: list[dict[str, object]] = []
    for province_id, province_sites, document in documents:
        relative = Path("provinces") / f"{province_id}.json"
        content = write_json(staging / relative, {**document, "generation": generation})
        entries.append(
            {
                "bytes": len(content),
                "evse_count": sum(len(site.evses) for site in province_sites),
                "file": relative.as_posix(),
                "id": province_id,
                "name": province_sites[0].province,
                "sha256": hashlib.sha256(content).hexdigest(),
                "site_count": len(province_sites),
            }
        )

    index_content = write_json(
        staging / INDEX_FILE,
        _index(documents, generation, provenance, len(sites), version),
    )

    write_json(
        staging / "manifest.json",
        {
            "connector_count": quality.connector_count,
            "evse_count": quality.evse_count,
            "generation": generation,
            "index": {
                "bytes": len(index_content),
                "file": INDEX_FILE,
                "sha256": hashlib.sha256(index_content).hexdigest(),
            },
            "province_count": len(entries),
            "provinces": entries,
            "quality": {
                "discarded_site_count": quality.discarded_site_count,
                "previous_site_count": quality.previous_site_count,
                "rejected_row_count": quality.rejected_row_count,
                "rejection_ratio": format(quality.rejection_ratio, "f"),
                "rejection_reasons": quality.rejection_reasons,
                "site_drop_ratio": (
                    format(quality.site_drop_ratio, "f")
                    if quality.site_drop_ratio is not None
                    else None
                ),
                "source_row_count": quality.source_row_count,
            },
            "retrieved_at": _iso(provenance.retrieved_at),
            "schema_version": version,
            "site_count": len(sites),
            "sources": {
                "reve": _reve_source(reve, enrichment),
                "ripree": {
                    "applies_to": "Todos los campos salvo evses[].reve",
                    "attribution": RIPREE_ATTRIBUTION,
                    "catalog": RIPREE_CATALOG_URL,
                    # Solo el nombre de una exportación oficial; nunca rutas o nombres locales.
                    "file_name": (
                        provenance.file_name
                        if provenance.file_name
                        and OFFICIAL_EXPORT_NAME.fullmatch(provenance.file_name)
                        else None
                    ),
                    "license": {"id": "CC-BY-4.0", "url": LICENSE_URL},
                    "modifications": list(RIPREE_MODIFICATIONS),
                    "page": RIPREE_EXPORT_PAGE_URL,
                    "timezone_of_local_dates": None,
                    "url": provenance.source_url,
                },
            },
        },
    )
    return len(entries)


def _generation(documents: Sequence[tuple[str, object, dict[str, object]]]) -> str:
    """Huella de 20 caracteres del contenido de todas las provincias."""

    digest = hashlib.sha256()
    for province_id, _, document in documents:
        digest.update(province_id.encode("ascii"))
        digest.update(
            json.dumps(document, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
        )
    return digest.hexdigest()[:20]


def _index(
    documents: Sequence[tuple[str, Sequence[ChargingSite], dict[str, object]]],
    generation: str,
    provenance: RipreeProvenance,
    site_count: int,
    version: str,
) -> dict[str, object]:
    """Índice nacional ligero para el mapa: un registro por emplazamiento.

    Para que pese poco, cada emplazamiento es una lista posicional y los textos
    repetidos (operador, municipio, estándar y tipo de corriente) se sustituyen
    por su posición en un diccionario. Los conectores se agrupan por estándar,
    corriente, potencia y coherencia de la potencia (1 si supera V·A), de modo
    que un filtro exige las tres cosas en un mismo conector y la interfaz puede
    avisar sin el detalle. En 1.2.0 el estado de tres valores es un sexto
    elemento y forma parte de la clave: un grupo no mezcla conectores
    comprobados y sin comprobar. El detalle completo sigue en el archivo provincial."""

    all_sites = [site for _, province_sites, _ in documents for site in province_sites]
    operators = sorted({site.operator.name for site in all_sites})
    municipalities = sorted({site.municipality for site in all_sites})
    connectors = [c for site in all_sites for evse in site.evses for c in evse.connectors]
    standards = sorted({connector.standard for connector in connectors})
    power_types = sorted({connector.power_type.value for connector in connectors})
    operator_at = {name: i for i, name in enumerate(operators)}
    municipality_at = {name: i for i, name in enumerate(municipalities)}
    standard_at = {name: i for i, name in enumerate(standards)}
    power_type_at = {name: i for i, name in enumerate(power_types)}

    rows: list[list[object]] = []
    for province_id, province_sites, _ in documents:
        for site in province_sites:
            groups: Counter[tuple[int, int, Decimal, int, str]] = Counter()
            for evse in site.evses:
                for connector in evse.connectors:
                    groups[
                        (
                            standard_at[connector.standard],
                            power_type_at[connector.power_type.value],
                            connector.max_power_kw,
                            int(connector.power_inconsistent),
                            # Vacío en 1.1.0: la clave y el orden son los de siempre.
                            connector.power_consistency.value
                            if version != LEGACY_SCHEMA_VERSION
                            else "",
                        )
                    ] += 1
            rows.append(
                [
                    site.site_id,
                    province_id,
                    round(float(site.coordinates.latitude), INDEX_COORDINATE_DECIMALS),
                    round(float(site.coordinates.longitude), INDEX_COORDINATE_DECIMALS),
                    site.name,
                    operator_at[site.operator.name],
                    municipality_at[site.municipality],
                    site.address,
                    len(site.evses),
                    [
                        [standard, power_type, _kilowatts(power), count, inconsistent]
                        + ([state] if state else [])
                        for (standard, power_type, power, inconsistent, state), count in sorted(
                            groups.items()
                        )
                    ],
                ]
            )
    return {
        "generation": generation,
        "municipalities": municipalities,
        "operators": operators,
        "power_types": power_types,
        "provinces": [
            {
                "file": f"provinces/{province_id}.json",
                "id": province_id,
                "name": province_sites[0].province,
                "site_count": len(province_sites),
            }
            for province_id, province_sites, _ in documents
        ],
        "retrieved_at": _iso(provenance.retrieved_at),
        "schema_version": version,
        "site_count": site_count,
        "sites": rows,
        "standards": standards,
    }


def _kilowatts(value: Decimal) -> int | float:
    return int(value) if value == value.to_integral_value() else float(value)


def _reve_source(
    reve: ReveSnapshot | None, enrichment: ReveEnrichment | None
) -> dict[str, object] | None:
    if reve is None or enrichment is None:
        return None
    return {
        "applies_to": "evses[].reve",
        "as_of": _iso(enrichment.as_of),
        "attribution": REVE_ATTRIBUTION,
        "commercial_use": False,
        "conditions": REVE_CONDITIONS,
        "coverage": enrichment.coverage,
        "data_updated_at": enrichment.data_updated_at(),
        "documentation": REVE_DOCS_URL,
        "license": None,
        "synced_at": dict(sorted(reve.synced_at.items())),
    }


def _site(site: ChargingSite, enrichment: ReveEnrichment | None, version: str) -> dict[str, object]:
    return {
        "address": site.address,
        "evses": [_evse(evse, enrichment, version) for evse in site.evses],
        "facilities": list(site.facilities),
        "id": site.site_id,
        "location": {
            "latitude": float(site.coordinates.latitude),
            "longitude": float(site.coordinates.longitude),
        },
        "municipality": site.municipality,
        "name": site.name,
        "opening_hours": {
            "kind": site.opening_hours.kind.value,
            "periods": [
                {"begin": period.begin, "end": period.end, "weekday": period.weekday}
                for period in site.opening_hours.periods
            ],
        },
        "operator": {"code": site.operator.code, "name": site.operator.name},
        "parking_type": site.parking_type,
        "postal_code": site.postal_code,
    }


def _evse(evse: Evse, enrichment: ReveEnrichment | None, version: str) -> dict[str, object]:
    payload: dict[str, object] = {
        "accessible": evse.accessible,
        "capabilities": list(evse.capabilities),
        "connectors": [_connector(connector, version) for connector in evse.connectors],
        "id": evse.evse_id,
        "registry_code": evse.registry_code,
        "registry_status": evse.registry_status,
        "updated_at_local": evse.updated_at_local.isoformat(timespec="seconds"),
    }
    if enrichment is not None:
        key = evse_match_key(evse.evse_id)
        status = enrichment.statuses.get(key)
        payload["reve"] = {
            # null: REVE no comunica estado para este EVSE o el cruce es ambiguo.
            "operational": (
                {"updated_at": _iso(status.updated_at), "value": status.operational}
                if status
                else None
            ),
            "tariff_status": enrichment.status_for(key).value,
            "tariffs": [
                _attachment(item, enrichment.as_of)
                for item in sorted(
                    enrichment.tariffs.get(key, []),
                    key=lambda item: item.record.connector_sgv_id,
                )
            ],
        }
    return payload


def _connector(connector: Connector, version: str) -> dict[str, object]:
    payload: dict[str, object] = {
        "format": connector.format.value,
        "id": connector.connector_id,
        "max_amperage_a": _decimal(
            connector.max_amperage_a, exact=version != LEGACY_SCHEMA_VERSION
        ),
        "max_power_kw": _decimal(connector.max_power_kw, exact=version != LEGACY_SCHEMA_VERSION),
        "max_voltage_v": connector.max_voltage_v,
        "power_inconsistent": connector.power_inconsistent,
        "power_type": connector.power_type.value,
        "standard": connector.standard,
    }
    if version != LEGACY_SCHEMA_VERSION:
        payload["power_consistency"] = connector.power_consistency.value
    return payload


def _attachment(item: TariffAttachment, as_of: datetime) -> dict[str, object]:
    descriptor = item.connector
    return {
        "connector": (
            {
                "format": descriptor.format.value,
                "max_power_kw": _decimal(descriptor.max_power_kw),
                "power_type": descriptor.power_type.value,
                "standard": descriptor.standard,
            }
            if descriptor
            else None
        ),
        "reve_connector_id": item.record.connector_sgv_id,
        "ripree_connector_id": item.ripree_connector_id,
        "tariffs": [_tariff(tariff, as_of) for tariff in item.record.tariffs],
        "updated_at": _iso(item.record.updated_at),
    }


def _tariff(tariff: Tariff, as_of: datetime) -> dict[str, object]:
    return {
        "alt_texts": [{"language": t.language, "text": t.text} for t in tariff.alt_texts],
        "alt_url": tariff.alt_url,
        "currency": tariff.currency,
        "elements": [
            {
                "price_components": [
                    _component(component) for component in element.price_components
                ],
                "restrictions": _restrictions(element.restrictions),
            }
            for element in tariff.elements
        ],
        "end_at": _iso(tariff.end_at) if tariff.end_at else None,
        "id": tariff.tariff_id,
        "max_price": _price(tariff.max_price),
        "min_price": _price(tariff.min_price),
        "start_at": _iso(tariff.start_at) if tariff.start_at else None,
        "type": tariff.tariff_type.value if tariff.tariff_type else None,
        "updated_at": _iso(tariff.updated_at),
        # Validez en el momento de publicar (`sources.reve.as_of`); el lector debe volver a
        # evaluarla con start_at y end_at, porque una tarifa futura pasará a vigente.
        "validity": "future" if tariff.start_at and tariff.start_at > as_of else "current",
    }


def _price(price: Price | None) -> dict[str, object] | None:
    if price is None:
        return None
    return {"excl_vat": _decimal(price.excl_vat), "incl_vat": _decimal(price.incl_vat)}


def _component(component: PriceComponent) -> dict[str, object]:
    return {
        "price_excluding_vat": _decimal(component.price),
        "step_size": component.step_size,
        "type": component.type.value,
        "vat_percent": _decimal(component.vat_percent),
    }


def _restrictions(restrictions: TariffRestrictions | None) -> dict[str, object] | None:
    if restrictions is None:
        return None
    values: dict[str, object] = {}
    for key in sorted(TariffRestrictions.model_fields):
        value = getattr(restrictions, key)
        if value is None or value == ():
            continue
        if isinstance(value, Decimal):
            values[key] = _decimal(value)
        elif isinstance(value, tuple):
            values[key] = [item.value for item in value]
        elif isinstance(value, StrEnum):
            values[key] = value.value
        else:
            values[key] = value
    return values


def _unique_connector(
    connectors: Iterable[Connector], descriptor: ReveConnector | None
) -> str | None:
    if descriptor is None:
        return None
    matches = [
        connector.connector_id
        for connector in connectors
        if (connector.standard, connector.format.value, connector.power_type.value)
        == _signature(descriptor)
    ]
    return matches[0] if len(matches) == 1 else None


def _decimal(value: Decimal | None, *, exact: bool = False) -> str | None:
    if value is None:
        return None
    # Sin exponente ni «-0»: el contrato exige `^\d+(\.\d+)?$`.
    if value == 0:
        return "0"
    if not exact:
        return format(value.normalize(), "f")
    # normalize() aplica el contexto Decimal. En 1.2.0 solo quitamos ceros
    # fraccionarios: el texto debe conservar el valor usado para calcular el estado.
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def _signature(connector: ReveConnector) -> tuple[str, str, str]:
    return (connector.standard, connector.format.value, connector.power_type.value)


def _iso(value: datetime) -> str:
    return iso_utc(value)


def _validate(staging: Path, version: str) -> None:
    try:
        manifest = json.loads((staging / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise PublicationError("El manifest.json provisional de recarga no es válido") from error
    if manifest.get("schema_version") != version:
        raise PublicationError("Versión incorrecta en el manifiesto de recarga")
    generation = manifest.get("generation")
    if not isinstance(generation, str) or not re.fullmatch(r"[a-f0-9]{20}", generation):
        raise PublicationError("Generación incorrecta en el manifiesto de recarga")

    # Provincia de cada emplazamiento según el archivo que contiene su detalle.
    site_provinces: dict[str, str] = {}
    evse_ids: set[str] = set()
    sites = evses = 0
    for province in manifest.get("provinces", []):
        relative = Path(province["file"])
        if relative.is_absolute() or ".." in relative.parts:
            raise PublicationError("El manifiesto de recarga contiene una ruta insegura")
        content = (staging / relative).read_bytes()
        if hashlib.sha256(content).hexdigest() != province["sha256"]:
            raise PublicationError(f"No coincide el hash de {relative}")
        payload = json.loads(content)
        if payload.get("schema_version") != version:
            raise PublicationError(f"Versión incorrecta en {relative}")
        if payload.get("generation") != generation:
            raise PublicationError(f"{relative} no pertenece a la misma generación")
        if (payload.get("province") or {}).get("id") != province["id"]:
            raise PublicationError(f"{relative} no corresponde a la provincia {province['id']}")
        province_sites = payload.get("sites")
        if not isinstance(province_sites, list) or len(province_sites) != province["site_count"]:
            raise PublicationError(f"Recuento de emplazamientos incorrecto en {relative}")
        for site in province_sites:
            if site["id"] in site_provinces:
                raise PublicationError(f"Emplazamiento duplicado: {site['id']}")
            site_provinces[site["id"]] = province["id"]
            for evse in site["evses"]:
                key = evse_match_key(evse["id"])
                if key in evse_ids:
                    raise PublicationError(f"EVSE duplicado: {evse['id']}")
                evse_ids.add(key)
                if version != LEGACY_SCHEMA_VERSION:
                    _validate_consistency(evse)
        sites += len(province_sites)
        evses += sum(len(site["evses"]) for site in province_sites)
    if sites != manifest.get("site_count") or evses != manifest.get("evse_count"):
        raise PublicationError("Los totales del manifiesto de recarga no coinciden")
    _validate_index(staging, manifest, site_provinces, version)


def _validate_consistency(evse: Mapping[str, Any]) -> None:
    """Recalcula el estado sobre los textos publicados, como harán los lectores.

    Así se comprueba también la serialización: un decimal que cambiase al
    escribirse produciría otro estado y bloquearía la publicación."""

    for connector in evse["connectors"]:
        amperage = connector["max_amperage_a"]
        expected = power_consistency_of(
            connector["power_type"],
            Decimal(connector["max_power_kw"]),
            connector["max_voltage_v"],
            None if amperage is None else Decimal(amperage),
        )
        if connector.get("power_consistency") != expected.value or connector.get(
            "power_inconsistent"
        ) is not (expected is PowerConsistency.INCONSISTENT):
            raise PublicationError(f"Coherencia de potencia incorrecta en el EVSE {evse['id']}")


def _validate_index(
    staging: Path,
    manifest: Mapping[str, object],
    site_provinces: Mapping[str, str],
    version: str,
) -> None:
    """El índice describe exactamente los emplazamientos publicados, con la misma
    huella, y sitúa cada uno en la provincia cuyo archivo tiene su detalle."""

    reference = manifest.get("index")
    if not isinstance(reference, Mapping) or reference.get("file") != INDEX_FILE:
        raise PublicationError("El manifiesto de recarga no declara su índice")
    content = (staging / INDEX_FILE).read_bytes()
    if hashlib.sha256(content).hexdigest() != reference.get("sha256"):
        raise PublicationError("No coincide el hash del índice de recarga")
    index = json.loads(content)
    if index.get("schema_version") != version:
        raise PublicationError("Versión incorrecta en el índice de recarga")
    if index.get("generation") != manifest.get("generation"):
        raise PublicationError("El índice de recarga no pertenece a la misma generación")
    rows = index.get("sites")
    if not isinstance(rows, list) or len(rows) != manifest.get("site_count"):
        raise PublicationError("Recuento de emplazamientos incorrecto en el índice")
    # Igualdad de diccionarios con el mismo número de filas: mismos emplazamientos,
    # sin duplicados y cada uno en su provincia.
    if {row[0]: row[1] for row in rows} != dict(site_provinces):
        raise PublicationError("El índice y los archivos provinciales no coinciden")
    declared = [
        (entry["id"], entry["file"], entry["site_count"]) for entry in manifest.get("provinces", [])
    ]
    listed = [
        (entry.get("id"), entry.get("file"), entry.get("site_count"))
        for entry in index.get("provinces") or []
    ]
    if listed != declared:
        raise PublicationError("El índice y el manifiesto no declaran las mismas provincias")
    dictionaries = {
        name: len(index.get(name) or [])
        for name in ("operators", "municipalities", "standards", "power_types")
    }
    for row in rows:
        if not (
            0 <= row[5] < dictionaries["operators"]
            and 0 <= row[6] < dictionaries["municipalities"]
            and all(
                0 <= group[0] < dictionaries["standards"]
                and 0 <= group[1] < dictionaries["power_types"]
                for group in row[9]
            )
        ):
            raise PublicationError(f"Referencia fuera de rango en el índice: {row[0]}")
        if not all(_valid_group(group, version) for group in row[9]):
            raise PublicationError(f"Grupo de conectores incorrecto en el índice: {row[0]}")


def _valid_group(group: Sequence[object], version: str) -> bool:
    """1.1.0: cinco elementos. 1.2.0: seis, con el booleano y el estado coherentes."""

    if version == LEGACY_SCHEMA_VERSION:
        return len(group) == 5
    if len(group) != 6 or group[5] not in tuple(PowerConsistency):
        return False
    return group[4] == int(group[5] == PowerConsistency.INCONSISTENT)
