import { parseAnalyticsEvent, type AnalyticsEvent } from "@/domain/analytics";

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

/** Contadores en memoria: sin cookies, IDs, almacenamiento local ni reintentos. */
export function createAnalyticsReporter(
  config: { url: string } | null,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  now: () => number = Date.now,
) {
  let sent = 0;
  const recent = new Map<string, number>();
  return (input: AnalyticsEvent): boolean => {
    const event = parseAnalyticsEvent(input);
    if (!config || !event || sent >= 60) return false;
    const key = `${event.event}:${event.page}:${event.detail}`;
    const time = now();
    if (time - (recent.get(key) ?? -Infinity) < 2_000) return false;
    recent.set(key, time);
    sent += 1;
    try {
      void fetcher(config.url, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(2_000),
      }).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  };
}

const report = createAnalyticsReporter(analyticsServiceConfig());

export function trackAnalytics(event: AnalyticsEvent): void {
  if (typeof window === "undefined") return;
  // La preferencia de privacidad prevalece sobre la configuración del sitio.
  if (
    navigator.doNotTrack === "1" ||
    (navigator as Navigator & { globalPrivacyControl?: boolean })
      .globalPrivacyControl
  )
    return;
  report(event);
}
