import { describe, expect, it } from "vitest";
import { priceDateLabel, stationWindow } from "./station-period";
describe("periodos de estación", () => {
  it("usa días naturales y conserva huecos", () => {
    const dates = ["2026-12-01", "2026-12-03", "2026-12-04", "2026-12-09"];
    expect(
      stationWindow(dates, [1.4, 1.3, null, 1.5], 7).map((p) => p.age),
    ).toEqual([6, 0]);
    expect(
      stationWindow(dates, [1.4, 1.3, null, 1.5], 14).map((p) => p.age),
    ).toEqual([8, 6, 0]);
  });
  it("distingue el día de comunicación y evita fechas falsas", () => {
    const today = "2026-12-01";
    expect(priceDateLabel(today + "T12:00:00", today)).toBe("hoy");
    expect(priceDateLabel("2026-11-30", today)).toBe("ayer");
    expect(priceDateLabel("2026-11-28", today)).toBe("hace 3 días");
    expect(priceDateLabel("2026-12-02", today)).toBeNull();
    expect(priceDateLabel("2026-02-31", today)).toBeNull();
  });
});
