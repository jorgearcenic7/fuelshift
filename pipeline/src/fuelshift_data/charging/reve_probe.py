"""Resumen de la sonda de REVE (primera consulta autorizada, ADR 0009).

Lee el estado que deja `sincronizar-reve` tras unas pocas páginas y escribe un
informe en Markdown para responder a las dudas abiertas de
docs/movilidad-electrica.md: forma de los registros, rechazos, si llega
`evse_id` y si los identificadores de conector parecen globales o locales.
No usa la red ni la clave, y no publica nada.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from .reve import ReveResource
from .reve_sync import state_path

_LOCAL_ID = re.compile(r"^\d{1,2}$")


def _records(state: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, int]]:
    pending = state.get("pending") or {}
    records = pending.get("records") or state.get("records") or {}
    rejected = pending.get("rejected") or state.get("last_rejected") or {}
    return records, rejected


def _id_shape(values: list[str]) -> str:
    if not values:
        return "sin datos"
    local = sum(1 for value in values if _LOCAL_ID.match(value))
    lengths = Counter(len(value) for value in values)
    common = ", ".join(f"{length} car.: {count}" for length, count in lengths.most_common(3))
    return f"{local} de {len(values)} parecen locales («1», «2»…); longitudes: {common}"


def summarize(state_dir: Path) -> str:
    lines = ["## Sonda REVE", ""]
    for resource in (ReveResource.LOCATIONS, ReveResource.CONNECTOR_TARIFFS):
        path = state_path(state_dir, resource)
        lines.append(f"### `{resource.value}`")
        if not path.exists():
            lines += ["", "Sin estado: no se consultó o la consulta falló.", ""]
            continue
        state = json.loads(path.read_text(encoding="utf-8"))
        records, rejected = _records(state)
        sample = next(iter(records.values()), {})
        lines += [
            "",
            f"- Registros válidos: **{len(records)}**; rechazos: {dict(rejected) or 'ninguno'}.",
            f"- Bloqueo: {(state.get('blocked') or {}).get('reason', 'no')}.",
            f"- Campos del primer registro: {', '.join(sorted(sample)) or 'ninguno'}.",
        ]
        if resource is ReveResource.CONNECTOR_TARIFFS:
            with_evse = sum(1 for record in records.values() if record.get("evse_id"))
            connector_ids = [str(r.get("connector_id", "")) for r in records.values()]
            lines += [
                f"- Con `evse_id`: {with_evse} de {len(records)}.",
                f"- `connector_id`: {_id_shape([c for c in connector_ids if c])}.",
            ]
        lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    print(summarize(Path(args[0] if args else "data/state/reve")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
