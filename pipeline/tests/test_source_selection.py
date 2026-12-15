from datetime import UTC, datetime, timedelta

import pytest

from fuelshift_data.source_selection import (
    Assessment,
    DecisionStatus,
    Source,
    VerifiedCandidate,
    select_source,
)

NOW = datetime(2026, 12, 15, 18, tzinfo=UTC)
HOUR = timedelta(hours=1)


def candidate(source, digest, at):
    return Assessment(source, VerifiedCandidate(source, digest, at))


def scenario(
    primary, backup, previous=None, enabled=False, sources=(Source.MITECO, Source.GEOPORTAL)
):
    called = []

    def step(label, result):
        def acquire():
            called.append(label)
            return result

        return acquire

    result = select_source(
        step("primary", primary),
        step("alternative", backup),
        sources=sources,
        previous=previous,
        now=NOW,
        primary_max_age=4 * HOUR,
        alternative_max_age=4 * HOUR,
        enable_alternative=enabled,
    )
    return result, called


def test_primary_has_priority_even_if_backup_is_newer():
    result, calls = scenario(
        candidate(Source.MITECO, "A", NOW - HOUR),
        candidate(Source.GEOPORTAL, "B", NOW),
        enabled=True,
    )
    assert result.status == DecisionStatus.PRIMARY
    assert calls == ["primary"]


def test_switches_to_valid_alternative_and_recovers_primary_on_next_run():
    failed = Assessment(Source.MITECO, issues=("timeout",))
    backup = candidate(Source.GEOPORTAL, "B", NOW - HOUR)
    result, calls = scenario(failed, backup, enabled=True)
    assert result.status == DecisionStatus.ALTERNATIVE
    assert result.as_dict()["attempts"] == {"miteco": ["timeout"], "geoportal": []}
    assert calls == ["primary", "alternative"]
    primary = candidate(Source.MITECO, "A", NOW)
    result, calls = scenario(primary, backup, previous=result.selected, enabled=True)
    assert result.status == DecisionStatus.PRIMARY
    assert calls == ["primary"]


def test_default_does_not_read_backup_and_preserves_old_snapshot():
    previous = VerifiedCandidate(Source.MITECO, "old", NOW - 200 * HOUR)
    result, calls = scenario(
        Assessment(Source.MITECO, issues=("timeout",)),
        candidate(Source.GEOPORTAL, "B", NOW),
        previous=previous,
    )
    assert result.status == DecisionStatus.RETAINED
    assert result.selected is previous
    assert calls == ["primary"]


@pytest.mark.parametrize(
    ("date", "reason"),
    [
        (None, "fecha_oficial_no_comparable"),
        (NOW.replace(tzinfo=None), "fecha_oficial_no_comparable"),
        (NOW - 5 * HOUR, "fecha_oficial_caducada_o_futura"),
        (NOW + HOUR, "fecha_oficial_caducada_o_futura"),
        (NOW - 2 * HOUR, "retroceso_de_fecha_oficial"),
        (NOW - HOUR, "contenido_distinto_con_igual_fecha_oficial"),
    ],
)
def test_rejects_bad_dates_and_retains_previous(date, reason):
    previous = VerifiedCandidate(Source.MITECO, "old", NOW - HOUR)
    result, _ = scenario(
        Assessment(Source.MITECO, issues=("contrato_invalido",)),
        candidate(Source.GEOPORTAL, "B", date),
        previous=previous,
        enabled=True,
    )
    assert result.selected is previous
    assert result.as_dict()["attempts"]["geoportal"] == [reason]


def test_both_fail_and_no_previous_does_not_claim_success():
    result, calls = scenario(
        Assessment(Source.MITECO, issues=("timeout",)),
        Assessment(Source.GEOPORTAL, issues=("ids_ambiguos",)),
        enabled=True,
    )
    assert result.status == DecisionStatus.UNAVAILABLE
    assert result.selected is None
    assert calls == ["primary", "alternative"]


def test_equal_fingerprint_retains_original_date_and_skips_alternative():
    old = VerifiedCandidate(Source.MITECO, "old", NOW - HOUR)
    result, calls = scenario(
        candidate(Source.MITECO, "old", NOW),
        Assessment(Source.GEOPORTAL),
        previous=old,
        enabled=True,
    )
    assert result.status == DecisionStatus.UNCHANGED
    assert result.selected is old
    assert result.selected.effective_at == NOW - HOUR
    assert calls == ["primary"]


def test_dgt_ambiguities_never_override_valid_ripree_backup():
    old = VerifiedCandidate(Source.RIPREE, "old", NOW - 200 * HOUR)
    result, _ = scenario(
        Assessment(Source.RIPREE, issues=("timeout",)),
        Assessment(Source.DGT, issues=("firmas_ambiguas", "campos_no_equivalentes")),
        previous=old,
        enabled=True,
        sources=(Source.RIPREE, Source.DGT),
    )
    assert result.status == DecisionStatus.RETAINED
    assert result.selected is old


def test_primary_response_cannot_impersonate_alternative():
    with pytest.raises(ValueError, match="Procedencia"):
        scenario(candidate(Source.GEOPORTAL, "A", NOW), Assessment(Source.GEOPORTAL))


def test_restored_primary_can_return_with_same_content_fingerprint_after_fallback():
    previous = VerifiedCandidate(Source.GEOPORTAL, "same-content", NOW - HOUR)
    result, calls = scenario(
        candidate(Source.MITECO, "same-content", NOW),
        Assessment(Source.GEOPORTAL),
        previous=previous,
        enabled=True,
    )
    assert result.status == DecisionStatus.PRIMARY
    assert result.selected is not None and result.selected.source == Source.MITECO
    assert calls == ["primary"]


def test_real_downloader_error_type_allows_switch_without_leaking_its_message():
    from fuelshift_data.exceptions import DownloadError

    def network_error():
        raise DownloadError("mensaje interno")

    result = select_source(
        network_error,
        lambda: candidate(Source.GEOPORTAL, "B", NOW),
        sources=(Source.MITECO, Source.GEOPORTAL),
        previous=None,
        now=NOW,
        primary_max_age=HOUR,
        alternative_max_age=HOUR,
        enable_alternative=True,
    )
    assert result.status == DecisionStatus.ALTERNATIVE
    assert result.as_dict()["attempts"]["miteco"] == ["descarga_no_disponible"]


def test_unknown_previous_zone_may_use_a_conservative_bound_but_never_overlap():
    backup = candidate(Source.GEOPORTAL, "new", NOW - HOUR)
    unavailable = Assessment(Source.MITECO, issues=("timeout",))
    earlier = VerifiedCandidate(Source.MITECO, "old", None, latest_possible_at=NOW - 2 * HOUR)
    result, _ = scenario(unavailable, backup, previous=earlier, enabled=True)
    assert result.status == DecisionStatus.ALTERNATIVE
    overlap = VerifiedCandidate(Source.MITECO, "old", None, latest_possible_at=NOW)
    result, _ = scenario(unavailable, backup, previous=overlap, enabled=True)
    assert result.status == DecisionStatus.RETAINED and result.selected is overlap
