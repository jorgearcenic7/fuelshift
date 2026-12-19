"""Cruce en sombra de los precios XLS con los identificadores oficiales del CSV."""

import argparse
import csv
import hashlib
import json
import re
import subprocess
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from zoneinfo import ZoneInfo

from fuelshift_data.download import MITECO_STATIONS_URL
from fuelshift_data.exceptions import PublicationError, QualityGateError, SourceContractError
from fuelshift_data.geoportal_continuity import partition_observation
from fuelshift_data.geoportal_staging import (
    Geography,
    fuel_fingerprint,
    normalize_geoportal,
    stage_geoportal,
)
from fuelshift_data.normalization import PRODUCT_FIELDS
from fuelshift_data.source_selection import (
    Assessment,
    Source,
    VerifiedCandidate,
    select_source,
)
from fuelshift_data.validation import QualityThresholds

COL_CSV = ("Direccion", "Municipio", "CodPostal", "Rotulo", "TipoVenta", "Provincia")
COL_XLS = ("Dirección", "Municipio", "Código postal", "Rótulo", "Tipo venta", "Provincia")
MADRID = ZoneInfo("Europe/Madrid")
MAX_FILE = 25 * 1024 * 1024
MAX_ROWS = 30_000
MAX_LOCATION_COLLISION = 64
MIN_OBSERVATION_ROWS = 8_000
MIN_MATCH_PERCENT = 99
CSV_REQUIRED = {*COL_CSV, "Id", "Operador", "Margen", "CoordenadaXDec", "CoordenadaYDec"}
XLS_REQUIRED = {*COL_XLS, "Margen", "Longitud", "Latitud"}


def label(value: str) -> str:
    # El CSV quita las comas y comillas del mismo texto publicado en el XLS.
    text = unicodedata.normalize("NFKD", value.replace(",", "").replace('"', "").upper())
    return " ".join(
        re.findall(r"[A-Z0-9]+", "".join(c for c in text if not unicodedata.combining(c)))
    )


def coordinate(value: str, limit: int) -> Decimal:
    value = str(value).strip().replace(",", ".")
    if not re.fullmatch(r"[+-]?[0-9]{1,3}(?:\.[0-9]{1,10})?", value):
        raise ValueError("Coordenada Geoportal no representable")
    number = Decimal(value)
    if abs(number) > limit:
        raise ValueError("Coordenada Geoportal fuera de rango")
    return number


def location(row: dict, columns: tuple[str, str]) -> tuple:
    lon, lat = (coordinate(row[col], limit) for col, limit in zip(columns, (180, 90), strict=True))
    margin = label(row["Margen"])
    if (lon == lat == 0) or margin not in {"I", "N", "D"}:
        raise ValueError("Ubicación Geoportal no válida")
    return lon, lat, margin


def identity(row: dict, columns: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(label(str(row[col])) for col in columns)


def read_catalog(stream) -> list[dict]:
    reader = csv.reader(stream, delimiter="|", quoting=csv.QUOTE_NONE, strict=True)
    header = next(reader, [])
    if (
        header[:3] != ["Id", "Rotulo", "Operador"]
        or len(header) > 80
        or len(set(header)) != len(header)
        or not CSV_REQUIRED <= set(header)
    ):
        raise ValueError("Cabecera del CSV oficial no reconocida")
    rows = []
    for fields in reader:
        if len(rows) >= MAX_ROWS:
            raise ValueError("El CSV oficial excede el máximo de filas")
        # El exportador no escapa las dos barras de un rótulo «|> nombre <|».
        # Solo se recompone esta forma inequívoca en el segundo campo.
        if (
            len(fields) == len(header) + 2
            and fields[1] == fields[3] == ""
            and fields[2].startswith("> ")
            and fields[2].endswith(" <")
        ):
            fields = [fields[0], "|".join(fields[1:4]), *fields[4:]]
        if len(fields) != len(header):
            raise ValueError("Fila CSV ambigua por delimitadores no escapados")
        rows.append(dict(zip(header, fields, strict=True)))
    return rows


def same_address(left: str, right: str) -> bool:
    # El CSV quita comas y comillas, pero el resto de la puntuación distingue domicilios.
    def normalize(value: str) -> str:
        value = unicodedata.normalize("NFC", value.replace(",", "").replace('"', ""))
        return " ".join(value.casefold().split())

    csv_address, xls_address = normalize(left), normalize(right)
    return csv_address == xls_address or (
        len(csv_address) == len(xls_address)
        and all(
            a == b or (a, b) == ("?", "ž") for a, b in zip(csv_address, xls_address, strict=True)
        )
    )


def previous_identity_matches(old: dict, row: dict, key: tuple) -> bool:
    if key[:2] != old["coordinates"] or not same_address(old["address"], row["Dirección"]):
        return False
    return all(
        str(old[prior]).strip() == str(row[current]).strip()
        if prior == "postal_code"
        else label(str(old[prior])) == label(str(row[current]))
        for prior, current in (
            ("postal_code", "Código postal"),
            ("municipality", "Municipio"),
            ("province", "Provincia"),
        )
    )


def reconcile(
    stations: list[dict], prices: list[dict], anchors: dict[str, dict] | None = None
) -> dict:
    by_location = defaultdict(list)
    by_id = Counter()
    invalid_csv = 0
    for row in stations:
        official = row["Id"]
        if not re.fullmatch(r"[1-9][0-9]{0,15}", official):
            raise ValueError("El CSV contiene un IDEESS inválido")
        by_id[official] += 1
        if row["TipoVenta"] != "P":
            continue
        try:
            key = location(row, ("CoordenadaXDec", "CoordenadaYDec"))
        except ValueError:
            invalid_csv += 1
            continue
        if len(by_location[key]) >= MAX_LOCATION_COLLISION:
            raise ValueError("Demasiadas estaciones CSV en una sola ubicación")
        by_location[key].append((official, row["Direccion"], identity(row, COL_CSV[1:])))

    rows = []
    reused = Counter()
    groups = defaultdict(list)
    supplemented = set()
    for position, row in enumerate(prices, start=5):
        if row["Tipo venta"] != "P":
            rows.append((position, None, "venta_no_publica"))
            continue
        try:
            key = location(row, ("Longitud", "Latitud"))
        except ValueError:
            rows.append((position, None, "coordenadas_invalidas"))
            continue
        if len(groups[key]) >= MAX_LOCATION_COLLISION:
            raise ValueError("Demasiadas filas XLS en una sola ubicación")
        attrs = identity(row, COL_XLS[1:])
        candidates = [
            official
            for official, address, known in by_location.get(key, [])
            if attrs == known
            and all(attrs)
            and label(row["Dirección"])
            and same_address(address, row["Dirección"])
            and by_id[official] == 1
        ]
        if not candidates and not attrs[2] and all(attrs[i] for i in (0, 1, 3, 4)) and anchors:
            # Una marca ausente en ambas fuentes no es una equivalencia por
            # descarte. Se exige además el mismo IDEESS y la identidad física
            # exacta en la generación completa anterior.
            candidates = [
                official
                for official, address, known in by_location.get(key, [])
                if attrs == known
                and label(row["Dirección"])
                and same_address(address, row["Dirección"])
                and by_id[official] == 1
                and official in anchors
                and previous_identity_matches(anchors[official], row, key)
            ]
            if len(candidates) == 1:
                supplemented.add(position)
        groups[key].append(position)
        if len(candidates) != 1:
            rows.append((position, None, "ambiguo" if candidates else "sin_correspondencia"))
            continue
        official = candidates[0]
        reused[official] += 1
        rows.append((position, official, None))
    matched = {}
    rejected = {}
    for position, official, reason in rows:
        if official is not None and reused[official] == 1:
            matched[position] = official
        else:
            rejected[position] = reason or "id_reutilizado"
    collisions = [positions for positions in groups.values() if len(positions) > 1]
    return {
        "csv_invalid_locations": invalid_csv,
        "matched": matched,
        "rejected": rejected,
        "confirmed_without_brand": sum(position in matched for position in supplemented),
        "collision_groups": len(collisions),
        "collision_groups_resolved": sum(all(i in matched for i in v) for v in collisions),
    }


def read_bounded(path: Path, maximum: int) -> bytes:
    with path.open("rb") as stream:
        content = stream.read(maximum + 1)
    if not content or len(content) > maximum:
        raise ValueError("Tamaño del fichero de referencia fuera de límites")
    return content


def read_previous_snapshot(
    folder: Path,
    manifest_bytes: bytes | None = None,
    geography: dict[tuple[str, str, str], set[Geography]] | None = None,
    anchors: dict[str, dict] | None = None,
) -> dict[str, tuple[Decimal, Decimal]]:
    if manifest_bytes is None:
        manifest_bytes = read_bounded(folder / "manifest.json", 256 * 1024)
    manifest = json.loads(manifest_bytes)
    provinces = manifest["provinces"]
    if (
        manifest["schema_version"] != "1.0.0"
        or len(provinces) != 52
        or manifest["province_count"] != 52
        or {entry["id"] for entry in provinces} != {f"{index:02d}" for index in range(1, 53)}
        or not 1 <= manifest["station_count"] <= MAX_ROWS
    ):
        raise ValueError("Manifiesto MITECO no reconocido")
    coordinates = {}
    seen_provinces = set()
    for entry in provinces:
        province_id = entry["id"]
        if not re.fullmatch(r"[0-9]{2}", province_id) or province_id in seen_provinces:
            raise ValueError("Provincia MITECO inválida o repetida")
        seen_provinces.add(province_id)
        filename = f"provinces/{province_id}.json"
        if entry["file"] != filename:
            raise ValueError("Ruta provincial MITECO no reconocida")
        content = read_bounded(folder / filename, 2 * 1024 * 1024)
        if len(content) != entry["bytes"] or hashlib.sha256(content).hexdigest() != entry["sha256"]:
            raise ValueError("Tamaño o hash provincial MITECO distinto del manifiesto")
        province = json.loads(content, parse_float=Decimal)
        if (
            province["schema_version"] != "1.0.0"
            or province["province"]["id"] != province_id
            or len(province["stations"]) != entry["station_count"]
        ):
            raise ValueError("Provincia MITECO no corresponde al manifiesto")
        for station in province["stations"]:
            key = station["id"]
            if not re.fullmatch(r"[1-9][0-9]{0,15}", key) or key in coordinates:
                raise ValueError("Identificador MITECO inválido o duplicado")
            if geography is not None:
                name = province["province"]["name"]
                entry_key = label(name), label(station["municipality"]), station["postal_code"]
                value = Geography(province_id, name, station["municipality_id"])
                geography.setdefault(entry_key, set()).add(value)
            point = station["location"]
            coordinates[key] = (
                coordinate(point["longitude"], 180),
                coordinate(point["latitude"], 90),
            )
            if anchors is not None:
                anchors[key] = {
                    "coordinates": coordinates[key],
                    "province_id": province_id,
                    "address": station["address"],
                    "municipality": station["municipality"],
                    "municipality_id": station["municipality_id"],
                    "postal_code": station["postal_code"],
                    "province": province["province"]["name"],
                }
        if len(coordinates) > manifest["station_count"]:
            raise ValueError("Exceso de estaciones MITECO")
    if len(coordinates) != manifest["station_count"]:
        raise ValueError("Recuento nacional MITECO distinto del manifiesto")
    return coordinates


def compare_previous(
    previous: dict[str, tuple[Decimal, Decimal]],
    stations: list[dict],
    prices: list[dict],
    matched: dict[int, str],
    *,
    missing_by_id: dict[str, str] | None = None,
    large_moves: set[str] | None = None,
) -> dict:
    catalog = defaultdict(list)
    for row in stations:
        catalog[row["Id"]].append(row["TipoVenta"])
    current = {
        key: location(prices[position - 5], ("Longitud", "Latitud"))[:2]
        for position, key in matched.items()
    }
    missing = defaultdict(list)
    for key in sorted(previous.keys() - current.keys(), key=int):
        states = catalog.get(key, [])
        if not states:
            reason = "ausente_del_csv_no_acredita_baja"
        elif len(states) != 1:
            reason = "id_duplicado_en_csv"
        else:
            reason = {
                "P": "venta_publica_sin_precio_enlazado",
                "R": "venta_restringida_en_csv",
            }.get(states[0], "tipo_de_venta_no_reconocido")
        missing[reason].append(key)
        if missing_by_id is not None:
            missing_by_id[key] = reason
    changed = {"hasta_0_001_grados": [], "mas_de_0_001_grados": []}
    common = previous.keys() & current.keys()
    for key in sorted(common, key=int):
        delta = max(abs(a - b) for a, b in zip(previous[key], current[key], strict=True))
        if delta:
            band = "hasta_0_001_grados" if delta <= Decimal("0.001") else "mas_de_0_001_grados"
            changed[band].append({"id": key, "delta_max_grados": str(delta)})
            if large_moves is not None and delta > Decimal("0.001"):
                large_moves.add(key)
    return {
        "previous": len(previous),
        "common": len(common),
        "previous_unmatched_counts": {reason: len(keys) for reason, keys in missing.items()},
        "previous_unmatched_ids_sample": {reason: ids[:200] for reason, ids in missing.items()},
        "current_only_count": len(current.keys() - previous.keys()),
        "current_only_ids_sample": sorted(current.keys() - previous.keys(), key=int)[:200],
        "coordinate_change_counts": {band: len(items) for band, items in changed.items()},
        "coordinate_changes_sample": {band: items[:200] for band, items in changed.items()},
    }


def row_review(stations: list[dict], prices: list[dict], rejected: dict[int, str]) -> dict:
    if not rejected:
        return {}
    # Vecinos exactos por ubicación solo son pistas, nunca IDs atribuibles.
    groups = defaultdict(list)
    for station in stations:
        try:
            groups[location(station, ("CoordenadaXDec", "CoordenadaYDec"))].append(station)
        except ValueError:
            continue
    output = {}
    for position in sorted(rejected)[:200]:
        row = prices[position - 5]
        try:
            key = location(row, ("Longitud", "Latitud"))
        except ValueError:
            output[position] = {"reason": rejected[position], "clues": []}
            continue
        clues = []
        for candidate in sorted(groups.get(key, []), key=lambda x: int(x["Id"]))[:20]:
            differences = [
                expected
                for expected, observed in zip(COL_CSV[1:], COL_XLS[1:], strict=True)
                if label(str(candidate[expected])) != label(str(row[observed]))
            ]
            unknown = [
                expected
                for expected, observed in zip(COL_CSV[1:], COL_XLS[1:], strict=True)
                if not label(str(candidate[expected])) or not label(str(row[observed]))
            ]
            if not same_address(candidate["Direccion"], row["Dirección"]):
                differences.append("Direccion")
            clues.append(
                {
                    "id_no_confirmado": candidate["Id"],
                    "different_fields": differences,
                    "unknown_fields": unknown,
                }
            )
        output[position] = {"reason": rejected[position], "clues": clues}
    return output


def price_fields(headers: list[str]) -> tuple[dict, list[str]]:
    aliases = {
        label("Precio BGNC"): label("Precio Biogas Natural Comprimido"),
        label("Precio BGNL"): label("Precio Biogas Natural Licuado"),
        label("Precio gases licuados del petróleo"): label("Precio Gases licuados del petróleo"),
    }
    workbook = {}
    for header in filter(None, headers):
        normalized = label(header)
        canonical = aliases.get(normalized, normalized)
        if canonical in workbook:
            raise ValueError("Columnas XLS equivalentes tras normalización")
        workbook[canonical] = header
    known = {}
    missing = []
    for field, fuel in PRODUCT_FIELDS.items():
        name = workbook.get(label(field))
        if name is None:
            missing.append(fuel.value)
        else:
            known[fuel.value] = name
    return known, sorted(missing)


def observation_failures(
    csv_rows: int, xls_rows: int, matched: int, missing: list[str], invalid: Counter
) -> list[str]:
    reasons = []
    if min(csv_rows, xls_rows) < MIN_OBSERVATION_ROWS:
        reasons.append("cobertura_nacional_insuficiente")
    if not xls_rows or matched * 100 < MIN_MATCH_PERCENT * xls_rows:
        reasons.append("correspondencias_insuficientes")
    if missing:
        reasons.append("faltan_columnas_combustibles")
    if invalid:
        reasons.append("precios_invalidos")
    return reasons


def catalog_time_evidence(
    stations: list[dict], matched: dict[int, str], workbook_time: datetime
) -> dict:
    """Fecha por estación: evidencia de precios declarados, no fecha del catálogo."""
    if not stations or not {"FechaPvp", "HoraPvp"} <= set(stations[0]):
        return {"available": False, "reason": "sin_columnas_fecha_hora_pvp"}
    selected = set(matched.values())
    counts = Counter()
    newest = None
    samples = []
    for row in stations:
        if row["Id"] not in selected:
            continue
        stamp = f"{row['FechaPvp'].strip()} {row['HoraPvp'].strip()}"
        parsed = None
        for pattern in (
            "%d/%m/%Y %H:%M",
            "%d/%m/%Y %H:%M:%S",
            "%Y-%m-%d %H:%M",
            "%Y-%m-%d %H:%M:%S",
        ):
            try:
                parsed = datetime.strptime(stamp, pattern)
                break
            except ValueError:
                continue
        if parsed is None:
            counts["sin_fecha_interpretable"] += 1
            continue
        local = parsed.replace(tzinfo=MADRID, fold=0)
        if local.utcoffset() != parsed.replace(tzinfo=MADRID, fold=1).utcoffset():
            counts["hora_local_ambigua_o_inexistente"] += 1
            continue
        if local > workbook_time:
            counts["pvp_posterior_a_hora_xls"] += 1
            if len(samples) < 20:
                samples.append(row["Id"])
        else:
            counts["pvp_no_posterior_a_hora_xls"] += 1
        newest = local if newest is None else max(newest, local)
    return {
        "available": True,
        "evaluated_csv_ids": len(selected),
        "interpretation": "hora_local_madrid_solo_para_diagnostico_no_es_fecha_del_catalogo",
        "counts": dict(counts),
        "newest_interpretable_pvp_madrid": newest.isoformat() if newest else None,
        "later_ids_sample": samples,
    }


def resolve_geography(
    row: dict, geography: dict[tuple[str, str, str], set[Geography]]
) -> Geography:
    # El nombre por sí solo no genera un código. Solo reutiliza una correspondencia
    # única y ya acreditada en la referencia para esa misma provincia y municipio.
    postal = str(row["Código postal"]).strip()
    key = label(str(row["Provincia"])), label(str(row["Municipio"])), postal
    matches = geography.get(key, set())
    if (
        not all(key)
        or not re.fullmatch(r"[0-9]{5}", postal)
        or len(matches) != 1
        or next(iter(matches)).province_id != postal[:2]
    ):
        raise SourceContractError("El Geoportal no acredita un código geográfico inequívoco")
    return next(iter(matches))


def audit_geography(
    rows: list[dict],
    matched: dict[int, str],
    geography: dict[tuple[str, str, str], set[Geography]],
    anchors: dict[str, dict],
) -> dict[int, dict]:
    """Recoger todos los cruces geográficos sin acreditar antes de generar."""
    province_ids = defaultdict(set)
    municipality_ids = defaultdict(set)
    postal_municipalities = defaultdict(set)
    for (province, municipality, postal), candidates in geography.items():
        province_ids[province].update(item.province_id for item in candidates)
        municipality_ids[province, municipality].update(item.municipality_id for item in candidates)
        postal_municipalities[province, postal].add(municipality)

    issues = {}
    for pos, station_id in sorted(matched.items()):
        row = rows[pos - 5]
        prior = anchors.get(station_id)
        try:
            resolved = resolve_geography(row, geography)
        except SourceContractError:
            resolved = None
        if resolved is not None and (
            prior is None
            or (resolved.province_id, resolved.municipality_id)
            == (prior["province_id"], prior["municipality_id"])
        ):
            continue
        postal = str(row["Código postal"]).strip()
        province, municipality = (label(str(row[field])) for field in ("Provincia", "Municipio"))
        candidates = municipality_ids[province, municipality]
        if resolved is not None:
            reason = "codigo_geografico_distinto_de_la_referencia"
        elif not re.fullmatch(r"[0-9]{5}", postal):
            reason = "codigo_postal_formato_invalido"
        elif not province_ids[province]:
            reason = "provincia_sin_correspondencia"
        elif len(province_ids[province]) != 1:
            reason = "provincia_ambigua"
        elif postal[:2] not in province_ids[province]:
            reason = "codigo_postal_otro_prefijo_provincial"
        elif not municipality:
            reason = "municipio_vacio"
        elif len(candidates) > 1:
            reason = "municipio_ambiguo"
        elif not candidates and prior and province == label(prior["province"]):
            reason = "municipio_distinto_de_la_referencia"
        elif not candidates:
            reason = "municipio_sin_correspondencia"
        else:
            reason = "codigo_postal_no_acreditado_para_municipio"
        issues[pos] = {
            "id": station_id,
            "reason": reason,
            "absent_from_baseline": prior is None,
            "province": str(row["Provincia"]).strip(),
            "municipality": str(row["Municipio"]).strip(),
            "postal_code": postal,
            "candidate_miteco_municipality_ids": sorted(candidates),
            "baseline_municipalities_for_postal_code": sorted(
                postal_municipalities[province, postal]
            ),
            "previous_municipality": prior["municipality"] if prior else None,
            "previous_postal_code": prior["postal_code"] if prior else None,
        }
    return issues


def previous_time_bound(reported: dict) -> datetime | None:
    if reported.get("timezone") is not None or not isinstance(reported.get("local"), str):
        return None
    try:
        local = datetime.fromisoformat(reported["local"])
        if local.tzinfo is None:
            # La cota no es una fecha atribuida: cualquier desplazamiento civil
            # válido tiene magnitud inferior a 24 h. Si se solapan, no se cambia.
            return local.replace(tzinfo=UTC) + timedelta(days=1)
    except (ValueError, OverflowError):
        return None
    return None


def selection_blockers(
    transport_issues: list[str], rejected: dict, continuity: dict | None, time_evidence: dict
) -> tuple[str, ...]:
    blockers = list(transport_issues)
    if rejected:
        blockers.append("filas_xls_no_conciliadas")
    if continuity is None:
        blockers.append("sin_referencia_completa")
    else:
        if continuity["previous_unmatched_counts"]:
            blockers.append("ids_previos_sin_continuidad_acreditada")
        if continuity["coordinate_change_counts"]["mas_de_0_001_grados"]:
            blockers.append("cambios_de_ubicacion_sin_confirmacion")
    blockers.extend(catalog_time_blockers(time_evidence))
    return tuple(blockers)


def catalog_time_blockers(time_evidence: dict) -> tuple[str, ...]:
    if not time_evidence["available"]:
        return ("csv_sin_evidencia_temporal",)
    if any(
        time_evidence["counts"].get(key, 0)
        for key in (
            "pvp_posterior_a_hora_xls",
            "hora_local_ambigua_o_inexistente",
            "sin_fecha_interpretable",
        )
    ):
        return ("coherencia_temporal_no_acreditada",)
    return ()


def published_at(value: str, now: datetime) -> datetime:
    date = datetime.strptime(value, "%d/%m/%Y %H:%M")
    first = date.replace(tzinfo=MADRID, fold=0)
    if first.utcoffset() != date.replace(tzinfo=MADRID, fold=1).utcoffset():
        raise ValueError("Hora XLS ambigua o inexistente al cambiar la hora")
    if not -timedelta(minutes=5) <= now - first <= timedelta(hours=4):
        raise ValueError("Fecha oficial XLS fuera de la ventana de observación de cuatro horas")
    return first


def read_inputs(csv_path: Path, xls_path: Path, now: datetime) -> tuple:
    import xlrd

    if any(not 0 < p.stat().st_size <= MAX_FILE for p in (csv_path, xls_path)):
        raise ValueError("Tamaño del fichero Geoportal fuera de límites")
    with csv_path.open(encoding="cp1252", newline="") as f:
        stations = read_catalog(f)
    book = xlrd.open_workbook(xls_path, on_demand=True, logfile=sys.stderr)
    try:
        sheet = book.sheet_by_index(0)
        if (
            not 5 <= sheet.nrows <= MAX_ROWS + 4
            or not len(XLS_REQUIRED) <= sheet.ncols <= 80
            or sheet.cell_value(0, 0) != "Fecha:"
        ):
            raise ValueError("Estructura del XLS oficial no reconocida")
        raw_time = sheet.cell_value(0, 1)
        source_time = published_at(raw_time, now)
        header = [str(v).strip() for v in sheet.row_values(3)]
        if len(set(header)) != len(header) or not XLS_REQUIRED <= set(header):
            raise ValueError("Cabecera del XLS oficial no reconocida")
        rows = [dict(zip(header, sheet.row_values(i), strict=True)) for i in range(4, sheet.nrows)]
    finally:
        book.release_resources()

    return stations, rows, header, raw_time, source_time


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("xls", type=Path)
    parser.add_argument(
        "--previous", type=Path, help="Carpeta local con manifest.json y provinces/"
    )
    parser.add_argument("--downloaded-at", type=datetime.fromisoformat)
    parser.add_argument("--verify-consumers", action="store_true")
    args = parser.parse_args()
    now = datetime.now(UTC)
    stations, rows, header, raw_time, source_time = read_inputs(args.csv, args.xls, now)
    downloaded = args.downloaded_at
    if downloaded is not None and (
        downloaded.utcoffset() is None
        or not timedelta() <= now - downloaded <= timedelta(hours=4)
        or source_time > downloaded + timedelta(minutes=5)
    ):
        parser.error("--downloaded-at debe indicar el momento comprobado de la descarga")

    geography: dict[tuple[str, str, str], set[Geography]] = {}
    anchors: dict[str, dict] = {}
    manifest = None
    prior_coordinates = None
    if args.previous:
        manifest_bytes = read_bounded(args.previous / "manifest.json", 256 * 1024)
        manifest = json.loads(manifest_bytes)
        prior_coordinates = read_previous_snapshot(
            args.previous, manifest_bytes, geography, anchors
        )
    result = reconcile(stations, rows, anchors)
    mapped_prices, missing = price_fields(header)
    populated_prices = Counter()
    invalid_prices = Counter()
    for row in rows:
        for code, col in mapped_prices.items():
            value = str(row[col]).strip().replace(",", ".")
            if value:
                if not re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,8})?", value) or Decimal(value) <= 0:
                    invalid_prices[code] += 1
                else:
                    populated_prices[code] += 1
    blockers = observation_failures(
        len(stations), len(rows), len(result["matched"]), missing, invalid_prices
    )
    time_evidence = catalog_time_evidence(stations, result["matched"], source_time)
    continuity = None
    previous = None
    previous_reported = None
    missing_by_id: dict[str, str] = {}
    large_moves: set[str] = set()
    preview = None
    consumer_failed = False
    if manifest is not None and prior_coordinates is not None:
        continuity = compare_previous(
            prior_coordinates,
            stations,
            rows,
            result["matched"],
            missing_by_id=missing_by_id,
            large_moves=large_moves,
        )
        previous_reported = manifest["source"]["reported_at"]
        # MITECO no declara zona horaria en el contrato 1.0; la fecha no se
        # convierte con una suposición ni se cambia por retrieved_at.
        previous = VerifiedCandidate(
            Source.MITECO,
            fuel_fingerprint(manifest),
            None,
            latest_possible_at=previous_time_bound(previous_reported),
        )
    eligibility_issues = selection_blockers(blockers, result["rejected"], continuity, time_evidence)
    if downloaded is None:
        eligibility_issues += ("fecha_de_descarga_no_acreditada",)
    geographic_issues = {}
    if manifest is not None and manifest["source"]["url"] == MITECO_STATIONS_URL:
        geographic_issues = audit_geography(rows, result["matched"], geography, anchors)
        if geographic_issues:
            eligibility_issues += ("ubicaciones_no_acreditadas",)
        partition = partition_observation(
            row_count=len(rows),
            matched=result["matched"],
            rejected=result["rejected"],
            previous_provinces={key: item["province_id"] for key, item in anchors.items()},
            missing_reasons=missing_by_id,
            moved_ids=frozenset(large_moves),
            geographic_rejections={pos: item["reason"] for pos, item in geographic_issues.items()},
        )
        preview_blockers = [*partition.blockers, *blockers, *catalog_time_blockers(time_evidence)]
        if downloaded is None:
            preview_blockers.append("fecha_de_descarga_no_acreditada")
        if (
            previous is None
            or previous.latest_possible_at is None
            or source_time <= previous.latest_possible_at
        ):
            preview_blockers.append("fecha_no_demostrada_posterior_a_miteco")
        preview = {
            "withheld_row_counts": dict(Counter(partition.withheld_rows.values())),
            "unobserved_id_counts": dict(Counter(partition.unobserved_ids.values())),
            "unobserved_ids_sample": sorted(partition.unobserved_ids, key=int)[:200],
            "blockers": preview_blockers,
            "staged_station_count": None,
            "never_publish": True,
            "consumers": None,
        }
        if not preview_blockers and downloaded is not None:
            try:
                with TemporaryDirectory(prefix="fuelshift-geoportal-continuidad-") as temp:
                    normalized = normalize_geoportal(
                        rows,
                        partition.accepted,
                        mapped_prices,
                        lambda row: resolve_geography(row, geography),
                        lambda row: location(row, ("Longitud", "Latitud"))[:2],
                        withheld=partition.withheld_rows,
                    )
                    preview_stage = stage_geoportal(
                        normalized,
                        observed_at=downloaded,
                        reported_at=source_time,
                        reported_raw=raw_time,
                        previous_station_count=len(anchors),
                        thresholds=QualityThresholds(),
                        staging=Path(temp),
                        schemas=Path(__file__).resolve().parents[1] / "contracts/schemas",
                    )
                    preview["staged_station_count"] = preview_stage.station_count
                    if args.verify_consumers:
                        verifier = Path(__file__).with_name("verify-geoportal-consumers.mjs")
                        checked = subprocess.run(
                            ["node", str(verifier.resolve()), str(preview_stage.destination)],
                            capture_output=True,
                            check=True,
                            text=True,
                            timeout=90,
                        )
                        preview["consumers"] = json.loads(checked.stdout)
            except (PublicationError, QualityGateError, SourceContractError) as error:
                preview_blockers.append(str(error))
            except (subprocess.SubprocessError, OSError, json.JSONDecodeError):
                consumer_failed = True
                preview_blockers.append("validacion_node_o_mapa_fallida")
    staged_station_count = None
    with TemporaryDirectory(prefix="fuelshift-geoportal-") as scratch:
        # La CLI no toma una ruta de publicación ni reemplaza la referencia.
        observation_now = datetime.now(UTC)

        def acquire_alternative() -> Assessment:
            nonlocal staged_station_count
            if eligibility_issues or continuity is None:
                return Assessment(Source.GEOPORTAL, issues=eligibility_issues)
            normalized = normalize_geoportal(
                rows,
                result["matched"],
                mapped_prices,
                lambda row: resolve_geography(row, geography),
                lambda row: location(row, ("Longitud", "Latitud"))[:2],
            )
            assert downloaded is not None
            staged = stage_geoportal(
                normalized,
                observed_at=downloaded,
                reported_at=source_time,
                reported_raw=raw_time,
                previous_station_count=continuity["previous"],
                thresholds=QualityThresholds(),
                staging=Path(scratch),
                schemas=Path(__file__).resolve().parents[1] / "contracts/schemas",
            )
            staged_station_count = staged.station_count
            return staged.assessment()

        simulation = select_source(
            lambda: Assessment(Source.MITECO, issues=("fallo_principal_simulado_no_consultado",)),
            acquire_alternative,
            sources=(Source.MITECO, Source.GEOPORTAL),
            previous=previous,
            now=observation_now,
            primary_max_age=timedelta(hours=24),
            alternative_max_age=timedelta(hours=4),
            enable_alternative=True,
        )
    print(
        json.dumps(
            {
                "observation_ok": not blockers,
                "observation_failures": blockers,
                "fallback_eligible": False,
                "fallback_blockers": simulation.as_dict()["attempts"].get("geoportal", []),
                "staged_station_count": staged_station_count,
                "isolated_partition_preview": preview,
                "geographic_reference_verified": (
                    manifest is not None and manifest["source"]["url"] == MITECO_STATIONS_URL
                ),
                "geographic_issues": geographic_issues,
                "shadow_selection_primary_failure": simulation.as_dict(),
                "source": "geoportal_oficial_csv_xls",
                "xls_timestamp_madrid": source_time.isoformat(),
                "xls_timestamp_utc": source_time.astimezone(UTC).isoformat(),
                "csv_rows": len(stations),
                "xls_rows": len(rows),
                "matched_ids": len(result["matched"]),
                "matched_without_brand_using_previous_identity": result["confirmed_without_brand"],
                "csv_pvp_time_evidence": time_evidence,
                "unmatched_xls_row_counts": dict(Counter(result["rejected"].values())),
                "unmatched_xls_rows_sample": row_review(stations, rows, result["rejected"]),
                "previous_snapshot_review": continuity,
                "previous_reported_at_as_published": previous_reported,
                "collision_groups": result["collision_groups"],
                "collision_groups_resolved": result["collision_groups_resolved"],
                "csv_invalid_locations": result["csv_invalid_locations"],
                "verified_price_columns": mapped_prices,
                "missing_fuels": missing,
                "observed_xls_price_counts": dict(populated_prices),
                "invalid_price_counts": dict(invalid_prices),
                "did_publish": False,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    if blockers or consumer_failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
