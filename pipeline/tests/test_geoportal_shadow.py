"""Comprobaciones del cruce Geoportal sin peticiones ni escritura de datos publicados."""

import io
import runpy
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import pytest

api = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/audit-geoportal.py"))


def origin(official="123", address="CALLE MAYOR2", label="REPSOL", sale="P"):
    return {
        "Id": official,
        "Direccion": address,
        "Municipio": "Oviedo",
        "CodPostal": "33001",
        "Rotulo": label,
        "TipoVenta": sale,
        "Provincia": "ASTURIAS",
        "Margen": "D",
        "CoordenadaXDec": "-5.842000",
        "CoordenadaYDec": "43.360000",
    }


def price(address="CALLE MAYOR,2", label="REPSOL", sale="P"):
    return {
        "Dirección": address,
        "Municipio": "OVIEDO",
        "Código postal": "33001",
        "Rótulo": label,
        "Tipo venta": sale,
        "Provincia": "ASTURIAS",
        "Margen": "D",
        "Longitud": "-5,842000",
        "Latitud": "43,360000",
    }


def test_same_coordinate_is_not_enough():
    result = api["reconcile"]([origin()], [price(address="CALLE OTRA,8")])
    assert result["matched"] == {}
    assert result["rejected"] == {5: "sin_correspondencia"}


def test_two_stations_with_same_coordinates_keep_their_ids():
    result = api["reconcile"](
        [origin(), origin("456", label="OTRA")],
        [price(), price(label="OTRA")],
    )
    assert result["matched"] == {5: "123", 6: "456"}
    assert result["collision_groups_resolved"] == 1


def test_catalogue_repairs_only_the_documented_unescaped_label():
    prefix = "Id|Rotulo|Operador"
    extra = sorted(api["CSV_REQUIRED"] - set(prefix.split("|")))
    tail = "|" + "|".join(extra) + "\n"
    result = api["read_catalog"](
        io.StringIO(prefix + tail + "1||> A <||B" + "|x" * len(extra) + "\n")
    )
    assert result[0]["Rotulo"] == "|> A <|"
    assert result[0]["Operador"] == "B"
    with pytest.raises(ValueError):
        api["read_catalog"](io.StringIO("Id|Rotulo|Operador\n1|A|X|B\n"))


def test_lossy_characters_do_not_act_as_wildcards():
    assert api["same_address"]("L?ALDEA, 2", "LŽALDEA 2")
    assert not api["same_address"]("L?ALDEA, 2", "LKALDEA 2")
    assert not api["same_address"]("L?ALDEA, 2", "LŽALDEA 3")
    assert not api["same_address"]("CALLE A/2", "CALLE A-2")
    result = api["reconcile"]([origin(sale="R")], [price()])
    assert result["matched"] == {}


def test_no_id_reuse():
    result = api["reconcile"]([origin()], [price(), price()])
    assert result["matched"] == {}
    assert set(result["rejected"].values()) == {"id_reutilizado"}


def test_non_public_sale_never_matches_even_if_both_files_agree():
    result = api["reconcile"]([origin(sale="R")], [price(sale="R")])
    assert result["matched"] == {}
    assert result["rejected"] == {5: "venta_no_publica"}


def test_canonical_price_headers_cannot_overwrite_each_other():
    with pytest.raises(ValueError, match="equivalentes"):
        api["price_fields"](["Precio BGNC", "Precio Biogas Natural Comprimido"])


def test_empty_or_degraded_observations_cannot_appear_successful():
    assert api["observation_failures"](8_000, 8_000, 7_921, [], Counter()) == []
    assert set(api["observation_failures"](0, 0, 0, ["G95"], Counter(G95=1))) == {
        "cobertura_nacional_insuficiente",
        "correspondencias_insuficientes",
        "faltan_columnas_combustibles",
        "precios_invalidos",
    }


def test_real_source_time_is_required_and_must_not_be_ambiguous():
    now = datetime(2026, 12, 15, 17, 15, tzinfo=UTC)
    value = api["published_at"]("15/12/2026 18:00", now)
    assert value.astimezone(UTC) == datetime(2026, 12, 15, 17, tzinfo=UTC)
    for invalid in ("15/12/2026 10:00", "15/12/2026 18:30", "25/10/2026 02:30"):
        with pytest.raises(ValueError):
            api["published_at"](invalid, now)


def test_unmatched_station_clue_does_not_assign_id():
    station = origin(sale="R")
    xls = [price()]
    result = api["reconcile"]([station], xls)
    assert result["matched"] == {}
    clue = api["row_review"]([station], xls, result["rejected"])[5]
    assert clue["clues"] == [
        {"id_no_confirmado": "123", "different_fields": ["TipoVenta"], "unknown_fields": []}
    ]


def test_snapshot_comparison_separates_absence_restriction_and_coordinate_changes():
    from decimal import Decimal

    prior = {key: (Decimal("-5.84"), Decimal("43.36")) for key in ("123", "234", "345", "456")}
    actual = [origin(), origin("234", sale="R"), origin("345"), origin("999")]
    differences = api["compare_previous"](prior, actual, [price(), price()], {5: "123", 6: "999"})
    assert differences["common"] == 1
    assert differences["current_only_ids_sample"] == ["999"]
    assert differences["previous_unmatched_ids_sample"] == {
        "ausente_del_csv_no_acredita_baja": ["456"],
        "venta_publica_sin_precio_enlazado": ["345"],
        "venta_restringida_en_csv": ["234"],
    }
    assert differences["coordinate_changes_sample"]["mas_de_0_001_grados"] == [
        {"id": "123", "delta_max_grados": "0.002000"},
    ]


def test_previous_snapshot_requires_hash_counts_and_province_path(tmp_path):
    import hashlib
    import json
    from decimal import Decimal

    directory = tmp_path / "provinces"
    directory.mkdir()
    entries = []
    for index in range(1, 53):
        province_id = f"{index:02d}"
        content = json.dumps(
            {
                "schema_version": "1.0.0",
                "province": {"id": province_id},
                "stations": [
                    {"id": str(index), "location": {"longitude": -5.84, "latitude": 43.36}}
                ],
            }
        ).encode()
        filename = f"provinces/{province_id}.json"
        (tmp_path / filename).write_bytes(content)
        entries.append(
            {
                "id": province_id,
                "file": filename,
                "station_count": 1,
                "bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
            }
        )
    manifest = {
        "schema_version": "1.0.0",
        "province_count": 52,
        "station_count": 52,
        "provinces": entries,
    }
    file = tmp_path / "manifest.json"
    file.write_text(json.dumps(manifest), encoding="utf-8")
    previous = api["read_previous_snapshot"](tmp_path)
    assert len(previous) == 52 and previous["33"] == (Decimal("-5.84"), Decimal("43.36"))
    path = directory / "33.json"
    clean = path.read_bytes()
    path.write_bytes(clean.replace(b'"33", "location"', b'"34", "location"'))
    with pytest.raises(ValueError, match="hash"):
        api["read_previous_snapshot"](tmp_path)
    path.write_bytes(clean)
    partial = {**manifest, "provinces": entries[:-1], "province_count": 51, "station_count": 51}
    file.write_text(json.dumps(partial), encoding="utf-8")
    with pytest.raises(ValueError, match="Manifiesto"):
        api["read_previous_snapshot"](tmp_path)
    entries[0]["file"] = "../secret.json"
    file.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(ValueError, match="Ruta"):
        api["read_previous_snapshot"](tmp_path)


def test_csv_pvp_time_is_diagnostic_and_can_reveal_newer_prices():
    xls_time = datetime.fromisoformat("2026-12-15T19:00:00+01:00")
    csv_rows = [
        {**origin("1"), "FechaPvp": "15/12/2026", "HoraPvp": "19:01"},
        {**origin("2"), "FechaPvp": "15/12/2026", "HoraPvp": "18:59:49"},
        {**origin("3"), "FechaPvp": "25/10/2026", "HoraPvp": "02:30"},
        {**origin("4"), "FechaPvp": "imposible", "HoraPvp": ""},
    ]
    report = api["catalog_time_evidence"](csv_rows, {5: "1", 6: "2", 7: "3", 8: "4"}, xls_time)
    assert report["newest_interpretable_pvp_madrid"] == "2026-12-15T19:01:00+01:00"
    assert report["later_ids_sample"] == ["1"]
    assert report["counts"] == {
        "pvp_posterior_a_hora_xls": 1,
        "pvp_no_posterior_a_hora_xls": 1,
        "hora_local_ambigua_o_inexistente": 1,
        "sin_fecha_interpretable": 1,
    }
    assert api["catalog_time_evidence"]([origin()], {5: "123"}, xls_time)["available"] is False


def test_good_transport_is_not_a_ready_geoportal_snapshot():
    continuity = {
        "previous_unmatched_counts": {"ausente_del_csv_no_acredita_baja": 2},
        "coordinate_change_counts": {"mas_de_0_001_grados": 1},
    }
    assert set(
        api["selection_blockers"](
            [],
            {5: "ambiguo"},
            continuity,
            {
                "available": True,
                "counts": {"pvp_posterior_a_hora_xls": 1},
            },
        )
    ) == {
        "filas_xls_no_conciliadas",
        "ids_previos_sin_continuidad_acreditada",
        "cambios_de_ubicacion_sin_confirmacion",
        "coherencia_temporal_no_acreditada",
    }


def test_brandless_match_requires_exact_old_identity_and_csv_xls_agreement():
    from decimal import Decimal

    prior = {
        "coordinates": (Decimal("-5.842000"), Decimal("43.360000")),
        "address": "CALLE MAYOR2",
        "municipality": "Oviedo",
        "postal_code": "33001",
        "province": "Asturias",
    }
    candidate = price(label="-")
    station = origin(label="-")
    assert not api["reconcile"]([station], [candidate])["matched"]
    proved = api["reconcile"]([station], [candidate], {"123": prior})
    assert proved["matched"] == {5: "123"} and proved["confirmed_without_brand"] == 1
    assert not api["reconcile"]([station], [candidate], {"123": {**prior, "address": "Otro"}})[
        "matched"
    ]
    assert not api["reconcile"]([origin(label="-", sale="R")], [candidate], {"123": prior})[
        "matched"
    ]
    assert not api["reconcile"]([station], [candidate, candidate], {"123": prior})["matched"]


def test_pathological_location_collision_stops_early():
    many = [origin(str(i + 1)) for i in range(api["MAX_LOCATION_COLLISION"] + 1)]
    with pytest.raises(ValueError, match="una sola ubicación"):
        api["reconcile"](many, [price()])
