"""Modelos normalizados de recarga: emplazamientos, EVSE, conectores y tarifas.

Los nombres siguen OCPI 2.2.1, el estándar con el que los operadores informan a RIPREE y
REVE: un emplazamiento (*location*) agrupa EVSE y cada EVSE tiene uno o varios conectores.
Las tarifas y el estado operativo proceden solo de REVE y se guardan aparte del catálogo.
"""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from fractions import Fraction

from pydantic import Field, field_validator

from fuelshift_data.models import Coordinates, StrictModel

# Identificadores oficiales tal como los publica la fuente. RIPREE no exige el formato
# eMI3 (hay EVSE como «ES*BEM*P90534B» o «ES*INC*E PLAÇA BESTIAR»), así que solo se
# rechazan caracteres de control y longitudes anómalas; el cruce usa `evse_match_key`.
OFFICIAL_ID_PATTERN = r"^[^\x00-\x1f\x7f]{1,64}$"
LOCAL_TIME_PATTERN = r"^([01][0-9]|2[0-3]):[0-5][0-9]$"
LOCAL_DATE_PATTERN = r"^[12][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$"


def evse_match_key(evse_id: str) -> str:
    """Clave de cruce de un EVSE: ISO 15118/eMI3 permite omitir «*» y no distingue mayúsculas."""

    return evse_id.replace("*", "").upper()


class PowerType(StrEnum):
    AC_1_PHASE = "AC_1_PHASE"
    AC_2_PHASE = "AC_2_PHASE"
    AC_2_PHASE_SPLIT = "AC_2_PHASE_SPLIT"
    AC_3_PHASE = "AC_3_PHASE"
    DC = "DC"


class ConnectorFormat(StrEnum):
    SOCKET = "SOCKET"
    CABLE = "CABLE"


# Valores admitidos por la especificación de REVE (OCPI 2.2.1 más MCS). RIPREE usa los mismos.
CONNECTOR_STANDARDS = frozenset(
    {
        "CHADEMO",
        "CHAOJI",
        *(f"DOMESTIC_{letter}" for letter in "ABCDEFGHIJKLMNO"),
        "GBT_AC",
        "GBT_DC",
        "IEC_60309_2_single_16",
        "IEC_60309_2_three_16",
        "IEC_60309_2_three_32",
        "IEC_60309_2_three_64",
        "IEC_62196_T1",
        "IEC_62196_T1_COMBO",
        "IEC_62196_T2",
        "IEC_62196_T2_COMBO",
        "IEC_62196_T3A",
        "IEC_62196_T3C",
        "NEMA_5_20",
        "NEMA_6_30",
        "NEMA_6_50",
        "NEMA_10_30",
        "NEMA_10_50",
        "NEMA_14_30",
        "NEMA_14_50",
        "PANTOGRAPH_BOTTOM_UP",
        "PANTOGRAPH_TOP_DOWN",
        "TESLA_R",
        "TESLA_S",
        "MCS",
    }
)


def _known_standard(value: str) -> str:
    if value not in CONNECTOR_STANDARDS:
        raise ValueError(f"estándar de conector desconocido: {value}")
    return value


# Margen sobre V·A antes de considerar incoherente una potencia DC declarada:
# absorbe redondeos y fichas técnicas que dan la potencia nominal del equipo.
POWER_CONSISTENCY_MARGIN = Decimal("1.1")


class PowerConsistency(StrEnum):
    """Resultado de contrastar la potencia declarada con V·A (contrato 1.2.0, ADR 0011 D3).

    No indica disponibilidad ni corrige nada: el valor oficial se publica tal cual."""

    CONSISTENT = "consistent"
    INCONSISTENT = "inconsistent"
    UNVERIFIED = "unverified"


def power_consistency_of(
    power_type: str,
    max_power_kw: Decimal,
    max_voltage_v: int | None,
    max_amperage_a: Decimal | None,
) -> PowerConsistency:
    """Coherencia de una potencia declarada, con la misma regla que los lectores JS.

    Solo se comprueba en DC, donde V·A es la potencia sin ambigüedad; en AC los
    operadores mezclan tensión de fase y de línea. Sin tensión o intensidad, o con
    un cero (un hueco del registro, no una medida), no hay comprobación posible.
    La comparación es exacta, con fracciones y no con la precisión de Decimal,
    para que productor y lectores no discrepen en ningún caso límite."""

    if (
        power_type != PowerType.DC
        or max_voltage_v is None
        or max_amperage_a is None
        or max_voltage_v == 0
        or max_amperage_a == 0
    ):
        return PowerConsistency.UNVERIFIED
    # 1000·P > 1,1·V·A: la regla sin divisiones.
    declared = Fraction(max_power_kw) * 1000
    measured = Fraction(POWER_CONSISTENCY_MARGIN) * max_voltage_v * Fraction(max_amperage_a)
    return PowerConsistency.INCONSISTENT if declared > measured else PowerConsistency.CONSISTENT


class Connector(StrictModel):
    """Conector físico del catálogo RIPREE."""

    # Identificador local del EVSE; los operadores usan textos libres como «VIARIS CITY».
    connector_id: str = Field(pattern=OFFICIAL_ID_PATTERN)
    standard: str
    format: ConnectorFormat
    power_type: PowerType
    max_power_kw: Decimal = Field(gt=0, le=4000)
    # RIPREE publica 0 o vacío cuando el operador no lo informó: se normaliza a None.
    max_voltage_v: int | None = Field(default=None, gt=0, le=2000)
    max_amperage_a: Decimal | None = Field(default=None, gt=0, le=4000)

    @property
    def power_consistency(self) -> PowerConsistency:
        """Estado de tres valores que publica el contrato 1.2.0."""

        return power_consistency_of(
            self.power_type, self.max_power_kw, self.max_voltage_v, self.max_amperage_a
        )

    @property
    def power_inconsistent(self) -> bool:
        """La potencia declarada supera en más de un 10 % el producto V·A declarado.

        Booleano de 1.1.0, que 1.2.0 conserva: equivale al estado `inconsistent`, así
        que un dato sin comprobar sigue siendo false. Es una señal para avisar."""

        return self.power_consistency is PowerConsistency.INCONSISTENT

    @field_validator("standard")
    @classmethod
    def require_known_standard(cls, value: str) -> str:
        return _known_standard(value)


class Operator(StrictModel):
    """Operador del punto de recarga (CPO) con su código ISO 15118 «país*party»."""

    code: str = Field(pattern=r"^[A-Z]{2}\*?[A-Z0-9]{3}$")
    name: str = Field(min_length=1)


class Evse(StrictModel):
    """Punto de recarga (EVSE): puede cargar un vehículo a la vez por uno de sus conectores."""

    evse_id: str = Field(pattern=OFFICIAL_ID_PATTERN)
    registry_code: str = Field(pattern=OFFICIAL_ID_PATTERN)
    accessible: bool | None = None
    capabilities: tuple[str, ...] = ()
    registry_status: str | None = Field(default=None, min_length=1)
    # Hora local española sin zona declarada por RIPREE; no se le inventa desplazamiento.
    updated_at_local: datetime
    connectors: tuple[Connector, ...] = Field(min_length=1)

    @field_validator("connectors")
    @classmethod
    def require_unique_connectors(cls, value: tuple[Connector, ...]) -> tuple[Connector, ...]:
        ids = [connector.connector_id for connector in value]
        if len(ids) != len(set(ids)):
            raise ValueError("un EVSE no puede repetir un conector")
        return value


class OpeningPeriod(StrictModel):
    weekday: int = Field(ge=1, le=7)
    begin: str = Field(pattern=LOCAL_TIME_PATTERN)
    end: str = Field(pattern=LOCAL_TIME_PATTERN)


class OpeningKind(StrEnum):
    ALWAYS = "24/7"
    REGULAR = "regular"
    UNKNOWN = "unknown"


class OpeningHours(StrictModel):
    kind: OpeningKind
    periods: tuple[OpeningPeriod, ...] = ()


class ChargingSite(StrictModel):
    """Emplazamiento (instalación RIPREE / Location OCPI) publicable en el mapa."""

    site_id: str = Field(pattern=OFFICIAL_ID_PATTERN)
    name: str = Field(min_length=1)
    address: str = Field(min_length=1)
    postal_code: str | None = Field(default=None, pattern=r"^\d{5}$")
    municipality: str = Field(min_length=1)
    province_id: str = Field(pattern=r"^\d{2}$")
    province: str = Field(min_length=1)
    coordinates: Coordinates
    operator: Operator
    parking_type: str | None = Field(default=None, min_length=1)
    opening_hours: OpeningHours
    facilities: tuple[str, ...] = ()
    evses: tuple[Evse, ...] = Field(min_length=1)

    @field_validator("evses")
    @classmethod
    def require_unique_evses(cls, value: tuple[Evse, ...]) -> tuple[Evse, ...]:
        keys = [evse_match_key(evse.evse_id) for evse in value]
        if len(keys) != len(set(keys)):
            raise ValueError("un emplazamiento no puede repetir un EVSE")
        return value


# --- REVE -------------------------------------------------------------------------------


class TariffDimension(StrEnum):
    """Dimensiones de precio. Unidades de OCPI 2.2.1; REVE no las repite en su contrato."""

    ENERGY = "ENERGY"  # €/kWh; step_size en Wh
    FLAT = "FLAT"  # € por sesión; sin step_size
    TIME = "TIME"  # €/h cargando; step_size en segundos
    PARKING_TIME = "PARKING_TIME"  # €/h sin cargar; step_size en segundos
    CONGESTION_TIME = "CONGESTION_TIME"  # extensión de Tesla declarada por REVE


class PriceComponent(StrictModel):
    type: TariffDimension
    price: Decimal = Field(ge=0)
    # Según REVE, un `vat` omitido significa que no se aplica IVA, que no es lo mismo que
    # un 0 % declarado. Se conserva la ausencia (None) en lugar de convertirla.
    vat_percent: Decimal | None = Field(default=None, ge=0, le=100)
    step_size: int = Field(ge=0)


class DayOfWeek(StrEnum):
    MONDAY = "MONDAY"
    TUESDAY = "TUESDAY"
    WEDNESDAY = "WEDNESDAY"
    THURSDAY = "THURSDAY"
    FRIDAY = "FRIDAY"
    SATURDAY = "SATURDAY"
    SUNDAY = "SUNDAY"


class ReservationRestriction(StrEnum):
    RESERVATION = "RESERVATION"
    RESERVATION_EXPIRES = "RESERVATION_EXPIRES"


class TariffRestrictions(StrictModel):
    """Condiciones que activan un elemento de tarifa, sin interpretarlas todavía."""

    start_time: str | None = Field(default=None, pattern=LOCAL_TIME_PATTERN)
    end_time: str | None = Field(default=None, pattern=LOCAL_TIME_PATTERN)
    start_date: str | None = Field(default=None, pattern=LOCAL_DATE_PATTERN)
    end_date: str | None = Field(default=None, pattern=LOCAL_DATE_PATTERN)
    min_kwh: Decimal | None = Field(default=None, ge=0)
    max_kwh: Decimal | None = Field(default=None, ge=0)
    min_current: Decimal | None = Field(default=None, ge=0)
    max_current: Decimal | None = Field(default=None, ge=0)
    min_power: Decimal | None = Field(default=None, ge=0)
    max_power: Decimal | None = Field(default=None, ge=0)
    min_duration: int | None = Field(default=None, ge=0)
    max_duration: int | None = Field(default=None, ge=0)
    day_of_week: tuple[DayOfWeek, ...] = ()
    reservation: ReservationRestriction | None = None
    min_vehicle_soc: int | None = Field(default=None, ge=0, le=100)
    min_congestion_threshold: int | None = Field(default=None, ge=0, le=100)
    min_congestion: int | None = Field(default=None, ge=0, le=100)
    max_congestion: int | None = Field(default=None, ge=0, le=100)


class TariffElement(StrictModel):
    price_components: tuple[PriceComponent, ...] = Field(min_length=1)
    restrictions: TariffRestrictions | None = None


class TariffType(StrEnum):
    """Tipos de OCPI 2.2.1: indican a quién y cómo se aplica la tarifa."""

    AD_HOC_PAYMENT = "AD_HOC_PAYMENT"
    PROFILE_CHEAP = "PROFILE_CHEAP"
    PROFILE_FAST = "PROFILE_FAST"
    PROFILE_GREEN = "PROFILE_GREEN"
    REGULAR = "REGULAR"


class Price(StrictModel):
    """Importe OCPI con y sin IVA; `incl_vat` puede faltar."""

    excl_vat: Decimal = Field(ge=0)
    incl_vat: Decimal | None = Field(default=None, ge=0)


class DisplayText(StrictModel):
    language: str = Field(pattern=r"^[a-z]{2}$")
    text: str = Field(min_length=1, max_length=512)


class Tariff(StrictModel):
    tariff_id: str = Field(min_length=1, max_length=64)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    # Campos de OCPI 2.2.1 que REVE no documenta pero cambian el significado del precio:
    # se conservan si llegan, y cualquier otro campo desconocido invalida la tarifa.
    tariff_type: TariffType | None = None
    min_price: Price | None = None
    max_price: Price | None = None
    alt_texts: tuple[DisplayText, ...] = ()
    alt_url: str | None = Field(default=None, pattern=r"^https://\S{1,500}$")
    start_at: datetime | None = None
    end_at: datetime | None = None
    elements: tuple[TariffElement, ...] = Field(min_length=1)
    updated_at: datetime


class ConnectorTariffs(StrictModel):
    """Tarifas que REVE comunica para un conector (identificador interno SGV).

    En producción, evse_id es el identificador interno SGV del EVSE, no el público.
    Se conserva el valor original para contrastarlo con el descriptor de locations.
    Una lista vacía significa que REVE no comunica ninguna; no equivale a «gratis»."""

    connector_sgv_id: str = Field(min_length=1, max_length=64)
    evse_id: str | None = Field(default=None, pattern=OFFICIAL_ID_PATTERN)
    tariffs: tuple[Tariff, ...] = ()
    updated_at: datetime


class EvseOperationalStatus(StrictModel):
    """Estado operativo comunicado: no indica si el punto está libre en este momento."""

    evse_sgv_id: str = Field(min_length=1, max_length=64)
    evse_id: str = Field(pattern=OFFICIAL_ID_PATTERN)
    operational: bool
    updated_at: datetime


class ReveConnector(StrictModel):
    """Conector descrito por REVE, necesario para atribuir tarifas a un tipo de conector."""

    connector_sgv_id: str = Field(min_length=1, max_length=64)
    # Identificador interno del EVSE en REVE: permite detectar dos EVSE de REVE con el mismo
    # identificador oficial, caso en el que sus tarifas no se publican.
    evse_sgv_id: str = Field(min_length=1, max_length=64)
    evse_id: str = Field(pattern=OFFICIAL_ID_PATTERN)
    standard: str
    format: ConnectorFormat
    power_type: PowerType
    max_power_kw: Decimal | None = Field(default=None, gt=0, le=4000)

    @field_validator("standard")
    @classmethod
    def require_known_standard(cls, value: str) -> str:
        return _known_standard(value)
