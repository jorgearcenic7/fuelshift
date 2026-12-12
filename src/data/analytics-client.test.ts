import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyticsServiceConfig,
  createAnalyticsReporter,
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
    expect(createAnalyticsReporter(null, fetcher)(event)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("envía solo tres etiquetas, sin cookies ni Referer", () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const report = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
    );
    expect(report(event)).toBe(true);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      body: JSON.stringify(event),
    });
    expect(report({ ...event, query: "calle privada" } as typeof event)).toBe(
      false,
    );
  });
  it("limita repetición y solicitudes a 60 por carga, sin reintentar", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    let time = 0;
    const report = createAnalyticsReporter(
      { url: "https://analytics.example.org/eventos" },
      fetcher,
      () => time,
    );
    expect(report(event)).toBe(true);
    expect(report(event)).toBe(false);
    for (let index = 1; index < 70; index++) {
      time += 2_000;
      report(event);
    }
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(60);
  });
  it.each([{ doNotTrack: "1" }, { globalPrivacyControl: true }])(
    "la preferencia %j impide enviar incluso con servicio configurado",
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
      const { trackAnalytics } = await import("./analytics-client");
      trackAnalytics(event);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
});
