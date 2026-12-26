import {
  MAX_BATCH_ITEMS,
  MAX_EVENTS_PER_LOAD,
  parseAnalyticsEvent,
  type AnalyticsBatchItem,
  type AnalyticsEvent,
} from "@/domain/analytics";
import {
  ANALYTICS_CONSENT_KEY,
  hasPrivacySignal,
} from "@/domain/analytics-consent";

import { isPrerendering, onceVisited } from "@/lib/prerender";

import {
  createAnalyticsConsentStore,
  type AnalyticsConsentStore,
} from "./analytics-consent";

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
 * Contadores en memoria: sin cookies, IDs ni reintentos. No funciona
 * tras un rechazo ni con DNT/GPC (`trackAnalytics`), y `canSend` lo comprueba otra vez
 * antes de enviar cada lote: si ya no hay permiso, el lote se descarta.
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
  canSend: () => boolean = () => true,
) {
  let accepted = 0;
  let scheduled = false;
  const recent = new Map<string, number>();
  const pending = new Map<string, AnalyticsBatchItem>();

  const flush = (): boolean => {
    scheduled = false;
    if (!config || pending.size === 0) return false;
    if (!canSend()) {
      pending.clear();
      return false;
    }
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

  /** Descarta lo pendiente sin enviarlo (consentimiento retirado). */
  const clear = (): void => {
    pending.clear();
  };

  return { track, flush, clear };
}

/**
 * Aplica el rechazo, venga de esta pestaña, de otra o de
 * DNT/GPC: descarta lo pendiente y, si Web Analytics ya se había cargado,
 * recarga la página una vez, porque su script no puede descargarse de una
 * pestaña abierta. Tras recargar ya no se inserta.
 */
export function createWithdrawalGuard(
  consent: Pick<
    AnalyticsConsentStore,
    "countable" | "granted" | "webAnalyticsLoaded"
  >,
  discard: () => void,
  reload: () => void,
) {
  let reloading = false;
  return (): void => {
    if (!consent.countable()) discard();
    if (consent.granted()) return;
    if (!reloading && consent.webAnalyticsLoaded()) {
      reloading = true;
      reload();
    }
  };
}

/**
 * Elección sobre la analítica (Web Analytics y eventos). Sin servicio
 * configurado queda en "off" y no se pregunta nada.
 */
export const analyticsConsent = createAnalyticsConsentStore({
  configured: analyticsServiceConfig() !== null || webAnalyticsToken() !== null,
  storage: () => (typeof window === "undefined" ? null : window.localStorage),
  // DNT y GPC prevalecen sobre cualquier elección guardada.
  signal: () =>
    typeof navigator !== "undefined" &&
    hasPrivacySignal(
      navigator as Navigator & { globalPrivacyControl?: boolean },
    ),
});

const reporter = createAnalyticsReporter(
  analyticsServiceConfig(),
  undefined,
  undefined,
  undefined,
  // Cada lote vuelve a leer la elección guardada y DNT/GPC antes de salir.
  () => analyticsConsent.verify(),
);

analyticsConsent.subscribe(
  createWithdrawalGuard(analyticsConsent, reporter.clear, () =>
    window.location.reload(),
  ),
);

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (analyticsServiceConfig()) {
    // Lo pendiente sale al ocultar o abandonar la página; sin reintentos.
    window.addEventListener("pagehide", reporter.flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") reporter.flush();
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key === ANALYTICS_CONSENT_KEY || event.key === null)
      analyticsConsent.refresh();
  });
}

export function trackAnalytics(event: AnalyticsEvent): void {
  if (typeof window === "undefined") return;
  // Una página precargada aún no se ha visitado: cuenta al mostrarse, si llega.
  if (isPrerendering()) {
    onceVisited(() => trackAnalytics(event));
    return;
  }
  // Tras rechazar (o con DNT/GPC) el evento se descarta: no se guarda en cola.
  if (!analyticsConsent.countable()) return;
  reporter.track(event);
}

/** Envía lo pendiente; lo usan los listeners de página y las pruebas. */
export function flushAnalytics(): void {
  reporter.flush();
}
