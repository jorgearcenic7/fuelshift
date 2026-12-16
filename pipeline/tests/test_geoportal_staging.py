import json
import runpy
from datetime import UTC, datetime, timedelta
from pathlib import Path
from struct import pack

import pytest

from fuelshift_data.download import MITECO_STATIONS_URL, DownloadedDataset
from fuelshift_data.exceptions import DownloadError, QualityGateError, SourceContractError
from fuelshift_data.generation import GEO_CATALOG_URL, GEO_XLS_URL
from fuelshift_data.geoportal_staging import (
    Geography,
    fuel_fingerprint,
    normalize_geoportal,
    stage_geoportal,
)
from fuelshift_data.normalization import PRODUCT_FIELDS
from fuelshift_data.pipeline import run_ingestion
from fuelshift_data.source_selection import (
    Assessment,
    DecisionStatus,
    Source,
    VerifiedCandidate,
    select_source,
)
from fuelshift_data.validation import QualityThresholds

ROOT = Path(__file__).resolve().parents[2]
API = runpy.run_path(str(ROOT / "scripts/audit-geoportal.py"))
NOW = datetime(2026, 12, 15, 18, 30, tzinfo=UTC)
THRESHOLDS = QualityThresholds(minimum_station_count=1)


def excel(headers, row):
    # BIFF4 real mínimo para ejercitar el lector XLS (no reemplazarlo por un mock).
    def record(code, body):
        return pack("<HH", code, len(body)) + body

    raw = record(0x0409, pack("<HH", 0x0400, 0x0010)) + record(0x0042, pack("<H", 1252))
    for i, values in ((0, ["Fecha:", "15/12/2026 19:00"]), (3, headers), (4, row)):
        for j, value in enumerate(values):
            encoded = value.encode("cp1252")
            raw += record(0x0204, pack("<HHHH", i, j, 0, len(encoded)) + encoded)
    return raw + record(0x000A, b"")


@pytest.fixture
def geo_inputs(tmp_path):
    catalog = tmp_path / "estaciones.csv"
    workbook = tmp_path / "precios.xls"
    catalog.write_bytes(
        (
            "Id|Rotulo|Operador|Direccion|Municipio|CodPostal|TipoVenta|Provincia|"
            "Margen|CoordenadaXDec|CoordenadaYDec|FechaPvp|HoraPvp\n"
            "123|REPSOL|Operador|CASA REAL 1|OVIEDO|33001|P|ASTURIAS|D|-5.85|43.36|"
            "15/12/2026|18:00\n"
        ).encode("cp1252")
    )
    columns = [
        "Dirección",
        "Municipio",
        "Código postal",
        "Rótulo",
        "Tipo venta",
        "Provincia",
        "Margen",
        "Longitud",
        "Latitud",
        "Localidad",
        "Horario",
        *PRODUCT_FIELDS.keys(),
    ]
    values = [
        "CASA REAL 1",
        "OVIEDO",
        "33001",
        "REPSOL",
        "P",
        "ASTURIAS",
        "D",
        "-5,85",
        "43,36",
        "OVIEDO",
        "24/7",
        *[("1,234" if code.value == "diesel_a" else "") for code in PRODUCT_FIELDS.values()],
    ]
    workbook.write_bytes(excel(columns, values))
    return API["read_inputs"](catalog, workbook, NOW)


def normalize(inputs):
    stations, rows, header, _, _ = inputs
    merge = API["reconcile"](stations, rows)
    products, missing = API["price_fields"](header)
    assert not missing and not merge["rejected"]
    geography = {("ASTURIAS", "OVIEDO", "33001"): {Geography("33", "Asturias", "44")}}
    assert not API["selection_blockers"](
        [],
        {},
        {"previous_unmatched_counts": {}, "coordinate_change_counts": {"mas_de_0_001_grados": 0}},
        API["catalog_time_evidence"](stations, merge["matched"], inputs[-1]),
    )
    return normalize_geoportal(
        rows,
        merge["matched"],
        products,
        lambda row: API["resolve_geography"](row, geography),
        lambda row: API["location"](row, ("Longitud", "Latitud"))[:2],
    )


def test_rest_failure_xls_snapshot_and_rest_recovery(geo_inputs, tmp_path, valid_payload):
    calls = []
    normalized = normalize(geo_inputs)

    class Rest:
        available = False

        def download(self):
            calls.append("download_rest")
            if not self.available:
                raise DownloadError("timeout")
            return DownloadedDataset(
                content=json.dumps({**valid_payload, "Fecha": "15/12/2026 19:25:00"}).encode(),
                retrieved_at=NOW,
                source_url=MITECO_STATIONS_URL,
            )

    rest = Rest()
    primary = tmp_path / "original"

    def load_primary():
        run_ingestion(primary, downloader=rest, thresholds=THRESHOLDS)
        manifest = json.loads((primary / "manifest.json").read_bytes())
        return Assessment(
            Source.MITECO,
            VerifiedCandidate(
                Source.MITECO,
                fuel_fingerprint(manifest),
                datetime.fromisoformat(manifest["source"]["reported_at"]["local"] + "+01:00"),
            ),
        )

    def load_alternative():
        calls.append("build_geoportal")
        staged = stage_geoportal(
            normalized,
            observed_at=NOW,
            reported_at=geo_inputs[-1],
            reported_raw=geo_inputs[-2],
            previous_station_count=1,
            thresholds=THRESHOLDS,
            staging=tmp_path,
            schemas=ROOT / "contracts/schemas",
        )
        manifest = json.loads((staged.destination / "manifest.json").read_bytes())
        row = json.loads((staged.destination / "provinces/33.json").read_bytes())["stations"][0]
        assert manifest["source"]["url"] == GEO_XLS_URL
        assert manifest["source"]["catalog"] == GEO_CATALOG_URL
        assert manifest["source"]["reported_at"] == {
            "local": "2026-12-15T19:00:00",
            "raw": "15/12/2026 19:00",
            "timezone": None,
        }
        assert row["id"] == "123" and row["municipality_id"] == "44"
        assert row["fuels"] == {"diesel_a": "1.234"}
        return staged.assessment()

    old_bound = API["previous_time_bound"]({"local": "2026-12-09T09:54:38", "timezone": None})
    previous = VerifiedCandidate(Source.MITECO, "previous", None, latest_possible_at=old_bound)
    common = dict(
        sources=(Source.MITECO, Source.GEOPORTAL),
        now=NOW,
        primary_max_age=timedelta(hours=24),
        alternative_max_age=timedelta(hours=4),
    )
    disabled = select_source(load_primary, load_alternative, previous=previous, **common)
    assert disabled.status == DecisionStatus.RETAINED and disabled.selected is previous
    assert calls == ["download_rest"] and not (tmp_path / "geoportal").exists()
    decision = select_source(
        load_primary, load_alternative, previous=previous, enable_alternative=True, **common
    )
    assert decision.status == DecisionStatus.ALTERNATIVE
    assert decision.as_dict()["attempts"]["miteco"] == ["descarga_no_disponible"]
    stored = (tmp_path / "geoportal/manifest.json").read_bytes()
    rest.available = True
    resumed = select_source(
        load_primary,
        load_alternative,
        previous=decision.selected,
        enable_alternative=True,
        **common,
    )
    assert resumed.status == DecisionStatus.PRIMARY
    assert calls == ["download_rest", "download_rest", "build_geoportal", "download_rest"]
    assert (tmp_path / "geoportal/manifest.json").read_bytes() == stored


def test_geoportal_cannot_resolve_ambiguous_municipality_or_partial_workbook(geo_inputs):
    _, rows, header, _, _ = geo_inputs
    mapped, _ = API["price_fields"](header)
    with pytest.raises(QualityGateError, match="IDEESS"):
        normalize_geoportal(rows, {}, mapped, lambda _: None, lambda _: ())
    with pytest.raises(SourceContractError, match="inequívoco"):
        API["resolve_geography"](
            rows[0],
            {
                ("ASTURIAS", "OVIEDO", "33001"): {
                    Geography("33", "Asturias", "44"),
                    Geography("33", "Asturias", "45"),
                }
            },
        )


def test_isolated_snapshot_never_includes_withheld_price(geo_inputs, tmp_path):
    _, rows, header, raw, reported = geo_inputs
    mapped, _ = API["price_fields"](header)
    untrusted = {**rows[0], mapped["diesel_a"]: "9,999"}
    result = normalize_geoportal(
        [*rows, untrusted],
        {5: "123"},
        mapped,
        lambda _: Geography("33", "Asturias", "44"),
        lambda row: API["location"](row, ("Longitud", "Latitud"))[:2],
        withheld={6: "ambiguo"},
    )
    with pytest.raises(QualityGateError, match="rechazos"):
        stage_geoportal(
            result,
            observed_at=NOW,
            reported_at=reported,
            reported_raw=raw,
            previous_station_count=1,
            thresholds=THRESHOLDS,
            staging=tmp_path,
            schemas=ROOT / "contracts/schemas",
        )
    # Permitir 1 % en la validación real, sin bajar los límites de producción.
    neighbors = dict.fromkeys(range(6, 105), rows[0])
    normalized = normalize_geoportal(
        [*rows, *neighbors.values(), untrusted],
        {5: "123", **{i: str(i + 1000) for i in neighbors}},
        mapped,
        lambda _: Geography("33", "Asturias", "44"),
        lambda row: API["location"](row, ("Longitud", "Latitud"))[:2],
        withheld={105: "ambiguo"},
    )
    staged = stage_geoportal(
        normalized,
        observed_at=NOW,
        reported_at=reported,
        reported_raw=raw,
        previous_station_count=100,
        thresholds=THRESHOLDS,
        staging=tmp_path,
        schemas=ROOT / "contracts/schemas",
    )
    province = json.loads((staged.destination / "provinces/33.json").read_bytes())
    manifest = json.loads((staged.destination / "manifest.json").read_bytes())
    assert len(province["stations"]) == 100
    assert {row["fuels"]["diesel_a"] for row in province["stations"]} == {"1.234"}
    assert manifest["quality"]["rejection_reasons"] == {"ambiguo": 1}


def test_geography_audit_reports_all_cases_without_guessing(geo_inputs):
    _, rows, _, _, _ = geo_inputs
    base = rows[0]
    oviedo = Geography("33", "Asturias", "44")
    geography = {
        ("ASTURIAS", "OVIEDO", "33001"): {oviedo},
        ("ASTURIAS", "AMBIGUO", "33001"): {oviedo, Geography("33", "Asturias", "45")},
        ("ASTURIAS", "OTRO", "33002"): {Geography("33", "Asturias", "45")},
    }
    prior = dict(
        province="Asturias",
        province_id="33",
        postal_code="33001",
        municipality="Oviedo",
        municipality_id="44",
    )
    cases = [
        {"Código postal": "no válido"},
        {"Código postal": "28001"},
        {"Municipio": "Oviedo / Uviéu"},
        {"Municipio": "Ambiguo"},
        {"Municipio": "Sin referencia"},
        {"Código postal": "33009"},
        {"Municipio": "Otro", "Código postal": "33002"},
        {"Municipio": "Oviédo"},
        {},
    ]
    patched = [{**base, **case} for case in cases]
    matched = {i: str(i + 100) for i in range(5, 14)}
    anchors = {matched[i]: prior for i in [5, 6, 7, 11, 12]}
    result = API["audit_geography"](patched, matched, geography, anchors)
    assert {pos: issue["reason"] for pos, issue in result.items()} == {
        5: "codigo_postal_formato_invalido",
        6: "codigo_postal_otro_prefijo_provincial",
        7: "municipio_distinto_de_la_referencia",
        8: "municipio_ambiguo",
        9: "municipio_sin_correspondencia",
        10: "codigo_postal_no_acreditado_para_municipio",
        11: "codigo_geografico_distinto_de_la_referencia",
    }
    assert result[8]["candidate_miteco_municipality_ids"] == ["44", "45"]
    assert result[9]["absent_from_baseline"] is True
    assert result[7]["previous_municipality"] == "Oviedo"
