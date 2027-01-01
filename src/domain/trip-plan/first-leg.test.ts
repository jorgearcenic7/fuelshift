import { describe, expect, it } from "vitest";

import type { Station } from "@/domain/stations";
import { firstLegReserve } from "./first-leg";
import { allocateOnPath } from "./path";
import { planTrip, replanLocally, validateAlternative } from "./planner";
import { allocateStops } from "./refuel-policy";
import { fuelModel, seededRandom } from "./test-fixtures";
import { fakeRoad, roadStation } from "./test-road";
import type { TripVehicle } from "./vehicle";

/** Caso real: Oviedo → Rota, depósito de 40 L y una reserva de 10 L. */
const vehicle: TripVehicle = {
  fuel: "diesel_a",
  tankCapacity: 40,
  consumptionPer100Km: 5.5,
  reserve: 10,
  arrivalReserve: 10,
  refuelSeconds: 240,
  maxStops: null,
  minPurchase: 10,
};

const stations = () => {
  const list: Station[] = [];
  for (let km = 4, i = 0; km < 890; km += 9, i += 1)
    list.push(roadStation(`E${i}`, km, 1.45 + ((i * 37) % 23) / 100));
  return list;
};

async function plan(
  initialFuel: number,
  overrides: Partial<TripVehicle> = {},
  list = stations(),
) {
  const road = fakeRoad(895);
  const result = await planTrip(road.provider, {
    stations: road.register(list),
    origin: road.origin,
    destination: road.destination,
    vehicle: { ...vehicle, ...overrides },
    conditions: { initialFuel },
    pricesRetrievedAt: "2027-01-01T08:00:00Z",
    now: Date.parse("2027-01-01T12:00:00Z"),
  });
  return { road, result };
}

describe("salir con poco combustible", () => {
  it.each([
    [10, false],
    [10, true],
    [8, false],
    [3, true],
  ])(
    "con %s L y 10 L de reserva propone una parada cercana",
    async (initialFuel, fillTank) => {
      const { road, result } = await plan(initialFuel, { fillTank });
      if (result.status !== "ok") throw new Error(result.status);
      for (const { itinerary } of result.plan.front) {
        const [first, ...rest] = itinerary.stops;
        expect(first.cumulativeDistanceMeters).toBeLessThan(16_000);
        expect(first.arrivalFuel).toBeGreaterThanOrEqual(1);
        // Después de la primera parada la reserva vuelve a respetarse.
        for (const stop of rest)
          expect(stop.arrivalFuel).toBeGreaterThanOrEqual(10 - 1e-6);
        expect(itinerary.arrivalFuel).toBeGreaterThanOrEqual(10 - 1e-6);
        expect(itinerary.validation).not.toBe("infeasible");
      }
      const { key } = result.plan.front[0].itinerary;
      const outcome = await validateAlternative(
        road.provider,
        result.plan,
        key,
      );
      expect(outcome.status).toBe("validated");
    },
  );

  it("no toca la reserva si se llega a alguna gasolinera con ella", async () => {
    const { result } = await plan(14.8);
    if (result.status !== "ok") throw new Error(result.status);
    for (const { itinerary } of result.plan.front)
      expect(itinerary.minimumFuel).toBeGreaterThanOrEqual(10 - 1e-6);
  });

  it("sin nada con lo que llegar, lo dice", async () => {
    expect((await plan(0.5)).result).toMatchObject({ status: "infeasible" });
    const far = [roadStation("Lejos", 300, 1.4)];
    expect((await plan(10, {}, far)).result).toMatchObject({
      status: "infeasible",
      reasons: ["first-stop-unreachable"],
    });
  });

  it("al bajar el nivel pide gasolineras más cercanas en vez de rendirse", async () => {
    const { result } = await plan(25);
    if (result.status !== "ok") throw new Error(result.status);
    expect(
      replanLocally(result.plan.session, { conditions: { initialFuel: 10 } }),
    ).toEqual({
      status: "requires-new-plan",
      reason: "closer-stations-needed",
    });
  });
});

describe("firstLegReserve", () => {
  const model = { reserve: 10, initialFuel: 10, consumptionPer100Km: 5 };
  it("solo baja lo necesario para la más cercana y un margen de 10 km", () => {
    expect(firstLegReserve({ ...model, initialFuel: 20 }, [4000])).toBe(10);
    expect(firstLegReserve(model, [20_000, 90_000])).toBeCloseTo(8.5);
    expect(firstLegReserve({ ...model, initialFuel: 2 }, [18_000])).toBe(1);
    expect(firstLegReserve({ ...model, initialFuel: 2 }, [25_000])).toBe(10);
    expect(firstLegReserve(model, [])).toBe(10);
  });
});

it("los dos repartos coinciden también usando la reserva", () => {
  const random = seededRandom(20270101);
  const integer = (min: number, max: number) =>
    min + Math.floor(random() * (max - min + 1));
  let used = 0;
  for (let round = 0; round < 800; round += 1) {
    const k = integer(1, 3);
    const model = {
      ...fuelModel({
        tankCapacity: 25,
        reserve: 6,
        arrivalReserve: integer(6, 9),
        initialFuel: integer(2, 9),
      }),
      firstLegReserve: integer(1, 6),
    };
    const legs = Array.from({ length: k + 1 }, () => integer(1, 14));
    const prices = Array.from({ length: k }, () => integer(100, 190) / 100);
    const greedy = allocateOnPath(legs, prices, model);
    const exact = allocateStops(legs, prices, model);
    expect(exact !== null).toBe(greedy.feasible);
    if (!greedy.feasible || !exact) continue;
    if (model.initialFuel - legs[0] < model.reserve) used += 1;
    const cost = exact.reduce((sum, value, i) => sum + value * prices[i], 0);
    expect(cost).toBeCloseTo(greedy.cost, 6);
  }
  expect(used).toBeGreaterThan(20);
});
