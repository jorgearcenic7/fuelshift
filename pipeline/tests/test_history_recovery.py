"""Recuperación de días del histórico diario desde el histórico oficial de MITECO."""

import io
import json
from datetime import UTC, date, datetime
from email.message import Message
from pathlib import Path

import pytest

from fuelshift_data import history_recovery
from fuelshift_data.download import MitecoHttpClient
from fuelshift_data.exceptions import FuelShiftDataError
from fuelshift_data.history_recovery import (
    download_day,
    historical_url,
    main,
    recovery_days,
)
from fuelshift_data.validation import QualityThresholds

DAY = date(2026, 12, 10)
TODAY = date(2026, 12, 21)
SMALL = QualityThresholds(minimum_station_count=1)


class FakeResponse(io.BytesIO):
    status = 200

    def __init__(self, content: bytes) -> None:
        super().__init__(content)
        self.headers = Message()
        self.headers["Content-Type"] = "application/json; charset=utf-8"


def client_for(payload: dict[str, object], requests: list) -> MitecoHttpClient:
    content = json.dumps(payload).encode()

    def opener(request, *, timeout):
        requests.append(request)
        return FakeResponse(content)

    return MitecoHttpClient(
        url=historical_url(DAY),
        opener=opener,
        now=lambda: datetime(2026, 12, 21, 22, 0, tzinfo=UTC),
    )


def test_lista_los_dias_del_intervalo_incluidos_los_extremos() -> None:
    days = recovery_days(date(2026, 12, 10), date(2026, 12, 20), today=TODAY)

    assert days[0] == date(2026, 12, 10)
    assert days[-1] == date(2026, 12, 20)
    assert len(days) == 11


@pytest.mark.parametrize(
    ("first", "last", "message"),
    [
        (date(2026, 12, 20), date(2026, 12, 10), "posterior"),
        (date(2006, 12, 31), date(2007, 1, 1), "01/01/2007"),
        (date(2026, 12, 20), TODAY, "días pasados"),
        (date(2026, 10, 1), date(2026, 11, 30), "Como máximo"),
    ],
)
def test_rechaza_intervalos_no_validos(first: date, last: date, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        recovery_days(first, last, today=TODAY)


def test_url_oficial_del_historico() -> None:
    assert historical_url(DAY).endswith("/PreciosCarburantes/EstacionesTerrestresHist/10-12-2026")


def test_publica_el_dia_con_la_ingesta_completa_y_la_url_del_historico(
    tmp_path: Path, payload_factory
) -> None:
    payload = payload_factory()
    payload["Fecha"] = "10/12/2026 0:00:00"
    requests: list = []

    report = download_day(
        DAY, tmp_path / "dia", client=client_for(payload, requests), thresholds=SMALL
    )

    manifest = json.loads((tmp_path / "dia" / "manifest.json").read_text(encoding="utf-8"))
    assert requests[0].full_url == historical_url(DAY)
    assert manifest["source"]["url"] == historical_url(DAY)
    assert manifest["source"]["reported_at"]["raw"] == "10/12/2026 0:00:00"
    assert manifest["retrieved_at"] == "2026-12-21T22:00:00Z"
    assert report["accepted_station_count"] == manifest["station_count"]


@pytest.mark.parametrize("fecha", ["11/12/2026 0:00:00", "10/12/2026 9:30:00"])
def test_rechaza_una_fecha_que_no_es_la_pedida(tmp_path: Path, payload_factory, fecha: str) -> None:
    payload = payload_factory()
    payload["Fecha"] = fecha

    with pytest.raises(FuelShiftDataError, match="devolvió"):
        download_day(DAY, tmp_path / "dia", client=client_for(payload, []), thresholds=SMALL)


def test_cli_dias(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["dias", "--desde", "2026-12-19", "--hasta", "2026-12-20"], today=TODAY) == 0
    assert capsys.readouterr().out.split() == ["2026-12-19", "2026-12-20"]


def test_cli_rechaza_el_dia_en_curso(tmp_path: Path) -> None:
    code = main(["descargar", "--fecha", "2026-12-21", "--output", str(tmp_path)], today=TODAY)
    assert code == 1


def test_cli_descarga_e_informa(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    calls = []

    def fake_download(day: date, output: Path) -> dict[str, object]:
        calls.append((day, output))
        return {"accepted_station_count": 2}

    monkeypatch.setattr(history_recovery, "download_day", fake_download)

    code = main(["descargar", "--fecha", "2026-12-10", "--output", str(tmp_path)], today=TODAY)

    assert code == 0
    assert calls == [(DAY, tmp_path)]
    assert json.loads(capsys.readouterr().out) == {"accepted_station_count": 2}
