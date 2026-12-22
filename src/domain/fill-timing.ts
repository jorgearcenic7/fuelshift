// «¿Lleno hoy o espero?»: describe lo que han hecho las medias nacionales
// diarias, sin predecir. Dos señales:
// - Tendencia: diferencia entre el último día y tres días antes.
// - Día de la semana: cuánto se separa cada día de la media de los tres días
//   de antes y de después (ventana centrada de 7 días), promediado sobre las
//   últimas semanas. Solo se menciona si es claro y con suficientes semanas.

export interface DailyMean {
  /** Fecha local AAAA-MM-DD. */
  date: string;
  /** €/L. */
  mean: number;
}

export type Trend = "down" | "up" | "flat";

export interface FillTiming {
  latest: DailyMean;
  trend: Trend;
  /** €/L entre el último día y tres días antes; `null` si falta ese día. */
  change: number | null;
  /** Día de la semana más barato (0 = lunes) con su ventaja media y semanas. */
  cheapestWeekday: { day: number; advantage: number; weeks: number } | null;
}

/** Cambio que se considera movimiento: un céntimo por litro. */
export const TREND_THRESHOLD = 0.01;
/** Ventaja mínima del día más barato: dos décimas de céntimo. */
const WEEKDAY_THRESHOLD = 0.002;
const MIN_WEEKS = 4;
const LOOKBACK_DAYS = 91;
const DAY_MS = 86_400_000;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
/** 0 = lunes … 6 = domingo, para una fecha AAAA-MM-DD. */
export const weekdayOf = (date: string) =>
  (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export function describeFillTiming(
  series: readonly DailyMean[],
): FillTiming | null {
  const sorted = [...series]
    .filter(({ mean }) => Number.isFinite(mean) && mean > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted.at(-1);
  if (!latest) return null;
  const byDay = new Map(sorted.map((entry) => [dayNumber(entry.date), entry]));
  const last = dayNumber(latest.date);

  const before = byDay.get(last - 3);
  const change = before
    ? Math.round((latest.mean - before.mean) * 10_000) / 10_000
    : null;
  const trend: Trend =
    change === null || Math.abs(change) < TREND_THRESHOLD
      ? "flat"
      : change < 0
        ? "down"
        : "up";

  const deviations: number[][] = Array.from({ length: 7 }, () => []);
  for (const entry of sorted) {
    const day = dayNumber(entry.date);
    if (day < last - LOOKBACK_DAYS) continue;
    const window: number[] = [];
    for (let offset = -3; offset <= 3; offset++) {
      const neighbour = byDay.get(day + offset);
      if (neighbour) window.push(neighbour.mean);
    }
    if (window.length < 7) continue;
    const average = window.reduce((sum, value) => sum + value, 0) / 7;
    deviations[weekdayOf(entry.date)]!.push(entry.mean - average);
  }
  let cheapestWeekday: FillTiming["cheapestWeekday"] = null;
  deviations.forEach((values, day) => {
    if (values.length < MIN_WEEKS) return;
    const advantage =
      -values.reduce((sum, value) => sum + value, 0) / values.length;
    if (
      advantage >= WEEKDAY_THRESHOLD &&
      (!cheapestWeekday || advantage > cheapestWeekday.advantage)
    )
      cheapestWeekday = {
        day,
        advantage: Math.round(advantage * 10_000) / 10_000,
        weeks: values.length,
      };
  });

  return { latest, trend, change, cheapestWeekday };
}

export const WEEKDAY_NAMES = [
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
  "domingo",
] as const;
