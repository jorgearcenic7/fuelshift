import pytest

from fuelshift_data.geoportal_continuity import partition_observation


def test_isolates_ambiguous_prices_moves_and_unobserved_previous_ids():
    previous = {str(n): "33" for n in range(1, 1001)}
    matched = {n + 4: str(n) for n in range(1, 998)} | {1002: "1200"}
    rejected = {1003: "ambiguo", 1004: "coordenadas_invalidas"}
    missing = {"998": "ausente", "999": "publica_sin_precio", "1000": "restringida"}
    result = partition_observation(
        row_count=1000,
        matched=matched,
        rejected=rejected,
        previous_provinces=previous,
        missing_reasons=missing,
        moved_ids=frozenset({"556"}),
    )
    assert len(result.accepted) == 997
    assert set(result.accepted.values()) & set(result.unobserved_ids) == set()
    assert result.withheld_rows == rejected | {560: "ubicacion_pendiente"}
    assert result.unobserved_ids == missing | {"556": "ubicacion_pendiente"}
    assert not result.blockers


def test_new_ids_do_not_mask_losses_or_a_missing_province():
    previous = {str(n): ("52" if n == 1 else "33") for n in range(1, 201)}
    matched = {n + 4: str(n) for n in range(4, 201)} | {5: "300", 6: "301", 7: "302"}
    result = partition_observation(
        row_count=200,
        matched=matched,
        rejected={},
        previous_provinces=previous,
        missing_reasons={str(n): "ausente" for n in range(1, 4)},
        moved_ids=frozenset(),
    )
    assert len(result.accepted) == len(previous)
    assert set(result.blockers) == {
        "mas_del_1_pct_de_ids_miteco_no_observados",
        "cobertura_provincial_insuficiente:52",
    }


@pytest.mark.parametrize(
    "matched,rejected,missing,moved",
    [
        ({5: "2"}, {}, {}, frozenset()),
        ({5: "2", 6: "2"}, {}, {}, frozenset()),
        ({5: "2", 6: "3"}, {6: "ambiguo"}, {}, frozenset()),
        ({5: "2", 6: "3"}, {}, {}, frozenset({"3"})),
        ({5: "2", 6: "3"}, {}, {"2": "ausente"}, frozenset()),
    ],
)
def test_incomplete_or_contradictory_evidence_fails_closed(matched, rejected, missing, moved):
    with pytest.raises(ValueError, match="partición"):
        partition_observation(
            row_count=2,
            matched=matched,
            rejected=rejected,
            previous_provinces={"2": "33"},
            missing_reasons=missing,
            moved_ids=moved,
        )


def test_geographic_quarantine_counts_previous_and_new_ids_separately():
    matched = {pos: str(pos) for pos in range(5, 205)}
    previous = {str(pos): "33" if pos < 25 else "28" for pos in range(5, 204)}
    common = dict(
        row_count=200,
        matched=matched,
        rejected={},
        previous_provinces=previous,
        missing_reasons={},
        moved_ids=frozenset(),
    )
    partition = partition_observation(
        **common, geographic_rejections={5: "municipio_ambiguo", 204: "sin_referencia"}
    )
    assert partition.blockers == ()
    assert partition.withheld_rows == {5: "municipio_ambiguo", 204: "sin_referencia"}
    assert partition.unobserved_ids == {"5": "municipio_ambiguo"}
    assert set(partition.accepted.values()) == set(matched.values()) - {"5", "204"}
    partition = partition_observation(
        **common, geographic_rejections={5: "ambiguo", 6: "ambiguo", 204: "sin_referencia"}
    )
    assert set(partition.blockers) == {
        "mas_del_1_pct_de_filas_xls_no_observadas",
        "mas_del_1_pct_de_ids_miteco_no_observados",
        "cobertura_provincial_insuficiente:33",
    }
