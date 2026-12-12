"""El diagnóstico no acepta un HTTP 200 vacío, truncado o con formato incorrecto."""

import importlib.util
import io
import json
import sys
from pathlib import Path

import pytest

from fuelshift_data.charging.ripree import RIPREE_EXPORT_BODY, RIPREE_EXPORT_URL, RipreeHttpClient
from fuelshift_data.download import DEFAULT_USER_AGENT, MITECO_STATIONS_URL, HttpClientConfig

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/diagnose_official_sources.py"
SPEC = importlib.util.spec_from_file_location("source_connectivity_diagnostic", SCRIPT)
diagnostic = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = diagnostic
SPEC.loader.exec_module(diagnostic)

MITECO = json.dumps(
    {"ResultadoConsulta": "OK", "Fecha": "12/12/2026 10:00:00", "ListaEESSPrecio": [{"id": 1}]}
).encode()


class Response:
    def __init__(self, content, status=200, **headers):
        self.content = io.BytesIO(content)
        self.status = status
        self.headers = headers

    def read(self, size):
        return self.content.read(size)

    def getheader(self, name):
        return self.headers.get(name)


class Connection:
    def __init__(self, response):
        self.response = response
        self.closed = False

    def request(self, *args, **kwargs):
        pass

    def getresponse(self):
        return self.response

    def close(self):
        self.closed = True


def test_configuration_matches_production():
    miteco, ripree = diagnostic.SOURCES
    config = HttpClientConfig()
    client = RipreeHttpClient()
    assert (miteco.url, miteco.timeout, len(miteco.pauses) + 1, miteco.maximum_bytes) == (
        MITECO_STATIONS_URL,
        config.timeout_seconds,
        config.max_attempts,
        config.maximum_response_bytes,
    )
    assert miteco.pauses == tuple(
        config.backoff_seconds * 2**attempt for attempt in range(config.max_attempts - 1)
    )
    assert (ripree.url, ripree.body, ripree.timeout, len(ripree.pauses) + 1) == (
        RIPREE_EXPORT_URL,
        RIPREE_EXPORT_BODY,
        client._timeout,
        client._attempts,
    )
    assert ripree.maximum_bytes == client._maximum
    assert diagnostic.USER_AGENT == DEFAULT_USER_AGENT


@pytest.mark.parametrize("declared", [None, "7"])
def test_reads_complete_body_and_hashes_it(tmp_path, declared):
    response = Response(b"payload", **({"Content-Length": declared} if declared else {}))
    result = diagnostic.read_complete(response, tmp_path / "download", 10)
    assert result["bytes"] == 7
    assert len(result["sha256"]) == 64
    assert (tmp_path / "download").read_bytes() == b"payload"


@pytest.mark.parametrize(
    "body,declared,maximum", [(b"", None, 10), (b"abc", "5", 10), (b"excess", None, 3)]
)
def test_rejects_empty_truncated_and_oversized_downloads(tmp_path, body, declared, maximum):
    response = Response(body, **({"Content-Length": declared} if declared else {}))
    with pytest.raises(ValueError):
        diagnostic.read_complete(response, tmp_path / "download", maximum)


def test_inspects_all_csv_rows_not_just_header(tmp_path):
    path = tmp_path / "ripree"
    path.write_text("COD.INSTALACION;LATITUD;LONGITUD\n1;40;-3\n2;41\n", encoding="utf-16-le")
    with pytest.raises(ValueError, match="incompleta"):
        diagnostic.inspect_format(diagnostic.SOURCES[1], path)
    path.write_text("COD.INSTALACION;LATITUD;LONGITUD\n1;40;-3\n", encoding="utf-16-le")
    assert diagnostic.inspect_format(diagnostic.SOURCES[1], path)["records"] == 1


@pytest.mark.parametrize("source", diagnostic.SOURCES)
def test_exhausted_network_retries_keep_failure_and_stage(tmp_path, monkeypatch, source):
    pauses = []
    attempts = []

    def fail(host, timeout, state):
        state["phase"] = "tcp"
        attempts.append(timeout)
        raise TimeoutError("sin conexión")

    monkeypatch.setattr(diagnostic, "connect", fail)
    monkeypatch.setattr(diagnostic.time, "sleep", pauses.append)
    result = diagnostic.diagnose(source, tmp_path)
    assert not result["ok"]
    assert result["phase"] == "tcp"
    assert attempts == [source.timeout] * (len(source.pauses) + 1)
    assert pauses == list(source.pauses)


@pytest.mark.parametrize("status,expected_attempts", [(503, 2), (403, 1)])
def test_http_retries_only_transient_errors(tmp_path, monkeypatch, status, expected_attempts):
    connections = [
        Connection(Response(b"", status)),
        Connection(
            Response(
                MITECO, **{"Content-Type": "application/json", "Content-Length": str(len(MITECO))}
            )
        ),
    ]
    calls = []

    def connect(host, timeout, state):
        calls.append(host)
        return connections[len(calls) - 1]

    monkeypatch.setattr(diagnostic, "connect", connect)
    monkeypatch.setattr(diagnostic.time, "sleep", lambda seconds: None)
    result = diagnostic.diagnose(diagnostic.SOURCES[0], tmp_path)
    assert len(calls) == expected_attempts
    assert result["ok"] == (status == 503)
    assert all(connection.closed for connection in connections[:expected_attempts])


@pytest.mark.parametrize(
    "body,media_type",
    [(b"<html>error</html>", "text/html"), (b'{"ResultadoConsulta":"ERROR"}', "application/json")],
)
def test_http_200_with_wrong_content_stays_failed(tmp_path, monkeypatch, body, media_type):
    connection = Connection(Response(body, **{"Content-Type": media_type}))
    monkeypatch.setattr(diagnostic, "connect", lambda *args: connection)
    result = diagnostic.diagnose(diagnostic.SOURCES[0], tmp_path)
    assert not result["ok"]
    assert result["attempt"] == 1


@pytest.mark.parametrize(
    "failed_source,ip_failure", [(None, False), ("MITECO", False), (None, True)]
)
def test_main_checks_both_sources_and_cleans_downloads(
    tmp_path, monkeypatch, failed_source, ip_failure
):
    checked = []
    directories = []
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))

    def diagnose(source, directory):
        checked.append(source.name)
        directories.append(directory)
        (directory / source.name).write_bytes(b"datos temporales")
        return {
            "source": source.name,
            "phase": "complete",
            "seconds": 1,
            "ok": source.name != failed_source,
        }

    def outgoing_ip():
        if ip_failure:
            raise TimeoutError("servicio de IP no disponible")
        return "192.0.2.1"

    monkeypatch.setattr(diagnostic, "diagnose", diagnose)
    monkeypatch.setattr(diagnostic, "outgoing_ip", outgoing_ip)
    assert diagnostic.main() == (1 if failed_source or ip_failure else 0)
    assert set(checked) == {"MITECO", "RIPREE"}
    assert all(not directory.exists() for directory in directories)
    assert "MITECO" in summary.read_text(encoding="utf-8")
    assert "RIPREE" in summary.read_text(encoding="utf-8")
