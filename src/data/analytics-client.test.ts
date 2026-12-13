import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyticsServiceConfig,
  createAnalyticsReporter,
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
  it.each([{}, { doNotTrack: "1" }, { globalPrivacyControl: true }])(
    "con servicio configurado, la preferencia %j decide si se envía",
    async (privacy) => {
      vi.stubEnv("NEXT_PUBLIC_ANALYTICS_ENABLED", "true");
      vi.stubEnv("NEXT_PUBLIC_ANALYTICS_URL", "https://analytics.example.org");
      vi.stubGlobal("window", {});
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
      expect(fetcher).toHaveBeenCalledTimes(Object.keys(privacy).length ? 0 : 1);
    },
  );
});
