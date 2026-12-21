"""Recuperar días sin observación del histórico diario (docs/price-history.md).

Del 10 al 20 de diciembre de 2026 la ingesta falló (incidencia #81) y el histórico
diario quedó con un hueco. MITECO publica el estado oficial de cada día pasado en
``EstacionesTerrestresHist/DD-MM-AAAA``: los precios vigentes a las 0:00 de ese día.
Este módulo descarga ese conjunto y lo pasa por la misma ingesta, validación y
publicación que el conjunto actual, de modo que las estadísticas del día se calculan
después con el mismo código que la web (scripts/recover-history.mjs).

El registro resultante conserva el ``Fecha`` oficial (``DD/MM/AAAA 0:00:00``) y la
fecha real de descarga, así que siempre se distingue de una observación del día.
"""

import argparse
import json
import logging
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from fuelshift_data.download import MitecoHttpClient
from fuelshift_data.exceptions import FuelShiftDataError
from fuelshift_data.pipeline import run_ingestion
from fuelshift_data.validation import QualityThresholds

HISTORICAL_BASE = (
    "https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/"
    "PreciosCarburantes/EstacionesTerrestresHist/"
)
# MITECO no ofrece histórico anterior a esta fecha (docs/evidence).
FIRST_HISTORICAL_DAY = date(2007, 1, 1)
# Límite deliberado: es una reparación puntual, no una reconstrucción masiva.
MAX_RECOVERY_DAYS = 31
MADRID = ZoneInfo("Europe/Madrid")
LOGGER = logging.getLogger(__name__)


def historical_url(day: date) -> str:
    return HISTORICAL_BASE + day.strftime("%d-%m-%Y")


def recovery_days(first: date, last: date, *, today: date) -> list[date]:
    """Días a recuperar, ambos incluidos. Nunca el día en curso ni futuros."""

    if first > last:
        raise ValueError("La fecha inicial es posterior a la final")
    if first < FIRST_HISTORICAL_DAY:
        raise ValueError("MITECO no tiene histórico anterior al 01/01/2007")
    if last >= today:
        raise ValueError("Solo se recuperan días pasados; hoy se registra con la ingesta normal")
    count = (last - first).days + 1
    if count > MAX_RECOVERY_DAYS:
        raise ValueError(f"Como máximo {MAX_RECOVERY_DAYS} días por ejecución")
    return [first + timedelta(days=offset) for offset in range(count)]


def download_day(
    day: date,
    output: Path,
    *,
    client: MitecoHttpClient | None = None,
    thresholds: QualityThresholds | None = None,
) -> dict[str, object]:
    """Publicar en ``output`` el conjunto oficial de ``day`` con la ingesta completa."""

    report = run_ingestion(
        output,
        downloader=client or MitecoHttpClient(url=historical_url(day)),
        thresholds=thresholds,
    )
    reported = datetime.strptime(report.source_reported_at_raw, "%d/%m/%Y %H:%M:%S")
    if reported.date() != day or reported.time() != datetime.min.time():
        raise FuelShiftDataError(
            f"MITECO devolvió {report.source_reported_at_raw!r} para el día {day.isoformat()}"
        )
    return report.as_dict()


def _day(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("usar el formato AAAA-MM-DD") from error


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="fuelshift-history-recovery",
        description="Recupera días sin observación desde el histórico oficial de MITECO.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    days = commands.add_parser("dias", help="Lista los días válidos de un intervalo.")
    days.add_argument("--desde", type=_day, required=True)
    days.add_argument("--hasta", type=_day, required=True)
    download = commands.add_parser("descargar", help="Publica el conjunto oficial de un día.")
    download.add_argument("--fecha", type=_day, required=True)
    download.add_argument("--output", type=Path, required=True)
    return parser


def main(argv: list[str] | None = None, *, today: date | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args = build_parser().parse_args(argv)
    current = today or datetime.now(MADRID).date()
    try:
        if args.command == "dias":
            days = recovery_days(args.desde, args.hasta, today=current)
            print("\n".join(day.isoformat() for day in days))
        else:
            recovery_days(args.fecha, args.fecha, today=current)
            report = download_day(args.fecha, args.output)
            print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    except (FuelShiftDataError, ValueError) as error:
        LOGGER.error("No se recuperó el día: %s", error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
