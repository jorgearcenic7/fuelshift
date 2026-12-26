// Catálogo cerrado compartido con el colector. Nunca admite texto del usuario.
const ANALYTICS_PAGES = [
  "mapa",
  "rutas",
  "comparador",
  "estadisticas",
  "otra",
] as const;
export const ANALYTICS_DETAILS = {
  page_view: ["shown"],
  // Una vez por visita y por separado: nunca se cruzan entre sí (ADR 0021).
  visit_source: ["direct", "google", "search", "social", "other"],
  visit_device: ["mobile", "tablet", "desktop"],
  filter_used: [
    "fuel",
    "brand",
    "price",
    "sort",
    "charging",
    "layers",
    "reset",
  ],
  search_empty: ["stations", "charging", "address"],
  plan_completed: ["fuel", "electric", "refuel"],
  strategy_selected: ["fastest", "balanced", "cheapest"],
  comparison_used: ["updated"],
  functional_error: [
    "data",
    "routing",
    "geocoding",
    "planning",
    "feedback",
    "map",
  ],
  feedback_used: ["opened", "submitted", "failed"],
} as const;
export type AnalyticsPage = (typeof ANALYTICS_PAGES)[number];
export type AnalyticsEvent = {
  [K in keyof typeof ANALYTICS_DETAILS]: {
    event: K;
    page: AnalyticsPage;
    detail: (typeof ANALYTICS_DETAILS)[K][number];
  };
}[keyof typeof ANALYTICS_DETAILS];

export function parseAnalyticsEvent(value: unknown): AnalyticsEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 3 ||
    !["event", "page", "detail"].every((key) => Object.hasOwn(record, key))
  )
    return null;
  if (
    typeof record.event !== "string" ||
    !Object.hasOwn(ANALYTICS_DETAILS, record.event)
  )
    return null;
  if (!(ANALYTICS_PAGES as readonly unknown[]).includes(record.page))
    return null;
  const details =
    ANALYTICS_DETAILS[record.event as keyof typeof ANALYTICS_DETAILS];
  if (!(details as readonly unknown[]).includes(record.detail)) return null;
  return {
    event: record.event,
    page: record.page,
    detail: record.detail,
  } as AnalyticsEvent;
}

/**
 * Lote agrupado: cada combinación aparece una vez con su recuento. Un lote por
 * envío reduce las peticiones a la cuota diaria de Workers que comparten rutas,
 * sugerencias y analítica. Los topes coinciden con el límite de 60 eventos por
 * carga del cliente.
 */
export const MAX_BATCH_ITEMS = 30;
export const MAX_EVENTS_PER_LOAD = 60;
export type AnalyticsBatchItem = AnalyticsEvent & { count: number };

export function parseAnalyticsBatch(
  value: unknown,
): AnalyticsBatchItem[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const events = record.events;
  if (
    Object.keys(record).length !== 1 ||
    !Array.isArray(events) ||
    events.length === 0 ||
    events.length > MAX_BATCH_ITEMS
  )
    return null;
  const seen = new Set<string>();
  const items: AnalyticsBatchItem[] = [];
  let total = 0;
  for (const entry of events) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return null;
    const { count, ...rest } = entry as Record<string, unknown>;
    const event = parseAnalyticsEvent(rest);
    if (
      !event ||
      !Number.isInteger(count) ||
      (count as number) < 1 ||
      (count as number) > MAX_EVENTS_PER_LOAD
    )
      return null;
    const key = `${event.event}:${event.page}:${event.detail}`;
    if (seen.has(key)) return null;
    seen.add(key);
    total += count as number;
    items.push({ ...event, count: count as number });
  }
  return total > MAX_EVENTS_PER_LOAD ? null : items;
}

export function analyticsPage(pathname: string): AnalyticsPage {
  switch (pathname.replace(/\/$/, "")) {
    case "":
      return "mapa";
    case "/rutas":
      return "rutas";
    case "/comparador":
      return "comparador";
    case "/estadisticas":
      return "estadisticas";
    default:
      return "otra";
  }
}
