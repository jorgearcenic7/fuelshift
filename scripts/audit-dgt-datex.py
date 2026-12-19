"""Verificar DATEX II en sombra contra los identificadores RIPREE publicados."""

import argparse
import hashlib
import json
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fuelshift_data.charging.datex_dgt import (
    DgtDatexError,
    compare_dgt_site,
    diagnose_connector_differences,
    parse_datex_dgt,
)
from fuelshift_data.charging.dgt_discovery import build_dgt_discovery
from fuelshift_data.charging.models import ChargingSite


def verified_payload(path: Path, item: dict) -> dict:
    content = path.read_bytes()
    if len(content) != item["bytes"] or hashlib.sha256(content).hexdigest() != item["sha256"]:
        raise ValueError("Fichero RIPREE incompleto o distinto del manifiesto")
    return json.loads(content)


def load_index(index: Path, manifest: dict) -> dict:
    if manifest["index"]["file"] != "index.json":
        raise ValueError("Nombre del índice RIPREE inesperado")
    data = verified_payload(index, manifest["index"])
    if (
        data["generation"] != manifest["generation"]
        or data["schema_version"] != manifest["schema_version"]
        or len(data["sites"]) != data["site_count"]
        or data["site_count"] != manifest["site_count"]
    ):
        raise ValueError("Índice RIPREE inconsistente con el manifiesto")
    records = {record[0]: record for record in data["sites"]}
    if len(records) != data["site_count"] or len(records) < 8_000:
        raise ValueError("Índice RIPREE duplicado o con cobertura insuficiente")
    return records


def load_baseline(
    metadata: dict, folder: Path, *, partial: bool = False
) -> dict[str, ChargingSite]:
    output = {}
    for item in metadata["provinces"]:
        filename = item["file"]
        if filename != f"provinces/{item['id']}.json" or not str(item["id"]).isdigit():
            raise ValueError("Nombre de fichero provincial RIPREE inesperado")
        path = folder / Path(filename).name
        if partial and not path.exists():
            continue
        payload = verified_payload(path, item)
        if (
            payload["generation"] != metadata["generation"]
            or payload["schema_version"] != metadata["schema_version"]
            or len(payload["sites"]) != item["site_count"]
        ):
            raise ValueError("Generación o recuento provincial RIPREE distinto del manifiesto")
        for record in payload["sites"]:
            key = record.pop("id")
            if key in output:
                raise ValueError("ID de sitio RIPREE duplicado")
            record["site_id"] = key
            record["coordinates"] = record.pop("location")
            record["province_id"] = item["id"]
            record["province"] = item["name"]
            for point in record["evses"]:
                point["evse_id"] = point.pop("id")
                for connector in point["connectors"]:
                    connector["connector_id"] = connector.pop("id")
                    connector.pop("power_consistency", None)
                    connector.pop("power_inconsistent", None)
            output[key] = ChargingSite.model_validate_json(json.dumps(record))
    if not output or (not partial and len(output) != metadata["site_count"]):
        raise ValueError("Cobertura RIPREE distinta del manifiesto")
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("xml", type=Path)
    parser.add_argument("index", type=Path)
    parser.add_argument("--baseline-dir", type=Path)
    parser.add_argument("--baseline-manifest", type=Path, required=True)
    parser.add_argument("--sample-baseline", action="store_true")
    parser.add_argument("--preview-discovery", action="store_true")
    parser.add_argument("--preview-output", type=Path)
    args = parser.parse_args()
    if args.preview_output and not args.preview_discovery:
        parser.error("--preview-output requiere --preview-discovery")
    if args.preview_discovery and (args.sample_baseline or not args.baseline_dir):
        parser.error("--preview-discovery requiere la referencia RIPREE completa")
    if args.sample_baseline and not args.baseline_dir:
        parser.error("--sample-baseline requiere --baseline-dir")
    with args.xml.open("rb") as source:
        feed = parse_datex_dgt(source)
    age = datetime.now(UTC) - feed.publication_time
    if not -timedelta(minutes=5) <= age <= timedelta(hours=48):
        raise SystemExit("Fecha real DATEX fuera de la ventana de observación de 48 horas")
    manifest = json.loads(args.baseline_manifest.read_bytes())
    published = set(load_index(args.index, manifest))
    incoming = {site.site_id: site for site in feed.sites}
    changed = incoming.keys() - published
    removed = sorted(published - incoming.keys())
    common = len(published & incoming.keys())
    observation_ok = len(incoming) >= 8_000 and common * 100 >= 95 * len(published)
    result = {
        "observation_ok": observation_ok,
        "fallback_eligible": False,
        "fallback_blockers": ["equivalencia_de_cobertura_y_campos_no_acreditada"],
        "source": "dgt_datex_ii",
        "comparison_scope": (
            "sample" if args.sample_baseline else "full" if args.baseline_dir else "site_ids_only"
        ),
        "publication_time_utc": feed.publication_time.isoformat(),
        "sites": len(incoming),
        "points": sum(len(site.points) for site in feed.sites),
        "connectors": sum(len(point.connectors) for site in feed.sites for point in site.points),
        "matching_site_ids": common,
        "dgt_only_site_count": len(changed),
        "ripree_only_site_count": len(removed),
        "ripree_only_site_ids_sample": removed[:25],
        "sites_with_accessibility": sum(site.accessible is not None for site in feed.sites),
        "sites_with_hours_label": sum(site.hours_label is not None for site in feed.sites),
        "sites_with_hours_code_only": sum(
            site.hours_code is not None and site.hours_label is None for site in feed.sites
        ),
        "did_publish": False,
    }
    preview_rejected = False
    if args.baseline_dir:
        baseline = load_baseline(manifest, args.baseline_dir, partial=args.sample_baseline)
        if (not args.sample_baseline and baseline.keys() != published) or (
            not baseline.keys() <= published
        ):
            raise SystemExit("El índice y el snapshot de RIPREE no corresponden a los mismos IDs")
        outcomes: Counter[str] = Counter()
        diagnostic_counts: Counter[str] = Counter()
        for key in baseline.keys() & incoming.keys():
            try:
                compare_dgt_site(incoming[key], baseline[key])
                outcomes["identidad_y_conectores"] += 1
            except DgtDatexError as error:
                # Mostrar solo la clasificación estable, nunca nombres ni valores de origen.
                reason = str(error).partition(":")[0]
                outcomes[reason] += 1
                diagnostic_counts.update(
                    diagnose_connector_differences(incoming[key], baseline[key])
                )
        result["validated_ripree_baseline_sites"] = len(baseline)
        result["baseline_comparison"] = dict(outcomes)
        result["connector_diagnostic_site_counts"] = dict(sorted(diagnostic_counts.items()))
        result["connector_diagnostic_sites_examined"] = sum(outcomes.values())
        if args.preview_discovery:
            try:
                discovery = build_dgt_discovery(feed, baseline, now=datetime.now(UTC))
                content = json.dumps(
                    discovery, sort_keys=True, ensure_ascii=False, separators=(",", ":")
                ).encode()
                if args.preview_output and observation_ok:
                    with args.preview_output.open("xb") as target:
                        target.write(content)
                result["isolated_discovery_preview"] = {
                    "sites": len(discovery["sites"]),
                    "reported_at": discovery["reported_at"],
                    "bytes": len(content),
                    "sha256": hashlib.sha256(content).hexdigest(),
                    "contains_connector_ids": False,
                }
            except DgtDatexError as error:
                preview_rejected = True
                result["isolated_discovery_preview"] = {"blocker": str(error)}
    print(json.dumps(result, indent=2, ensure_ascii=False))
    if not observation_ok:
        raise SystemExit(1)
    # El workflow usa set -e: no debe consumir un índice que se ha rechazado.
    if preview_rejected:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
