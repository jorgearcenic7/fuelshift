"""Diagnóstico temporal sin dependencias, credenciales ni publicación de datos.

Conserva peticiones, timeouts de socket, reintentos y límites de producción.
Los cuerpos se comprueban completos en una carpeta temporal que se elimina al salir.
La comprobación de formato no sustituye los controles de calidad del publicador.
"""

import csv
import hashlib
import http.client
import ipaddress
import json
import os
import platform
import socket
import ssl
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

USER_AGENT = "FuelShift/0.1 (+https://github.com/jorgearcenic7/fuelshift)"


@dataclass(frozen=True)
class Source:
    name: str
    url: str
    timeout: int
    pauses: tuple[int, ...]
    media_type: str
    maximum_bytes: int
    body: bytes | None = None


SOURCES = (
    Source(
        "MITECO",
        "https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/"
        "PreciosCarburantes/EstacionesTerrestres/",
        45,
        (1, 2),
        "application/json",
        50 * 1024 * 1024,
    ),
    Source(
        "RIPREE",
        "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/GenerarExcel",
        180,
        (5,),
        "text/csv",
        150 * 1024 * 1024,
        b'{"soloConsolidado":true}',
    ),
)


def emit(source: str, phase: str, **details: object) -> None:
    print(
        json.dumps(
            {"at": datetime.now(UTC).isoformat(), "source": source, "phase": phase, **details},
            ensure_ascii=False,
        ),
        flush=True,
    )


def elapsed(start: float) -> float:
    return round(time.monotonic() - start, 3)


class HttpFailure(Exception):
    def __init__(self, status: int) -> None:
        super().__init__(f"HTTP {status}")
        self.retryable = status == 429 or 500 <= status < 600


def connect(host: str, timeout: int, state: dict) -> http.client.HTTPSConnection:
    """Separar DNS, TCP y TLS, manteniendo verificación de certificado y hostname."""
    state["phase"] = "dns"
    start = time.monotonic()
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    emit(
        state["source"],
        "dns",
        seconds=elapsed(start),
        addresses=sorted({address[4][0] for address in addresses}),
    )
    state["phase"] = "tcp"
    last_error = OSError("DNS no devolvió direcciones")
    for family, kind, protocol, _, address in addresses:
        sock = socket.socket(family, kind, protocol)
        sock.settimeout(timeout)
        start = time.monotonic()
        try:
            sock.connect(address)
        except OSError as error:
            sock.close()
            last_error = error
            emit(state["source"], "tcp", ip=address[0], seconds=elapsed(start), error=str(error))
            continue
        emit(state["source"], "tcp", ip=address[0], seconds=elapsed(start))
        state["phase"] = "tls"
        start = time.monotonic()
        try:
            secured = ssl.create_default_context().wrap_socket(sock, server_hostname=host)
        except OSError:
            sock.close()
            raise
        emit(
            state["source"],
            "tls",
            seconds=elapsed(start),
            version=secured.version(),
            cipher=secured.cipher()[0],
            certificate_expires=secured.getpeercert().get("notAfter"),
        )
        connection = http.client.HTTPSConnection(host, timeout=timeout)
        connection.sock = secured
        return connection
    raise last_error


def read_complete(response: http.client.HTTPResponse, path: Path, maximum: int) -> dict:
    """Detectar cuerpos vacíos, sobredimensionados o truncados, incluso tras HTTP 200."""
    expected = response.getheader("Content-Length")
    digest = hashlib.sha256()
    size = 0
    with path.open("wb") as target:
        while chunk := response.read(min(1024 * 1024, maximum + 1 - size)):
            size += len(chunk)
            if size > maximum:
                raise ValueError(f"El cuerpo supera {maximum} bytes")
            digest.update(chunk)
            target.write(chunk)
    if not size:
        raise ValueError("Cuerpo vacío")
    if expected is not None and size != int(expected):
        raise ValueError(f"Cuerpo truncado: {size} bytes recibidos; {expected} declarados")
    return {"bytes": size, "content_length": expected, "sha256": digest.hexdigest()}


def inspect_format(source: Source, path: Path) -> dict:
    if source.name == "MITECO":
        payload = json.loads(path.read_bytes())
        if not isinstance(payload, dict) or payload.get("ResultadoConsulta") != "OK":
            raise ValueError("MITECO no devolvió ResultadoConsulta=OK")
        records = payload.get("ListaEESSPrecio")
        if (
            not isinstance(records, list)
            or not records
            or not all(isinstance(record, dict) for record in records)
        ):
            raise ValueError("MITECO no devolvió una lista de estaciones válida")
        return {"records": len(records), "official_date": payload.get("Fecha")}
    with path.open("rb") as content:
        prefix = content.read(4)
    if prefix.startswith((b"\xff\xfe", b"\xfe\xff")):
        encoding = "utf-16"
    else:
        encoding = "utf-16-le" if len(prefix) >= 2 and prefix[1] == 0 else "utf-8-sig"
    with path.open(encoding=encoding, newline="") as content:
        reader = csv.reader(content, delimiter=";", strict=True)
        header = next(reader, [])
        if not {"COD.INSTALACION", "LATITUD", "LONGITUD"}.issubset(header):
            raise ValueError("RIPREE no devolvió las columnas identificativas del CSV")
        count = 0
        for row in reader:
            if not row or row == [""]:
                continue
            if len(row) != len(header):
                raise ValueError(f"RIPREE: fila {reader.line_num} incompleta")
            count += 1
    if not count:
        raise ValueError("CSV sin registros")
    return {"records": count, "encoding": encoding, "columns": len(header)}


def diagnose(source: Source, directory: Path) -> dict:
    started = time.monotonic()
    state = {"source": source.name, "phase": "dns", "ok": False}
    url = urlsplit(source.url)
    emit(
        source.name,
        "configuration",
        url=source.url,
        timeout=source.timeout,
        attempts=len(source.pauses) + 1,
        pauses=source.pauses,
    )
    for attempt in range(len(source.pauses) + 1):
        connection = None
        for key in ("http", "bytes", "content_length", "sha256"):
            state.pop(key, None)
        state["attempt"] = attempt + 1
        retryable = True
        emit(source.name, "attempt", number=attempt + 1)
        try:
            connection = connect(url.hostname, source.timeout, state)
            state["phase"] = "http"
            headers = {"Accept": source.media_type, "User-Agent": USER_AGENT}
            if source.body is not None:
                headers["Content-Type"] = "application/json"
            start = time.monotonic()
            connection.request(
                "POST" if source.body is not None else "GET",
                url.path,
                body=source.body,
                headers=headers,
            )
            response = connection.getresponse()
            state["http"] = response.status
            emit(
                source.name,
                "http",
                seconds=elapsed(start),
                status=response.status,
                content_type=response.getheader("Content-Type"),
                content_length=response.getheader("Content-Length"),
                location=response.getheader("Location"),
            )
            if response.status != 200:
                raise HttpFailure(response.status)
            media_type = (response.getheader("Content-Type") or "").split(";", 1)[0].strip()
            if media_type != source.media_type:
                raise ValueError(f"Content-Type inesperado: {media_type}")
            state["phase"] = "body"
            start = time.monotonic()
            path = directory / source.name
            state.update(read_complete(response, path, source.maximum_bytes))
            emit(
                source.name,
                "body",
                seconds=elapsed(start),
                bytes=state["bytes"],
                sha256=state["sha256"],
            )
            state["phase"] = "format"
            state.update(inspect_format(source, path))
            state.update(ok=True, phase="complete", error="")
            break
        except (OSError, http.client.HTTPException, HttpFailure, ValueError, csv.Error) as error:
            state["error"] = f"{type(error).__name__}: {error}"
            emit(source.name, state["phase"], attempt=attempt + 1, error=state["error"])
            retryable = (
                error.retryable
                if isinstance(error, HttpFailure)
                else not isinstance(error, (ValueError, csv.Error))
            )
        finally:
            if connection is not None:
                connection.close()
        if not retryable or attempt == len(source.pauses):
            break
        time.sleep(source.pauses[attempt])
    state["seconds"] = elapsed(started)
    emit(
        source.name,
        "result",
        **{key: value for key, value in state.items() if key not in {"source", "phase"}},
        last_phase=state["phase"],
    )
    return state


def outgoing_ip() -> str:
    # Solo se envía una petición pública sin cabeceras ni credenciales del repositorio.
    with urlopen("https://api.ipify.org?format=json", timeout=10) as response:
        address = str(ipaddress.ip_address(json.loads(response.read(1024))["ip"]))
    emit("runner", "outgoing_ip", ip=address, service="api.ipify.org")
    return address


def write_summary(results: list[dict], address: str) -> None:
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary:
        return
    rows = [
        "### Diagnóstico de fuentes oficiales",
        f"Runner: {os.environ.get('RUNNER_OS', platform.system())} / {platform.machine()}. "
        f"IP de salida observada hacia ipify: {address}.",
        "Timeouts de socket y reintentos de producción; certificados TLS verificados. "
        "Sin publicación ni artefactos. Las IP de salida pueden variar según el destino.",
        "",
        "| Fuente | Descarga completa y formato | Última fase | HTTP | Bytes | Segundos | Error |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for result in results:
        error = result.get("error", "").replace("|", "/").replace("\n", " ")
        rows.append(
            f"| {result['source']} | {'OK' if result['ok'] else 'FALLO'} | {result['phase']} | "
            f"{result.get('http', '—')} | {result.get('bytes', '—')} | {result['seconds']} | "
            f"{error} |"
        )
    with Path(summary).open("a", encoding="utf-8") as target:
        target.write("\n".join(rows) + "\n")


def main() -> int:
    emit(
        "runner",
        "environment",
        os=platform.platform(),
        architecture=platform.machine(),
        python=platform.python_version(),
        openssl=ssl.OPENSSL_VERSION,
        proxies_present=any(
            os.environ.get(key)
            for key in (
                "HTTP_PROXY",
                "HTTPS_PROXY",
                "ALL_PROXY",
                "http_proxy",
                "https_proxy",
                "all_proxy",
            )
        ),
    )
    address = "no disponible"
    try:
        address = outgoing_ip()
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException) as error:
        emit("runner", "outgoing_ip", error=str(error))
    with tempfile.TemporaryDirectory(
        prefix="fuelshift-network-", dir=os.environ.get("RUNNER_TEMP")
    ) as temporary:
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda source: diagnose(source, Path(temporary)), SOURCES))
    write_summary(results, address)
    return 0 if all(result["ok"] for result in results) and address != "no disponible" else 1


if __name__ == "__main__":
    raise SystemExit(main())
