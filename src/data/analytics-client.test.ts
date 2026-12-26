import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyticsServiceConfig,
  createAnalyticsReporter,
  createWithdrawalGuard,
  FLUSH_DELAY_MS,
  webAnalyticsToken,
} from "./analytics-client";

const event = { event: "filter_used", page: "mapa", detail: "fuel" } as const;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});
describe("analítica inerte y sin datos identificativos", () => {
  it("necesita activación y configuración válidas", () => {
    expect(
      analyticsServiceConfig("false", "https://analytics.example.org"),
    ).toBeNull();
    expect(
      analyticsServiceConfig("true", "https://key@analytics.example.org"),
    ).toBeNull();
    expect(
      analyticsServiceConfig("true", "https://analytics.example.org/path"),
    ).toBeNull();
    expect(webAnalyticsToken("false", "a".repeat(32))).toBeNull();
    expect(webAnalyticsToken("true", "a".repeat(32))).toBe("a".repeat(32));
  });
  it("no hace peticiones con servicio desactivado", () => {
    const fetcher = vi.fn();
    const reporter = createAnalyticsReporter(null, fetcher);
    expect(reporter.track(event)).toBe(false);
    expect(reporter.flush()).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("agrupa en un lote sin cookies, Referer ni preflight", () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const schedule = vi.fn();
    let time = 0;
    const reporter = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
      () => time,
      schedule,
    );
    expect(reporter.track(event)).toBe(true);
    time += 2_000;
    expect(reporter.track(event)).toBe(true);
    expect(
      reporter.track({ ...event, query: "calle privada" } as typeof event),
    ).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledExactlyOnceWith(
      reporter.flush,
      FLUSH_DELAY_MS,
    );
    expect(reporter.flush()).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ events: [{ ...event, count: 2 }] }),
    });
    expect(reporter.flush()).toBe(false);
  });
  it("envía al reunir 30 combinaciones y limita a 60 eventos por carga", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    let time = 0;
    const reporter = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
      () => time,
      vi.fn(),
    );
    expect(reporter.track(event)).toBe(true);
    expect(reporter.track(event)).toBe(false);
    for (let index = 1; index < 70; index++) {
      time += 2_000;
      reporter.track(event);
    }
    reporter.flush();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(fetcher.mock.calls[0][1].body).events[0].count).toBe(60);

    const many = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
      () => time,
      vi.fn(),
    );
    const pages = ["mapa", "rutas", "comparador", "estadisticas", "otra"];
    const details = ["fuel", "brand", "price", "sort", "charging", "layers"];
    for (const page of pages)
      for (const detail of details)
        many.track({ event: "filter_used", page, detail } as typeof event);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).events).toHaveLength(30);
  });
  it.each([
    { privacy: {}, stored: "granted", sends: true },
    { privacy: {}, stored: null, sends: true },
    { privacy: {}, stored: "denied", sends: false },
    { privacy: { doNotTrack: "1" }, stored: "granted", sends: false },
    {
      privacy: { globalPrivacyControl: true },
      stored: "granted",
      sends: false,
    },
  ])(
    "cuenta salvo rechazo o DNT/GPC: %j",
    async ({ privacy, stored, sends }) => {
      vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
      vi.stubEnv("NEXT_PUBLIC_ANALYTICS_URL", "https://analytics.example.org");
      const { serializeAnalyticsConsent } = await import(
        "@/domain/analytics-consent"
      );
      const value = stored
        ? serializeAnalyticsConsent(stored as "granted" | "denied", Date.now())
        : null;
      vi.stubGlobal("window", {
        localStorage: { getItem: () => value, setItem: () => undefined },
      });
      vi.stubGlobal("navigator", privacy);
      const fetcher = vi
        .fn()
        .mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetcher);
      vi.resetModules();
      const { flushAnalytics, trackAnalytics } = await import(
        "./analytics-client"
      );
      trackAnalytics(event);
      flushAnalytics();
      expect(fetcher).toHaveBeenCalledTimes(sends ? 1 : 0);
    },
  );

  it("comprueba el permiso antes de cada lote y descarta el lote sin él", () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    let allowed = true;
    const reporter = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
      () => 0,
      vi.fn(),
      () => allowed,
    );
    reporter.track(event);
    allowed = false;
    expect(reporter.flush()).toBe(false);
    allowed = true;
    // Lo descartado no reaparece aunque vuelva el permiso.
    expect(reporter.flush()).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("la retirada descarta lo pendiente y recarga una vez si Web Analytics se cargó", () => {
    let granted = true;
    let countable = true;
    let loaded = false;
    const discard = vi.fn();
    const reload = vi.fn();
    const guard = createWithdrawalGuard(
      {
        countable: () => countable,
        granted: () => granted,
        webAnalyticsLoaded: () => loaded,
      },
      discard,
      reload,
    );
    guard();
    expect(discard).not.toHaveBeenCalled();
    // Sin elección vigente sigue el recuento propio.
    granted = false;
    guard();
    expect(discard).not.toHaveBeenCalled();
    countable = false;
    guard();
    expect(discard).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    loaded = true;
    guard();
    guard();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("retirar el consentimiento descarta lo pendiente sin enviarlo", async () => {
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_ANALYTICS_URL", "https://analytics.example.org");
    const saved = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => void saved.set(key, value),
      },
    });
    vi.stubGlobal("navigator", {});
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    vi.resetModules();
    const { analyticsConsent, flushAnalytics, trackAnalytics } = await import(
      "./analytics-client"
    );
    trackAnalytics(event);
    analyticsConsent.choose("granted");
    trackAnalytics(event);
    analyticsConsent.choose("denied");
    flushAnalytics();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

/** Navegador mínimo: almacenamiento compartido entre pestañas, eventos y recarga. */
async function loadInBrowser(saved: Map<string, string>) {
  vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_ANALYTICS_URL", "https://analytics.example.org");
  const listeners = new Map<string, (event: { key: string | null }) => void>();
  const reload = vi.fn();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
    location: { reload },
    addEventListener: (
      type: string,
      listener: (event: { key: string | null }) => void,
    ) => listeners.set(type, listener),
  });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: vi.fn(),
  });
  const privacy: { globalPrivacyControl?: boolean } = {};
  vi.stubGlobal("navigator", privacy);
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  vi.resetModules();
  const client = await import("./analytics-client");
  client.analyticsConsent.choose("granted");
  return { ...client, fetcher, reload, listeners, privacy };
}

describe("retirada del consentimiento con la página abierta", () => {
  it("en esta pestaña: descarta el lote y recarga si Web Analytics se cargó", async () => {
    const {
      analyticsConsent,
      fetcher,
      flushAnalytics,
      reload,
      trackAnalytics,
    } = await loadInBrowser(new Map());
    analyticsConsent.markWebAnalyticsLoaded();
    trackAnalytics(event);
    analyticsConsent.choose("denied");
    expect(reload).toHaveBeenCalledOnce();
    flushAnalytics();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sin Web Analytics cargado no recarga, pero tampoco envía", async () => {
    const {
      analyticsConsent,
      fetcher,
      flushAnalytics,
      reload,
      trackAnalytics,
    } = await loadInBrowser(new Map());
    trackAnalytics(event);
    analyticsConsent.choose("denied");
    flushAnalytics();
    expect(reload).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("desde otra pestaña (evento storage): descarta y recarga", async () => {
    const saved = new Map<string, string>();
    const page = await loadInBrowser(saved);
    page.analyticsConsent.markWebAnalyticsLoaded();
    page.trackAnalytics(event);
    const { ANALYTICS_CONSENT_KEY, serializeAnalyticsConsent } = await import(
      "@/domain/analytics-consent"
    );
    saved.set(
      ANALYTICS_CONSENT_KEY,
      serializeAnalyticsConsent("denied", Date.now()),
    );
    page.listeners.get("storage")?.({ key: ANALYTICS_CONSENT_KEY });
    expect(page.analyticsConsent.get()).toBe("denied");
    expect(page.reload).toHaveBeenCalledOnce();
    page.flushAnalytics();
    expect(page.fetcher).not.toHaveBeenCalled();
  });

  it("elección borrada en otra pestaña: sigue el recuento y se retira Web Analytics", async () => {
    const saved = new Map<string, string>();
    const page = await loadInBrowser(saved);
    page.analyticsConsent.markWebAnalyticsLoaded();
    page.trackAnalytics(event);
    saved.clear();
    page.flushAnalytics();
    expect(page.fetcher).toHaveBeenCalledOnce();
    expect(page.analyticsConsent.get()).toBe("unknown");
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it("GPC activado con la página abierta: el lote no sale", async () => {
    const page = await loadInBrowser(new Map());
    page.trackAnalytics(event);
    page.privacy.globalPrivacyControl = true;
    page.flushAnalytics();
    expect(page.fetcher).not.toHaveBeenCalled();
    expect(page.analyticsConsent.get()).toBe("signal");
  });

  it("con el consentimiento vigente el lote sí sale", async () => {
    const page = await loadInBrowser(new Map());
    page.trackAnalytics(event);
    page.flushAnalytics();
    expect(page.fetcher).toHaveBeenCalledOnce();
    expect(page.reload).not.toHaveBeenCalled();
  });
});
