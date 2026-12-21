import { describe, expect, it } from "vitest";

import { planRests, REST_POLICY } from "./rests";

/** Tramo a velocidad constante. */
const leg = (hours: number, kmPerHour = 90) => ({
  durationSeconds: hours * 3600,
  distanceMeters: hours * kmPerHour * 1000,
});
const minutes = (value: number) => value * 60;

describe("descansos recomendados (ADR 0016)", () => {
  it("no añade nada en un viaje corto", () => {
    expect(planRests([leg(1.5)], [])).toEqual({ events: [], extraSeconds: 0 });
  });

  it("llegar justo a las 2 horas no exige descansar antes del destino", () => {
    expect(planRests([leg(2)], []).events).toEqual([]);
  });

  it("propone descansos en ruta cada 2 horas de conducción", () => {
    const plan = planRests([leg(5)], []);
    expect(plan.events).toEqual([
      { kind: "road", leg: 0, drivenSeconds: 7200, drivenMeters: 180_000 },
      { kind: "road", leg: 0, drivenSeconds: 14_400, drivenMeters: 360_000 },
    ]);
    expect(plan.extraSeconds).toBe(2 * REST_POLICY.restSeconds);
  });

  it("también corta a los 200 km si se llega antes que a las 2 horas", () => {
    const plan = planRests([leg(2, 120)], []);
    expect(plan.events).toHaveLength(1);
    const [rest] = plan.events;
    expect(rest).toMatchObject({ kind: "road", drivenMeters: 200_000 });
    expect(rest.kind === "road" && rest.drivenSeconds).toBeCloseTo(6000, 6);
  });

  it("aprovecha una parada tras 1 hora y solo añade lo que falta", () => {
    const plan = planRests([leg(1.5), leg(1.5)], [minutes(5)]);
    expect(plan.events).toEqual([
      { kind: "stop", stop: 1, extraSeconds: minutes(15) },
    ]);
    expect(plan.extraSeconds).toBe(minutes(15));
  });

  it("no descansa en una parada demasiado temprana", () => {
    const plan = planRests([leg(0.5), leg(1.4)], [minutes(5)]);
    expect(plan.events).toEqual([]);
  });

  it("una parada temprana no evita el descanso en ruta posterior", () => {
    const plan = planRests([leg(0.5), leg(2)], [minutes(5)]);
    expect(plan.events).toEqual([
      { kind: "road", leg: 1, drivenSeconds: 7200, drivenMeters: 180_000 },
    ]);
  });

  it("una recarga de 20 minutos o más ya cuenta como descanso", () => {
    const plan = planRests([leg(1.9), leg(1.9)], [minutes(30)]);
    expect(plan).toEqual({ events: [], extraSeconds: 0 });
  });

  it("cuenta la conducción acumulada entre paradas cortas", () => {
    // 50 min + 50 min: en la segunda parada ya hay 1 h 40 min sin descansar.
    const plan = planRests(
      [leg(50 / 60), leg(50 / 60), leg(1)],
      [minutes(5), minutes(5)],
    );
    expect(plan.events).toEqual([
      { kind: "stop", stop: 2, extraSeconds: minutes(15) },
    ]);
  });

  it("exige una parada entre cada par de tramos", () => {
    expect(() => planRests([], [])).toThrow(RangeError);
    expect(() => planRests([leg(1), leg(1)], [])).toThrow(RangeError);
  });
});
