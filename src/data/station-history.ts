// Histórico de 90 días por gasolinera (ADR 0019): un archivo por provincia,
// /data/historico/estaciones/NN.json, que la ficha descarga al abrirse. Se
// valida lo imprescindible y se guarda en memoria para no repetir la descarga.

export const STATION_HISTORY_FUELS = [
  "gasoline_95_e5",
  "diesel_a",
  "gasoline_98_e5",
] as const;
export type StationHistoryFuel = (typeof STATION_HISTORY_FUELS)[number];

export interface StationHistory {
  dates: readonly string[];
  /** Precios en €/L alineados con `dates`; `null` el día que no hubo dato. */
  series(stationId: string, fuel: StationHistoryFuel): (number | null)[] | null;
}

const cache = new Map<string, Promise<StationHistory | null>>();

export function parseStationHistory(value: unknown): StationHistory {
  const data = value as {
    schema_version?: unknown;
    fuels?: unknown;
    dates?: unknown;
    stations?: unknown;
  } | null;
  if (data?.schema_version !== "1.0.0")
    throw new Error("Versión no admitida.");
  if (JSON.stringify(data.fuels) !== JSON.stringify(STATION_HISTORY_FUELS))
    throw new Error("Combustibles no admitidos.");
  const dates = data.dates;
  if (
    !Array.isArray(dates) ||
    dates.length > 120 ||
    !dates.every((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date)))
  )
    throw new Error("Fechas no válidas.");
  const stations = data.stations;
  if (!stations || typeof stations !== "object" || Array.isArray(stations))
    throw new Error("Estaciones no válidas.");
  return {
    dates: dates as string[],
    series(stationId, fuel) {
      const rows = (stations as Record<string, unknown>)[stationId];
      if (!Array.isArray(rows)) return null;
      const row = rows[STATION_HISTORY_FUELS.indexOf(fuel)];
      if (!Array.isArray(row) || row.length !== dates.length) return null;
      return row.map((value) =>
        Number.isInteger(value) && value > 0 && value <= 10_000
          ? value / 1000
          : null,
      );
    },
  };
}

export function fetchStationHistory(
  provinceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<StationHistory | null> {
  if (!/^\d{2}$/.test(provinceId)) return Promise.resolve(null);
  let pending = cache.get(provinceId);
  if (!pending) {
    pending = fetchImpl(`/data/historico/estaciones/${provinceId}.json`)
      .then(async (response) =>
        response.ok ? parseStationHistory(await response.json()) : null,
      )
      .catch(() => null);
    cache.set(provinceId, pending);
  }
  return pending;
}

/** Solo para pruebas. */
export function clearStationHistoryCache() {
  cache.clear();
}
