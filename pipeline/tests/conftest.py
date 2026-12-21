import copy
import json
from collections.abc import Callable
from pathlib import Path

import pytest


@pytest.fixture(autouse=True)
def _sin_salida_ue(monkeypatch: pytest.MonkeyPatch) -> None:
    """Las pruebas nunca heredan la salida UE del entorno (docs/salida-ue.md)."""
    monkeypatch.delenv("FUELSHIFT_EGRESS_URL", raising=False)
    monkeypatch.delenv("FUELSHIFT_EGRESS_TOKEN", raising=False)


@pytest.fixture
def valid_payload_path() -> Path:
    return Path(__file__).parent / "fixtures" / "miteco_valid.json"


@pytest.fixture
def valid_payload(valid_payload_path: Path) -> dict[str, object]:
    return json.loads(valid_payload_path.read_text(encoding="utf-8"))


@pytest.fixture
def payload_factory(valid_payload: dict[str, object]) -> Callable[[], dict[str, object]]:
    def factory() -> dict[str, object]:
        return copy.deepcopy(valid_payload)

    return factory


# --- Recarga (RIPREE/REVE) -------------------------------------------------------------------

RIPREE_BASE_ROW = {
    "COMUNIDAD AUTONOMA": "Madrid, Comunidad de",
    "PROVINCIA": "Madrid",
    "MUNICIPIO": "Madrid",
    "LATITUD": '="40.4168000"',
    "LONGITUD": '="-3.7038000"',
    "NOMBRE INSTALACION": "Emplazamiento sintético",
    "DIRECCIÓN": "Calle de Ejemplo 1",
    "CODIGO POSTAL": '="28001"',
    "LOCALIZACION": '="EN LA CALLE"',
    "TIPO HORARIO APERTURA": " 24/7",
    "HORARIO APERTURA": "",
    "NOMBRE OPERADOR": "Operador sintético de pruebas",
    "COD.OPERADOR": "ES*FSX",
    "TIPOS DE SERVICIOS": "",
    "COD.INSTALACION": "2026000001",
    "ID. PUNTO DE RECARGA": "ES*FSX*E0001",
    "ACCESIBILIDAD": "SI",
    "ESTATUS": "",
    "METODOS DE PAGOS": "LECTOR RFID, PAGO CON TARJETA DE CRÉDITO",
    "RESTRICCIONES DE PARKING": "",
    "COD. PUNTO DE RECARGA": "COD20260000000001PR00000001",
    "ID. CONECTOR": "1",
    "TIPO CONECTOR": "IEC_62196_T2_COMBO",
    "TIPO DE CARGA": "DC",
    "FORMATO": "Cable",
    "POTENCIA MAXIMA": "150,00 kW",
    "VOLTAJE": "920 V",
    "INTENSIDAD": "200,00 A",
    "FECHA DE ULTIMA MODIFICACION": "29/11/2026 9:05:00",
}


@pytest.fixture
def ripree_row() -> Callable[..., dict[str, str]]:
    def factory(**overrides: str) -> dict[str, str]:
        row = dict(RIPREE_BASE_ROW)
        for key, value in overrides.items():
            row[RIPREE_ALIASES.get(key, key)] = value
        return row

    return factory


# Alias en Python para las columnas oficiales con espacios o puntos.
RIPREE_ALIASES = {
    "site": "COD.INSTALACION",
    "evse": "ID. PUNTO DE RECARGA",
    "registry": "COD. PUNTO DE RECARGA",
    "connector": "ID. CONECTOR",
    "standard": "TIPO CONECTOR",
    "power_type": "TIPO DE CARGA",
    "format": "FORMATO",
    "power": "POTENCIA MAXIMA",
    "voltage": "VOLTAJE",
    "amperage": "INTENSIDAD",
    "province": "PROVINCIA",
    "postal_code": "CODIGO POSTAL",
    "latitude": "LATITUD",
    "longitude": "LONGITUD",
    "hours_kind": "TIPO HORARIO APERTURA",
    "hours": "HORARIO APERTURA",
    "payments": "METODOS DE PAGOS",
    "services": "TIPOS DE SERVICIOS",
    "name": "NOMBRE INSTALACION",
    "updated": "FECHA DE ULTIMA MODIFICACION",
}


@pytest.fixture
def ripree_csv() -> Callable[..., bytes]:
    """Codificar filas como la exportación real: UTF-16LE sin BOM, «;» y CRLF."""

    def encode(rows: list[dict[str, str]], encoding: str = "utf-16-le") -> bytes:
        columns = list(RIPREE_BASE_ROW)
        lines = [";".join(columns)] + [";".join(row[column] for column in columns) for row in rows]
        return ("\r\n".join(lines) + "\r\n").encode(encoding)

    return encode


@pytest.fixture
def reve_fixture() -> Callable[[str], list[dict[str, object]]]:
    def load(name: str) -> list[dict[str, object]]:
        path = Path(__file__).parent / "fixtures" / "reve" / f"{name}.json"
        return json.loads(path.read_text(encoding="utf-8"))

    return load
