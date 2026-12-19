"""Partición de una observación Geoportal para ensayos aislados, sin bajas."""

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class ContinuityPartition:
    accepted: dict[int, str]
    withheld_rows: dict[int, str]
    unobserved_ids: dict[str, str]
    blockers: tuple[str, ...]


def partition_observation(
    *,
    row_count: int,
    matched: Mapping[int, str],
    rejected: Mapping[int, str],
    previous_provinces: Mapping[str, str],
    missing_reasons: Mapping[str, str],
    moved_ids: frozenset[str],
    geographic_rejections: Mapping[int, str] | None = None,
) -> ContinuityPartition:
    """Separar precios nuevos de ausencias sin afirmar cierres ni copiar precios antiguos.

    La referencia debe ser la última generación MITECO verificada, no un candidato
    Geoportal previo: así no desaparece la evidencia de ausencias persistentes.
    """
    unresolved = dict(geographic_rejections or {})
    previous_ids = set(previous_provinces)
    matched_ids = set(matched.values())
    rows = set(range(5, 5 + row_count))
    if (
        not rows
        or not previous_ids
        or set(matched) & set(rejected)
        or set(matched) | set(rejected) != rows
        or len(matched_ids) != len(matched)
        or set(missing_reasons) != previous_ids - matched_ids
        or not moved_ids <= matched_ids & previous_ids
        or not unresolved.keys() <= matched.keys()
    ):
        raise ValueError("La partición no cubre exactamente las filas y los IDEESS de referencia")

    accepted = {
        pos: key for pos, key in matched.items() if key not in moved_ids and pos not in unresolved
    }
    withheld_rows = {
        **rejected,
        **unresolved,
        **{pos: "ubicacion_pendiente" for pos, key in matched.items() if key in moved_ids},
    }
    unobserved_ids = {
        **missing_reasons,
        **{
            key: withheld_rows[pos]
            for pos, key in matched.items()
            if key in previous_ids and pos in withheld_rows
        },
    }
    blockers = []
    # Comprobar ambos denominadores: las altas no pueden compensar ausencias.
    if len(withheld_rows) * 100 > row_count:
        blockers.append("mas_del_1_pct_de_filas_xls_no_observadas")
    if len(unobserved_ids) * 100 > len(previous_ids):
        blockers.append("mas_del_1_pct_de_ids_miteco_no_observados")
    totals = Counter(previous_provinces.values())
    absent = Counter(previous_provinces[key] for key in unobserved_ids)
    for province, count in sorted(totals.items()):
        if absent[province] == count or absent[province] * 100 > count * 5:
            blockers.append(f"cobertura_provincial_insuficiente:{province}")
    return ContinuityPartition(accepted, withheld_rows, unobserved_ids, tuple(blockers))
