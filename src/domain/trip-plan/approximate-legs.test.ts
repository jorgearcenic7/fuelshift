import { describe, expect, it } from "vitest";

import { RoutingError } from "@/domain/refuel/road-routing";
import { approximateCorridorLegs } from "./approximate-legs";
import { planTrip, replanLocally, validateAlternative } from "./planner";
import { fakeRoad, roadStation } from "./test-road";

const stations = () =>
  Array.from({ length: 50 }, (_, i) =>
    roadStation(`E${i}`, 8 + i * 11, 1.4 + ((i * 37) % 23) / 100),
  );

async function plan(kind: "quota-exceeded" | "rate-limited" | null) {
  const road = fakeRoad(600);
  const list = road.register(stations());
  const provider = kind
    ? {
        ...road.provider,
        legs: () => Promise.reject(new RoutingError(kind, "x", "geoapify")),
      }
    : road.provider;
  const result = await planTrip(provider, {
    stations: list,
    origin: road.origin,
    destination: road.destination,
    vehicle: {
      fuel: "diesel_a",
      tankCapacity: 50,
      consumptionPer100Km: 6,
      reserve: 5,
      arrivalReserve: 5,
      refuelSeconds: 240,
      maxStops: null,
      minPurchase: 10,
    },
    conditions: { initialFuel: 15 },
    pricesRetrievedAt: "2027-01-02T08:00:00Z",
    now: Date.parse("2027-01-02T12:00:00Z"),
  });
  return { provider, result };
}

describe("modo de reserva", () => {
  it("sin créditos de matriz planifica con accesos aproximados y lo marca", async () => {
    const { provider, result } = await plan("quota-exceeded");
    if (result.status !== "ok") throw new Error(result.status);
    expect(result.plan.session.approximateAccess).toBe(true);
    for (const { itinerary } of result.plan.front) {
      expect(itinerary.stops.length).toBeGreaterThan(0);
      expect(itinerary.basis).toBe("estimate");
      expect(itinerary.validation).toBe("estimated");
      expect(itinerary.minimumFuel).toBeGreaterThanOrEqual(5 - 1e-6);
      for (const stop of itinerary.stops)
        expect(stop.detour!.distanceMeters).toBeGreaterThanOrEqual(1000 - 1);
    }
    // Se recalcula en local y se puede confirmar con la ruta real.
    expect(
      replanLocally(result.plan.session, { conditions: { initialFuel: 20 } }),
    ).toMatchObject({
      status: "ok",
      plan: { session: { approximateAccess: true } },
    });
    const { key } = result.plan.front[0].itinerary;
    const outcome = await validateAlternative(provider, result.plan, key);
    expect(["validated", "reoptimized"]).toContain(outcome.status);
  });

  it("solo actúa con la cuota agotada", async () => {
    expect((await plan("rate-limited")).result).toMatchObject({
      status: "error",
      error: { kind: "rate-limited" },
    });
    const normal = (await plan(null)).result;
    if (normal.status !== "ok") throw new Error(normal.status);
    expect(normal.plan.session.approximateAccess).toBe(false);
  });

  it("no da acceso a un punto si la ruta no tiene trazado", () => {
    const route = {
      provider: "geoapify" as const,
      computedAt: "2027-01-02T08:00:00Z",
      leg: { distanceMeters: 1000, durationSeconds: 60 },
      geometry: [],
    };
    expect(
      approximateCorridorLegs(route, [{ latitude: 40, longitude: -3 }]),
    ).toEqual({ toSite: [null], fromSite: [null] });
  });
});
