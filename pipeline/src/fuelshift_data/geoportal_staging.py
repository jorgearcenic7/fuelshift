"""Construcción de generaciones Geoportal en un directorio temporal, nunca en producción."""

import hashlib
import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as SchemaValidationError

from fuelshift_data.exceptions import QualityGateError, SourceContractError
from fuelshift_data.generation import GEO_XLS_URL, PublicationMetadata, publish_static_dataset
from fuelshift_data.models import Coordinates, FuelCode, FuelPrice, Station
from fuelshift_data.normalization import NormalizationResult, RejectedRecord
from fuelshift_data.source_selection import Assessment, Source, VerifiedCandidate
from fuelshift_data.validation import QualityThresholds, assess_quality


@dataclass(frozen=True, slots=True)
class Geography:
    province_id: str
    province: str
    municipality_id: str


@dataclass(frozen=True, slots=True)
class StagedFuel:
    selected: VerifiedCandidate
    destination: Path
    station_count: int

    def assessment(self) -> Assessment:
        return Assessment(self.selected.source, self.selected)


def _optional(row: Mapping[str, Any], key: str) -> str | None:
    value = str(row.get(key) or "").strip()
    return value if value and value != "-" else None


def normalize_geoportal(
    workbook: list[dict],
    ids: Mapping[int, str],
    products: Mapping[str, str],
    resolve_geography: Callable[[dict], Geography],
    get_location: Callable[[dict], tuple[Decimal, Decimal]],
    *,
    withheld: Mapping[int, str] | None = None,
) -> NormalizationResult:
    exclusions = {} if withheld is None else withheld
    if (
        set(ids) & set(exclusions)
        or set(ids) | set(exclusions) != set(range(5, 5 + len(workbook)))
        or any(not reason for reason in exclusions.values())
        or len(set(ids.values())) != len(ids)
    ):
        raise QualityGateError("El Geoportal no tiene un IDEESS único por fila")
    if set(products) != {code.value for code in FuelCode}:
        raise SourceContractError("El Geoportal no suministra todas las columnas del contrato")
    stations = []
    for position, row in enumerate(workbook, 5):
        if position in exclusions:
            continue
        identifier = ids.get(position)
        if identifier is None or row["Tipo venta"] != "P":
            raise QualityGateError("Fila Geoportal sin identificación o venta pública acreditada")
        geography = resolve_geography(row)
        lon, lat = get_location(row)
        fuels = []
        for code, col in products.items():
            value = str(row[col]).strip().replace(",", ".")
            if value:
                try:
                    fuels.append(FuelPrice(product=FuelCode(code), amount=Decimal(value)))
                except (ValueError, ArithmeticError) as error:
                    raise SourceContractError("Precio Geoportal no representable") from error
        try:
            stations.append(
                Station(
                    station_id=identifier,
                    province_id=geography.province_id,
                    province=geography.province,
                    municipality_id=geography.municipality_id,
                    municipality=str(row["Municipio"]).strip(),
                    locality=_optional(row, "Localidad"),
                    postal_code=str(row["Código postal"]).strip(),
                    address=str(row["Dirección"]).strip(),
                    coordinates=Coordinates(latitude=lat, longitude=lon),
                    brand=_optional(row, "Rótulo"),
                    opening_hours=_optional(row, "Horario"),
                    prices=tuple(fuels),
                )
            )
        except ValueError as error:
            raise SourceContractError(
                "Estación Geoportal fuera del contrato normalizado"
            ) from error
    return NormalizationResult(
        stations=tuple(stations),
        rejections=tuple(
            RejectedRecord(position, None, reason, "Fila no observada en el candidato Geoportal")
            for position, reason in sorted(exclusions.items())
        ),
        source_count=len(workbook),
    )


def stage_geoportal(
    normalized: NormalizationResult,
    *,
    observed_at: datetime,
    reported_at: datetime,
    reported_raw: str,
    previous_station_count: int,
    thresholds: QualityThresholds,
    staging: Path,
    schemas: Path,
) -> StagedFuel:
    """Usa el publicador real con salida fija dentro del directorio aislado del llamante."""
    if reported_at.utcoffset() is None or observed_at.utcoffset() is None:
        raise SourceContractError("Las fechas comparables de la prueba deben tener zona")
    quality = assess_quality(
        normalized, previous_station_count=previous_station_count, thresholds=thresholds
    )
    target = staging / "geoportal"
    publish_static_dataset(
        normalized.stations,
        PublicationMetadata(
            retrieved_at=observed_at,
            source_reported_at_raw=reported_raw,
            source_reported_at_local=reported_at.replace(tzinfo=None),
            quality=quality,
            source_url=GEO_XLS_URL,
        ),
        target,
    )
    manifest_bytes = (target / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    try:
        for name, documents in (
            ("miteco-manifest", [manifest]),
            (
                "miteco-province",
                [
                    json.loads((target / item["file"]).read_bytes())
                    for item in manifest["provinces"]
                ],
            ),
        ):
            validator = Draft202012Validator(
                json.loads((schemas / f"{name}.schema.json").read_bytes())
            )
            for document in documents:
                validator.validate(document)
    except SchemaValidationError as error:
        raise SourceContractError("La generación Geoportal no supera el contrato JSON") from error
    candidate = VerifiedCandidate(Source.GEOPORTAL, fuel_fingerprint(manifest), reported_at)
    return StagedFuel(candidate, target, quality.accepted_station_count)


def fuel_fingerprint(manifest: dict) -> str:
    """Identidad del contenido, independiente de cuándo se transfirió."""
    provinces = sorted((item["id"], item["sha256"]) for item in manifest["provinces"])
    return hashlib.sha256(json.dumps(provinces, separators=(",", ":")).encode()).hexdigest()
