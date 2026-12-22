"""Salida UE opcional para MITECO (docs/salida-ue.md)."""

import io
from datetime import UTC, date, datetime
from email.message import Message

import pytest

from fuelshift_data import monthly_history
from fuelshift_data.charging.ripree import RIPREE_EXPORT_URL, RipreeHttpClient
from fuelshift_data.download import MITECO_STATIONS_URL, MitecoHttpClient
from fuelshift_data.egress import EGRESS_TOKEN_ENV, EGRESS_URL_ENV, official_request

TOKEN = "t" * 40
EGRESS = "https://fuelshift-salida-ue.example.workers.dev"
HEADERS = {"Accept": "application/json", "User-Agent": "FuelShift/0.1"}


class FakeResponse(io.BytesIO):
    def __init__(self, content: bytes, content_type: str, **extra: str) -> None:
        super().__init__(content)
        self.status = 200
        self.headers = Message()
        self.headers["Content-Type"] = content_type
        for name, value in extra.items():
            self.headers[name] = value


def recording_opener(response: FakeResponse, requests: list):
    def opener(request, *, timeout):
        requests.append(request)
        return response

    return opener


@pytest.fixture
def egress(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(EGRESS_URL_ENV, EGRESS)
    monkeypatch.setenv(EGRESS_TOKEN_ENV, TOKEN)


def test_sin_configuracion_la_peticion_va_directa_a_miteco() -> None:
    request = official_request(MITECO_STATIONS_URL, headers=HEADERS, environ={})

    assert request.full_url == MITECO_STATIONS_URL
    assert not request.has_header("Authorization")
    assert request.get_method() == "GET"


def test_con_salida_conserva_ruta_consulta_cuerpo_y_metodo() -> None:
    request = official_request(
        "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/GenerarExcel?a=1",
        headers={"Content-Type": "application/json"},
        data=b"{}",
        method="POST",
        environ={EGRESS_URL_ENV: f" {EGRESS}/ ", EGRESS_TOKEN_ENV: f" {TOKEN} "},
    )

    assert request.full_url == f"{EGRESS}/Ripree/ExportarInstalaciones/GenerarExcel?a=1"
    assert request.get_header("Authorization") == f"Bearer {TOKEN}"
    assert request.get_header("Content-type") == "application/json"
    assert request.data == b"{}"
    assert request.get_method() == "POST"


@pytest.mark.parametrize(
    ("url", "egress", "token", "message"),
    [
        ("https://otro.example/x", EGRESS, TOKEN, "solo admite"),
        ("http://energia.serviciosmin.gob.es/x", EGRESS, TOKEN, "solo admite"),
        (MITECO_STATIONS_URL, "http://salida.example", TOKEN, "origen https"),
        (MITECO_STATIONS_URL, f"{EGRESS}/ruta", TOKEN, "origen https"),
        (MITECO_STATIONS_URL, f"{EGRESS}?a=1", TOKEN, "origen https"),
        (MITECO_STATIONS_URL, "https://u:p@salida.example", TOKEN, "origen https"),
        (MITECO_STATIONS_URL, EGRESS, "", "al menos 32"),
        (MITECO_STATIONS_URL, EGRESS, "corto", "al menos 32"),
    ],
)
def test_rechaza_configuraciones_inseguras(url: str, egress: str, token: str, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        official_request(
            url, headers=HEADERS, environ={EGRESS_URL_ENV: egress, EGRESS_TOKEN_ENV: token}
        )


@pytest.mark.usefixtures("egress")
def test_miteco_sale_por_la_ue_y_registra_la_url_oficial() -> None:
    requests: list = []
    client = MitecoHttpClient(
        opener=recording_opener(FakeResponse(b"{}", "application/json"), requests),
        now=lambda: datetime(2026, 12, 21, tzinfo=UTC),
    )

    dataset = client.download()

    assert requests[0].full_url.startswith(f"{EGRESS}/ServiciosRestCarburantes/")
    assert requests[0].get_header("Authorization") == f"Bearer {TOKEN}"
    assert dataset.source_url == MITECO_STATIONS_URL


@pytest.mark.usefixtures("egress")
def test_ripree_sale_por_la_ue_y_registra_la_url_oficial() -> None:
    requests: list = []
    client = RipreeHttpClient(
        opener=recording_opener(FakeResponse(b"a;b\n", "text/csv"), requests),
        now=lambda: datetime(2026, 12, 21, tzinfo=UTC),
    )

    export = client.download()

    assert requests[0].full_url == f"{EGRESS}/Ripree/ExportarInstalaciones/GenerarExcel"
    assert requests[0].get_method() == "POST"
    assert export.source_url == RIPREE_EXPORT_URL


@pytest.mark.usefixtures("egress")
def test_historico_mensual_sale_por_la_ue() -> None:
    requests: list = []

    content = monthly_history.download(
        date(2026, 12, 1),
        opener=recording_opener(FakeResponse(b"{}", "application/json"), requests),
    )

    assert content == b"{}"
    assert requests[0].full_url == (
        f"{EGRESS}/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestresHist/01-12-2026"
    )


def test_reve_va_por_su_ruta_de_la_salida_ue():
    env = {EGRESS_URL_ENV: "https://salida.example.workers.dev", EGRESS_TOKEN_ENV: "t" * 40}
    request = official_request(
        "https://www.mapareve.es/api/external/v1/connectors/tariffs?limit=100&page=1",
        headers={"x-api-key": "clave"},
        environ=env,
    )
    assert request.full_url == (
        "https://salida.example.workers.dev/reve/connectors/tariffs?limit=100&page=1"
    )
    assert request.get_header("X-api-key") == "clave"
    assert request.get_header("Authorization") == "Bearer " + "t" * 40
