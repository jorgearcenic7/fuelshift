// Catálogo cerrado compartido con el colector. Nunca admite texto del usuario.
export const ANALYTICS_PAGES = [
  "mapa",
  "rutas",
  "comparador",
  "estadisticas",
  "otra",
] as const;
export const ANALYTICS_DETAILS = {
  page_view: ["shown"],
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
