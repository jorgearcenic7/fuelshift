"""El conjunto que publica el pipeline cumple el contrato compartido de contracts/."""

import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from fuelshift_data.generation import PublicationMetadata, publish_static_dataset
from fuelshift_data.normalization import normalize_dataset, parse_source_payload
from fuelshift_data.validation import QualityThresholds, assess_quality

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"
SCHEMA_NAMES = [
    "miteco-manifest",
    "miteco-province",
    "history-record",
    "history-national",
    "history-province",
    "monthly-history",
    "charging-manifest",
    "charging-province",
    "charging-index",
    # Contrato 1.2.0 (ADR 0011, D3): esquemas hermanos; los de 1.1.0 no cambian.
    "charging-manifest.v1.2",
    "charging-province.v1.2",
    "charging-index.v1.2",
]
EXAMPLES = {
    "miteco/manifest.json": "miteco-manifest",
    "miteco/provinces/28.json": "miteco-province",
    "historico/diario/2026-10-11.json": "history-record",
    "historico/nacional.json": "history-national",
    "historico/provincias/28.json": "history-province",
    "historico-miteco/serie.json": "monthly-history",
    "recarga/manifest.json": "charging-manifest",
    "recarga/provinces/28.json": "charging-province",
    "recarga/index.json": "charging-index",
    "recarga-1.2/manifest.json": "charging-manifest.v1.2",
    "recarga-1.2/provinces/28.json": "charging-province.v1.2",
    "recarga-1.2/index.json": "charging-index.v1.2",
}
CHARGING_VERSIONS = {
    "1.1.0": ("recarga", ""),
    "1.2.0": ("recarga-1.2", ".v1.2"),
}


def read_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def validator(name: str) -> Draft202012Validator:
    return Draft202012Validator(read_json(CONTRACTS / "schemas" / f"{name}.schema.json"))


def errors(name: str, document: object) -> list[str]:
    return [
        f"{'/'.join(map(str, error.absolute_path))}: {error.message}"
        for error in validator(name).iter_errors(document)
    ]


@pytest.mark.parametrize("name", SCHEMA_NAMES)
def test_schemas_are_valid_draft_2020_12(name: str) -> None:
    Draft202012Validator.check_schema(read_json(CONTRACTS / "schemas" / f"{name}.schema.json"))


@pytest.mark.parametrize(("example", "name"), EXAMPLES.items())
def test_examples_follow_their_schema(example: str, name: str) -> None:
    assert errors(name, read_json(CONTRACTS / "examples" / example)) == []


def test_published_dataset_follows_the_contract(payload_factory, tmp_path) -> None:
    payload = payload_factory()
    source = parse_source_payload(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
    result = normalize_dataset(source)
    quality = assess_quality(
        result,
        previous_station_count=None,
        thresholds=QualityThresholds(
            minimum_station_count=1,
            maximum_rejection_ratio=Decimal("0.50"),
            maximum_station_drop_ratio=Decimal("0.20"),
        ),
    )
    metadata = PublicationMetadata(
        retrieved_at=datetime(2026, 10, 11, 14, 43, 50, tzinfo=UTC),
        source_reported_at_raw=source.reported_at_raw,
        source_reported_at_local=source.reported_at_local,
        quality=quality,
    )
    destination = tmp_path / "miteco"
    publish_static_dataset(result.stations, metadata, destination)

    manifest = read_json(destination / "manifest.json")
    assert errors("miteco-manifest", manifest) == []
    for province in manifest["provinces"]:
        assert errors("miteco-province", read_json(destination / province["file"])) == []


def test_schema_rejects_fields_outside_the_contract() -> None:
    station = read_json(CONTRACTS / "examples" / "miteco" / "provinces" / "28.json")
    station["stations"][0]["undeclared"] = True
    station["stations"][1]["locality"] = ""

    reported = errors("miteco-province", station)

    assert any("undeclared" in message for message in reported)
    assert any(message.startswith("stations/1/locality") for message in reported)


@pytest.mark.parametrize("version", CHARGING_VERSIONS)
def test_charging_example_shares_one_generation(version: str) -> None:
    base = CONTRACTS / "examples" / CHARGING_VERSIONS[version][0]
    manifest = read_json(base / "manifest.json")
    assert manifest["schema_version"] == version
    index = read_json(base / "index.json")
    generations = {manifest["generation"], index["generation"]} | {
        read_json(base / province["file"])["generation"] for province in manifest["provinces"]
    }
    assert len(generations) == 1
    assert [row[0] for row in index["sites"]] == [
        site["id"] for site in read_json(base / "provinces" / "28.json")["sites"]
    ]


@pytest.mark.parametrize("version", CHARGING_VERSIONS)
@pytest.mark.parametrize("document", ["manifest", "index", "province"])
def test_charging_versions_do_not_share_a_permissive_schema(version: str, document: str) -> None:
    """Cada versión se contrasta con su forma: ningún esquema acepta la otra."""
    files = {"manifest": "manifest.json", "index": "index.json", "province": "provinces/28.json"}
    [other] = [v for v in CHARGING_VERSIONS if v != version]
    folder = CHARGING_VERSIONS[version][0]
    other_schema = f"charging-{document}{CHARGING_VERSIONS[other][1]}"
    assert errors(other_schema, read_json(CONTRACTS / "examples" / folder / files[document]))


def _example_12(name: str) -> dict:
    return read_json(CONTRACTS / "examples" / "recarga-1.2" / name)


@pytest.mark.parametrize(
    ("position", "changes"),
    [
        # Falta el estado de tres valores.
        (0, {"power_consistency": None}),
        (0, {"power_consistency": "coherent"}),
        # Booleano legado y estado contradictorios, en ambos sentidos.
        (0, {"power_inconsistent": True}),
        (2, {"power_inconsistent": False}),
        # Sin DC, tensión e intensidad no hay comprobación posible.
        (1, {"power_consistency": "consistent"}),
        (3, {"power_consistency": "consistent"}),
    ],
)
def test_charging_province_12_rejects_incoherent_states(position: int, changes: dict) -> None:
    province = _example_12("provinces/28.json")
    connector = province["sites"][0]["evses"][0]["connectors"][position]
    for key, value in changes.items():
        if value is None:
            del connector[key]
        else:
            connector[key] = value
    assert errors("charging-province.v1.2", province)


def _zero_amperage_12(amperage: str, consistency: str) -> dict:
    province = _example_12("provinces/28.json")
    connector = province["sites"][0]["evses"][0]["connectors"][0]
    connector.update(
        max_amperage_a=amperage,
        power_consistency=consistency,
        power_inconsistent=consistency == "inconsistent",
    )
    return province


@pytest.mark.parametrize("amperage", ["0", "0.00", "000.0"])
def test_charging_province_12_treats_zero_amperage_as_unverified(amperage: str) -> None:
    """Intensidad cero es dato insuficiente: solo cabe unverified, nunca inconsistent."""
    assert errors("charging-province.v1.2", _zero_amperage_12(amperage, "unverified")) == []
    for consistency in ("consistent", "inconsistent"):
        assert errors("charging-province.v1.2", _zero_amperage_12(amperage, consistency))


@pytest.mark.parametrize("amperage", ["0.5", "10", "200"])
def test_charging_province_12_keeps_checking_nonzero_amperage(amperage: str) -> None:
    # El patrón de cero no debe atrapar intensidades reales que empiezan por 0 o 1.
    assert errors("charging-province.v1.2", _zero_amperage_12(amperage, "consistent")) == []


@pytest.mark.parametrize("consistency", ["consistent", "inconsistent", "unverified"])
def test_charging_province_12_rejects_zero_voltage(consistency: str) -> None:
    province = _zero_amperage_12("200", consistency)
    province["sites"][0]["evses"][0]["connectors"][0]["max_voltage_v"] = 0
    assert errors("charging-province.v1.2", province)


def test_charging_province_11_still_accepts_legacy_zero_amperage() -> None:
    """Limitación preexistente de 1.1.0: su forma no distingue intensidad cero."""
    province = read_json(CONTRACTS / "examples" / "recarga" / "provinces" / "28.json")
    connector = province["sites"][0]["evses"][0]["connectors"][0]
    connector.update(max_amperage_a="0", power_inconsistent=True)
    assert errors("charging-province", province) == []


@pytest.mark.parametrize(
    "group",
    [
        [2, 1, 150, 1, 0],
        [2, 1, 150, 1, 0, "unknown"],
        [2, 1, 150, 1, 1, "consistent"],
        [2, 1, 150, 1, 0, "inconsistent"],
        [2, 1, 150, 1, 0, "consistent", 0],
    ],
)
def test_charging_index_12_rejects_malformed_groups(group: list) -> None:
    index = _example_12("index.json")
    index["sites"][0][9][2] = group
    assert errors("charging-index.v1.2", index)
