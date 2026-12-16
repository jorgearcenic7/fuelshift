"""Lectura en sombra del catálogo DATEX II de electrolineras publicado por la DGT."""

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import BinaryIO
from xml.etree import ElementTree as ET

from fuelshift_data.charging.models import ChargingSite, Connector, Evse, evse_match_key

_NS = "http://datex2.eu/schema/3/"
_D2 = f"{{{_NS}d2Payload}}"
_COM = f"{{{_NS}common}}"
_EGI = f"{{{_NS}energyInfrastructure}}"
_FAC = f"{{{_NS}facilities}}"
_LOC = f"{{{_NS}locationReferencing}}"
_LOCX = f"{{{_NS}locationExtension}}"
_XSI = "{http://www.w3.org/2001/XMLSchema-instance}"
_MAX_BYTES = 150 * 1024 * 1024
_MAX_SITES = 30_000


class DgtDatexError(ValueError):
    """El documento DATEX no satisface el contrato de observación."""


@dataclass(frozen=True, slots=True)
class DgtConnector:
    # DATEX no publica el identificador local del conector de RIPREE.
    connector_type: str
    charging_mode: str
    connector_format: str
    max_power_w: Decimal
    voltage_v: Decimal | None
    current_a: Decimal | None


@dataclass(frozen=True, slots=True)
class DgtPoint:
    point_id: str
    published_name: str
    connectors: tuple[DgtConnector, ...]
    auth_methods: tuple[str, ...] = ()

    @property
    def registry_candidate(self) -> str:
        return self.point_id

    @property
    def ocpi_candidate(self) -> str | None:
        pattern = r"^[A-Z]{2}\*?[A-Z0-9]{3}\*?E[A-Z0-9*.-]+$"
        return self.published_name if re.fullmatch(pattern, self.published_name, re.I) else None


@dataclass(frozen=True, slots=True)
class DgtSite:
    site_id: str
    name: str
    latitude: Decimal
    longitude: Decimal
    province: str
    points: tuple[DgtPoint, ...]
    operator_code: str | None = None
    operator_name: str | None = None
    address: str | None = None
    municipality: str | None = None
    region: str | None = None
    postal_code: str | None = None
    address_lines: tuple[str, ...] = ()
    hours_label: str | None = None
    hours_code: str | None = None
    accessible: bool | None = None
    accessibility_raw: str | None = None
    declared_updated_at: datetime | None = None
    site_type: str | None = None
    facilities: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class DgtPublication:
    publication_time: datetime
    sites: tuple[DgtSite, ...]


def _text(element: ET.Element, path: str) -> str:
    value = (element.findtext(path) or "").strip()
    if not value or len(value) > 1024:
        raise DgtDatexError(f"Campo DATEX requerido ausente o inválido: {path}")
    return value


def _optional_text(element: ET.Element, path: str) -> str | None:
    node = element.find(path)
    if node is None or node.get(_XSI + "nil") in {"true", "1"}:
        return None
    value = (node.text or "").strip()
    if len(value) > 1024:
        raise DgtDatexError(f"Campo DATEX opcional excesivo: {path}")
    return value or None


def _identifier(element: ET.Element) -> str:
    value = element.get("id", "")
    if (
        not value.strip()
        or len(value) > 128
        or any(ord(char) < 32 or ord(char) == 127 for char in value)
    ):
        raise DgtDatexError("Identificador DATEX ausente o inválido")
    return value


def _number(
    element: ET.Element, tag: str, minimum: int, maximum: int, *, optional: bool = False
) -> Decimal | None:
    raw = element.findtext(tag)
    if optional and raw is None:
        return None
    if not raw or len(raw) > 32:
        raise DgtDatexError(f"Número DATEX ausente o inválido: {tag}")
    try:
        value = Decimal(raw)
    except InvalidOperation as error:
        raise DgtDatexError(f"Número DATEX inválido: {tag}") from error
    if not value.is_finite() or not minimum <= value <= maximum:
        raise DgtDatexError(f"Número DATEX fuera de rango: {tag}")
    return value


def _connector(element: ET.Element) -> DgtConnector:
    power = _number(element, _EGI + "maxPowerAtSocket", 1, 4_000_000)
    assert power is not None
    return DgtConnector(
        _text(element, _EGI + "connectorType"),
        _text(element, _EGI + "chargingMode"),
        _text(element, _EGI + "connectorFormat"),
        power,
        _number(element, _EGI + "voltage", 0, 2000, optional=True),
        _number(element, _EGI + "maximumCurrent", 0, 4000, optional=True),
    )


def _site(element: ET.Element) -> DgtSite:
    location = f"{_FAC}locationReference"
    coordinates = f"{location}/{_LOC}coordinatesForDisplay"
    latitude = _number(element, f"{coordinates}/{_LOC}latitude", -90, 90)
    longitude = _number(element, f"{coordinates}/{_LOC}longitude", -180, 180)
    assert latitude is not None and longitude is not None
    if latitude == longitude == 0:
        raise DgtDatexError("Coordenadas DATEX nulas")
    address_node = (
        f"{location}/{_LOC}_locationReferenceExtension/{_LOC}facilityLocation/{_LOCX}address"
    )
    lines = tuple(
        line.text.strip()
        for line in element.findall(
            f"{address_node}/{_LOCX}addressLine/{_LOCX}text/{_COM}values/{_COM}value"
        )
        if line.text and line.text.strip()
    )

    def address_value(prefix: str) -> str | None:
        values = [line.partition(":")[2].strip() for line in lines if line.startswith(prefix + ":")]
        if len(values) > 1:
            raise DgtDatexError(f"Campo de dirección DATEX ambiguo: {prefix}")
        return (values[0] or None) if values else None

    province = address_value("Provincia")
    if not province or len(province) > 128:
        raise DgtDatexError("Falta una provincia DATEX inequívoca")

    points = []
    for station in element.findall(_EGI + "energyInfrastructureStation"):
        methods = tuple(
            method.text.strip()
            for method in station.findall(_EGI + "authenticationAndIdentificationMethods")
            if method.text and method.text.strip()
        )
        for point in station.findall(_EGI + "refillPoint"):
            if point.get(_XSI + "type") != _EGI + "ElectricChargingPoint":
                raise DgtDatexError("El punto DATEX no es de recarga eléctrica")
            connectors = tuple(_connector(c) for c in point.findall(_EGI + "connector"))
            if not connectors:
                raise DgtDatexError("Punto DATEX sin conectores")
            points.append(
                DgtPoint(
                    _identifier(point),
                    _text(point, f"{_FAC}name/{_COM}values/{_COM}value"),
                    connectors,
                    methods,
                )
            )
    if not points or len({point.point_id for point in points}) != len(points):
        raise DgtDatexError("Emplazamiento DATEX sin puntos o con identificadores duplicados")

    operator = element.find(_FAC + "operator")
    hours = element.find(_FAC + "operatingHours")
    accessibility = _optional_text(element, _FAC + "accessibility")
    updated = _optional_text(element, _FAC + "lastUpdated")
    try:
        declared_updated_at = datetime.fromisoformat(updated) if updated else None
    except ValueError as error:
        raise DgtDatexError("Fecha declarada del emplazamiento DATEX inválida") from error
    if declared_updated_at is not None and declared_updated_at.utcoffset() is None:
        raise DgtDatexError("Fecha declarada del emplazamiento DATEX sin zona horaria")

    return DgtSite(
        _identifier(element),
        _text(element, f"{_FAC}name/{_COM}values/{_COM}value"),
        latitude,
        longitude,
        province,
        tuple(points),
        operator_code=operator.get("id") if operator is not None else None,
        operator_name=_optional_text(
            element, f"{_FAC}operator/{_FAC}name/{_COM}values/{_COM}value"
        ),
        address=address_value("Dirección"),
        municipality=address_value("Municipio"),
        region=address_value("Comunidad Autónoma"),
        postal_code=_optional_text(element, f"{address_node}/{_LOCX}postcode"),
        address_lines=lines,
        hours_label=_optional_text(element, f"{_FAC}operatingHours/{_FAC}label"),
        hours_code=hours.get("id") if hours is not None else None,
        accessible={"true": True, "1": True, "false": False, "0": False}.get(accessibility),
        accessibility_raw=accessibility,
        declared_updated_at=declared_updated_at,
        site_type=_optional_text(element, _EGI + "typeOfSite"),
        facilities=tuple(
            facility.text.strip()
            for facility in element.iter(_FAC + "serviceFacilityType")
            if facility.text and facility.text.strip()
        ),
    )


class _BoundedTree(ET.TreeBuilder):
    def __init__(self) -> None:
        super().__init__()
        self.stack: list[ET.Element] = []
        self.sites: list[DgtSite] = []
        self.point_ids: set[str] = set()
        self.element_count = 0
        self.namespaces: dict[str, list[str]] = {}

    def start_ns(self, prefix: str, uri: str) -> None:
        self.namespaces.setdefault(prefix, []).append(uri)

    def end_ns(self, prefix: str) -> None:
        self.namespaces[prefix].pop()
        if not self.namespaces[prefix]:
            del self.namespaces[prefix]

    def doctype(self, name: str, pubid: str | None, system: str | None) -> None:
        del name, pubid, system
        raise DgtDatexError("DTD y entidades personalizadas no permitidas en DATEX")

    def start(self, tag: str, attrs: dict[str, str]) -> ET.Element:
        self.element_count += 1
        if len(self.stack) >= 48 or self.element_count > 2_000_000:
            raise DgtDatexError("Complejidad XML DATEX fuera de límites")
        if len(self.stack) == 1 and tag not in {
            _COM + "feedDescription",
            _COM + "publicationTime",
            _COM + "publicationCreator",
            _EGI + "headerInformation",
            _EGI + "energyInfrastructureTable",
        }:
            raise DgtDatexError("Elemento de publicación DATEX no reconocido")
        if tag in {_D2 + "payload", _EGI + "refillPoint"} and _XSI + "type" in attrs:
            prefix, sep, name = attrs[_XSI + "type"].partition(":")
            uri = self.namespaces.get(prefix if sep else "", [""])[-1]
            attrs[_XSI + "type"] = f"{{{uri}}}{name if sep else prefix}"
        node = super().start(tag, attrs)
        self.stack.append(node)
        return node

    def end(self, tag: str) -> ET.Element:
        node = super().end(tag)
        self.stack.pop()
        if tag == _EGI + "energyInfrastructureSite":
            if [element.tag for element in self.stack] != [
                _D2 + "payload",
                _EGI + "energyInfrastructureTable",
            ]:
                raise DgtDatexError("Emplazamiento DATEX fuera de una tabla oficial")
            if len(self.sites) >= _MAX_SITES:
                raise DgtDatexError("Demasiados emplazamientos DATEX")
            site = _site(node)
            point_ids = {point.point_id for point in site.points}
            if point_ids & self.point_ids:
                raise DgtDatexError(
                    "Identificadores de puntos DATEX duplicados entre emplazamientos"
                )
            self.point_ids.update(point_ids)
            self.sites.append(site)
            self.stack[-1].remove(node)
        return node


def parse_datex_dgt(source: BinaryIO, *, max_bytes: int = _MAX_BYTES) -> DgtPublication:
    """Lee un flujo binario acotado sin publicar ni atribuir equivalencia a RIPREE."""
    builder = _BoundedTree()
    parser = ET.XMLParser(target=builder)
    total_bytes = 0
    try:
        while chunk := source.read(64 * 1024):
            total_bytes += len(chunk)
            if total_bytes > max_bytes:
                raise DgtDatexError("XML DATEX por encima del límite de bytes")
            parser.feed(chunk)
        root = parser.close()
    except ET.ParseError as error:
        raise DgtDatexError("XML DATEX malformado") from error

    mandatory = (
        _COM + "publicationTime",
        _COM + "publicationCreator",
        _EGI + "headerInformation",
        _EGI + "energyInfrastructureTable",
    )
    if any(len(root.findall(tag)) != 1 for tag in mandatory):
        raise DgtDatexError("Campos de publicación DATEX obligatorios ausentes o repetidos")
    if (
        root.tag != _D2 + "payload"
        or root.get(_XSI + "type") != _EGI + "EnergyInfrastructureTablePublication"
        or _text(root, f"{_COM}publicationCreator/{_COM}country") != "ES"
        or _text(root, f"{_COM}publicationCreator/{_COM}nationalIdentifier") != "dgt"
        or _text(root, f"{_EGI}headerInformation/{_COM}informationStatus") != "real"
    ):
        raise DgtDatexError("Publicación DATEX no reconocida como catálogo real de DGT")
    try:
        publication_time = datetime.fromisoformat(_text(root, _COM + "publicationTime"))
    except ValueError as error:
        raise DgtDatexError("Fecha de publicación DATEX inválida") from error
    if publication_time.utcoffset() is None:
        raise DgtDatexError("Fecha de publicación DATEX sin zona horaria")

    if not builder.sites or len({site.site_id for site in builder.sites}) != len(builder.sites):
        raise DgtDatexError("Catálogo DATEX vacío o con emplazamientos duplicados")
    return DgtPublication(publication_time.astimezone(UTC), tuple(builder.sites))


@dataclass(frozen=True, slots=True)
class DgtPointMatch:
    datex_point_id: str
    ripree_evse_id: str
    ripree_registry_code: str
    # Mismo orden que los conectores del punto DATEX.
    ripree_connector_ids: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class DgtSiteMatch:
    site_id: str
    points: tuple[DgtPointMatch, ...]


_STANDARDS = {
    "chademo": "CHADEMO",
    "iec62196T1": "IEC_62196_T1",
    "iec62196T1COMBO": "IEC_62196_T1_COMBO",
    "iec62196T2": "IEC_62196_T2",
    "iec62196T2COMBO": "IEC_62196_T2_COMBO",
    "iec62196T3A": "IEC_62196_T3A",
    "iec62196T3C": "IEC_62196_T3C",
    "iec60309x2single16": "IEC_60309_2_single_16",
    "iec60309x2three32": "IEC_60309_2_three_32",
    **{f"domestic{letter}": f"DOMESTIC_{letter}" for letter in "ABCDEFGHIJKLMNO"},
}
_FORMATS = {"cableMode3": "CABLE", "socket": "SOCKET"}
_POWER_TYPES = {"mode4DC": "DC", "mode3AC3p": "AC_3_PHASE", "mode2AC1p": "AC_1_PHASE"}


def connector_classification(connector: DgtConnector) -> tuple[str | None, str | None]:
    """Nombres técnicos compartidos, no identidades de conectores RIPREE."""
    return _STANDARDS.get(connector.connector_type), _POWER_TYPES.get(connector.charging_mode)


def _connector_differences(datex: DgtConnector, baseline: Connector) -> frozenset[str]:
    comparisons = (
        (_STANDARDS, datex.connector_type, baseline.standard, "tipo"),
        (_FORMATS, datex.connector_format, baseline.format, "formato"),
        (_POWER_TYPES, datex.charging_mode, baseline.power_type, "modo"),
    )
    differences = set()
    for mapping, raw, known, label in comparisons:
        if raw not in mapping:
            differences.add(f"{label}_datex_sin_mapeo")
        elif mapping[raw] != known:
            differences.add(f"{label}_distinto")
    if datex.max_power_w != baseline.max_power_kw * 1000:
        differences.add("potencia_distinta")
    if (
        datex.voltage_v not in (None, 0)
        and baseline.max_voltage_v is not None
        and datex.voltage_v != baseline.max_voltage_v
    ):
        differences.add("tension_distinta")
    if (
        datex.current_a not in (None, 0)
        and baseline.max_amperage_a is not None
        and datex.current_a != baseline.max_amperage_a
    ):
        differences.add("intensidad_distinta")
    return frozenset(differences)


def _compatible_connector(datex: DgtConnector, baseline: Connector) -> bool:
    return not _connector_differences(datex, baseline)


def diagnose_connector_differences(site: DgtSite, baseline: ChargingSite) -> set[str]:
    """Clasifica discrepancias sin devolver ni inferir identificadores de conectores."""
    reasons: set[str] = set()
    evses = set()
    for point in site.points:
        try:
            evse = _match_point(point, baseline.evses)
        except DgtDatexError:
            reasons.add("identidad_registral_no_verificada")
            continue
        if evse.evse_id in evses:
            reasons.add("evse_reutilizado")
            continue
        evses.add(evse.evse_id)
        if len(point.connectors) != len(evse.connectors):
            reasons.add("recuento_de_conectores_distinto")
        assigned = set()
        for connector in point.connectors:
            comparisons = [_connector_differences(connector, known) for known in evse.connectors]
            exact = [index for index, fields in enumerate(comparisons) if not fields]
            if len(exact) > 1:
                reasons.add("varios_conectores_compatibles")
            elif len(exact) == 1:
                if exact[0] in assigned:
                    reasons.add("conector_compatible_reutilizado")
                assigned.add(exact[0])
            else:
                reasons.add("ningun_conector_compatible")
                # Las diferencias mínimas orientan la revisión; no constituyen una asociación.
                if comparisons:
                    minimum = min(map(len, comparisons))
                    reasons.update(
                        reason
                        for fields in comparisons
                        if len(fields) == minimum
                        for reason in fields
                    )
    return reasons


def _match_point(point: DgtPoint, baseline_evses: tuple[Evse, ...]) -> Evse:
    exact_registry = [
        evse for evse in baseline_evses if evse.registry_code == point.registry_candidate
    ]
    candidate = point.ocpi_candidate
    exact_ocpi = (
        [
            evse
            for evse in baseline_evses
            if evse_match_key(evse.evse_id) == evse_match_key(candidate)
        ]
        if candidate
        else []
    )
    if len(exact_registry) != 1 or (candidate and exact_registry != exact_ocpi):
        raise DgtDatexError("Identidad del punto DATEX ambigua, discordante o desconocida")
    return exact_registry[0]


def compare_dgt_site(site: DgtSite, baseline: ChargingSite) -> DgtSiteMatch:
    """Contrasta IDs contra una base RIPREE íntegra y validada aportada por quien llama.

    No modifica el modelo ni convierte DATEX en publicación. Falla si hay altas, bajas,
    identidades ambiguas o conectores sin correspondencia inequívoca.
    """
    if (
        site.site_id != baseline.site_id
        or abs(site.latitude - baseline.coordinates.latitude) > Decimal("0.001")
        or abs(site.longitude - baseline.coordinates.longitude) > Decimal("0.001")
        or len(site.points) != len(baseline.evses)
    ):
        raise DgtDatexError("El emplazamiento DATEX no coincide con la base RIPREE")
    matches = []
    used_evses = set()
    for point in site.points:
        evse = _match_point(point, baseline.evses)
        if evse.evse_id in used_evses or len(point.connectors) != len(evse.connectors):
            raise DgtDatexError("No hay correspondencia uno a uno entre puntos y conectores")
        used_evses.add(evse.evse_id)
        connector_ids = []
        for connector in point.connectors:
            candidates = [
                c.connector_id for c in evse.connectors if _compatible_connector(connector, c)
            ]
            if len(candidates) != 1 or candidates[0] in connector_ids:
                raise DgtDatexError("Firma de conector DATEX ambigua o sin correspondencia RIPREE")
            connector_ids.append(candidates[0])
        matches.append(
            DgtPointMatch(point.point_id, evse.evse_id, evse.registry_code, tuple(connector_ids))
        )
    return DgtSiteMatch(site.site_id, tuple(matches))
