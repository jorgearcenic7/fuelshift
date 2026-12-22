import { describe, expect, it } from "vitest";

import { describeFillTiming, weekdayOf, type DailyMean } from "./fill-timing";

/** Serie diaria desde el lunes 2 de noviembre de 2026. */
function series(values: (day: number) => number, days = 56): DailyMean[] {
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, 2 + index))
      .toISOString()
      .slice(0, 10);
    return { date, mean: values(index) };
  });
}

describe("describeFillTiming", () => {
  it("no hay nada que decir sin datos", () => {
    expect(describeFillTiming([])).toBeNull();
  });

  it("detecta la tendencia de los últimos tres días a partir de un céntimo", () => {
    const flat = describeFillTiming(series(() => 1.5));
    expect(flat).toMatchObject({ trend: "flat", change: 0 });
    const down = describeFillTiming(series((day) => 1.6 - day * 0.004));
    expect(down?.trend).toBe("down");
    expect(down?.change).toBeCloseTo(-0.012, 4);
    const up = describeFillTiming(series((day) => 1.4 + day * 0.004));
    expect(up?.trend).toBe("up");
  });

  it("encuentra un sábado más barato cuando se repite varias semanas", () => {
    expect(weekdayOf("2026-11-07")).toBe(5);
    const result = describeFillTiming(
      series((day) => (day % 7 === 5 ? 1.495 : 1.5)),
    );
    expect(result?.cheapestWeekday).toMatchObject({ day: 5 });
    expect(result!.cheapestWeekday!.advantage).toBeGreaterThan(0.004);
    expect(result!.cheapestWeekday!.weeks).toBeGreaterThanOrEqual(4);
  });

  it("no inventa un día más barato con pocas semanas o sin diferencias", () => {
    expect(
      describeFillTiming(series((day) => (day % 7 === 5 ? 1.49 : 1.5), 20))
        ?.cheapestWeekday,
    ).toBeNull();
    expect(describeFillTiming(series(() => 1.5))?.cheapestWeekday).toBeNull();
  });

  it("sin el día de hace tres días no afirma tendencia", () => {
    const result = describeFillTiming([
      { date: "2026-12-01", mean: 1.6 },
      { date: "2026-12-21", mean: 1.4 },
    ]);
    expect(result).toMatchObject({ trend: "flat", change: null });
  });
});
