"""REVE: cliente sin fugas de la clave, cuota persistente y sincronización reanudable."""

import io
import json
import logging
import threading
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request

import pytest

from fuelshift_data.charging.cli import main
from fuelshift_data.charging.reve import (
    REVE_PAGE_LIMIT,
    RefuseRedirects,
    RequestLedger,
    ReveAuthError,
    ReveContractError,
    ReveError,
    ReveHttpClient,
    ReveQuota,
    ReveQuotaError,
    ReveResource,
    canonical_query,
    client_from_environment,
)
from fuelshift_data.charging.reve_records import parse_records
from fuelshift_data.charging.reve_sync import (
    LOCK_NAME,
    ExitCode,
    Outcome,
    ReveSync,
    SyncPolicy,
    completed_records,
    load_resource_state,
    state_path,
    unblock_resource,
)
from fuelshift_data.exceptions import SourceContractError

SECRET = "clave-sintetica-0123456789abcdef"
START = datetime(2026, 11, 30, 8, 0, tzinfo=UTC)
STATUS = ReveResource.OPERATIONAL_STATUS


class FakeResponse:
    def __init__(self, payload: object, content_type: str = "application/json") -> None:
        self.status = 200
        self.headers = Message()
        self.headers["Content-Type"] = content_type
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
        self._body = io.BytesIO(body)

    def read(self, amount: int = -1) -> bytes:
        return self._body.read(amount)

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *args: object) -> None:
        return None


class FakeReve:
    """Servidor simulado que pagina listas y registra las URL pedidas."""

    def __init__(self, data: dict[str, list[dict[str, object]]]) -> None:
        self.data = data
        self.queries: list[str] = []
        self.headers: list[dict[str, str]] = []
        self.fail_with: int | None = None
        self.fail_headers: dict[str, str] = {}
        self.raw: bytes | None = None

    def __call__(self, request, timeout):
        self.queries.append(request.full_url)
        self.headers.append(dict(request.header_items()))
        if self.fail_with is not None:
            headers = Message()
            for name, value in self.fail_headers.items():
                headers[name] = value
            raise HTTPError(request.full_url, self.fail_with, "error", headers, None)
        if self.raw is not None:
            return FakeResponse(self.raw)
        url = urlparse(request.full_url)
        resource = url.path.removeprefix("/api/external/v1/")
        params = parse_qs(url.query)
        page, limit = int(params["page"][0]), int(params["limit"][0])
        items = self.data[resource]
        return FakeResponse(items[(page - 1) * limit : page * limit])


class Clock:
    def __init__(self, start: datetime = START) -> None:
        self.value = start

    def __call__(self) -> datetime:
        return self.value

    def advance(self, **delta: float) -> None:
        self.value += timedelta(**delta)


def status_item(number: int, updated: str = "2026-11-29T12:00:00Z") -> dict[str, object]:
    return {
        "evse_id": f"ES*FSX*E{number:04d}",
        "id": f"sgv-evse-{number}",
        "last_operational_status_updated": updated,
        "operational_status": number % 2 == 0,
    }


def statuses(count: int, start: int = 1) -> list[dict[str, object]]:
    return [status_item(n) for n in range(start, start + count)]


def make_sync(server, tmp_path, clock, *, per_run: int = 250, **policy) -> ReveSync:
    policy.setdefault("minimum_first_full_records", 1)
    client = ReveHttpClient(SECRET, opener=server)
    return ReveSync(
        client, tmp_path, quota=ReveQuota(per_run=per_run), policy=SyncPolicy(**policy), now=clock
    )


def assert_no_secret(directory) -> None:
    for path in directory.rglob("*"):
        if path.is_file():
            assert SECRET not in path.read_text(encoding="utf-8", errors="replace")


# --- Cliente --------------------------------------------------------------------------------


def test_sends_the_key_only_in_the_header_and_hides_it() -> None:
    server = FakeReve({"evses/operational_status": [status_item(1)]})
    client = ReveHttpClient(SECRET, opener=server)

    client.fetch(canonical_query(STATUS, 1, None))

    assert server.headers[0]["X-api-key"] == SECRET
    assert SECRET not in server.queries[0]
    assert SECRET not in repr(client)
    assert SECRET not in repr(vars(client))


@pytest.mark.parametrize(
    ("code", "expected", "kind"),
    [(429, "429", ReveQuotaError), (401, "rechazó", ReveAuthError), (500, "500", ReveError)],
)
def test_http_errors_never_expose_the_key(code, expected, kind) -> None:
    server = FakeReve({})
    server.fail_with = code
    client = ReveHttpClient(SECRET, opener=server)

    with pytest.raises(kind, match=expected) as raised:
        client.fetch(canonical_query(ReveResource.LOCATIONS, 1, None))

    assert SECRET not in str(raised.value)
    assert raised.value.__cause__ is None
    assert raised.value.__context__ is None
    # Ningún marco del traceback conserva la petición con la clave en sus variables.
    frames = []
    traceback = raised.value.__traceback__
    while traceback is not None:
        frames.append(traceback.tb_frame)
        traceback = traceback.tb_next
    assert all(SECRET not in repr(frame.f_locals) for frame in frames)


def test_network_errors_report_only_their_type() -> None:
    def opener(request, timeout):
        raise URLError(f"fallo con {request.get_header('X-api-key')}")

    with pytest.raises(ReveError) as raised:
        ReveHttpClient(SECRET, opener=opener).fetch("https://www.mapareve.es/api/external/v1/x")

    assert SECRET not in str(raised.value)


@pytest.mark.parametrize(
    "key", ["", "con espacio", "salto\nde-linea", "x" * 513, "clave-ñandú", "clave‮"]
)
def test_rejects_malformed_keys_without_echoing_them(key) -> None:
    with pytest.raises(ReveAuthError) as raised:
        ReveHttpClient(key)

    assert key not in str(raised.value) or key == ""


def test_rejects_responses_outside_the_contract() -> None:
    def client(payload, content_type="application/json"):
        return ReveHttpClient(
            SECRET, opener=lambda request, timeout: FakeResponse(payload, content_type)
        )

    url = "https://www.mapareve.es/api/external/v1/locations"
    with pytest.raises(SourceContractError, match="lista"):
        client({"a": 1}).fetch(url)
    with pytest.raises(ReveContractError, match="JSON"):
        client([], "text/html").fetch(url)
    with pytest.raises(ReveContractError, match="UnicodeDecodeError"):
        client(b"\xff\xfe\xfa").fetch(url)
    with pytest.raises(ReveContractError, match="JSON no válido"):
        client(b'[{"price": NaN}]').fetch(url)
    with pytest.raises(ReveContractError, match="JSON no válido"):
        client(b"[" * 100_000 + b"]" * 100_000).fetch(url)
    with pytest.raises(ReveContractError, match="101 elementos"):
        client([{}] * (REVE_PAGE_LIMIT + 1)).fetch(url)


def test_canonical_queries_are_stable_utc_and_whole_seconds() -> None:
    date_from = datetime(2026, 11, 30, 9, 30, 0, 123456, tzinfo=UTC)

    assert canonical_query(ReveResource.CONNECTOR_TARIFFS, 3, date_from) == (
        "https://www.mapareve.es/api/external/v1/connectors/tariffs"
        "?date_from=2026-11-30T09%3A30%3A00Z&limit=100&page=3"
    )


def test_client_requires_explicit_enablement_and_a_key() -> None:
    with pytest.raises(ReveError, match="desactivado"):
        client_from_environment({"REVE_API_KEY": SECRET})
    with pytest.raises(ReveAuthError, match="Falta"):
        client_from_environment({"FUELSHIFT_REVE_ENABLED": "true"})

    client = client_from_environment({"FUELSHIFT_REVE_ENABLED": "true", "REVE_API_KEY": SECRET})
    assert isinstance(client, ReveHttpClient)


def test_redirect_handler_refuses_to_forward_the_key() -> None:
    request = Request(
        "https://www.mapareve.es/api/external/v1/locations", headers={"x-api-key": SECRET}
    )

    with pytest.raises(ReveError, match="redirección") as raised:
        RefuseRedirects().redirect_request(request, None, 302, "Found", {}, "http://otro.example/")

    assert SECRET not in str(raised.value)


def test_real_opener_does_not_follow_redirects() -> None:
    received: list[str | None] = []

    class Target(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            received.append(self.headers.get("x-api-key"))
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b"[]")

        def log_message(self, *args: object) -> None:
            return None

    target = ThreadingHTTPServer(("127.0.0.1", 0), Target)

    class Redirect(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{target.server_port}/robada")
            self.end_headers()

        def log_message(self, *args: object) -> None:
            return None

    origin = ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
    threads = [
        threading.Thread(target=server.serve_forever, daemon=True) for server in (target, origin)
    ]
    for thread in threads:
        thread.start()
    try:
        client = ReveHttpClient(SECRET, timeout_seconds=5)
        with pytest.raises(ReveContractError, match="redirección"):
            client.fetch(f"http://127.0.0.1:{origin.server_port}/api/external/v1/locations")
    finally:
        for server in (target, origin):
            server.shutdown()
            server.server_close()

    assert received == []


# --- Interpretación -------------------------------------------------------------------------


def test_parses_tariffs_exactly_and_keeps_missing_vat_distinct(reve_fixture) -> None:
    records, rejected = parse_records(
        ReveResource.CONNECTOR_TARIFFS, reve_fixture("connector_tariffs")
    )

    assert rejected == {"connectors/tariffs:ValueError": 1}
    dc = records["sgv-con-1"].tariffs[0]
    energy, flat = dc.elements[0].price_components
    assert (energy.price, energy.vat_percent) == (Decimal("0.4500"), Decimal("21.0"))
    assert flat.vat_percent is None
    parking = dc.elements[1]
    assert parking.restrictions.min_duration == 2700
    assert [day.value for day in parking.restrictions.day_of_week] == ["MONDAY", "FRIDAY"]
    ac = records["sgv-con-2"]
    assert ac.evse_id is None
    assert ac.tariffs[0].elements[0].restrictions.start_time == "22:00"
    assert ac.tariffs[0].elements[0].price_components[0].vat_percent == Decimal("0")


def tariff_item(**tariff_extra: object) -> dict[str, object]:
    tariff = {
        "id": "t",
        "currency": "EUR",
        "last_tariff_updated": "2026-11-29T11:00:00Z",
        "elements": [{"price_components": [{"type": "ENERGY", "price": "1", "step_size": 1}]}],
        **tariff_extra,
    }
    return {
        "connector_id": "c",
        "last_tariff_updated": "2026-11-29T11:00:00Z",
        "tariffs": [tariff],
    }


def test_keeps_ocpi_fields_that_change_the_meaning_of_a_tariff() -> None:
    item = tariff_item(
        type="AD_HOC_PAYMENT",
        min_price={"excl_vat": "1.00", "incl_vat": "1.21"},
        max_price={"excl_vat": "30"},
        tariff_alt_text=[{"language": "es", "text": "0,45 €/kWh"}],
        tariff_alt_url="https://operador.example/tarifas",
        country_code="ES",
        party_id="FSX",
    )

    records, rejected = parse_records(ReveResource.CONNECTOR_TARIFFS, [item])

    assert rejected == {}
    tariff = records["c"].tariffs[0]
    assert tariff.tariff_type.value == "AD_HOC_PAYMENT"
    assert (tariff.min_price.excl_vat, tariff.min_price.incl_vat) == (
        Decimal("1.00"),
        Decimal("1.21"),
    )
    assert tariff.max_price.incl_vat is None
    assert tariff.alt_texts[0].text == "0,45 €/kWh"


@pytest.mark.parametrize(
    "mutate",
    [
        lambda item: item["tariffs"][0].update(nuevo_recargo="0.10"),
        lambda item: item["tariffs"][0]["elements"][0].update(nuevo="x"),
        lambda item: item["tariffs"][0]["elements"][0]["price_components"][0].update(extra=1),
        lambda item: item["tariffs"][0]["elements"][0].update(restrictions={"inventada": 1}),
        lambda item: item["tariffs"][0]["elements"][0].update(
            restrictions=[{"min_kwh": 1}, {"max_kwh": 2}]
        ),
        lambda item: item.update(campo_desconocido=True),
        lambda item: item["tariffs"][0].update(min_price={"excl_vat": "1", "otro": "2"}),
        lambda item: item["tariffs"][0]["elements"][0]["price_components"][0].update(price="abc"),
    ],
)
def test_unknown_or_unparseable_tariff_fields_reject_the_record(mutate) -> None:
    item = tariff_item()
    mutate(item)

    records, rejected = parse_records(ReveResource.CONNECTOR_TARIFFS, [item])

    assert records == {}
    assert sum(rejected.values()) == 1


def test_reads_connectors_from_locations_with_exact_power(reve_fixture) -> None:
    locations = reve_fixture("locations")
    locations[0]["evses"][0]["connectors"][1]["max_electric_power"] = 7400.1

    records, rejected = parse_records(ReveResource.LOCATIONS, locations)

    assert rejected == {}
    assert records["sgv-con-1"].max_power_kw == Decimal("150")
    assert records["sgv-con-1"].evse_sgv_id == "sgv-evse-1"
    assert records["sgv-con-2"].max_power_kw == Decimal("7.4001")


# --- Cuota ----------------------------------------------------------------------------------


def test_ledger_enforces_per_query_and_total_limits(tmp_path) -> None:
    ledger = RequestLedger()
    quota = ReveQuota(per_query_per_hour=2, total_per_hour=3, per_run=3)
    for _ in range(2):
        ledger.check("a", START, quota)
        ledger.record("a", START)

    with pytest.raises(ReveQuotaError, match="consulta"):
        ledger.check("a", START, quota)
    ledger.record("b", START)
    with pytest.raises(ReveQuotaError, match="por hora"):
        ledger.check("c", START, quota)

    ledger.save(tmp_path / "ledger.json", START)
    restored = RequestLedger.load(tmp_path / "ledger.json")
    with pytest.raises(ReveQuotaError):
        restored.check("c", START + timedelta(minutes=59), quota)
    restored.check("a", START + timedelta(hours=1, seconds=1), quota)


def test_quota_defaults_to_five_requests_per_run_within_published_limits() -> None:
    assert ReveQuota().per_run == 5
    with pytest.raises(ValueError):
        ReveQuota(per_query_per_hour=6)
    with pytest.raises(ValueError):
        ReveQuota(total_per_hour=1001)


# --- Sincronización -------------------------------------------------------------------------


def test_full_sync_pages_until_a_short_page_and_never_stores_the_key(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(REVE_PAGE_LIMIT + 3)})

    report = make_sync(server, tmp_path, Clock()).run((STATUS,))

    assert (report.requests, report.outcome, report.exit_code) == (2, Outcome.COMPLETED, 0)
    assert report.resources[0].completed and report.resources[0].mode == "full"
    records, synced_at = completed_records(tmp_path, STATUS)
    assert len(records) == REVE_PAGE_LIMIT + 3
    assert synced_at == "2026-11-30T08:00:00Z"
    assert not (tmp_path / LOCK_NAME).exists()
    assert_no_secret(tmp_path)


@pytest.mark.parametrize(("count", "expected"), [(999, ExitCode.REVIEW), (1001, ExitCode.OK)])
def test_cli_first_full_sync_uses_numeric_default(
    tmp_path, monkeypatch, capsys, count, expected
) -> None:
    server = FakeReve({"evses/operational_status": statuses(count)})
    monkeypatch.setattr(
        "fuelshift_data.charging.cli.client_from_environment",
        lambda: ReveHttpClient(SECRET, opener=server),
    )

    code = main(
        [
            "sincronizar-reve",
            "--state",
            str(tmp_path),
            "--max-requests",
            "300",
            "--max-seconds",
            "480",
            "--resource",
            STATUS.value,
        ]
    )

    assert code == expected
    report = json.loads(capsys.readouterr().out)
    records, _ = completed_records(tmp_path, STATUS)
    if expected == ExitCode.OK:
        assert report["outcome"] == "completed"
        assert len(records) == count
    else:
        assert report["outcome"] == "review"
        assert "mínimo 1000" in report["stopped_reason"]
        assert records == []


def test_budget_pause_resumes_from_the_next_page(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(2 * REVE_PAGE_LIMIT + 1)})
    clock = Clock()

    first = make_sync(server, tmp_path, clock, per_run=1).run((STATUS,))
    assert first.stopped_reason == "presupuesto de la ejecución agotado"
    assert (first.outcome, first.exit_code) == (Outcome.IN_PROGRESS, ExitCode.OK)
    assert completed_records(tmp_path, STATUS) == ([], None)

    clock.advance(minutes=10)
    second = make_sync(server, tmp_path, clock).run((STATUS,))

    assert [parse_qs(urlparse(q).query)["page"][0] for q in server.queries] == ["1", "2", "3"]
    assert second.resources[0].completed
    records, _ = completed_records(tmp_path, STATUS)
    assert len(records) == 2 * REVE_PAGE_LIMIT + 1


def test_time_budget_saves_checkpoint_and_resumes(tmp_path, caplog) -> None:
    server = FakeReve({"evses/operational_status": statuses(2 * REVE_PAGE_LIMIT + 1)})
    clock = Clock()
    ticks = iter([0.0, 0.0, 480.0])
    sync = ReveSync(
        ReveHttpClient(SECRET, opener=server),
        tmp_path,
        quota=ReveQuota(per_run=300),
        policy=SyncPolicy(minimum_first_full_records=1, maximum_run_seconds=480),
        now=clock,
        monotonic=lambda: next(ticks),
    )

    with caplog.at_level(logging.INFO):
        first = sync.run((STATUS,))

    assert first.outcome == Outcome.IN_PROGRESS
    assert first.exit_code == ExitCode.OK
    assert first.requests == 1
    assert first.stopped_reason == "presupuesto de tiempo agotado"
    state = load_resource_state(tmp_path, STATUS)
    assert state.pending is not None
    assert state.pending.next_page == 2
    assert len(state.pending.records) == REVE_PAGE_LIMIT
    assert completed_records(tmp_path, STATUS) == ([], None)
    assert "página 1 guardada" in caplog.text
    assert "pausa en página 2" in caplog.text
    assert SECRET not in caplog.text
    assert not (tmp_path / LOCK_NAME).exists()

    second = make_sync(server, tmp_path, clock).run((STATUS,))
    assert second.outcome == Outcome.COMPLETED
    assert [parse_qs(urlparse(q).query)["page"][0] for q in server.queries] == ["1", "2", "3"]
    records, _ = completed_records(tmp_path, STATUS)
    assert len(records) == 2 * REVE_PAGE_LIMIT + 1


def test_progress_is_logged_periodically(tmp_path, caplog) -> None:
    server = FakeReve({"evses/operational_status": statuses(10 * REVE_PAGE_LIMIT + 1)})

    with caplog.at_level(logging.INFO):
        report = make_sync(server, tmp_path, Clock()).run((STATUS,))

    assert report.outcome == Outcome.COMPLETED
    assert "página 1 guardada" in caplog.text
    assert "página 10 guardada" in caplog.text
    assert "recorrido completo" in caplog.text
    assert SECRET not in caplog.text


@pytest.mark.parametrize("code", [401, 429, 500])
def test_failures_keep_the_checkpoint_and_never_store_the_key(tmp_path, caplog, code) -> None:
    server = FakeReve({"evses/operational_status": statuses(REVE_PAGE_LIMIT + 1)})
    clock = Clock()
    make_sync(server, tmp_path, clock, per_run=1).run((STATUS,))

    server.fail_with = code
    with caplog.at_level(logging.DEBUG):
        report = make_sync(server, tmp_path, clock).run((STATUS,))

    expected = {401: ExitCode.REVIEW, 429: ExitCode.TEMPORARY, 500: ExitCode.TEMPORARY}[code]
    assert report.exit_code == expected
    assert load_resource_state(tmp_path, STATUS).pending.next_page == 2
    assert SECRET not in caplog.text
    assert_no_secret(tmp_path)


def test_a_429_is_remembered_between_runs(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(REVE_PAGE_LIMIT + 1)})
    clock = Clock()
    server.fail_with = 429
    server.fail_headers = {"Retry-After": "5400"}
    make_sync(server, tmp_path, clock).run((STATUS,))
    server.fail_with = None

    clock.advance(hours=1, minutes=10)
    blocked = make_sync(server, tmp_path, clock).run((STATUS,))
    assert (blocked.requests, blocked.exit_code) == (0, ExitCode.TEMPORARY)
    assert "429" in blocked.stopped_reason

    clock.advance(minutes=25)
    resumed = make_sync(server, tmp_path, clock).run((STATUS,))
    assert resumed.resources[0].completed
    assert len(server.queries) == 3


def test_local_ledger_stops_before_repeating_a_query_too_often(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": [status_item(1)]})
    clock = Clock()
    client = ReveHttpClient(SECRET, opener=server)
    sync = ReveSync(
        client,
        tmp_path,
        quota=ReveQuota(per_query_per_hour=1, per_run=250),
        policy=SyncPolicy(minimum_first_full_records=1),
        now=clock,
    )
    sync.run((STATUS,))

    state_path(tmp_path, STATUS).unlink()
    report = sync.run((STATUS,))

    assert (report.requests, report.exit_code) == (0, ExitCode.TEMPORARY)
    assert "consulta" in report.stopped_reason
    assert len(server.queries) == 1


def test_incremental_sync_uses_whole_second_date_from_with_overlap(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(2)})
    clock = Clock(START + timedelta(microseconds=987654))
    make_sync(server, tmp_path, clock).run((STATUS,))

    clock.advance(hours=4)
    server.data["evses/operational_status"] = [status_item(2, "2026-11-30T11:00:00Z")]
    report = make_sync(server, tmp_path, clock).run((STATUS,))

    assert report.resources[0].mode == "incremental"
    assert parse_qs(urlparse(server.queries[-1]).query)["date_from"] == ["2026-11-30T07:30:00Z"]
    records, _ = completed_records(tmp_path, STATUS)
    by_id = {record.evse_sgv_id: record for record in records}
    assert set(by_id) == {"sgv-evse-1", "sgv-evse-2"}
    assert by_id["sgv-evse-2"].updated_at == datetime(2026, 11, 30, 11, tzinfo=UTC)


def test_weekly_full_sync_removes_records_that_disappeared(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(10)})
    clock = Clock()
    make_sync(server, tmp_path, clock).run((STATUS,))

    clock.advance(days=7)
    server.data["evses/operational_status"] = statuses(9, start=2)
    report = make_sync(server, tmp_path, clock).run((STATUS,))

    assert report.resources[0].mode == "full"
    records, _ = completed_records(tmp_path, STATUS)
    assert "sgv-evse-1" not in {record.evse_sgv_id for record in records}
    assert len(records) == 9


def test_newer_records_win_even_with_fractional_seconds(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": [status_item(1, "2026-11-30T09:00:00Z")]})
    clock = Clock()
    make_sync(server, tmp_path, clock).run((STATUS,))

    clock.advance(hours=1)
    server.data["evses/operational_status"] = [status_item(1, "2026-11-30T09:00:00.500000Z")]
    make_sync(server, tmp_path, clock).run((STATUS,))

    [record], _ = completed_records(tmp_path, STATUS)
    assert record.updated_at.microsecond == 500000


# --- Recorridos completos sospechosos y bloqueos ---------------------------------------------


@pytest.mark.parametrize(
    ("items", "policy", "reason"),
    [
        ([], {}, "vacío"),
        (statuses(3), {"minimum_first_full_records": 10}, "mínimo 10"),
        ([*statuses(3), {"id": "roto"}], {"maximum_full_rejection_ratio": 0.1}, "rechazos"),
    ],
)
def test_suspicious_first_full_syncs_are_refused(tmp_path, items, policy, reason) -> None:
    server = FakeReve({"evses/operational_status": items})

    report = make_sync(server, tmp_path, Clock(), **policy).run((STATUS,))

    assert (report.outcome, report.exit_code) == (Outcome.REVIEW, ExitCode.REVIEW)
    assert reason in report.resources[0].blocked
    assert completed_records(tmp_path, STATUS) == ([], None)


def test_a_sharp_drop_blocks_the_resource_until_reviewed_and_accepted(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(10)})
    clock = Clock()
    make_sync(server, tmp_path, clock).run((STATUS,))

    clock.advance(days=7)
    server.data["evses/operational_status"] = statuses(1)
    refused = make_sync(server, tmp_path, clock).run((STATUS,))
    assert refused.exit_code == ExitCode.REVIEW
    assert len(completed_records(tmp_path, STATUS)[0]) == 10

    # Bloqueado: no repite el recorrido ni gasta cuota hasta la revisión.
    clock.advance(hours=2)
    again = make_sync(server, tmp_path, clock).run((STATUS,))
    assert (again.requests, again.exit_code) == (0, ExitCode.REVIEW)

    assert unblock_resource(tmp_path, STATUS, discard_progress=False)
    accepted = make_sync(server, tmp_path, clock, accept_drop=True).run((STATUS,))
    assert accepted.outcome is Outcome.COMPLETED
    assert len(completed_records(tmp_path, STATUS)[0]) == 1


def test_repeated_contract_errors_block_after_three_attempts(tmp_path) -> None:
    server = FakeReve({})
    server.raw = b'{"no": "es una lista"}'
    clock = Clock()
    codes = []
    for _ in range(5):
        codes.append(make_sync(server, tmp_path, clock).run((STATUS,)).exit_code)
        clock.advance(hours=2)

    assert len(server.queries) == 3
    assert codes == [ExitCode.REVIEW] * 5
    assert "falló 3 veces" in load_resource_state(tmp_path, STATUS).blocked.reason


def test_transient_errors_are_retried_a_bounded_number_of_times(tmp_path) -> None:
    server = FakeReve({})
    server.fail_with = 503
    clock = Clock()
    codes = []
    for _ in range(12):
        codes.append(make_sync(server, tmp_path, clock).run((STATUS,)).exit_code)
        clock.advance(hours=2)

    assert len(server.queries) == 10
    assert codes[:9] == [ExitCode.TEMPORARY] * 9
    assert codes[9:] == [ExitCode.REVIEW] * 3


def test_endless_pagination_blocks_instead_of_raising(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(10 * REVE_PAGE_LIMIT)})

    report = make_sync(server, tmp_path, Clock(), maximum_pages=3).run((STATUS,))

    assert report.exit_code == ExitCode.REVIEW
    assert "paginación" in report.resources[0].blocked


def test_a_blocked_resource_does_not_stop_the_others(tmp_path) -> None:
    server = FakeReve(
        {
            "evses/operational_status": [],
            "connectors/tariffs": [
                {"connector_id": "c", "last_tariff_updated": "2026-11-29T11:00:00Z", "tariffs": []}
            ],
        }
    )

    report = make_sync(server, tmp_path, Clock()).run((STATUS, ReveResource.CONNECTOR_TARIFFS))

    assert report.exit_code == ExitCode.REVIEW
    assert report.resources[0].blocked
    assert report.resources[1].completed


def test_corrupt_or_hand_edited_state_fails_in_a_controlled_way(tmp_path) -> None:
    state_path(tmp_path, STATUS).write_text('{"version": 1, "pending": {"next_page": 0}}', "utf-8")

    with pytest.raises(ReveError, match="no es válido"):
        load_resource_state(tmp_path, STATUS)


# --- Cerrojo ---------------------------------------------------------------------------------


def test_concurrent_runs_are_refused_and_abandoned_locks_recovered(tmp_path) -> None:
    server = FakeReve({"evses/operational_status": statuses(2)})
    clock = Clock()
    lock = tmp_path / LOCK_NAME
    lock.write_text(json.dumps({"created_at": "2026-11-30T07:30:00Z", "token": "otro"}), "utf-8")

    busy = make_sync(server, tmp_path, clock).run((STATUS,))
    assert (busy.requests, busy.exit_code) == (0, ExitCode.TEMPORARY)
    assert lock.exists()

    clock.advance(hours=3)
    recovered = make_sync(server, tmp_path, clock).run((STATUS,))
    assert recovered.outcome is Outcome.COMPLETED
    assert not lock.exists()
