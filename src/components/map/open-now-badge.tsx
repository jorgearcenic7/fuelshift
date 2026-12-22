// Estado de apertura en la ficha, con la hora local de la gasolinera. Se
// calcula al mostrarla: la ficha solo existe en el navegador.

import {
  cachedOpeningHours,
  OPEN_STATE_LABELS,
  openStateAt,
  stationTimeZone,
} from "@/domain/opening-hours";
import type { Station } from "@/domain/stations";

const TONE = {
  open: "bg-positive-soft text-positive-strong",
  closed: "bg-mist text-ink-2",
  unknown: "bg-amber-50 text-amber-900",
} as const;

export function OpenNowBadge({ station }: { station: Station }) {
  const state = openStateAt(
    cachedOpeningHours(station.opening_hours),
    new Date(),
    stationTimeZone(station.provinceId),
  );
  return (
    <span
      className={`mr-2 inline-flex rounded-full px-2 py-0.5 text-[0.75rem] font-extrabold ${TONE[state]}`}
      data-open-state={state}
    >
      {OPEN_STATE_LABELS[state]}
    </span>
  );
}
