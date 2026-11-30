"""Catálogo RIPREE: lectura del CSV oficial, normalización y controles de calidad."""

import io
from decimal import Decimal
from email.message import Message
from urllib.error import HTTPError

import pytest

from fuelshift_data.charging.models import OpeningKind
from fuelshift_data.charging.ripree import (
    RIPREE_EXPORT_BODY,
    RipreeHttpClient,
    RipreeQualityThresholds,
    assess_quality,
    normalize_export,
    parse_export,
)
from fuelshift_data.exceptions import DownloadError, QualityGateError, SourceContractError


def normalize(ripree_csv, rows):
    return normalize_export(parse_export(ripree_csv(rows)))


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16", "utf-8-sig"])
def test_reads_the_supported_encodings(ripree_csv, ripree_row, encoding) -> None:
    rows = parse_export(ripree_csv([ripree_row()], encoding))

    assert rows[0]["LATITUD"] == "40.4168000"
    assert rows[0]["CODIGO POSTAL"] == "28001"


def test_rejects_html_and_unexpected_columns(ripree_csv, ripree_row) -> None:
    with pytest.raises(SourceContractError, match="HTML"):
        parse_export("<!DOCTYPE html><html></html>".encode("utf-16-le"))

    content = ripree_csv([ripree_row()]).decode("utf-16-le").replace("POTENCIA MAXIMA", "KW")
    with pytest.raises(SourceContractError, match="Columnas"):
        parse_export(content.encode("utf-16-le"))


def test_rejects_rows_with_another_column_count(ripree_csv, ripree_row) -> None:
    content = ripree_csv([ripree_row()]).decode("utf-16-le") + "a;b\r\n"

    with pytest.raises(SourceContractError, match="29 columnas"):
        parse_export(content.encode("utf-16-le"))


def test_groups_connector_rows_into_sites_and_evses(ripree_csv, ripree_row) -> None:
    rows = [
        ripree_row(),
        ripree_row(
            connector="2",
            standard="CHADEMO",
            power="50,00 kW",
            voltage="500 V",
            amperage="125,00 A",
            payments="PAGO CON TARJETA DE CRÉDITO, LECTOR RFID",
            updated="29/11/2026 10:00:00",
        ),
        ripree_row(
            evse="ES*FSX*E0002",
            registry="COD20260000000001PR00000002",
            standard="IEC_62196_T2",
            power_type="AC_3_PHASE",
            format="Socket",
            power="22,00 kW",
            voltage="0 V",
            amperage="",
        ),
    ]

    result = normalize(ripree_csv, rows)

    assert result.rejections == ()
    [site] = result.sites
    assert (site.site_id, site.province_id, site.postal_code) == ("2026000001", "28", "28001")
    assert site.operator.code == "ES*FSX"
    assert [evse.evse_id for evse in site.evses] == ["ES*FSX*E0001", "ES*FSX*E0002"]
    first, second = site.evses
    assert first.accessible is True
    assert first.capabilities == ("LECTOR RFID", "PAGO CON TARJETA DE CRÉDITO")
    assert first.updated_at_local.isoformat() == "2026-11-29T10:00:00"
    assert [c.max_power_kw for c in first.connectors] == [Decimal("150"), Decimal("50")]
    ac = second.connectors[0]
    assert (ac.format.value, ac.max_voltage_v, ac.max_amperage_a) == ("SOCKET", None, None)


def test_restores_the_leading_zero_only_when_it_matches_the_province(
    ripree_csv, ripree_row
) -> None:
    rows = [
        ripree_row(site="1", province="Ávila", postal_code='="5001"'),
        ripree_row(site="2", evse="ES*FSX*E2", province="Ávila", postal_code='="8001"'),
    ]

    sites = {site.site_id: site for site in normalize(ripree_csv, rows).sites}

    assert sites["1"].postal_code == "05001"
    assert sites["2"].postal_code is None


def test_parses_regular_hours_with_several_periods_and_variable_order(
    ripree_csv, ripree_row
) -> None:
    hours_kind = " Horario habitual"
    rows = [
        ripree_row(
            hours_kind=hours_kind,
            hours="Lunes (07:00 - 23:59)  (00:00 - 01:00) Martes (9:00 - 14:00)",
        ),
        ripree_row(
            connector="2",
            hours_kind=hours_kind,
            hours="Martes (09:00 - 14:00) Lunes (00:00 - 01:00)  (07:00 - 23:59)",
        ),
    ]

    [site] = normalize(ripree_csv, rows).sites

    assert site.opening_hours.kind is OpeningKind.REGULAR
    assert [(p.weekday, p.begin, p.end) for p in site.opening_hours.periods] == [
        (1, "00:00", "01:00"),
        (1, "07:00", "23:59"),
        (2, "09:00", "14:00"),
    ]


@pytest.mark.parametrize(
    ("kind", "text"),
    [
        (" No disponible", ""),
        (" Horario habitual", "(08:00 - 09:00) Lunes (10:00 - 11:00)"),
        (" Horario habitual", "Lunes (08:00 - 09:00) cerrado en agosto"),
        (" Horario habitual", "Festivos (08:00 - 09:00)"),
    ],
)
def test_unparseable_hours_are_unknown_not_guessed(ripree_csv, ripree_row, kind, text) -> None:
    [site] = normalize(ripree_csv, [ripree_row(hours_kind=kind, hours=text)]).sites

    assert site.opening_hours.kind is OpeningKind.UNKNOWN
    assert site.opening_hours.periods == ()


def test_counts_rejections_without_discarding_valid_neighbours(ripree_csv, ripree_row) -> None:
    rows = [
        ripree_row(),
        ripree_row(connector="2", standard="TeslaConnectorEurope"),
        ripree_row(connector="1", power="150,00 kW"),  # conector repetido
        ripree_row(site="2", evse="ES*FSX*E2", province="Atlántida"),
        ripree_row(site="3", evse="ES*FSX*E3", latitude='="48.8566000"'),
        ripree_row(site="4", evse="ES*FSX*E4", latitude='="NaN"'),
        ripree_row(site="5", evse="ES*FSX*E5", power=""),
    ]

    result = normalize(ripree_csv, rows)

    assert [site.site_id for site in result.sites] == ["2026000001"]
    assert result.rejection_reasons == {
        "conector_duplicado": 1,
        "conector_invalido": 1,
        "coordenadas_fuera_de_espana": 1,
        "coordenadas_invalidas": 1,
        "potencia_invalida": 1,
        "provincia_desconocida": 1,
    }
    assert result.discarded_site_count == 4


def test_an_evse_declared_in_two_sites_is_rejected_in_both(ripree_csv, ripree_row) -> None:
    rows = [
        ripree_row(),
        ripree_row(evse="ES*FSX*E0002", registry="R2"),
        ripree_row(site="9", evse="es*fsx*e0001"),
    ]

    result = normalize(ripree_csv, rows)

    assert [evse.evse_id for site in result.sites for evse in site.evses] == ["ES*FSX*E0002"]
    assert result.rejection_reasons == {"evse_en_varias_instalaciones": 2}


def test_rejects_sites_whose_rows_disagree(ripree_csv, ripree_row) -> None:
    rows = [ripree_row(), ripree_row(connector="2", latitude='="40.5000000"')]

    result = normalize(ripree_csv, rows)

    assert result.sites == ()
    assert result.rejection_reasons == {"instalacion_inconsistente": 2}


def test_quality_gate_blocks_small_or_shrinking_catalogues(ripree_csv, ripree_row) -> None:
    result = normalize(ripree_csv, [ripree_row(), ripree_row(site="2", evse="ES*FSX*E2")])
    permissive = RipreeQualityThresholds(minimum_site_count=1)

    quality = assess_quality(result, previous_site_count=2, thresholds=permissive)
    assert (quality.site_count, quality.evse_count, quality.connector_count) == (2, 2, 2)
    assert quality.site_drop_ratio == Decimal("0")

    with pytest.raises(QualityGateError, match="mínimo"):
        assess_quality(
            result,
            previous_site_count=None,
            thresholds=RipreeQualityThresholds(minimum_site_count=3),
        )
    with pytest.raises(QualityGateError, match="caen"):
        assess_quality(result, previous_site_count=10, thresholds=permissive)


def test_quality_gate_blocks_high_rejection_ratios(ripree_csv, ripree_row) -> None:
    result = normalize(ripree_csv, [ripree_row(), ripree_row(site="2", evse="E2", power="")])

    with pytest.raises(QualityGateError, match="rechaza"):
        assess_quality(
            result,
            previous_site_count=None,
            thresholds=RipreeQualityThresholds(minimum_site_count=1),
        )


# --- Descarga -------------------------------------------------------------------------------


class FakeResponse:
    def __init__(self, body: bytes, content_type: str, status: int = 200) -> None:
        self.status = status
        self.headers = Message()
        self.headers["Content-Type"] = content_type
        self.headers["Content-Disposition"] = "attachment; filename=InstalacionesPublicas_1.csv"
        self._body = io.BytesIO(body)

    def read(self, amount: int = -1) -> bytes:
        return self._body.read(amount)

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *args: object) -> None:
        return None


def test_downloads_with_the_public_post_and_no_credentials(ripree_csv, ripree_row) -> None:
    requests = []

    def opener(request, timeout):
        requests.append(request)
        return FakeResponse(ripree_csv([ripree_row()]), "text/csv")

    export = RipreeHttpClient(opener=opener).download()

    [request] = requests
    assert request.get_method() == "POST"
    assert request.data == RIPREE_EXPORT_BODY
    assert not any(name.lower() in {"authorization", "x-api-key"} for name in request.headers)
    assert export.file_name == "InstalacionesPublicas_1.csv"


def test_rejects_the_html_page_served_with_status_200() -> None:
    client = RipreeHttpClient(opener=lambda request, timeout: FakeResponse(b"<html>", "text/html"))

    with pytest.raises(DownloadError, match="no CSV"):
        client.download()


def test_retries_server_errors_once_but_not_client_errors() -> None:
    calls = []

    def failing(code):
        def opener(request, timeout):
            calls.append(code)
            raise HTTPError(request.full_url, code, "error", Message(), None)

        return opener

    with pytest.raises(DownloadError, match="503"):
        RipreeHttpClient(opener=failing(503), sleeper=lambda _: None).download()
    with pytest.raises(DownloadError, match="404"):
        RipreeHttpClient(opener=failing(404), sleeper=lambda _: None).download()

    assert calls == [503, 503, 404]


def test_each_rejected_row_is_counted_once(ripree_csv, ripree_row) -> None:
    # Un conector inválido dentro de un EVSE que después falla entero: dos filas, dos rechazos.
    rows = [
        ripree_row(registry="R\x01"),
        ripree_row(connector="2", standard="TeslaConnectorEurope", registry="R\x01"),
        ripree_row(evse="ES*FSX*E0002", registry="R2"),
    ]

    result = normalize(ripree_csv, rows)

    assert len(result.rejections) == 2
    assert result.rejection_reasons == {"evse_invalido": 2}
