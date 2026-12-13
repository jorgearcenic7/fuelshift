import { describe, expect, it } from "vitest";
import {
  analyticsPage,
  parseAnalyticsBatch,
  parseAnalyticsEvent,
} from "./analytics";

const valid = { event: "plan_completed", page: "rutas", detail: "electric" };
describe("contrato privado de analítica", () => {
  it("acepta solo el catálogo cerrado", () => {
    expect(parseAnalyticsEvent(valid)).toEqual(valid);
    expect(
      parseAnalyticsEvent({ ...valid, detail: "Calle privada" }),
    ).toBeNull();
    expect(parseAnalyticsEvent({ ...valid, event: "toString" })).toBeNull();
  });
  it.each(["query", "latitude", "longitude", "ip", "userId", "url", "email"])(
    "rechaza el campo adicional %s",
    (key) => {
      expect(
        parseAnalyticsEvent({ ...valid, [key]: "dato privado" }),
      ).toBeNull();
    },
  );
  it("no acepta combinaciones de eventos y detalles que no correspondan", () => {
    expect(
      parseAnalyticsEvent({ ...valid, event: "feedback_used" }),
    ).toBeNull();
    expect(parseAnalyticsEvent(null)).toBeNull();
    expect(parseAnalyticsEvent([valid])).toBeNull();
  });
  it("acepta lotes agrupados del catálogo y rechaza recuentos o claves ajenas", () => {
    expect(parseAnalyticsBatch({ events: [{ ...valid, count: 3 }] })).toEqual([
      { ...valid, count: 3 },
    ]);
    for (const batch of [
      { events: [] },
      { events: [{ ...valid, count: 0 }] },
      { events: [{ ...valid, count: 1.5 }] },
      { events: [{ ...valid, count: 61 }] },
      { events: [valid] },
      { events: [{ ...valid, count: 1, query: "privado" }] },
      { events: [{ ...valid, count: 1 }], extra: true },
      {
        events: [
          { ...valid, count: 1 },
          { ...valid, count: 1 },
        ],
      },
      {
        events: [
          { ...valid, count: 40 },
          { ...valid, page: "mapa", count: 40 },
        ],
      },
      { events: Array.from({ length: 31 }, () => ({ ...valid, count: 1 })) },
      [{ ...valid, count: 1 }],
      null,
    ])
      expect(parseAnalyticsBatch(batch)).toBeNull();
  });
  it("reduce las rutas a vistas sin conservar parámetros", () => {
    expect(analyticsPage("/rutas/")).toBe("rutas");
    expect(analyticsPage("/")).toBe("mapa");
    expect(analyticsPage("/privado/direccion")).toBe("otra");
  });
});
