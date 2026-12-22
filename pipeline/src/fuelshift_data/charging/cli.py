"""CLI de recarga: `python -m fuelshift_data.charging {publicar,sincronizar-reve,desbloquear-reve}`.

Códigos de salida (pensados para una automatización futura):
0 correcto o pausa normal por presupuesto · 1 error · 3 requiere revisión del propietario ·
75 fallo transitorio (cuota, 429, red, cerrojo ocupado): reintentar más tarde.
"""

import argparse
import json
import logging
import os
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from fuelshift_data.charging.publication import (
    SCHEMA_VERSION,
    SCHEMA_VERSIONS,
    ReveSnapshot,
    RipreeProvenance,
    publish_charging_dataset,
    read_previous_site_count,
)
from fuelshift_data.charging.reve import (
    ReveAuthError,
    ReveQuota,
    ReveResource,
    client_from_environment,
    parse_utc,
    require_enabled,
)
from fuelshift_data.charging.reve_sync import (
    ExitCode,
    ReveSync,
    SyncPolicy,
    completed_records,
    unblock_resource,
)
from fuelshift_data.charging.ripree import (
    RIPREE_EXPORT_URL,
    RipreeHttpClient,
    RipreeQualityThresholds,
    assess_quality,
    normalize_export,
    parse_export,
)
from fuelshift_data.exceptions import FuelShiftDataError, PublicationError

RESOURCE_CHOICES = [resource.value for resource in ReveResource]


class ReveNotReadyError(PublicationError):
    """REVE aún no tiene datos completos y recientes publicables."""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="fuelshift-recarga",
        description="Ingesta oficial de puntos de recarga (RIPREE) y enriquecimiento REVE.",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    publish = commands.add_parser("publicar", help="Descargar RIPREE y publicar recarga/.")
    publish.add_argument("--output", type=Path, default=Path("data/processed/recarga"))
    publish.add_argument(
        "--source-file",
        type=Path,
        help=(
            "Exportación RIPREE oficial ya descargada; evita la petición. Su fecha de "
            "modificación se publica como fecha de descarga."
        ),
    )
    publish.add_argument(
        "--reve-state",
        type=Path,
        help="Estado de REVE. Requiere FUELSHIFT_REVE_ENABLED=true; sin él no hay tarifas.",
    )
    publish.add_argument(
        "--allow-missing-reve",
        action="store_true",
        help="Publicar solo RIPREE si REVE no está listo y no había enriquecimiento previo.",
    )
    publish.add_argument(
        "--reve-max-age-hours",
        type=float,
        default=48.0,
        help="Antigüedad máxima de la última sincronización de cada recurso (48 h).",
    )
    publish.add_argument(
        "--schema-version",
        choices=SCHEMA_VERSIONS,
        default=SCHEMA_VERSION,
        help=(
            f"Versión del contrato que se exporta ({SCHEMA_VERSION} por defecto). 1.2.0 solo "
            "tras la promoción autorizada; véase docs/ripree-automation.md."
        ),
    )
    publish.add_argument("--minimum-sites", type=int, default=8_000)
    publish.add_argument("--max-rejection-ratio", type=_ratio, default=Decimal("0.02"))
    publish.add_argument("--max-site-drop-ratio", type=_ratio, default=Decimal("0.20"))

    sync = commands.add_parser(
        "sincronizar-reve",
        help="Sincronizar REVE. Requiere FUELSHIFT_REVE_ENABLED=true y REVE_API_KEY.",
    )
    sync.add_argument("--state", type=Path, default=Path("data/state/reve"))
    sync.add_argument(
        "--max-requests",
        type=int,
        default=5,
        help="Peticiones por ejecución (5, provisional hasta confirmar el rol de la clave).",
    )
    sync.add_argument(
        "--max-seconds",
        type=int,
        help="Tiempo máximo antes de iniciar otra petición; guarda el avance y pausa.",
    )
    sync.add_argument("--resource", action="append", choices=RESOURCE_CHOICES)
    sync.add_argument(
        "--minimo-primer-completo",
        type=int,
        default=SyncPolicy.minimum_first_full_records,
        help="Registros mínimos del primer recorrido completo de cada recurso.",
    )
    sync.add_argument(
        "--aceptar-caida",
        action="store_true",
        help="Aceptar en esta ejecución una caída superior al 20 %% tras revisarla.",
    )

    unblock = commands.add_parser(
        "desbloquear-reve",
        help="Desbloquear un recurso tras revisarlo. No consulta REVE ni necesita la clave.",
    )
    unblock.add_argument("--state", type=Path, default=Path("data/state/reve"))
    unblock.add_argument("--resource", action="append", choices=RESOURCE_CHOICES, required=True)
    unblock.add_argument(
        "--descartar-avance",
        action="store_true",
        help="Descartar también el recorrido pendiente y empezar de nuevo.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args = build_parser().parse_args(argv)
    try:
        if args.command == "publicar":
            report, code = _publish(args), ExitCode.OK
        elif args.command == "sincronizar-reve":
            report, code = _sync(args)
        else:
            report, code = _unblock(args), ExitCode.OK
    except ReveAuthError as error:
        logging.error("REVE requiere revisión: %s", error)
        return int(ExitCode.REVIEW)
    except (FuelShiftDataError, ValueError, OSError) as error:
        # Los mensajes de estos errores nunca incluyen la clave de REVE.
        logging.error("La operación de recarga no se completó: %s", error)
        return int(ExitCode.ERROR)
    print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    return int(code)


def _publish(args: argparse.Namespace) -> dict[str, object]:
    snapshot = None
    if args.reve_state:
        try:
            snapshot = reve_snapshot(args.reve_state, timedelta(hours=args.reve_max_age_hours))
        except ReveNotReadyError:
            if not args.allow_missing_reve or _previous_has_reve(args.output):
                raise
            logging.warning(
                "REVE aún no está listo: se publica solo RIPREE, sin tarifas parciales"
            )
    if args.source_file:
        content = args.source_file.read_bytes()
        # Se asume que el archivo es una exportación oficial; la fecha de descarga es la de
        # modificación del archivo, la mejor evidencia disponible sin repetir la petición.
        provenance = RipreeProvenance(
            retrieved_at=datetime.fromtimestamp(args.source_file.stat().st_mtime, UTC),
            source_url=RIPREE_EXPORT_URL,
            file_name=args.source_file.name,
        )
    else:
        export = RipreeHttpClient().download()
        content = export.content
        provenance = RipreeProvenance(export.retrieved_at, export.source_url, export.file_name)

    result = normalize_export(parse_export(content), exact_decimals=args.schema_version == "1.2.0")
    quality = assess_quality(
        result,
        previous_site_count=read_previous_site_count(args.output),
        thresholds=RipreeQualityThresholds(
            minimum_site_count=args.minimum_sites,
            maximum_rejection_ratio=args.max_rejection_ratio,
            maximum_site_drop_ratio=args.max_site_drop_ratio,
        ),
    )
    summary = publish_charging_dataset(
        result.sites,
        quality,
        provenance,
        args.output,
        reve=snapshot,
        schema_version=args.schema_version,
    )
    return {
        "connector_count": quality.connector_count,
        "destination": str(summary.destination),
        "evse_count": quality.evse_count,
        "output_bytes": summary.total_bytes,
        "province_file_count": summary.province_file_count,
        "rejected_row_count": quality.rejected_row_count,
        "rejection_reasons": quality.rejection_reasons,
        "reve_included": summary.reve_included,
        "schema_version": args.schema_version,
        "site_count": quality.site_count,
        "source_row_count": quality.source_row_count,
    }


def _previous_has_reve(destination: Path) -> bool:
    """No sustituir una publicación enriquecida por un catálogo sin REVE."""
    manifest = destination / "manifest.json"
    if not manifest.exists():
        return False
    try:
        sources = json.loads(manifest.read_text(encoding="utf-8"))["sources"]
        return sources["reve"] is not None
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise PublicationError("No se pudo comprobar la procedencia anterior de recarga") from error


def reve_snapshot(
    state: Path, max_age: timedelta, environ: Mapping[str, str] | None = None
) -> ReveSnapshot:
    """Datos de REVE publicables: habilitados, completos y recientes."""

    # Publicar datos de REVE requiere la misma habilitación expresa que consultarlos.
    try:
        require_enabled(os.environ if environ is None else environ)
    except FuelShiftDataError as error:
        raise PublicationError(f"No se publican datos de REVE: {error}") from None
    now = datetime.now(UTC)

    def fresh(resource: ReveResource) -> tuple[list[Any], str | None]:
        records, synced_at = completed_records(state, resource)
        if synced_at is None or now - parse_utc(synced_at) > max_age:
            if synced_at is not None:
                logging.warning("Se omite %s: sincronizado el %s", resource.value, synced_at)
            return [], None
        return records, synced_at

    connectors, locations_at = fresh(ReveResource.LOCATIONS)
    tariffs, tariffs_at = fresh(ReveResource.CONNECTOR_TARIFFS)
    statuses, statuses_at = fresh(ReveResource.OPERATIONAL_STATUS)
    if tariffs_at is not None and locations_at is None:
        # Sin /locations no se pueden detectar EVSE ambiguos ni describir conectores.
        logging.warning("Se omiten las tarifas: falta una sincronización reciente de locations")
        tariffs, tariffs_at = [], None
    if tariffs_at is None and statuses_at is None:
        raise ReveNotReadyError(
            "REVE no tiene sincronizaciones completas y recientes de tarifas ni de estado"
        )
    return ReveSnapshot(
        as_of=now,
        connectors=connectors,
        tariffs=tariffs,
        statuses=statuses,
        synced_at={
            ReveResource.LOCATIONS.value: locations_at,
            ReveResource.CONNECTOR_TARIFFS.value: tariffs_at,
            ReveResource.OPERATIONAL_STATUS.value: statuses_at,
        },
    )


def _sync(args: argparse.Namespace) -> tuple[dict[str, object], ExitCode]:
    client = client_from_environment()
    resources = (
        tuple(ReveResource(value) for value in args.resource)
        if args.resource
        else tuple(ReveResource)
    )
    report = ReveSync(
        client,
        args.state,
        quota=ReveQuota(per_run=args.max_requests),
        policy=SyncPolicy(
            minimum_first_full_records=args.minimo_primer_completo,
            accept_drop=args.aceptar_caida,
            maximum_run_seconds=args.max_seconds,
        ),
    ).run(resources)
    return report.as_dict(), report.exit_code


def _unblock(args: argparse.Namespace) -> dict[str, object]:
    return {
        resource: unblock_resource(
            args.state, ReveResource(resource), discard_progress=args.descartar_avance
        )
        for resource in args.resource
    }


def _ratio(value: str) -> Decimal:
    try:
        parsed = Decimal(value)
    except InvalidOperation as error:
        raise argparse.ArgumentTypeError("debe ser un decimal entre 0 y 1") from error
    if not Decimal("0") <= parsed < Decimal("1"):
        raise argparse.ArgumentTypeError("debe estar entre 0 y 1")
    return parsed
