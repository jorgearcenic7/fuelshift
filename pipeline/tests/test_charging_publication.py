"""Publicación de recarga/: contrato, determinismo, transacción y cruce con REVE."""

import hashlib
import json
import os
import shutil
from dataclasses import replace as dataclass_replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal, Inexact, Rounded, localcontext
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from fuelshift_data.charging import publication
from fuelshift_data.charging.cli import main, reve_snapshot
from fuelshift_data.charging.models import (
    POWER_CONSISTENCY_MARGIN,
    Connector,
    ConnectorFormat,
    PowerConsistency,
    PowerType,
    Price,
    TariffType,
    power_consistency_of,
)
from fuelshift_data.charging.publication import (
    ReveSnapshot,
    RipreeProvenance,
    TariffStatus,
    build_reve_enrichment,
    publish_charging_dataset,
    read_previous_site_count,
)
from fuelshift_data.charging.reve import ReveResource
from fuelshift_data.charging.reve_records import parse_records
from fuelshift_data.charging.reve_sync import ResourceState, save_resource_state
from fuelshift_data.charging.ripree import (
    RipreeQualityThresholds,
    assess_quality,
    normalize_export,
    parse_export,
)
from fuelshift_data.exceptions import PublicationError

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"
RETRIEVED_AT = datetime(2026, 11, 30, 20, 31, 37, tzinfo=UTC)
AS_OF = datetime(2026, 11, 30, 21, tzinfo=UTC)
PROVENANCE = RipreeProvenance(
    retrieved_at=RETRIEVED_AT,
    source_url="https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/GenerarExcel",
    file_name="InstalacionesPublicas_20261130_213137.csv",
)
SYNCED_AT = {
    "connectors/tariffs": "2026-11-30T19:00:00Z",
    "evses/operational_status": "2026-11-30T19:00:00Z",
    "locations": "2026-11-30T18:00:00Z",
}


def validator(name: str) -> Draft202012Validator:
    schema = json.loads((CONTRACTS / "schemas" / f"{name}.schema.json").read_text("utf-8"))
    return Draft202012Validator(schema, format_checker=FormatChecker())


# Sufijo de los esquemas de cada versión del contrato (contracts/README.md).
SCHEMA_SUFFIX = {"1.1.0": "", "1.2.0": ".v1.2"}


def contract_errors(directory: Path, version: str = "1.1.0") -> list[str]:
    suffix = SCHEMA_SUFFIX[version]
    manifest = json.loads((directory / "manifest.json").read_text("utf-8"))
    messages = [
        error.message for error in validator(f"charging-manifest{suffix}").iter_errors(manifest)
    ]
    index = json.loads((directory / "index.json").read_text("utf-8"))
    messages += [
        f"index.json: {'/'.join(map(str, error.absolute_path))}: {error.message}"
        for error in validator(f"charging-index{suffix}").iter_errors(index)
    ]
    for province in manifest["provinces"]:
        document = json.loads((directory / province["file"]).read_text("utf-8"))
        messages += [
            f"{province['file']}: {'/'.join(map(str, error.absolute_path))}: {error.message}"
            for error in validator(f"charging-province{suffix}").iter_errors(document)
        ]
    return messages


def read(directory: Path, name: str) -> dict:
    return json.loads((directory / name).read_text("utf-8"))


@pytest.fixture
def catalogue(ripree_csv, ripree_row):
    rows = [
        ripree_row(),
        ripree_row(
            connector="2",
            standard="IEC_62196_T2",
            power_type="AC_3_PHASE",
            format="Socket",
            power="22,00 kW",
            voltage="400 V",
            amperage="32,00 A",
        ),
        # EVSE con dos conectores idénticos: una tarifa REVE no puede asignarse a uno solo.
        ripree_row(
            evse="ES*FSX*E0002",
            registry="COD20260000000001PR00000002",
            standard="IEC_62196_T2",
            power_type="AC_3_PHASE",
            format="Socket",
            power="22,00 kW",
        ),
        ripree_row(
            evse="ES*FSX*E0002",
            registry="COD20260000000001PR00000002",
            connector="2",
            standard="IEC_62196_T2",
            power_type="AC_3_PHASE",
            format="Socket",
            power="22,00 kW",
        ),
        ripree_row(
            site="2026000002",
            evse="ES*FSX*E0100",
            registry="COD20260000000002PR00000001",
            province="Ávila",
            postal_code='="5001"',
            latitude='="40.6565000"',
            longitude='="-4.6818000"',
            name="Segundo emplazamiento sintético",
            hours_kind=" Horario habitual",
            hours="Lunes (08:00 - 20:00) Martes (08:00 - 20:00)",
            services="SUPERMERCADO, APARCAMIENTO",
            power="7,40 kW",
            standard="IEC_62196_T2",
            power_type="AC_1_PHASE",
            format="Socket",
            voltage="230 V",
            amperage="32,00 A",
        ),
    ]
    result = normalize_export(parse_export(ripree_csv(rows)))
    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    return result, quality


@pytest.fixture
def snapshot(reve_fixture) -> ReveSnapshot:
    connectors, _ = parse_records(ReveResource.LOCATIONS, reve_fixture("locations"))
    tariffs, _ = parse_records(ReveResource.CONNECTOR_TARIFFS, reve_fixture("connector_tariffs"))
    statuses, _ = parse_records(ReveResource.OPERATIONAL_STATUS, reve_fixture("operational_status"))
    return ReveSnapshot(
        as_of=AS_OF,
        connectors=list(connectors.values()),
        tariffs=list(tariffs.values()),
        statuses=list(statuses.values()),
        synced_at=SYNCED_AT,
    )


def replace(snapshot: ReveSnapshot, **changes) -> ReveSnapshot:
    values = {
        "as_of": snapshot.as_of,
        "connectors": snapshot.connectors,
        "tariffs": snapshot.tariffs,
        "statuses": snapshot.statuses,
        "synced_at": snapshot.synced_at,
    }
    return ReveSnapshot(**{**values, **changes})


def tariff_of(snapshot: ReveSnapshot, connector: str):
    [record] = [t for t in snapshot.tariffs if t.connector_sgv_id == connector]
    return record


# --- Catálogo --------------------------------------------------------------------------------


def test_published_catalogue_follows_the_contract(catalogue, tmp_path) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"

    summary = publish_charging_dataset(result.sites, quality, PROVENANCE, destination)

    assert contract_errors(destination) == []
    manifest = read(destination, "manifest.json")
    assert manifest["sources"]["reve"] is None
    assert (manifest["site_count"], manifest["evse_count"], manifest["connector_count"]) == (
        2,
        3,
        5,
    )
    assert [p["id"] for p in manifest["provinces"]] == ["05", "28"]
    assert summary.province_file_count == 2 and not summary.reve_included
    site = read(destination, "provinces/05.json")["sites"][0]
    assert site["postal_code"] == "05001"
    assert site["facilities"] == ["APARCAMIENTO", "SUPERMERCADO"]
    assert "reve" not in site["evses"][0]
    assert read_previous_site_count(destination) == 2


def test_producer_keeps_publishing_contract_1_1_0(catalogue, tmp_path) -> None:
    """PR 1 del planificador: los lectores admiten 1.2.0, el productor no cambia."""
    result, quality = catalogue
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)

    assert publication.SCHEMA_VERSION == "1.1.0"
    manifest = read(destination, "manifest.json")
    documents = [manifest, read(destination, "index.json")] + [
        read(destination, p["file"]) for p in manifest["provinces"]
    ]
    assert {document["schema_version"] for document in documents} == {"1.1.0"}
    assert all(len(group) == 5 for row in documents[1]["sites"] for group in row[9])
    connectors = [
        connector
        for province in documents[2:]
        for site in province["sites"]
        for evse in site["evses"]
        for connector in evse["connectors"]
    ]
    assert connectors and all("power_consistency" not in c for c in connectors)


def test_index_describes_every_site_with_the_same_generation(catalogue, tmp_path) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)

    manifest = read(destination, "manifest.json")
    index = read(destination, "index.json")
    provinces = [read(destination, p["file"]) for p in manifest["provinces"]]
    generations = {manifest["generation"], index["generation"]} | {
        p["generation"] for p in provinces
    }
    assert len(generations) == 1
    assert (
        manifest["index"]["sha256"]
        == hashlib.sha256((destination / "index.json").read_bytes()).hexdigest()
    )
    assert [row[0] for row in index["sites"]] == ["2026000002", "2026000001"]
    assert [p["id"] for p in index["provinces"]] == ["05", "28"]

    [avila] = [row for row in index["sites"] if row[1] == "05"]
    assert avila[2:4] == [40.6565, -4.6818]
    assert index["operators"][avila[5]]
    assert index["municipalities"][avila[6]]
    assert avila[8] == 1
    # Un grupo por estándar, corriente y potencia; la potencia, en número.
    [group] = avila[9]
    assert index["standards"][group[0]] == "IEC_62196_T2"
    assert index["power_types"][group[1]] == "AC_1_PHASE"
    assert group[2:] == [7.4, 1, 0]

    [madrid] = [row for row in index["sites"] if row[1] == "28"]
    groups = {(index["standards"][g[0]], index["power_types"][g[1]], g[2]): g[3] for g in madrid[9]}
    # Los tres conectores Tipo 2 de 22 kW de dos EVSE se agrupan en uno, con su recuento.
    assert groups[("IEC_62196_T2", "AC_3_PHASE", 22)] == 3
    assert sum(groups.values()) == 4


@pytest.mark.parametrize(
    ("power_type", "power", "voltage", "amperage", "expected"),
    [
        # 1000 kW declarados con 1000 V y 200 A (200 kW): caso real de RIPREE.
        ("DC", "1000", 1000, "200", True),
        # 150 kW con 920 V y 200 A (184 kW): coherente.
        ("DC", "150", 920, "200", False),
        # Dentro del margen del 10 %: 200 kW con 920 V y 200 A.
        ("DC", "200", 920, "200", False),
        # Sin intensidad no se puede comprobar.
        ("DC", "1000", 1000, None, False),
        # En AC no se comprueba: fase y línea se mezclan en la fuente.
        ("AC_3_PHASE", "22", 230, "32", False),
    ],
)
def test_power_inconsistency_rule(power_type, power, voltage, amperage, expected) -> None:
    connector = Connector(
        connector_id="1",
        standard="IEC_62196_T2_COMBO",
        format=ConnectorFormat.CABLE,
        power_type=PowerType(power_type),
        max_power_kw=Decimal(power),
        max_voltage_v=voltage,
        max_amperage_a=None if amperage is None else Decimal(amperage),
    )
    assert connector.power_inconsistent is expected


def test_inconsistent_power_is_flagged_in_index_and_detail(
    ripree_csv, ripree_row, tmp_path
) -> None:
    rows = [
        ripree_row(),
        ripree_row(connector="2", power="1000,00 kW", voltage="1000 V", amperage="200,00 A"),
    ]
    result = normalize_export(parse_export(ripree_csv(rows)))
    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)

    assert contract_errors(destination) == []
    [connectors] = [
        evse["connectors"] for evse in read(destination, "provinces/28.json")["sites"][0]["evses"]
    ]
    flags = {c["max_power_kw"]: c["power_inconsistent"] for c in connectors}
    # El valor oficial se publica sin corregir; solo se marca.
    assert flags == {"150": False, "1000": True}
    [row] = read(destination, "index.json")["sites"]
    assert sorted((group[2], group[4]) for group in row[9]) == [(150, 0), (1000, 1)]


def test_generation_changes_with_the_content(catalogue, tmp_path) -> None:
    result, quality = catalogue
    publish_charging_dataset(result.sites, quality, PROVENANCE, tmp_path / "a")
    renamed = [result.sites[0].model_copy(update={"name": "Otro nombre"}), *result.sites[1:]]
    publish_charging_dataset(renamed, quality, PROVENANCE, tmp_path / "b")

    assert (
        read(tmp_path / "a", "index.json")["generation"]
        != read(tmp_path / "b", "index.json")["generation"]
    )


@pytest.mark.parametrize("target", ["index.json", "provinces/05.json"])
def test_mixed_generations_are_rejected(catalogue, tmp_path, monkeypatch, target) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"
    original = publication.write_json

    def tampered(path: Path, payload: object) -> bytes:
        if path.as_posix().endswith(target) and isinstance(payload, dict):
            payload = {**payload, "generation": "0" * 20}
        return original(path, payload)

    monkeypatch.setattr(publication, "write_json", tampered)
    with pytest.raises(PublicationError, match="generación"):
        publish_charging_dataset(result.sites, quality, PROVENANCE, destination)
    assert not destination.exists()


def _swap_first_province(payload: dict) -> dict:
    first, *rest = payload["sites"]
    return {**payload, "sites": [[first[0], "99", *first[2:]], *rest]}


@pytest.mark.parametrize(
    "tamper",
    [
        _swap_first_province,
        lambda payload: {**payload, "provinces": payload["provinces"][:1]},
    ],
    ids=["fila-en-otra-provincia", "provincias-distintas-del-manifiesto"],
)
def test_index_must_place_sites_in_their_province_file(
    catalogue, tmp_path, monkeypatch, tamper
) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"
    original = publication.write_json

    def tampered(path: Path, payload: object) -> bytes:
        if path.name == "index.json" and isinstance(payload, dict):
            payload = tamper(payload)
        return original(path, payload)

    monkeypatch.setattr(publication, "write_json", tampered)
    with pytest.raises(PublicationError, match=r"no coinciden|mismas provincias"):
        publish_charging_dataset(result.sites, quality, PROVENANCE, destination)
    assert not destination.exists()


def test_ripree_attribution_declares_cc_by_modifications(catalogue, tmp_path) -> None:
    result, quality = catalogue
    local = RipreeProvenance(RETRIEVED_AT, PROVENANCE.source_url, "mi-copia-privada.csv")

    publish_charging_dataset(result.sites, quality, local, tmp_path / "recarga")

    ripree = read(tmp_path / "recarga", "manifest.json")["sources"]["ripree"]
    assert ripree["license"]["id"] == "CC-BY-4.0"
    assert any("código postal" in item for item in ripree["modifications"])
    assert ripree["applies_to"].endswith("evses[].reve")
    # El nombre de un archivo local no oficial no se publica.
    assert ripree["file_name"] is None


def test_publication_is_byte_for_byte_deterministic(catalogue, snapshot, tmp_path) -> None:
    result, quality = catalogue
    first, second = tmp_path / "a", tmp_path / "b"
    publish_charging_dataset(result.sites, quality, PROVENANCE, first, reve=snapshot)
    publish_charging_dataset(result.sites, quality, PROVENANCE, second, reve=snapshot)

    for path in first.rglob("*.json"):
        assert path.read_bytes() == (second / path.relative_to(first)).read_bytes()


def test_failed_validation_keeps_the_previous_dataset(catalogue, tmp_path, monkeypatch) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)
    before = (destination / "manifest.json").read_bytes()

    def broken(staging: Path, version: str) -> None:
        raise PublicationError("validación simulada")

    monkeypatch.setattr(publication, "_validate", broken)
    with pytest.raises(PublicationError):
        publish_charging_dataset(result.sites, quality, PROVENANCE, destination)

    assert (destination / "manifest.json").read_bytes() == before
    assert [p.name for p in tmp_path.iterdir()] == ["recarga"]


@pytest.mark.parametrize("content", ["{no es json", '{"site_count": 0}', '{"otro": 1}'])
def test_an_unreadable_previous_manifest_blocks_publication(tmp_path, content) -> None:
    (tmp_path / "manifest.json").write_text(content, "utf-8")

    with pytest.raises(PublicationError, match="anterior"):
        read_previous_site_count(tmp_path)


# --- Enriquecimiento REVE --------------------------------------------------------------------


def test_reve_enrichment_follows_the_contract_and_only_joins_unambiguously(
    catalogue, snapshot, tmp_path
) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"

    publish_charging_dataset(result.sites, quality, PROVENANCE, destination, reve=snapshot)

    assert contract_errors(destination) == []
    reve = read(destination, "manifest.json")["sources"]["reve"]
    assert reve["attribution"] == "Red Eléctrica de España (REE), Mapa REVE"
    assert (reve["commercial_use"], reve["license"], reve["applies_to"]) == (
        False,
        None,
        "evses[].reve",
    )
    assert reve["data_updated_at"] == {
        "connectors/tariffs": "2026-11-29T11:05:00Z",
        "evses/operational_status": "2026-11-29T12:00:00Z",
    }
    assert reve["coverage"] == {
        "estados_de_evse_fuera_de_ripree": 1,
        "evse_ambiguos": 0,
        "evse_con_estado_operativo": 1,
        "evse_con_tarifa": 1,
        "evse_ripree": 3,
        "tarifas_sin_descriptor": 1,
    }
    madrid = read(destination, "provinces/28.json")
    first, second = madrid["sites"][0]["evses"]
    assert first["reve"]["operational"] == {"updated_at": "2026-11-29T12:00:00Z", "value": True}
    assert first["reve"]["tariff_status"] == "reported"
    dc, ac = first["reve"]["tariffs"]
    # La tarifa AC no trae evse_id: se resuelve con el conector descrito en /locations.
    assert (dc["ripree_connector_id"], ac["ripree_connector_id"]) == ("1", "2")
    energy, flat = dc["tariffs"][0]["elements"][0]["price_components"]
    assert energy == {
        "price_excluding_vat": "0.45",
        "step_size": 1,
        "type": "ENERGY",
        "vat_percent": "21",
    }
    assert flat["vat_percent"] is None
    assert dc["tariffs"][0]["validity"] == "current"
    assert dc["tariffs"][0]["elements"][1]["restrictions"] == {
        "day_of_week": ["MONDAY", "FRIDAY"],
        "min_duration": 2700,
    }
    assert second["reve"] == {"operational": None, "tariff_status": "unknown", "tariffs": []}


def test_ocpi_tariff_fields_are_published(catalogue, snapshot, tmp_path) -> None:
    result, quality = catalogue
    record = tariff_of(snapshot, "sgv-con-1")
    tariff = record.tariffs[0].model_copy(
        update={
            "tariff_type": TariffType.AD_HOC_PAYMENT,
            "min_price": Price(excl_vat=Decimal("1.00"), incl_vat=Decimal("1.21")),
        }
    )
    changed = replace(snapshot, tariffs=[record.model_copy(update={"tariffs": (tariff,)})])

    publish_charging_dataset(result.sites, quality, PROVENANCE, tmp_path / "r", reve=changed)

    assert contract_errors(tmp_path / "r") == []
    published = read(tmp_path / "r", "provinces/28.json")["sites"][0]["evses"][0]["reve"]
    payload = published["tariffs"][0]["tariffs"][0]
    assert payload["type"] == "AD_HOC_PAYMENT"
    assert payload["min_price"] == {"excl_vat": "1", "incl_vat": "1.21"}
    assert payload["max_price"] is None


def test_tariff_validity_distinguishes_future_current_and_expired(catalogue, snapshot) -> None:
    result, _ = catalogue
    record = tariff_of(snapshot, "sgv-con-1")
    base = record.tariffs[0]
    future = base.model_copy(update={"tariff_id": "futura", "start_at": AS_OF + timedelta(days=1)})
    expired = base.model_copy(update={"tariff_id": "vieja", "end_at": AS_OF - timedelta(days=1)})
    changed = replace(
        snapshot,
        tariffs=[record.model_copy(update={"tariffs": (base, future, expired)})],
        statuses=[],
    )

    enrichment = build_reve_enrichment(result.sites, changed)

    [attachment] = enrichment.tariffs["ESFSXE0001"]
    assert [t.tariff_id for t in attachment.record.tariffs] == ["tarifa-sintetica-dc", "futura"]
    assert enrichment.coverage["tarifas_caducadas"] == 1
    assert publication._tariff(future, AS_OF)["validity"] == "future"


def test_unknown_none_reported_and_expired_are_distinct(catalogue, snapshot) -> None:
    result, _ = catalogue
    record = tariff_of(snapshot, "sgv-con-1")
    expired = record.tariffs[0].model_copy(update={"end_at": AS_OF - timedelta(hours=1)})
    none_reported = tariff_of(snapshot, "sgv-con-2").model_copy(
        update={"connector_sgv_id": "sgv-con-avila", "evse_id": "ES*FSX*E0100", "tariffs": ()}
    )
    [descriptor] = [c for c in snapshot.connectors if c.connector_sgv_id == "sgv-con-2"]
    avila = descriptor.model_copy(
        update={
            "connector_sgv_id": "sgv-con-avila",
            "evse_sgv_id": "sgv-evse-avila",
            "evse_id": "ES*FSX*E0100",
        }
    )
    changed = replace(
        snapshot,
        connectors=[*snapshot.connectors, avila],
        tariffs=[record.model_copy(update={"tariffs": (expired,)}), none_reported],
        statuses=[],
    )

    enrichment = build_reve_enrichment(result.sites, changed)

    assert enrichment.status_for("ESFSXE0001") is TariffStatus.EXPIRED
    assert enrichment.status_for("ESFSXE0100") is TariffStatus.NONE_REPORTED
    assert enrichment.status_for("ESFSXE0002") is TariffStatus.UNKNOWN


def test_identical_connectors_do_not_receive_a_guessed_tariff(catalogue, snapshot) -> None:
    result, _ = catalogue
    [descriptor] = [c for c in snapshot.connectors if c.connector_sgv_id == "sgv-con-2"]
    moved = descriptor.model_copy(update={"evse_id": "es*fsx*e0002", "evse_sgv_id": "sgv-e2"})
    changed = replace(
        snapshot, connectors=[moved], tariffs=[tariff_of(snapshot, "sgv-con-2")], statuses=[]
    )

    enrichment = build_reve_enrichment(result.sites, changed)

    [attachment] = enrichment.tariffs["ESFSXE0002"]
    assert attachment.ripree_connector_id is None
    assert enrichment.coverage["conectores_sin_correspondencia_unica"] == 1


def test_equivalent_reve_connectors_are_not_mapped_to_one_ripree_connector(
    catalogue, snapshot
) -> None:
    result, _ = catalogue
    [dc] = [c for c in snapshot.connectors if c.connector_sgv_id == "sgv-con-1"]
    twin = dc.model_copy(update={"connector_sgv_id": "sgv-con-gemelo"})
    changed = replace(
        snapshot, connectors=[dc, twin], tariffs=[tariff_of(snapshot, "sgv-con-1")], statuses=[]
    )

    [attachment] = build_reve_enrichment(result.sites, changed).tariffs["ESFSXE0001"]

    assert attachment.ripree_connector_id is None


@pytest.mark.parametrize("source", ["connectors", "statuses"])
def test_tariffs_and_status_of_ambiguous_reve_evses_are_not_published(
    catalogue, snapshot, tmp_path, source
) -> None:
    result, quality = catalogue
    if source == "connectors":
        [dc] = [c for c in snapshot.connectors if c.connector_sgv_id == "sgv-con-1"]
        other = dc.model_copy(update={"connector_sgv_id": "sgv-con-x", "evse_sgv_id": "sgv-otro"})
        changed = replace(snapshot, connectors=[*snapshot.connectors, other])
    else:
        [status] = [s for s in snapshot.statuses if s.evse_id == "ES*FSX*E0001"]
        twin = status.model_copy(update={"evse_sgv_id": "sgv-otro"})
        changed = replace(snapshot, statuses=[*snapshot.statuses, twin])

    publish_charging_dataset(result.sites, quality, PROVENANCE, tmp_path / "r", reve=changed)

    reve = read(tmp_path / "r", "provinces/28.json")["sites"][0]["evses"][0]["reve"]
    assert reve == {"operational": None, "tariff_status": "ambiguous", "tariffs": []}
    coverage = read(tmp_path / "r", "manifest.json")["sources"]["reve"]["coverage"]
    assert coverage["evse_ambiguos"] == 1
    assert coverage["tarifas_de_evse_ambiguo"] == 2


def test_contradictory_evse_references_are_left_out(catalogue, snapshot) -> None:
    result, _ = catalogue
    contradictory = tariff_of(snapshot, "sgv-con-1").model_copy(update={"evse_id": "ES*FSX*E0002"})
    changed = replace(snapshot, tariffs=[contradictory], statuses=[])

    enrichment = build_reve_enrichment(result.sites, changed)

    assert enrichment.tariffs == {}
    assert enrichment.coverage["tarifas_con_evse_contradictorio"] == 1


def test_reve_internal_evse_id_is_resolved_before_publication(
    catalogue, snapshot, tmp_path
) -> None:
    result, quality = catalogue
    record = tariff_of(snapshot, "sgv-con-1")
    internal = record.model_copy(update={"evse_id": "sgv-evse-1"})
    changed = replace(snapshot, tariffs=[internal], statuses=[])

    publish_charging_dataset(
        result.sites, quality, PROVENANCE, tmp_path / "r", reve=changed, schema_version="1.2.0"
    )

    assert contract_errors(tmp_path / "r", "1.2.0") == []
    source = read(tmp_path / "r", "manifest.json")["sources"]["reve"]
    assert source["coverage"]["evse_con_tarifa"] == 1
    assert source["data_updated_at"]["connectors/tariffs"] == "2026-11-29T11:00:00Z"
    first = read(tmp_path / "r", "provinces/28.json")["sites"][0]["evses"][0]
    assert first["reve"]["tariff_status"] == "reported"
    assert first["reve"]["tariffs"][0]["ripree_connector_id"] == "1"


@pytest.mark.parametrize("evse_id", ["sgv-evse-otro", "ES*FSX*E0001", None])
def test_tariff_without_location_descriptor_is_not_assigned(catalogue, snapshot, evse_id) -> None:
    result, _ = catalogue
    record = tariff_of(snapshot, "sgv-con-1").model_copy(update={"evse_id": evse_id})
    changed = replace(snapshot, connectors=[], tariffs=[record], statuses=[])

    enrichment = build_reve_enrichment(result.sites, changed)

    assert enrichment.tariffs == {}
    assert enrichment.coverage["tarifas_sin_descriptor"] == 1


def test_internal_evse_id_cannot_identify_two_public_evses(catalogue, snapshot) -> None:
    result, _ = catalogue
    [descriptor] = [c for c in snapshot.connectors if c.connector_sgv_id == "sgv-con-1"]
    other = descriptor.model_copy(
        update={"connector_sgv_id": "sgv-con-otro", "evse_id": "ES*FSX*E0002"}
    )
    record = tariff_of(snapshot, "sgv-con-1").model_copy(update={"evse_id": "sgv-evse-1"})
    changed = replace(
        snapshot, connectors=[*snapshot.connectors, other], tariffs=[record], statuses=[]
    )

    enrichment = build_reve_enrichment(result.sites, changed)

    assert enrichment.tariffs == {}
    assert enrichment.coverage["evse_ambiguos"] == 2
    assert enrichment.coverage["tarifas_de_evse_ambiguo"] == 1


def test_restriction_decimals_are_published_without_exponents(
    catalogue, snapshot, tmp_path
) -> None:
    result, quality = catalogue
    record = tariff_of(snapshot, "sgv-con-1")
    tariff = record.tariffs[0]
    element = tariff.elements[1].model_copy(
        update={
            "restrictions": tariff.elements[1].restrictions.model_copy(
                update={"min_kwh": Decimal("1E-7"), "max_kwh": Decimal("-0")}
            )
        }
    )
    changed_tariff = tariff.model_copy(update={"elements": (tariff.elements[0], element)})
    changed = replace(snapshot, tariffs=[record.model_copy(update={"tariffs": (changed_tariff,)})])

    publish_charging_dataset(result.sites, quality, PROVENANCE, tmp_path / "r", reve=changed)

    assert contract_errors(tmp_path / "r") == []
    evse = read(tmp_path / "r", "provinces/28.json")["sites"][0]["evses"][0]
    restrictions = evse["reve"]["tariffs"][0]["tariffs"][0]["elements"][1]["restrictions"]
    assert (restrictions["min_kwh"], restrictions["max_kwh"]) == ("0.0000001", "0")


# --- CLI -------------------------------------------------------------------------------------


def test_cli_publishes_from_a_saved_export(ripree_csv, ripree_row, tmp_path, capsys) -> None:
    source = tmp_path / "InstalacionesPublicas_20261130_213137.csv"
    source.write_bytes(ripree_csv([ripree_row()]))
    output = tmp_path / "recarga"

    code = main(
        ["publicar", "--source-file", str(source), "--output", str(output), "--minimum-sites", "1"]
    )

    assert code == 0
    assert json.loads(capsys.readouterr().out)["site_count"] == 1
    assert contract_errors(output) == []
    assert read(output, "manifest.json")["sources"]["ripree"]["file_name"] == source.name


def test_cli_refuses_reve_without_explicit_enablement(tmp_path, monkeypatch, caplog) -> None:
    monkeypatch.delenv("FUELSHIFT_REVE_ENABLED", raising=False)
    monkeypatch.setenv("REVE_API_KEY", "clave-sintetica-no-usar")

    assert main(["sincronizar-reve", "--state", str(tmp_path / "estado")]) == 1
    assert "desactivado" in caplog.text
    assert "clave-sintetica-no-usar" not in caplog.text
    assert not (tmp_path / "estado").exists()


def test_cli_requires_enablement_to_publish_reve_data(
    ripree_csv, ripree_row, tmp_path, monkeypatch, caplog
) -> None:
    monkeypatch.delenv("FUELSHIFT_REVE_ENABLED", raising=False)
    source = tmp_path / "export.csv"
    source.write_bytes(ripree_csv([ripree_row()]))
    args = ["publicar", "--source-file", str(source), "--output", str(tmp_path / "recarga")]

    code = main([*args, "--minimum-sites", "1", "--reve-state", str(tmp_path / "estado")])

    assert code == 1
    assert "No se publican datos de REVE" in caplog.text
    assert not (tmp_path / "recarga").exists()


def test_cli_does_not_publish_reve_without_a_completed_sync(
    ripree_csv, ripree_row, tmp_path, monkeypatch
) -> None:
    monkeypatch.setenv("FUELSHIFT_REVE_ENABLED", "true")
    source = tmp_path / "export.csv"
    source.write_bytes(ripree_csv([ripree_row()]))

    code = main(
        [
            "publicar",
            "--source-file",
            str(source),
            "--output",
            str(tmp_path / "recarga"),
            "--minimum-sites",
            "1",
            "--reve-state",
            str(tmp_path / "estado-vacio"),
        ]
    )

    assert code == 1
    assert not (tmp_path / "recarga").exists()


def test_cli_can_publish_only_ripree_while_reve_is_pending(
    ripree_csv, ripree_row, tmp_path, monkeypatch, caplog
) -> None:
    monkeypatch.setenv("FUELSHIFT_REVE_ENABLED", "true")
    source = tmp_path / "export.csv"
    source.write_bytes(ripree_csv([ripree_row()]))
    output = tmp_path / "recarga"
    args = [
        "publicar",
        "--source-file",
        str(source),
        "--output",
        str(output),
        "--minimum-sites",
        "1",
        "--reve-state",
        str(tmp_path / "estado-vacio"),
        "--allow-missing-reve",
    ]

    assert main(args) == 0
    assert main(args) == 0
    assert read(output, "manifest.json")["sources"]["reve"] is None
    assert contract_errors(output) == []
    assert "se publica solo RIPREE" in caplog.text


def test_cli_preserves_previous_reve_when_sync_is_not_ready(
    catalogue, snapshot, tmp_path, monkeypatch
) -> None:
    monkeypatch.setenv("FUELSHIFT_REVE_ENABLED", "true")
    result, quality = catalogue
    output = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, output, reve=snapshot)
    previous = {path: path.read_bytes() for path in output.rglob("*.json")}

    code = main(
        [
            "publicar",
            "--output",
            str(output),
            "--reve-state",
            str(tmp_path / "estado-vacio"),
            "--allow-missing-reve",
        ]
    )

    assert code == 1
    assert {path: path.read_bytes() for path in output.rglob("*.json")} == previous


def completed_state(synced_at: str) -> ResourceState:
    return ResourceState(last_full_sync_started_at=synced_at, last_sync_started_at=synced_at)


def test_stale_reve_resources_are_left_out(tmp_path) -> None:
    for resource in ReveResource:
        save_resource_state(tmp_path, resource, completed_state("2026-01-01T00:00:00Z"))

    with pytest.raises(PublicationError, match="recientes"):
        reve_snapshot(tmp_path, timedelta(hours=48), {"FUELSHIFT_REVE_ENABLED": "true"})


def test_tariffs_need_a_recent_locations_sync(tmp_path) -> None:
    recent = datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    save_resource_state(tmp_path, ReveResource.CONNECTOR_TARIFFS, completed_state(recent))
    save_resource_state(tmp_path, ReveResource.OPERATIONAL_STATUS, completed_state(recent))

    snapshot = reve_snapshot(tmp_path, timedelta(hours=48), {"FUELSHIFT_REVE_ENABLED": "true"})

    assert snapshot.synced_at["connectors/tariffs"] is None
    assert snapshot.synced_at["evses/operational_status"] == recent


def test_cli_unblocks_a_resource_without_the_key(tmp_path, monkeypatch, capsys) -> None:
    monkeypatch.delenv("REVE_API_KEY", raising=False)
    state = ResourceState.model_validate(
        {"blocked": {"reason": "revisar", "at": "2026-11-30T08:00:00Z"}}
    )
    save_resource_state(tmp_path, ReveResource.LOCATIONS, state)

    code = main(["desbloquear-reve", "--state", str(tmp_path), "--resource", "locations"])

    assert code == 0
    assert json.loads(capsys.readouterr().out) == {"locations": True}


# --- Contrato 1.2.0: coherencia de potencia de tres valores (ADR 0011, D3; PR 3) -------------

REFERENCES = Path(__file__).parent / "fixtures" / "recarga-productor"

# Los casos de 220 kW se distinguen por el estado en el índice numérico.
# El tercero iguala exactamente 1,1·400·A/1000; el primero supera el umbral de 220 kW.
PRECISE_CONNECTORS = [
    ("220.00000000000000000000000001", 1000, "200", "inconsistent"),
    (
        "150.12345678901234567890123456789",
        1000,
        "200.00000000000000000000000000001",
        "consistent",
    ),
    (
        "55.220000000000000000000000011",
        400,
        "125.500000000000000000000000025",
        "consistent",
    ),
    ("220.000000000000000000000000000", 1000, "200", "consistent"),
]


@pytest.fixture
def precise_catalogue(ripree_csv, ripree_row):
    # Esta fixture aísla la serialización de modelos validados. El recorrido
    # desde el CSV se comprueba aparte, sin sustituir sus modelos normalizados.
    result = normalize_export(parse_export(ripree_csv([ripree_row()])))
    connectors = tuple(
        Connector(
            connector_id=str(i),
            standard="IEC_62196_T2_COMBO",
            format=ConnectorFormat.CABLE,
            power_type=PowerType.DC,
            max_power_kw=Decimal(power),
            max_voltage_v=voltage,
            max_amperage_a=Decimal(amperage),
        )
        for i, (power, voltage, amperage, _) in enumerate(PRECISE_CONNECTORS, start=1)
    )
    site = result.sites[0]
    evse = site.evses[0].model_copy(update={"connectors": connectors})
    result = dataclass_replace(
        result,
        sites=(site.model_copy(update={"evses": (evse,)}),),
        source_row_count=len(connectors),
    )
    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    return result, quality


@pytest.mark.parametrize("precision", [6, 28, 50])
def test_1_2_0_connector_decimals_ignore_context(precision) -> None:
    for power, voltage, amperage, state in PRECISE_CONNECTORS:
        connector = Connector(
            connector_id="1",
            standard="IEC_62196_T2_COMBO",
            format=ConnectorFormat.CABLE,
            power_type=PowerType.DC,
            max_power_kw=Decimal(power),
            max_voltage_v=voltage,
            max_amperage_a=Decimal(amperage),
        )
        with localcontext() as context:
            context.prec = precision
            context.traps[Inexact] = True
            context.traps[Rounded] = True
            payload = publication._connector(connector, "1.2.0")
        assert payload["max_power_kw"] == ("220" if Decimal(power) == 220 else power)
        assert payload["max_amperage_a"] == amperage
        assert payload["power_consistency"] == state


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, None),
        ("0.000", "0"),
        ("-0.000", "0"),
        ("1000", "1000"),
        ("1.2300", "1.23"),
        ("1E-10", "0.0000000001"),
        ("1E+3", "1000"),
    ],
)
def test_exact_decimal_text_has_no_exponent_or_redundant_zeros(value, expected) -> None:
    with localcontext() as context:
        context.prec = 1
        context.traps[Inexact] = True
        context.traps[Rounded] = True
        assert (
            publication._decimal(None if value is None else Decimal(value), exact=True) == expected
        )


def test_1_2_0_preserves_precise_decimals_through_publication(precise_catalogue, tmp_path) -> None:
    result, quality = precise_catalogue
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination, schema_version="1.2.0")
    assert contract_errors(destination, "1.2.0") == []
    for connector, (power, voltage, amperage, state) in zip(
        connectors_of(destination), PRECISE_CONNECTORS, strict=True
    ):
        assert Decimal(connector["max_power_kw"]) == Decimal(power)
        assert Decimal(connector["max_amperage_a"]) == Decimal(amperage)
        assert connector["max_voltage_v"] == voltage
        assert connector["power_consistency"] == state

    reference = REFERENCES / "precision-1.2.0"
    if os.environ.get("FUELSHIFT_ACTUALIZAR_REFERENCIAS") == "1":
        shutil.rmtree(reference, ignore_errors=True)
        shutil.copytree(destination, reference)
    assert {p.relative_to(destination): p.read_bytes() for p in destination.rglob("*.json")} == {
        p.relative_to(reference): p.read_bytes() for p in reference.rglob("*.json")
    }

    # La rama heredada conserva sus textos redondeados, incluso para estas entradas.
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)
    legacy = connectors_of(destination)
    assert [c["max_power_kw"] for c in legacy] == [
        "220",
        "150.1234567890123456789012346",
        "55.22000000000000000000000001",
        "220",
    ]
    assert [c["max_amperage_a"] for c in legacy] == ["200", "200", "125.5", "200"]
    assert all("power_consistency" not in c for c in legacy)


@pytest.mark.parametrize("precision", [1, 6, 28, 50])
def test_csv_exact_decimals_reach_publication_and_js_reference(tmp_path, precision) -> None:
    rows = parse_export((REFERENCES / "precision.csv").read_bytes())
    with localcontext() as context:
        context.prec = precision
        context.traps[Inexact] = True
        context.traps[Rounded] = True
        result = normalize_export(rows, exact_decimals=True)
    assert result.rejections == ()
    connectors = result.sites[0].evses[0].connectors
    for connector, (power, voltage, amperage, state) in zip(
        connectors, PRECISE_CONNECTORS, strict=True
    ):
        assert connector.max_power_kw == Decimal(power)
        assert connector.max_amperage_a == Decimal(amperage)
        assert connector.max_voltage_v == voltage
        assert connector.power_consistency.value == state

    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    destination = tmp_path / "recarga"
    with localcontext() as context:
        context.prec = precision
        context.traps[Inexact] = True
        context.traps[Rounded] = True
        publish_charging_dataset(
            result.sites, quality, PROVENANCE, destination, schema_version="1.2.0"
        )
    assert contract_errors(destination, "1.2.0") == []
    reference = REFERENCES / "precision-1.2.0"
    # Esta misma salida pasa por el validador JavaScript en energy-delivery.test.mjs.
    assert {p.relative_to(destination): p.read_bytes() for p in destination.rglob("*.json")} == {
        p.relative_to(reference): p.read_bytes() for p in reference.rglob("*.json")
    }


def test_csv_legacy_normalization_and_publication_are_unchanged(tmp_path) -> None:
    result = normalize_export(parse_export((REFERENCES / "precision.csv").read_bytes()))
    assert result.sites[0].evses[0].connectors[0].max_power_kw == Decimal("220")
    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination)
    # Capturados con el mismo CSV antes del segundo ciclo, sin cambiar la ingesta.
    assert {
        p.relative_to(destination).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in destination.rglob("*.json")
    } == {
        "index.json": "f45b20c66a2243f54055107048f1638694cfc304381a58a5edb207213bef18d3",
        "manifest.json": "d45056dfa16e2692228eabc0e47dfd5ed8e4098fafbc99fc4b03333ca7ccfeb3",
        "provinces/28.json": "3c8086fc1443758c67ea3022da932864518c682e554808b5e6e4530cdb8d405c",
    }


@pytest.mark.parametrize("version", ["1.1.0", "1.2.0"])
def test_cli_selects_csv_precision_with_contract(version, tmp_path, capsys) -> None:
    destination = tmp_path / "recarga"
    assert (
        main(
            [
                "publicar",
                "--source-file",
                str(REFERENCES / "precision.csv"),
                "--output",
                str(destination),
                "--minimum-sites",
                "1",
                "--schema-version",
                version,
            ]
        )
        == 0
    )
    assert json.loads(capsys.readouterr().out)["schema_version"] == version
    first = connectors_of(destination)[0]
    if version == "1.2.0":
        assert first["max_power_kw"] == PRECISE_CONNECTORS[0][0]
        assert first["power_consistency"] == "inconsistent"
        assert first["power_inconsistent"] is True
    else:
        assert first["max_power_kw"] == "220"
        assert first["power_inconsistent"] is False
        assert "power_consistency" not in first


def connectors_of(directory: Path) -> list[dict]:
    manifest = read(directory, "manifest.json")
    return [
        connector
        for entry in manifest["provinces"]
        for site in read(directory, entry["file"])["sites"]
        for evse in site["evses"]
        for connector in evse["connectors"]
    ]


@pytest.fixture
def reference_catalogue(ripree_csv, ripree_row):
    """Catálogo de las salidas de referencia: los tres estados, el límite exacto del
    margen, decimales con y sin ceros finales y dos conectores con la misma potencia
    y distinto estado, que 1.1.0 agrupa y 1.2.0 separa."""

    second = {"evse": "ES*FSX*E0002", "registry": "COD20260000000001PR00000002"}
    rows = [
        # 150 kW con 920 V y 200 A (184 kW): consistent.
        ripree_row(),
        # 1000 kW con 1000 V y 200 A (200 kW): inconsistent; se publica sin corregir.
        ripree_row(connector="2", power="1000,00 kW", voltage="1000 V", amperage="200,00 A"),
        # DC sin tensión ni intensidad: unverified.
        ripree_row(connector="3", standard="CHADEMO", power="50,00 kW", voltage="", amperage=""),
        # Misma potencia y estándar que el primero, sin datos para comprobarla.
        ripree_row(connector="4", power="150,00 kW", voltage="", amperage=""),
        # Justo en el margen: 220 = 1,1·1000·200/1000. No lo supera.
        ripree_row(**second, power="220,00 kW", voltage="1000 V", amperage="200,00 A"),
        # Una centésima por encima del margen.
        ripree_row(
            **second, connector="2", power="220,01 kW", voltage="1000 V", amperage="200,00 A"
        ),
        # Límite exacto con decimales: 55,22 = 1,1·400·125,5/1000.
        ripree_row(**second, connector="3", power="55,22 kW", voltage="400 V", amperage="125,50 A"),
        ripree_row(
            site="2026000002",
            evse="ES*FSX*E0100",
            registry="COD20260000000002PR00000001",
            province="Ávila",
            postal_code='="5001"',
            latitude='="40.6565000"',
            longitude='="-4.6818000"',
            name="Segundo emplazamiento sintético",
            standard="IEC_62196_T2",
            power_type="AC_1_PHASE",
            format="Socket",
            power="7,40 kW",
            voltage="230 V",
            amperage="32,00 A",
        ),
        ripree_row(
            site="2026000002",
            evse="ES*FSX*E0100",
            registry="COD20260000000002PR00000001",
            connector="2",
            province="Ávila",
            postal_code='="5001"',
            latitude='="40.6565000"',
            longitude='="-4.6818000"',
            name="Segundo emplazamiento sintético",
            standard="IEC_62196_T2",
            power_type="AC_3_PHASE",
            format="Socket",
            power="22,00 kW",
            voltage="400 V",
            amperage="32,00 A",
        ),
    ]
    result = normalize_export(parse_export(ripree_csv(rows)))
    quality = assess_quality(
        result, previous_site_count=None, thresholds=RipreeQualityThresholds(minimum_site_count=1)
    )
    return result, quality


@pytest.mark.parametrize(
    ("power_type", "power", "voltage", "amperage", "expected"),
    [
        ("DC", "150", 920, "200", PowerConsistency.CONSISTENT),
        ("DC", "1000", 1000, "200", PowerConsistency.INCONSISTENT),
        # El margen se compara con «mayor que»: igualarlo es coherente.
        ("DC", "220", 1000, "200", PowerConsistency.CONSISTENT),
        ("DC", "220.0000001", 1000, "200", PowerConsistency.INCONSISTENT),
        ("DC", "55.22", 400, "125.5", PowerConsistency.CONSISTENT),
        ("DC", "1000", 1000, None, PowerConsistency.UNVERIFIED),
        ("DC", "1000", None, "200", PowerConsistency.UNVERIFIED),
        ("AC_3_PHASE", "1000", 230, "32", PowerConsistency.UNVERIFIED),
        ("AC_1_PHASE", "7.4", 230, "32", PowerConsistency.UNVERIFIED),
    ],
)
def test_power_consistency_has_three_states(power_type, power, voltage, amperage, expected):
    connector = Connector(
        connector_id="1",
        standard="IEC_62196_T2_COMBO",
        format=ConnectorFormat.CABLE,
        power_type=PowerType(power_type),
        max_power_kw=Decimal(power),
        max_voltage_v=voltage,
        max_amperage_a=None if amperage is None else Decimal(amperage),
    )
    assert connector.power_consistency is expected
    # El booleano de 1.1.0 equivale al estado inconsistent; sin comprobar es false.
    assert connector.power_inconsistent is (expected is PowerConsistency.INCONSISTENT)


@pytest.mark.parametrize(("voltage", "amperage"), [(0, Decimal("200")), (1000, Decimal("0.00"))])
def test_zero_voltage_or_amperage_is_unverified(voltage, amperage) -> None:
    """Como en los lectores: un cero es un hueco del registro, no una medida."""

    assert power_consistency_of(PowerType.DC, Decimal("150"), voltage, amperage) is (
        PowerConsistency.UNVERIFIED
    )


def test_rule_is_exact_even_where_decimal_rounds() -> None:
    """Con 28 cifras significativas, V·A en Decimal se redondea y la regla anterior
    no veía que la potencia supera el margen; la comparación exacta, como la del
    lector JS (scripts/charging-dataset.mjs), sí."""

    power, voltage, amperage = (
        Decimal("202.3999999999999999999999999"),
        920,
        Decimal("199.9999999999999999999999999"),
    )
    rounded = power > Decimal(voltage) * amperage / 1000 * POWER_CONSISTENCY_MARGIN
    assert rounded is False
    assert power_consistency_of(PowerType.DC, power, voltage, amperage) is (
        PowerConsistency.INCONSISTENT
    )


def test_exact_rule_keeps_the_previous_result_for_registry_values() -> None:
    """La exportación 1.1.0 no cambia: con valores como los de RIPREE (enteros en V,
    dos decimales en kW y A) la regla exacta coincide con la anterior en Decimal."""

    powers = [
        Decimal(f"{whole}.{cents:02d}")
        for whole in (7, 50, 149, 220, 399)
        for cents in (0, 1, 50, 99)
    ]
    amperages = [
        Decimal(f"{whole}.{cents:02d}")
        for whole in (16, 125, 199, 200, 500)
        for cents in (0, 1, 50)
    ]
    for power in powers:
        for voltage in (200, 230, 400, 500, 920, 1000):
            for amperage in amperages:
                previous = power > Decimal(voltage) * amperage / 1000 * POWER_CONSISTENCY_MARGIN
                exact = power_consistency_of(PowerType.DC, power, voltage, amperage)
                assert (exact is PowerConsistency.INCONSISTENT) is previous, (
                    power,
                    voltage,
                    amperage,
                )


def test_producer_publishes_contract_1_2_0(reference_catalogue, tmp_path) -> None:
    result, quality = reference_catalogue
    destination = tmp_path / "recarga"

    summary = publish_charging_dataset(
        result.sites, quality, PROVENANCE, destination, schema_version="1.2.0"
    )

    assert contract_errors(destination, "1.2.0") == []
    # Ningún esquema 1.1.0 acepta la salida 1.2.0.
    assert contract_errors(destination, "1.1.0")
    manifest = read(destination, "manifest.json")
    index = read(destination, "index.json")
    provinces = [read(destination, entry["file"]) for entry in manifest["provinces"]]
    assert {d["schema_version"] for d in [manifest, index, *provinces]} == {"1.2.0"}
    assert summary.province_file_count == 2
    states = {
        (c["max_power_kw"], c["max_voltage_v"], c["max_amperage_a"]): c["power_consistency"]
        for c in connectors_of(destination)
    }
    assert states == {
        ("150", 920, "200"): "consistent",
        ("1000", 1000, "200"): "inconsistent",
        ("50", None, None): "unverified",
        ("150", None, None): "unverified",
        ("220", 1000, "200"): "consistent",
        ("220.01", 1000, "200"): "inconsistent",
        ("55.22", 400, "125.5"): "consistent",
        ("7.4", 230, "32"): "unverified",
        ("22", 400, "32"): "unverified",
    }
    assert all(
        c["power_inconsistent"] is (c["power_consistency"] == "inconsistent")
        for c in connectors_of(destination)
    )


def test_index_1_2_0_separates_groups_by_state(reference_catalogue, tmp_path) -> None:
    result, quality = reference_catalogue
    for version in publication.SCHEMA_VERSIONS:
        publish_charging_dataset(
            result.sites, quality, PROVENANCE, tmp_path / version, schema_version=version
        )

    def madrid_groups(version: str) -> list[list]:
        index = read(tmp_path / version, "index.json")
        [row] = [row for row in index["sites"] if row[1] == "28"]
        return [[index["standards"][g[0]], index["power_types"][g[1]], *g[2:]] for g in row[9]]

    ccs = "IEC_62196_T2_COMBO"
    # 1.1.0, como siempre: los dos conectores de 150 kW forman un grupo.
    assert [ccs, "DC", 150, 2, 0] in madrid_groups("1.1.0")
    # 1.2.0: el estado forma parte de la clave y no se mezclan.
    groups = madrid_groups("1.2.0")
    assert [ccs, "DC", 150, 1, 0, "consistent"] in groups
    assert [ccs, "DC", 150, 1, 0, "unverified"] in groups
    assert [ccs, "DC", 220.01, 1, 1, "inconsistent"] in groups
    assert [ccs, "DC", 55.22, 1, 0, "consistent"] in groups
    assert all(len(group) == 6 for group in groups)
    # Mismos conectores en total; solo cambia cómo se agrupan.
    assert sum(g[3] for g in groups) == sum(g[3] for g in madrid_groups("1.1.0")) == 7


def test_1_2_0_keeps_official_values_identities_and_dates(reference_catalogue, tmp_path) -> None:
    """1.2.0 solo añade el estado: valores, identificadores, fechas y procedencia
    son los mismos que en 1.1.0 para la misma descarga."""

    result, quality = reference_catalogue
    old, new = tmp_path / "1.1.0", tmp_path / "1.2.0"
    publish_charging_dataset(result.sites, quality, PROVENANCE, old)
    publish_charging_dataset(result.sites, quality, PROVENANCE, new, schema_version="1.2.0")

    legacy = read(old, "manifest.json")
    current = read(new, "manifest.json")
    changing = {"schema_version", "generation", "index", "provinces"}
    assert {k: v for k, v in legacy.items() if k not in changing} == {
        k: v for k, v in current.items() if k not in changing
    }
    assert current["retrieved_at"] == legacy["retrieved_at"] == "2026-11-30T20:31:37Z"
    assert [p["id"] for p in current["provinces"]] == [p["id"] for p in legacy["provinces"]]
    for entry in legacy["provinces"]:
        before, after = read(old, entry["file"]), read(new, entry["file"])
        for site in after["sites"]:
            for evse in site["evses"]:
                for connector in evse["connectors"]:
                    del connector["power_consistency"]
        del before["schema_version"], before["generation"]
        del after["schema_version"], after["generation"]
        assert after == before
    # La generación es la huella del contenido: otra versión, otra generación.
    assert current["generation"] != legacy["generation"]


def test_unsupported_contract_version_is_not_published(catalogue, tmp_path) -> None:
    result, quality = catalogue
    destination = tmp_path / "recarga"

    with pytest.raises(PublicationError, match="no admitida"):
        publish_charging_dataset(
            result.sites, quality, PROVENANCE, destination, schema_version="1.3.0"
        )
    assert not destination.exists() and list(tmp_path.iterdir()) == []


def _tamper_first_connector(payload: dict) -> dict:
    connector = payload["sites"][0]["evses"][0]["connectors"][0]
    connector["power_consistency"] = "unverified"
    return payload


def _tamper_first_group(payload: dict) -> dict:
    group = payload["sites"][0][9][0]
    group[5] = "inconsistent"
    return payload


def _unknown_state_in_first_group(payload: dict) -> dict:
    payload["sites"][0][9][0][5] = "coherent"
    return payload


def _legacy_group_in_1_2_0(payload: dict) -> dict:
    payload["sites"][0][9][0].pop()
    return payload


@pytest.mark.parametrize(
    ("target", "tamper", "message"),
    [
        ("provinces/28.json", _tamper_first_connector, "Coherencia de potencia"),
        ("index.json", _tamper_first_group, "Grupo de conectores"),
        ("index.json", _unknown_state_in_first_group, "Grupo de conectores"),
        ("index.json", _legacy_group_in_1_2_0, "Grupo de conectores"),
    ],
    ids=["estado-del-detalle", "estado-del-indice", "estado-desconocido", "grupo-de-cinco"],
)
def test_1_2_0_rejects_states_that_do_not_follow_the_rule(
    reference_catalogue, tmp_path, monkeypatch, target, tamper, message
) -> None:
    result, quality = reference_catalogue
    destination = tmp_path / "recarga"
    original = publication.write_json

    def tampered(path: Path, payload: object) -> bytes:
        if path.as_posix().endswith(target) and isinstance(payload, dict):
            payload = tamper(json.loads(json.dumps(payload)))
        return original(path, payload)

    monkeypatch.setattr(publication, "write_json", tampered)
    with pytest.raises(PublicationError, match=message):
        publish_charging_dataset(
            result.sites, quality, PROVENANCE, destination, schema_version="1.2.0"
        )
    assert not destination.exists()


def test_1_1_0_validation_rejects_groups_of_1_2_0(catalogue, tmp_path, monkeypatch) -> None:
    result, quality = catalogue
    original = publication.write_json

    def tampered(path: Path, payload: object) -> bytes:
        if path.name == "index.json" and isinstance(payload, dict):
            payload = json.loads(json.dumps(payload))
            payload["sites"][0][9][0].append("consistent")
        return original(path, payload)

    monkeypatch.setattr(publication, "write_json", tampered)
    with pytest.raises(PublicationError, match="Grupo de conectores"):
        publish_charging_dataset(result.sites, quality, PROVENANCE, tmp_path / "recarga")


@pytest.mark.parametrize("version", publication.SCHEMA_VERSIONS)
def test_producer_matches_its_reference_output(reference_catalogue, tmp_path, version) -> None:
    """Salida exacta del productor para cada versión. Los lectores JS validan esos
    mismos bytes (scripts/energy-delivery.test.mjs): huella de generación, lexemas
    decimales, recibo, vigilancia y recuperación. Tras un cambio aprobado del
    contrato se regeneran con FUELSHIFT_ACTUALIZAR_REFERENCIAS=1 y se revisa el diff."""

    result, quality = reference_catalogue
    destination = tmp_path / "recarga"
    publish_charging_dataset(result.sites, quality, PROVENANCE, destination, schema_version=version)
    reference = REFERENCES / version
    if os.environ.get("FUELSHIFT_ACTUALIZAR_REFERENCIAS") == "1":
        shutil.rmtree(reference, ignore_errors=True)
        shutil.copytree(destination, reference)

    def files(root: Path) -> dict[str, bytes]:
        return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*.json")}

    assert files(destination) == files(reference)
    assert contract_errors(reference, version) == []


def test_cli_selects_the_contract_version(ripree_csv, ripree_row, tmp_path, capsys) -> None:
    source = tmp_path / "InstalacionesPublicas_20261130_213137.csv"
    source.write_bytes(ripree_csv([ripree_row()]))
    base = ["publicar", "--source-file", str(source), "--minimum-sites", "1"]

    # Sin la opción, la exportación sigue siendo 1.1.0: el workflow no la pasa.
    assert main([*base, "--output", str(tmp_path / "por-defecto")]) == 0
    assert json.loads(capsys.readouterr().out)["schema_version"] == "1.1.0"
    assert read(tmp_path / "por-defecto", "manifest.json")["schema_version"] == "1.1.0"

    output = tmp_path / "promovido"
    assert main([*base, "--output", str(output), "--schema-version", "1.2.0"]) == 0
    assert json.loads(capsys.readouterr().out)["schema_version"] == "1.2.0"
    assert contract_errors(output, "1.2.0") == []

    with pytest.raises(SystemExit) as error:
        main([*base, "--output", str(tmp_path / "otra"), "--schema-version", "1.3.0"])
    assert error.value.code == 2
    assert not (tmp_path / "otra").exists()
