// Horario de las gasolineras tal como lo publica MITECO («L-D: 24H»,
// «L-V: 06:00-22:00; S-D: 07:00-22:00», «L-S: 07:00-14:00 y 16:00-21:00»).
//
// Reglas deliberadas:
// - La hora es la local de la gasolinera: Canarias va una hora por detrás de
//   la península. MITECO no indica zona; se deduce de la provincia.
// - Un tramo que termina antes de empezar cruza la medianoche
//   («22:00-06:00»); «00:00» como fin y «23:59» cuentan hasta el final del día.
// - Lo que no se entiende entero es «horario no reconocido», nunca «abierta».
//   Tampoco se fía de un horario que solo menciona el lunes («L: 24H»): en los
//   datos de MITECO aparece en cientos de estaciones y no es creíble que
//   abran solo ese día.
// - No hay festivos: el horario publicado es semanal.

export type OpenState = "open" | "closed" | "unknown";

/** Minutos desde las 0:00 del día; `end` hasta 1440. */
interface Interval {
  start: number;
  end: number;
}

export type WeeklySchedule =
  | { kind: "always" }
  /** Índice 0 = lunes … 6 = domingo. */
  | { kind: "weekly"; days: readonly (readonly Interval[])[] }
  | { kind: "unknown" };

const DAY_INDEX: Record<string, number> = {
  L: 0,
  M: 1,
  X: 2,
  J: 3,
  V: 4,
  S: 5,
  D: 6,
};
const DAY_MINUTES = 24 * 60;
const UNKNOWN: WeeklySchedule = { kind: "unknown" };

function parseDays(text: string): number[] | null {
  const match = /^([LMXJVSD])(?:-([LMXJVSD]))?$/.exec(text.trim());
  if (!match) return null;
  const from = DAY_INDEX[match[1]!]!;
  const to = match[2] ? DAY_INDEX[match[2]]! : from;
  const days: number[] = [];
  // «V-L» (de viernes a lunes) da la vuelta a la semana.
  for (let day = from; ; day = (day + 1) % 7) {
    days.push(day);
    if (day === to) break;
  }
  return days;
}

function parseTime(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) return null;
  return hours * 60 + minutes;
}

/** Tramos de un día, con los que cruzan la medianoche ya partidos. */
function parseRanges(
  text: string,
): { today: Interval[]; tomorrow: Interval[] } | null {
  const spec = text.trim().toUpperCase();
  if (spec === "24H")
    return { today: [{ start: 0, end: DAY_MINUTES }], tomorrow: [] };
  const today: Interval[] = [];
  const tomorrow: Interval[] = [];
  for (const part of spec.split(/\s+Y\s+/)) {
    const [rawStart, rawEnd, ...rest] = part.split("-");
    if (rest.length > 0 || !rawStart || !rawEnd) return null;
    const start = parseTime(rawStart.trim());
    let end = parseTime(rawEnd.trim());
    if (start === null || end === null) return null;
    if (end === 0 || end === DAY_MINUTES - 1) end = DAY_MINUTES;
    if (end === start) return null;
    if (end > start) today.push({ start, end });
    else {
      today.push({ start, end: DAY_MINUTES });
      tomorrow.push({ start: 0, end });
    }
  }
  return { today, tomorrow };
}

export function parseOpeningHours(text: string | null): WeeklySchedule {
  if (!text || !text.trim()) return UNKNOWN;
  const days: Interval[][] = Array.from({ length: 7 }, () => []);
  const mentioned = new Set<number>();
  for (const segment of text.split(";")) {
    const colon = segment.indexOf(":");
    if (colon < 0) return UNKNOWN;
    const dayList = parseDays(segment.slice(0, colon));
    const ranges = parseRanges(segment.slice(colon + 1));
    if (!dayList || !ranges) return UNKNOWN;
    for (const day of dayList) {
      mentioned.add(day);
      days[day]!.push(...ranges.today);
      days[(day + 1) % 7]!.push(...ranges.tomorrow);
    }
  }
  if (mentioned.size === 1 && mentioned.has(0)) return UNKNOWN;
  const always = days.every(
    (intervals) =>
      intervals.length > 0 &&
      intervals.some(({ start, end }) => start === 0 && end === DAY_MINUTES),
  );
  return always ? { kind: "always" } : { kind: "weekly", days };
}

const parsed = new Map<string, WeeklySchedule>();

/** Igual que parseOpeningHours, recordando cada texto: hay ~1200 distintos. */
export function cachedOpeningHours(text: string | null): WeeklySchedule {
  if (!text) return UNKNOWN;
  let schedule = parsed.get(text);
  if (!schedule) {
    schedule = parseOpeningHours(text);
    parsed.set(text, schedule);
  }
  return schedule;
}

/** Las provincias de Las Palmas (35) y Santa Cruz de Tenerife (38). */
export function stationTimeZone(provinceId: string): string {
  return provinceId === "35" || provinceId === "38"
    ? "Atlantic/Canary"
    : "Europe/Madrid";
}

const WEEKDAY: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};
const formatters = new Map<string, Intl.DateTimeFormat>();

/** Día de la semana (0 = lunes) y minuto del día en una zona horaria. */
export function localWeekMinute(
  date: Date,
  timeZone: string,
): { day: number; minute: number } {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return {
    day: WEEKDAY[parts.weekday ?? ""] ?? 0,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function openStateAt(
  schedule: WeeklySchedule,
  date: Date,
  timeZone: string,
): OpenState {
  if (schedule.kind === "unknown") return "unknown";
  if (schedule.kind === "always") return "open";
  const { day, minute } = localWeekMinute(date, timeZone);
  return schedule.days[day]!.some(
    ({ start, end }) => minute >= start && minute < end,
  )
    ? "open"
    : "closed";
}

export const OPEN_STATE_LABELS: Record<OpenState, string> = {
  open: "Abierta ahora",
  closed: "Cerrada ahora",
  unknown: "Horario no reconocido",
};
