import {
  MAX_BATCH_ITEMS,
  MAX_EVENTS_PER_LOAD,
  parseAnalyticsEvent,
  type AnalyticsBatchItem,
  type AnalyticsEvent,
} from "@/domain/analytics";

export function analyticsServiceConfig(
  enabled = process.env.NEXT_PUBLIC_ANALYTICS_ENABLED,
  value = process.env.NEXT_PUBLIC_ANALYTICS_URL,
): { url: string } | null {
  if (enabled !== "true" || !value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      return null;
    return { url: `${url.origin}/eventos` };
  } catch {
    return null;
  }
}

export function webAnalyticsToken(
  enabled = process.env.NEXT_PUBLIC_WEB_ANALYTICS_ENABLED,
  token = process.env.NEXT_PUBLIC_WEB_ANALYTICS_TOKEN,
): string | null {
  return enabled === "true" && token && /^[a-f0-9]{32}$/.test(token)
    ? token
    : null;
}

/** Espera máxima antes de enviar un lote si la página sigue visible. */
export const FLUSH_DELAY_MS = 15_000;

type Schedule = (callback: () => void, delay: number) => unknown;

/**
 * Contadores en memoria: sin cookies, IDs, almacenamiento local ni reintentos.
 * Los eventos iguales se agrupan con su recuento y salen en un único lote: al
 * ocultar la página, a los 15 s o al reunir 30 combinaciones. Se envían como
 * `text/plain`, tipo que no exige preflight CORS: cada lote cuesta una sola
 * petición a la cuota diaria de Workers que comparten todos los servicios.
 */
export function createAnalyticsReporter(
  config: { url: string } | null,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  now: () => number = Date.now,
  schedule: Schedule = (callback, delay) => setTimeout(callback, delay),
) {
  let accepted = 0;
  let scheduled = false;
  const recent = new Map<string, number>();
  const pending = new Map<string, AnalyticsBatchItem>();

  const flush = (): boolean => {
    scheduled = false;
    if (!config || pending.size === 0) return false;
    const events = [...pending.values()];
    pending.clear();
    try {
      void fetcher(config.url, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(2_000),
      }).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  };

  const track = (input: AnalyticsEvent): boolean => {
    const event = parseAnalyticsEvent(input);
    if (!config || !event || accepted >= MAX_EVENTS_PER_LOAD) return false;
    const key = `${event.event}:${event.page}:${event.detail}`;
    const time = now();
    if (time - (recent.get(key) ?? -Infinity) < 2_000) return false;
    recent.set(key, time);
    accepted += 1;
    const item = pending.get(key);
    if (item) item.count += 1;
    else pending.set(key, { ...event, count: 1 });
    if (pending.size >= MAX_BATCH_ITEMS) flush();
    else if (!scheduled) {
      scheduled = true;
      schedule(flush, FLUSH_DELAY_MS);
    }
    return true;
  };

  return { track, flush };
}

const reporter = createAnalyticsReporter(analyticsServiceConfig());

if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  analyticsServiceConfig()
) {
  // Lo pendiente sale al ocultar o abandonar la página; sin reintentos.
  window.addEventListener("pagehide", reporter.flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") reporter.flush();
  });
}

export function trackAnalytics(event: AnalyticsEvent): void {
  if (typeof window === "undefined") return;
  // La preferencia de privacidad prevalece sobre la configuración del sitio.
  if (
    navigator.doNotTrack === "1" ||
    (navigator as Navigator & { globalPrivacyControl?: boolean })
      .globalPrivacyControl
  )
    return;
  reporter.track(event);
}

/** Envía lo pendiente; lo usan los listeners de página y las pruebas. */
export function flushAnalytics(): void {
  reporter.flush();
}
