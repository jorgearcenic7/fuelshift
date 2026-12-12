import { describe, expect, it } from "vitest";
import { analyticsPage, parseAnalyticsEvent } from "./analytics";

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
  it("reduce las rutas a vistas sin conservar parámetros", () => {
    expect(analyticsPage("/rutas/")).toBe("rutas");
    expect(analyticsPage("/")).toBe("mapa");
    expect(analyticsPage("/privado/direccion")).toBe("otra");
  });
});
