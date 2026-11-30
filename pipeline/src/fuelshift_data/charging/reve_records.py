"""Interpretación estricta de los elementos que devuelve REVE.

Cada elemento se valida por separado: uno defectuoso se cuenta como rechazo sin invalidar la
página. En las tarifas no se ignora ningún campo que pueda cambiar el precio: un campo no
documentado invalida la tarifa entera en lugar de publicarla con un significado incompleto.
"""

from collections.abc import Callable, Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

from pydantic import BaseModel, ValidationError

from fuelshift_data.charging.models import (
    ConnectorTariffs,
    DisplayText,
    EvseOperationalStatus,
    Price,
    PriceComponent,
    ReveConnector,
    Tariff,
    TariffElement,
    TariffRestrictions,
)
from fuelshift_data.charging.reve import ReveResource, parse_utc

# Campos documentados por REVE más los de OCPI 2.2.1 que alteran el precio o su ámbito.
CONNECTOR_TARIFF_FIELDS = {"evse_id", "connector_id", "tariffs", "last_tariff_updated"}
TARIFF_FIELDS = {
    "id",
    "currency",
    "start_date_time",
    "end_date_time",
    "elements",
    "last_tariff_updated",
    "type",
    "min_price",
    "max_price",
    "tariff_alt_text",
    "tariff_alt_url",
}
# Metadatos OCPI que no cambian el precio: se aceptan y se descartan.
IGNORED_TARIFF_FIELDS = {"country_code", "party_id", "last_updated", "energy_mix"}
ELEMENT_FIELDS = {"price_components", "restrictions"}
COMPONENT_FIELDS = {"type", "price", "vat", "step_size"}
PRICE_FIELDS = {"excl_vat", "incl_vat"}
DECIMAL_RESTRICTIONS = {
    "min_kwh",
    "max_kwh",
    "min_current",
    "max_current",
    "min_power",
    "max_power",
}


def parse_records(
    resource: ReveResource, items: list[dict[str, Any]]
) -> tuple[dict[str, BaseModel], dict[str, int]]:
    records: dict[str, BaseModel] = {}
    rejected: dict[str, int] = {}
    for item in items:
        try:
            for key, record in _PARSERS[resource](item):
                records[key] = _newer(records.get(key), record)
        except (ValidationError, ValueError, TypeError, KeyError, InvalidOperation) as error:
            reason = f"{resource.value}:{type(error).__name__}"
            rejected[reason] = rejected.get(reason, 0) + 1
    return records, rejected


def _parse_location(item: Mapping[str, Any]) -> list[tuple[str, BaseModel]]:
    connectors: list[tuple[str, BaseModel]] = []
    for evse in _as_list(item.get("evses")):
        for connector in _as_list(evse.get("connectors")):
            power_w = exact_decimal(connector.get("max_electric_power"))
            record = ReveConnector(
                connector_sgv_id=str(connector["id"]),
                evse_sgv_id=str(evse["id"]),
                evse_id=evse["evse_id"],
                standard=connector["standard"],
                format=connector["format"],
                power_type=connector["power_type"],
                max_power_kw=power_w / 1000 if power_w else None,
            )
            connectors.append((record.connector_sgv_id, record))
    return connectors


def _parse_connector_tariffs(item: Mapping[str, Any]) -> list[tuple[str, BaseModel]]:
    _require_known(item, CONNECTOR_TARIFF_FIELDS, "conector")
    record = ConnectorTariffs(
        connector_sgv_id=str(item["connector_id"]),
        evse_id=item.get("evse_id") or None,
        tariffs=tuple(_tariff(tariff) for tariff in _as_list(item.get("tariffs"))),
        updated_at=parse_utc(item["last_tariff_updated"]),
    )
    return [(record.connector_sgv_id, record)]


def _parse_operational_status(item: Mapping[str, Any]) -> list[tuple[str, BaseModel]]:
    record = EvseOperationalStatus(
        evse_sgv_id=str(item["id"]),
        evse_id=item["evse_id"],
        operational=item["operational_status"],
        updated_at=parse_utc(item["last_operational_status_updated"]),
    )
    return [(record.evse_sgv_id, record)]


_PARSERS: dict[ReveResource, Callable[[Mapping[str, Any]], list[tuple[str, BaseModel]]]] = {
    ReveResource.LOCATIONS: _parse_location,
    ReveResource.CONNECTOR_TARIFFS: _parse_connector_tariffs,
    ReveResource.OPERATIONAL_STATUS: _parse_operational_status,
}
RECORD_MODELS: dict[ReveResource, type[BaseModel]] = {
    ReveResource.LOCATIONS: ReveConnector,
    ReveResource.CONNECTOR_TARIFFS: ConnectorTariffs,
    ReveResource.OPERATIONAL_STATUS: EvseOperationalStatus,
}


def _tariff(item: Mapping[str, Any]) -> Tariff:
    _require_known(item, TARIFF_FIELDS | IGNORED_TARIFF_FIELDS, "tarifa")
    return Tariff(
        tariff_id=str(item["id"]),
        currency=item["currency"],
        tariff_type=item.get("type"),
        min_price=_price(item.get("min_price")),
        max_price=_price(item.get("max_price")),
        alt_texts=tuple(DisplayText(**text) for text in _as_list(item.get("tariff_alt_text"))),
        alt_url=item.get("tariff_alt_url") or None,
        start_at=_optional_datetime(item.get("start_date_time")),
        end_at=_optional_datetime(item.get("end_date_time")),
        elements=tuple(_element(element) for element in _as_list(item.get("elements"))),
        updated_at=parse_utc(item["last_tariff_updated"]),
    )


def _element(item: Mapping[str, Any]) -> TariffElement:
    _require_known(item, ELEMENT_FIELDS, "elemento de tarifa")
    restrictions = item.get("restrictions")
    if isinstance(restrictions, list):
        # OCPI define un único objeto; se acepta una lista solo si no es ambigua.
        if len(restrictions) > 1:
            raise ValueError("un elemento de tarifa no puede tener varias restricciones")
        restrictions = restrictions[0] if restrictions else None
    components = []
    for component in _as_list(item.get("price_components")):
        _require_known(component, COMPONENT_FIELDS, "componente de precio")
        components.append(
            PriceComponent(
                type=component["type"],
                price=exact_decimal(component["price"]),
                vat_percent=exact_decimal(component.get("vat")),
                step_size=component["step_size"],
            )
        )
    return TariffElement(
        price_components=tuple(components),
        restrictions=TariffRestrictions(**_restrictions(restrictions)) if restrictions else None,
    )


def _restrictions(item: Mapping[str, Any]) -> dict[str, Any]:
    _require_known(item, set(TariffRestrictions.model_fields), "restricción")
    return {
        key: exact_decimal(value) if key in DECIMAL_RESTRICTIONS else value
        for key, value in item.items()
        if value is not None and value != []
    }


def _price(value: Any) -> Price | None:
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise TypeError("un precio OCPI debe ser un objeto")
    _require_known(value, PRICE_FIELDS, "precio")
    return Price(
        excl_vat=exact_decimal(value["excl_vat"]), incl_vat=exact_decimal(value.get("incl_vat"))
    )


def _require_known(item: Mapping[str, Any], allowed: set[str], context: str) -> None:
    unknown = set(item) - allowed
    if unknown:
        raise ValueError(f"campos no documentados en {context}: {sorted(unknown)}")


def _as_list(value: Any) -> list[dict[str, Any]]:
    # La especificación declara `evses`, `connectors`, `tariffs` y `elements` con `allOf`
    # (objeto), pero OCPI los define como listas. Se aceptan ambas formas hasta verificarlo.
    if value is None:
        return []
    if isinstance(value, dict):
        return [value]
    if isinstance(value, list) and all(isinstance(item, dict) for item in value):
        return value
    raise TypeError("se esperaba un objeto o una lista de objetos")


def exact_decimal(value: Any) -> Decimal | None:
    """Decimal exacto: las cadenas se leen tal cual y los float por su representación corta."""

    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise TypeError("un booleano no es un importe")
    if isinstance(value, float):
        # `repr(7.4)` es «7.4»; `Decimal(7.4)` sería 7.4000000000000003552…
        value = repr(value)
    parsed = Decimal(str(value).replace(",", "."))
    if not parsed.is_finite():
        raise InvalidOperation("importe no finito")
    return parsed


def _optional_datetime(value: Any):
    return parse_utc(value) if value else None


def _newer(current: BaseModel | None, candidate: BaseModel) -> BaseModel:
    if current is None:
        return candidate
    current_at = getattr(current, "updated_at", None)
    candidate_at = getattr(candidate, "updated_at", None)
    if current_at and candidate_at and current_at > candidate_at:
        return current
    return candidate
