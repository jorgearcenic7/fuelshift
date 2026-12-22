// Medias nacionales del día para el comparador. Lee /data/estadisticas.json,
// el mismo resumen que publica el build para Estadísticas (ADR 0017): no hay
// llamadas a servicios externos. Solo se aceptan cifras plausibles; si el
// archivo falta o no cuadra, el comparador mantiene los valores del usuario.

export interface NationalMeans {
  /** Gasolina 95 E5, €/L, con los tres decimales de MITECO. */
  gasoline: number;
  /** Gasóleo A, €/L. */
  diesel: number;
  /** Fecha y hora de comunicación tal como la publica MITECO. */
  reportedAt: string;
}

const STATISTICS_PATH = "/data/estadisticas.json";
// Margen amplio: solo descarta errores evidentes, no precios reales extremos.
const MIN_PRICE = 0.3;
const MAX_PRICE = 5;

function readMean(fuels: unknown, code: string): number {
  const fuel = (fuels as Record<string, unknown> | null)?.[code];
  const mean = (fuel as { national?: { mean?: unknown } } | undefined)
    ?.national?.mean;
  if (typeof mean !== "number" || !(mean >= MIN_PRICE && mean <= MAX_PRICE)) {
    throw new Error(`Media de ${code} no válida.`);
  }
  return Math.round(mean * 1000) / 1000;
}

export function parseNationalMeans(value: unknown): NationalMeans {
  const data = value as {
    schema_version?: unknown;
    reported_at?: { raw?: unknown };
    fuels?: unknown;
  } | null;
  if (data?.schema_version !== "1.0.0") {
    throw new Error("Versión del resumen no admitida.");
  }
  const reportedAt = data.reported_at?.raw;
  if (typeof reportedAt !== "string" || reportedAt.length === 0) {
    throw new Error("Falta la fecha de comunicación.");
  }
  return {
    gasoline: readMean(data.fuels, "gasoline_95_e5"),
    diesel: readMean(data.fuels, "diesel_a"),
    reportedAt,
  };
}

export async function fetchNationalMeans(
  fetchImpl: typeof fetch = fetch,
): Promise<NationalMeans> {
  const response = await fetchImpl(STATISTICS_PATH, { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseNationalMeans(await response.json());
}
