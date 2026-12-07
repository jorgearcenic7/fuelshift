import { describe, expect, it } from "vitest";

import { RoutingError } from "@/domain/refuel/road-routing";
import type { Station } from "@/domain/stations";
import { spentCredits } from "./credits";
import {
  createTripPlanner,
  planKey,
  planTrip,
  stationsFingerprint,
  replanLocally,
  validateAlternative,
  type TripPlan,
  type TripPlanRequest,
  type TripPlanResult,
} from "./planner";
import { fakeRoad, roadStation } from "./test-road";
import type { TripVehicle } from "./vehicle";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const vehicle: TripVehicle = {
  fuel: "diesel_a",
  tankCapacity: 40,
  consumptionPer100Km: 7,
  reserve: 5,
  arrivalReserve: 5,
  refuelSeconds: 300,
  maxStops: null,
};

/** Estaciones cada `stepKm` con precios que oscilan de forma determinista. */
function corridorStations(lengthKm: number, stepKm: number): Station[] {
  const stations: Station[] = [];
  for (let km = stepKm, i = 0; km < lengthKm; km += stepKm, i += 1) {
    stations.push(
      roadStation(
        `E${i}`,
        km,
        1.45 + ((i * 37) % 23) / 100,
        0.3 + (i % 3) * 0.4,
      ),
    );
  }
  return stations;
}

function request(
  road: ReturnType<typeof fakeRoad>,
  stations: Station[],
  overrides: Partial<TripPlanRequest<Station>> = {},
): TripPlanRequest<Station> {
  return {
    stations,
    origin: road.origin,
    destination: road.destination,
    vehicle,
    conditions: { initialFuel: 20 },
    pricesRetrievedAt: "2026-11-29T08:00:00Z",
    now: NOW,
    ...overrides,
  };
}

function okPlan<T extends Station>(result: TripPlanResult<T>): TripPlan<T> {
  if (result.status !== "ok")
    throw new Error(`Resultado ${result.status}: ${JSON.stringify(result)}`);
  return result.plan;
}

describe("planTrip", () => {
  it.each([false, true])(
    "preserva entradas y gasto si una validación pendiente termina tras replan (fallo=%s)",
    async (fail) => {
      const road = fakeRoad(600);
      const stations = road.register(corridorStations(600, 50));
      let entered!: () => void,
        finish!: () => void,
        reject!: (error: unknown) => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const answer = new Promise<void>((resolve, no) => {
        finish = resolve;
        reject = no;
      });
      const provider: typeof road.provider = {
        ...road.provider,
        route: async (points, signal) => {
          if (points.length > 2) {
            entered();
            await answer;
          }
          return road.provider.route(points, signal);
        },
      };
      const planner = createTripPlanner(provider);
      const initial = okPlan(
        await planner.plan(
          request(road, stations, { budget: { maxValidations: 1 } }),
        ),
      );
      const target = initial.front.find((a) => a.itinerary.stops.length === 1)!;
      expect(target).toBeDefined();
      const pending = planner.validate(initial, target.itinerary.key);
      await started;
      const current = okPlan(
        planner.replan(initial, {
          conditions: { initialFuel: 25 },
          extraSeconds: 123,
          initialFuelPricePerUnit: 1.9,
        }),
      );
      if (fail) reject(new RoutingError("unavailable", "fallo controlado"));
      else finish();
      const outcome = await pending;
      expect(outcome).toMatchObject({
        status: "not-evaluated",
        reason: "inputs-changed",
        validated: [],
      });
      expect(outcome.plan.session.conditions).toEqual({ initialFuel: 25 });
      expect(outcome.plan.session.extraSeconds).toBe(123);
      expect(outcome.plan.session.initialFuelPricePerUnit).toBe(1.9);
      expect(outcome.plan.session.validations.size).toBe(0);
      expect(outcome.plan.front).toEqual(current.front);
      expect(outcome.plan.credits.records).toHaveLength(
        initial.credits.records.length + 1,
      );
      expect(outcome.plan.credits.records.at(-1)?.operation).toBe("validation");
      expect(spentCredits(outcome.plan.credits)).toBeGreaterThan(
        spentCredits(initial.credits),
      );
      if (fail)
        expect("error" in outcome && outcome.error?.kind).toBe("unavailable");
      const latest = okPlan(planner.replan(initial, {}));
      expect(latest.credits).toEqual(outcome.plan.credits);
      expect(latest.session.conditions.initialFuel).toBe(25);
      const again = await planner.validate(
        initial,
        latest.front[0].itinerary.key,
      );
      expect(again.status).toBe("budget-exhausted");
      expect(again.plan.credits).toEqual(outcome.plan.credits);
    },
  );

  it("sin necesidad de repostar no pide matrices y devuelve la ruta directa validada", async () => {
    const road = fakeRoad(300);
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, corridorStations(300, 40), {
          conditions: { initialFuel: 35 },
        }),
      ),
    );
    expect(road.calls).toMatchObject({ route: 1, legs: 0 });
    expect(plan.needsRefuel).toBe(false);
    expect(plan.alternatives).toHaveLength(1);
    const [only] = plan.alternatives;
    expect(only.strategies).toEqual(["fastest", "balanced", "cheapest"]);
    expect(only.itinerary).toMatchObject({
      stops: [],
      outlay: 0,
      validation: "validated",
    });
    expect(only.geometry?.length).toBeGreaterThan(2);
    expect(only.saving).toEqual({
      kind: "comparable",
      euros: 0,
      estimated: false,
    });
    expect(spentCredits(plan.credits)).toBe(1);
  });

  it("planifica una parada con estrategias, referencia y ahorro comparable", async () => {
    const road = fakeRoad(600);
    const stations = road.register(corridorStations(600, 50));
    const plan = okPlan(await planTrip(road.provider, request(road, stations)));
    expect(road.calls.legs).toBe(1);
    expect(road.calls.locations[0]).toBeLessThanOrEqual(15);
    expect(plan.needsRefuel).toBe(true);
    expect(plan.reference?.rule).toBe("fastest-price-agnostic-just-enough");

    const labels = plan.alternatives.flatMap((a) => a.strategies).sort();
    expect(labels).toEqual(["balanced", "cheapest", "fastest"]);
    const cheapest = plan.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    const fastest = plan.alternatives.find((a) =>
      a.strategies.includes("fastest"),
    )!;
    expect(cheapest.itinerary.outlay).toBeLessThanOrEqual(
      fastest.itinerary.outlay,
    );
    expect(fastest.itinerary.totalSeconds).toBeLessThanOrEqual(
      cheapest.itinerary.totalSeconds,
    );
    expect(cheapest.saving.kind).toBe("comparable");
    if (cheapest.saving.kind === "comparable")
      expect(cheapest.saving.euros).toBeGreaterThanOrEqual(0);

    for (const alternative of plan.front) {
      const { itinerary } = alternative;
      // Mismas condiciones energéticas: todos llegan con la reserva de llegada.
      expect(itinerary.arrivalFuel).toBeCloseTo(5, 6);
      expect(itinerary.minimumFuel).toBeGreaterThanOrEqual(5 - 1e-6);
      expect(itinerary.stops.map((s) => s.position)).toEqual(
        itinerary.stops.map((_, i) => i + 1),
      );
      expect(itinerary.totalSeconds).toBe(
        itinerary.drivingSeconds + itinerary.refuelSeconds,
      );
      const distances = itinerary.fuelProfile.map((p) => p.distanceMeters);
      expect([...distances].sort((a, b) => a - b)).toEqual(distances);
      expect(itinerary.outlay).toBeCloseTo(
        itinerary.stops.reduce(
          (sum, stop) => sum + stop.purchase * stop.pricePerUnit,
          0,
        ),
        9,
      );
      expect(itinerary.validation).toBe("estimated");
      expect(alternative.geometry).toBeNull();
    }
    // Créditos medidos: ruta (1) + dos matrices de N puntos sin recargos (< 500 km por celda salvo extremos).
    expect(plan.credits.records.map((r) => r.operation)).toEqual([
      "route",
      "legs",
    ]);
    expect(plan.credits.records.every((r) => r.measured)).toBe(true);
  });

  it("excluye estaciones sin precio y declara las inalcanzables y las incoherentes", async () => {
    const shortcut = roadStation("Atajo", 150, 1.2, 1);
    const isolated = roadStation("Aislada", 200, 1.1, 0.5);
    const unpriced = roadStation("SinPrecio", 180, null, 0.2);
    const road = fakeRoad(600, {
      isolated: ["Aislada"],
      shortcut: [shortcut.location],
    });
    const stations = road.register([
      ...corridorStations(600, 60),
      shortcut,
      isolated,
      unpriced,
    ]);
    const plan = okPlan(await planTrip(road.provider, request(road, stations)));
    const used = plan.front.flatMap((a) =>
      a.itinerary.stops.map((s) => s.stationId),
    );
    expect(used).not.toContain("SinPrecio");
    expect(used).not.toContain("Aislada");
    expect(plan.scope.unreachable.map((s) => s.id)).toEqual(["Aislada"]);
    expect(plan.scope.inconsistent).toEqual(["Atajo"]);
    // Una estación incoherente solo puede ser parada única.
    for (const alternative of plan.front) {
      if (alternative.itinerary.stops.some((s) => s.stationId === "Atajo")) {
        expect(alternative.itinerary.stops).toHaveLength(1);
      }
    }
  });

  it("planifica varias paradas en un viaje largo y valida con los legs reales", async () => {
    const road = fakeRoad(1100);
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(await planTrip(road.provider, request(road, stations)));
    expect(plan.front.some((a) => a.itinerary.stops.length >= 2)).toBe(true);
    expect(plan.scope.estimatedLegs).toBe(true);

    const cheapest = plan.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    const outcome = await validateAlternative(
      road.provider,
      plan,
      cheapest.itinerary.key,
    );
    expect(outcome.status).toBe("validated");
    expect(road.calls.routeThrough).toBe(1);
    const validated = outcome.plan.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    expect(validated.itinerary.validation).toBe("validated");
    expect(validated.itinerary.basis).toBe("provider");
    expect(validated.geometry).toHaveLength(
      validated.itinerary.stops.length + 2,
    );
    expect(outcome.plan.credits.records.at(-1)).toMatchObject({
      operation: "validation",
      measured: true,
    });
  });

  it("reoptimiza cuando los tramos reales difieren de los estimados", async () => {
    const road = fakeRoad(1100, { extraBetweenKm: 120 });
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, stations, {
          budget: { maxCredits: 100, maxValidations: 2 },
        }),
      ),
    );
    const multi = plan.front.find((a) => a.itinerary.stops.length >= 2)!;
    const outcome = await validateAlternative(
      road.provider,
      plan,
      multi.itinerary.key,
    );
    expect(outcome.status).not.toBe("validated");
    expect(outcome.validated[0]).toBe(multi.itinerary.key);
    expect(outcome.validated.length).toBeLessThanOrEqual(2);
    expect(road.calls.routeThrough).toBe(outcome.validated.length);
    // Lo validado ya no usa el tramo estimado: o desaparece de la frontera o
    // aparece con la distancia real, mayor que la estimada.
    const again = outcome.plan.front.find(
      (a) => a.itinerary.key === multi.itinerary.key,
    );
    if (again)
      expect(again.itinerary.distanceMeters).toBeGreaterThan(
        multi.itinerary.distanceMeters,
      );
  });

  it("con el Worker actual valida una parada con el total y no finge validar varias", async () => {
    const road = fakeRoad(1100, { withRouteThrough: false, routeLegs: false });
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(await planTrip(road.provider, request(road, stations)));
    const multi = plan.front.find((a) => a.itinerary.stops.length >= 2)!;
    const outcome = await validateAlternative(
      road.provider,
      plan,
      multi.itinerary.key,
    );
    expect(outcome).toMatchObject({
      status: "not-evaluated",
      reason: "multi-stop-route-unavailable",
    });
    expect(road.calls.route).toBe(1);

    const shortRoad = fakeRoad(600, {
      withRouteThrough: false,
      routeLegs: false,
    });
    const shortPlan = okPlan(
      await planTrip(
        shortRoad.provider,
        request(shortRoad, shortRoad.register(corridorStations(600, 50))),
      ),
    );
    const single = shortPlan.front.find((a) => a.itinerary.stops.length === 1)!;
    const checked = await validateAlternative(
      shortRoad.provider,
      shortPlan,
      single.itinerary.key,
    );
    expect(
      checked.status === "validated" || checked.status === "reoptimized",
    ).toBe(true);
    expect(shortRoad.calls.route).toBe(2);
  });

  it("respeta el presupuesto del plan: menos candidatas y validaciones agotadas", async () => {
    const road = fakeRoad(1100);
    const stations = road.register(corridorStations(1100, 45));
    const tight = okPlan(
      await planTrip(
        road.provider,
        request(road, stations, {
          budget: { maxCredits: 26, maxValidations: 0 },
        }),
      ),
    );
    expect(road.calls.locations[0]).toBeLessThan(15);
    expect(spentCredits(tight.credits)).toBeLessThanOrEqual(26 + 4);
    const multi = tight.front[0];
    const outcome = await validateAlternative(
      road.provider,
      tight,
      multi.itinerary.key,
    );
    expect(outcome).toMatchObject({
      status: "budget-exhausted",
      reason: "validations",
    });
    expect(road.calls.routeThrough).toBe(0);

    const none = await planTrip(
      road.provider,
      request(road, stations, { budget: { maxCredits: 3 } }),
    );
    expect(none).toMatchObject({
      status: "error",
      error: { kind: "quota-exceeded" },
    });
  });

  it("degrada de forma tipada si el proveedor agota la cuota y cuenta lo enviado", async () => {
    const road = fakeRoad(600, {
      fail: { legs: new RoutingError("quota-exceeded", "Límite", "geoapify") },
    });
    const result = await planTrip(
      road.provider,
      request(road, road.register(corridorStations(600, 50))),
    );
    expect(result).toMatchObject({
      status: "error",
      error: { kind: "quota-exceeded" },
    });
    if (result.status === "error") {
      expect(
        result.credits.records.map((r) => [r.operation, r.measured]),
      ).toEqual([
        ["route", true],
        ["legs", false],
      ]);
    }
    const broken = fakeRoad(600, {
      fail: { route: new RoutingError("unavailable", "Caído", "geoapify") },
    });
    expect(await planTrip(broken.provider, request(broken, []))).toMatchObject({
      status: "error",
      error: { kind: "unavailable" },
    });
  });

  it("valida la entrada y explica los viajes inviables", async () => {
    const road = fakeRoad(600);
    const invalid = await planTrip(
      road.provider,
      request(road, [], {
        vehicle: { ...vehicle, reserve: 40, arrivalReserve: 40 },
        origin: { latitude: 0, longitude: 0 },
      }),
    );
    expect(invalid).toMatchObject({
      status: "invalid-input",
      vehicle: [{ field: "reserve", issue: "relation" }],
      coordinates: ["origin"],
    });
    expect(road.calls.route).toBe(0);

    const empty = await planTrip(road.provider, request(road, []));
    expect(empty).toMatchObject({
      status: "infeasible",
      reasons: ["no-candidates"],
    });
    const gap = await planTrip(
      road.provider,
      request(road, road.register([roadStation("Lejos", 450, 1.3)])),
    );
    expect(gap).toMatchObject({
      status: "infeasible",
      reasons: ["first-stop-unreachable"],
    });
  });

  it("es determinista", async () => {
    const run = async () => {
      const road = fakeRoad(1100);
      const plan = okPlan(
        await planTrip(
          road.provider,
          request(road, road.register(corridorStations(1100, 45))),
        ),
      );
      return JSON.stringify(plan.alternatives);
    };
    expect(await run()).toBe(await run());
  });
});

describe("consumo de créditos (cifras de la ADR 0008)", () => {
  /** Estaciones cada 12 km, como en la medición documentada. */
  function everyTwelveKm(lengthKm: number) {
    const stations: Station[] = [];
    for (let km = 12, i = 0; km < lengthKm; km += 12, i += 1) {
      stations.push(
        roadStation(
          `E${i}`,
          km,
          1.42 + ((i * 37) % 23) / 100,
          0.3 + (i % 4) * 0.5,
        ),
      );
    }
    return stations;
  }
  const scenarios = [
    { km: 300, tank: 50, consumption: 6, initial: 40, plan: 1, validation: 0 },
    { km: 620, tank: 50, consumption: 6, initial: 15, plan: 37, validation: 3 },
    {
      km: 1150,
      tank: 40,
      consumption: 7,
      initial: 20,
      plan: 55,
      validation: 7,
    },
  ];

  it.each(scenarios)(
    "$km km: $plan créditos al planificar y $validation al validar la equilibrada",
    async ({ km, tank, consumption, initial, plan: expected, validation }) => {
      const road = fakeRoad(km);
      const stations = road.register(everyTwelveKm(km));
      const plan = okPlan(
        await planTrip(
          road.provider,
          request(road, stations, {
            vehicle: {
              ...vehicle,
              tankCapacity: tank,
              consumptionPer100Km: consumption,
            },
            conditions: { initialFuel: initial },
          }),
        ),
      );
      expect(spentCredits(plan.credits)).toBe(expected);
      const balanced = plan.alternatives.find((a) =>
        a.strategies.includes("balanced"),
      )!;
      if (balanced.itinerary.stops.length === 0) {
        expect(validation).toBe(0);
        return;
      }
      const outcome = await validateAlternative(
        road.provider,
        plan,
        balanced.itinerary.key,
      );
      expect(spentCredits(outcome.plan.credits) - expected).toBe(validation);
    },
  );
});

describe("replanLocally", () => {
  it("recalcula con otro combustible inicial o margen sin consultar al proveedor", async () => {
    const road = fakeRoad(1100);
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(await planTrip(road.provider, request(road, stations)));
    const calls = { ...road.calls };

    const fuller = okPlan(
      replanLocally(plan.session, { conditions: { initialFuel: 38 } }),
    );
    expect(fuller.alternatives[0].itinerary.initialFuel).toBe(38);
    const patient = okPlan(
      replanLocally(plan.session, { extraSeconds: 3 * 3600 }),
    );
    const balanced = patient.alternatives.find((a) =>
      a.strategies.includes("balanced"),
    )!;
    expect(balanced.strategies).toContain("cheapest");
    expect(road.calls).toEqual(calls);

    expect(
      replanLocally(plan.session, {
        vehicle: { ...vehicle, fuel: "gasoline_95_e5" },
      }),
    ).toEqual({
      status: "requires-new-plan",
      reason: "fuel-changed",
    });
    expect(
      replanLocally(plan.session, { conditions: { initialFuel: 99 } }),
    ).toMatchObject({
      status: "invalid-input",
    });
  });

  it("pide un plan nuevo si tras el cambio hace falta repostar y no hay matrices", async () => {
    const road = fakeRoad(300);
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, corridorStations(300, 40), {
          conditions: { initialFuel: 35 },
        }),
      ),
    );
    expect(
      replanLocally(plan.session, { conditions: { initialFuel: 10 } }),
    ).toEqual({
      status: "requires-new-plan",
      reason: "refuel-now-needed",
    });
    expect(
      replanLocally(plan.session, { conditions: { initialFuel: 30 } }).status,
    ).toBe("ok");
  });
});

describe("validación y recálculo combinados", () => {
  it("no arrastra un rechazo antiguo al cambiar el combustible inicial", async () => {
    const road = fakeRoad(1100, { extraBetweenKm: 120 });
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, stations, { budget: { maxCredits: 100 } }),
      ),
    );
    const multi = plan.front.find((a) => a.itinerary.stops.length >= 2)!;
    const outcome = await validateAlternative(
      road.provider,
      plan,
      multi.itinerary.key,
    );
    expect(outcome.status).not.toBe("validated");
    if ("rejected" in outcome)
      expect(outcome.rejected).toContain(multi.itinerary.key);
    // Con el depósito lleno, la misma secuencia confirmada puede volver a ser
    // viable: su estado se recalcula, no se hereda.
    const full = okPlan(
      replanLocally(outcome.plan.session, { conditions: { initialFuel: 40 } }),
    );
    for (const alternative of full.front) {
      const confirmed = outcome.plan.session.validations.has(
        alternative.itinerary.key,
      );
      expect(alternative.itinerary.validation).toBe(
        confirmed && alternative.itinerary.basis === "provider"
          ? "validated"
          : "estimated",
      );
    }
  });

  it("pide un plan nuevo si otra autonomía deja el corredor sin solución", async () => {
    const road = fakeRoad(1100);
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, road.register(corridorStations(1100, 45))),
      ),
    );
    expect(
      replanLocally(plan.session, {
        vehicle: { ...vehicle, tankCapacity: 12 },
        conditions: { initialFuel: 12 },
      }),
    ).toEqual({ status: "requires-new-plan", reason: "vehicle-changed" });
  });
});

describe("fiabilidad de las alternativas validadas", () => {
  it("marca como superada una validación cuyos tramos cambia otra posterior", async () => {
    const road = fakeRoad(1100, { driftKmPerValidation: 0.4 });
    const stations = road.register(corridorStations(1100, 45));
    let plan = okPlan(
      await planTrip(
        road.provider,
        request(road, stations, {
          budget: { maxCredits: 120, maxValidations: 4 },
        }),
      ),
    );
    // Dos alternativas que comparten la primera parada (y su tramo desde el origen).
    const withStops = plan.front.filter((a) => a.itinerary.stops.length > 0);
    const pair = withStops
      .flatMap((a, i) => withStops.slice(i + 1).map((b) => [a, b] as const))
      .find(
        ([a, b]) =>
          a.itinerary.stops[0].stationId === b.itinerary.stops[0].stationId,
      );
    expect(pair).toBeDefined();
    const [first, second] = pair!;
    plan = (await validateAlternative(road.provider, plan, first.itinerary.key))
      .plan;
    const before = plan.front.find(
      (a) => a.itinerary.key === first.itinerary.key,
    );
    expect(before).toMatchObject({
      confirmation: "current",
      itinerary: { validation: "validated" },
    });
    plan = (
      await validateAlternative(road.provider, plan, second.itinerary.key)
    ).plan;
    const after = plan.front.find(
      (a) => a.itinerary.key === first.itinerary.key,
    );
    expect(after).toBeDefined();
    expect(after!.confirmation).toBe("superseded");
    expect(after!.itinerary.validation).toBe("estimated");
    expect(after!.geometry).toBeNull();
    const latest = plan.front.find(
      (a) => a.itinerary.key === second.itinerary.key,
    );
    if (latest) expect(latest.confirmation).toBe("current");
  });

  it("valida cualquier alternativa y solo sigue una estrategia si se pide", async () => {
    const road = fakeRoad(1100, { extraBetweenKm: 120 });
    const stations = road.register(corridorStations(1100, 45));
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, stations, {
          budget: { maxCredits: 120, maxValidations: 2 },
        }),
      ),
    );
    const target =
      plan.front.find(
        (a) => a.strategies.length === 0 && a.itinerary.stops.length > 1,
      ) ?? plan.front.find((a) => a.itinerary.stops.length > 1)!;
    const once = await validateAlternative(
      road.provider,
      plan,
      target.itinerary.key,
    );
    expect(once.validated).toEqual([target.itinerary.key]);
    expect(road.calls.routeThrough).toBe(1);

    const cheapest = plan.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    const followed = await validateAlternative(
      road.provider,
      plan,
      cheapest.itinerary.key,
      { strategy: "cheapest" },
    );
    // Límite estricto: nunca más validaciones que las permitidas por el plan.
    expect(followed.validated.length).toBeLessThanOrEqual(2);
    expect(road.calls.routeThrough).toBe(1 + followed.validated.length);
  });

  it("la deduplicación distingue planes con el mismo número de estaciones", () => {
    const road = fakeRoad(600);
    const a = corridorStations(600, 50);
    const b = a.map((station, i) =>
      i === 3 ? { ...station, fuels: { diesel_a: "1.111" } } : station,
    );
    expect(planKey(request(road, a))).toBe(planKey(request(road, [...a])));
    expect(planKey(request(road, a))).not.toBe(planKey(request(road, b)));
    expect(stationsFingerprint(a, "diesel_a")).not.toBe(
      stationsFingerprint([...a].reverse(), "diesel_a"),
    );
  });

  it("muestra autonomía restante y la diferencia frente a la más rápida", async () => {
    const road = fakeRoad(1100);
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, road.register(corridorStations(1100, 45))),
      ),
    );
    const [fastest, ...rest] = plan.front;
    expect(fastest.versusFastest).toEqual({
      extraSeconds: 0,
      outlayDifference: 0,
    });
    for (const alternative of rest) {
      expect(alternative.versusFastest.extraSeconds).toBeGreaterThan(0);
      expect(alternative.versusFastest.outlayDifference).toBeLessThan(0);
    }
    const itinerary = fastest.itinerary;
    // Llega con la reserva: sin autonomía útil. Al salir de una parada, la que da el depósito.
    expect(itinerary.arrivalRangeMeters).toBeCloseTo(0, 6);
    const departure = itinerary.fuelProfile.find(
      (p) => p.event === "departure",
    )!;
    expect(departure.rangeMeters).toBeCloseTo(
      ((departure.fuel - 5) / 7) * 100_000,
      6,
    );
    expect(itinerary.stops[0].arrivalRangeMeters).toBeGreaterThanOrEqual(0);
  });

  it("valida una parada con los legs que ya devuelve la ruta con `via`", async () => {
    const road = fakeRoad(600, { withRouteThrough: false });
    const plan = okPlan(
      await planTrip(
        road.provider,
        request(road, road.register(corridorStations(600, 50))),
      ),
    );
    const single = plan.front.find((a) => a.itinerary.stops.length === 1)!;
    const outcome = await validateAlternative(
      road.provider,
      plan,
      single.itinerary.key,
    );
    expect(outcome.status).toBe("validated");
    const confirmed = outcome.plan.front.find(
      (a) => a.itinerary.key === single.itinerary.key,
    )!;
    expect(confirmed.confirmation).toBe("current");
  });
});

describe("createTripPlanner", () => {
  it("serializa validaciones simultáneas sobre la versión más reciente del plan", async () => {
    const road = fakeRoad(1100);
    const stations = road.register(corridorStations(1100, 45));
    const planner = createTripPlanner(road.provider);
    const plan = okPlan(
      await planner.plan(
        request(road, stations, {
          budget: { maxCredits: 100, maxValidations: 1 },
        }),
      ),
    );
    const [a, b] = plan.front.filter((alt) => alt.itinerary.stops.length > 0);
    const [same1, same2, other] = await Promise.all([
      planner.validate(plan, a.itinerary.key),
      planner.validate(plan, a.itinerary.key),
      planner.validate(plan, b.itinerary.key),
    ]);
    expect(same1).toBe(same2);
    // Una sola validación permitida: la segunda distinta ve el presupuesto gastado.
    expect(road.calls.routeThrough).toBe(1);
    expect(other).toMatchObject({
      status: "budget-exhausted",
      reason: "validations",
    });
    const replanned = planner.replan(plan, { extraSeconds: 0 });
    if (replanned.status !== "ok") throw new Error(replanned.status);
    expect(
      replanned.plan.credits.records.filter(
        (r) => r.operation === "validation",
      ),
    ).toHaveLength(1);
  });

  it("comparte una planificación idéntica en curso y no paga dos veces", async () => {
    const road = fakeRoad(600);
    const stations = road.register(corridorStations(600, 50));
    const planner = createTripPlanner(road.provider);
    const [first, second] = await Promise.all([
      planner.plan(request(road, stations)),
      planner.plan(request(road, stations)),
    ]);
    expect(first).toBe(second);
    expect(road.calls).toMatchObject({ route: 1, legs: 1 });
  });

  it("cancela la planificación anterior al pedir otra distinta", async () => {
    const road = fakeRoad(600);
    const stations = road.register(corridorStations(600, 50));
    const planner = createTripPlanner(road.provider);
    const stale = planner.plan(request(road, stations));
    const fresh = planner.plan(
      request(road, stations, { conditions: { initialFuel: 25 } }),
    );
    expect(await stale).toMatchObject({
      status: "error",
      error: { kind: "aborted" },
    });
    expect((await fresh).status).toBe("ok");
    // La cancelada no llega a pedir matrices: solo la nueva las paga.
    expect(road.calls.legs).toBe(1);
  });

  it("descarta respuestas tardías de un cálculo sustituido y respeta la señal externa", async () => {
    const road = fakeRoad(300, { ignoreAbort: true });
    const planner = createTripPlanner(road.provider);
    const stale = planner.plan(request(road, []));
    planner.cancel();
    expect(await stale).toMatchObject({
      status: "error",
      error: { kind: "aborted" },
    });

    const controller = new AbortController();
    controller.abort();
    const external = await createTripPlanner(fakeRoad(300).provider).plan(
      request(road, [], { signal: controller.signal }),
    );
    expect(external).toMatchObject({
      status: "error",
      error: { kind: "aborted" },
    });
  });
});

describe("regresión de combustión sobre la orquestación común", () => {
  it("conserva itinerarios, estrategias, importes y créditos de referencia", async () => {
    const short = fakeRoad(600);
    const one = okPlan(
      await planTrip(
        short.provider,
        request(short, short.register(corridorStations(600, 50))),
      ),
    );
    const long = fakeRoad(1100);
    const many = okPlan(
      await planTrip(
        long.provider,
        request(long, long.register(corridorStations(1100, 45))),
      ),
    );
    // Valores obtenidos con el planificador anterior a la extracción.
    const summary = (plan: TripPlan<Station>) =>
      plan.alternatives.map(({ itinerary, strategies }) => ({
        key: itinerary.key,
        strategies,
        purchases: itinerary.stops.map((s) => Number(s.purchase.toFixed(4))),
        outlay: Number(itinerary.outlay.toFixed(6)),
        totalSeconds: Math.round(itinerary.totalSeconds),
        distanceMeters: Math.round(itinerary.distanceMeters),
      }));
    expect(summary(one)).toEqual([
      {
        key: "E3",
        strategies: ["fastest"],
        purchases: [27.0418],
        outlay: 44.348547,
        totalSeconds: 21936,
        distanceMeters: 600597,
      },
      {
        key: "E0>E5",
        strategies: ["balanced", "cheapest"],
        purchases: [23.521, 3.6748],
        outlay: 39.470654,
        totalSeconds: 22368,
        distanceMeters: 602797,
      },
    ]);
    expect(summary(many)).toEqual([
      {
        key: "E3>E13",
        strategies: ["fastest"],
        purchases: [32.621, 29.5188],
        outlay: 102.499578,
        totalSeconds: 40320,
        distanceMeters: 1101997,
      },
      {
        key: "E0>E5>E15",
        strategies: ["balanced", "cheapest"],
        purchases: [23.171, 15.848, 23.2188],
        outlay: 91.099791,
        totalSeconds: 40704,
        distanceMeters: 1103397,
      },
    ]);
    expect([one.front.length, one.scope.candidates]).toEqual([5, 11]);
    expect([many.front.length, many.scope.candidates]).toEqual([4, 15]);
    expect(one.credits.records).toEqual([
      { operation: "route", credits: 2, measured: true },
      { operation: "legs", credits: 26, measured: true },
    ]);
    expect(many.credits.records).toEqual([
      { operation: "route", credits: 3, measured: true },
      { operation: "legs", credits: 49, measured: true },
    ]);
  });

  it("una cancelación durante las matrices conserva los créditos ya enviados", async () => {
    const road = fakeRoad(600);
    const stations = road.register(corridorStations(600, 50));
    const controller = new AbortController();
    const legs = road.provider.legs;
    road.provider.legs = (input, signal) => {
      // El usuario cancela mientras la operación `legs` está en vuelo.
      controller.abort();
      return legs(input, signal);
    };
    const result = await planTrip(
      road.provider,
      request(road, stations, { signal: controller.signal }),
    );
    expect(result).toMatchObject({
      status: "error",
      error: { kind: "aborted" },
    });
    if (result.status !== "error") throw new Error(result.status);
    expect(
      result.credits.records.map((r) => [r.operation, r.measured]),
    ).toEqual([
      ["route", true],
      ["legs", false],
    ]);
    expect(spentCredits(result.credits)).toBeGreaterThan(2);
  });

  it("una validación cancelada cuenta en el presupuesto y no permite reintentos ilimitados", async () => {
    const road = fakeRoad(1100);
    const stations = road.register(corridorStations(1100, 45));
    const planner = createTripPlanner(road.provider);
    const plan = okPlan(
      await planner.plan(
        request(road, stations, {
          budget: { maxCredits: 100, maxValidations: 1 },
        }),
      ),
    );
    const target = plan.front.find((a) => a.itinerary.stops.length >= 2)!;
    const controller = new AbortController();
    controller.abort();
    const cancelled = await planner.validate(plan, target.itinerary.key, {
      signal: controller.signal,
    });
    expect(cancelled).toMatchObject({
      status: "not-evaluated",
      reason: "provider-error",
      error: { kind: "aborted" },
    });
    expect(cancelled.plan.credits.records.at(-1)).toEqual({
      operation: "validation",
      credits: target.itinerary.stops.length + 1,
      measured: false,
    });
    // Ni el mismo plan antiguo ni un reintento obtienen otra validación.
    const retry = await planner.validate(plan, target.itinerary.key);
    expect(retry).toMatchObject({
      status: "budget-exhausted",
      reason: "validations",
    });
    expect(road.calls.routeThrough).toBe(1);
  });
});
