import { describe, expect, it } from "vitest";

import type { Station } from "@/domain/stations";
import {
  createTripPlanner,
  type TripPlan,
  type TripPlanRequest,
  type TripPlanResult,
} from "@/domain/trip-plan/planner";
import { fakeRoad, roadStation } from "@/domain/trip-plan/test-road";
import { withRoutingCache } from "./cache";

// La caché de sesión con el planificador de combustión: evita repetir
// consultas idénticas sin cambiar resultados ni el presupuesto de cada plan.

function stations(lengthKm: number, stepKm: number): Station[] {
  const list: Station[] = [];
  for (let km = stepKm, i = 0; km < lengthKm; km += stepKm, i += 1) {
    list.push(roadStation(`E${i}`, km, 1.45 + ((i * 37) % 23) / 100));
  }
  return list;
}

function request(
  road: ReturnType<typeof fakeRoad>,
  list: Station[],
  overrides: Partial<TripPlanRequest<Station>> = {},
): TripPlanRequest<Station> {
  return {
    stations: list,
    origin: road.origin,
    destination: road.destination,
    vehicle: {
      fuel: "diesel_a",
      tankCapacity: 40,
      consumptionPer100Km: 7,
      reserve: 5,
      arrivalReserve: 5,
      refuelSeconds: 300,
      maxStops: null,
    },
    conditions: { initialFuel: 20 },
    pricesRetrievedAt: "2026-11-29T08:00:00Z",
    now: Date.parse("2026-11-29T12:00:00Z"),
    ...overrides,
  };
}

function ok(result: TripPlanResult<Station>): TripPlan<Station> {
  if (result.status !== "ok") throw new Error(result.status);
  return result.plan;
}

describe("caché de rutas con el planificador", () => {
  it("repetir el mismo viaje no vuelve a consultar ni cambia el resultado", async () => {
    const road = fakeRoad(1100);
    const list = road.register(stations(1100, 45));
    const planner = createTripPlanner(withRoutingCache(road.provider));
    const first = ok(await planner.plan(request(road, list)));
    const second = ok(await planner.plan(request(road, list)));
    expect(road.calls).toMatchObject({ route: 1, legs: 1 });
    expect(second.session.planId).not.toBe(first.session.planId);
    expect(JSON.stringify(second.alternatives)).toBe(
      JSON.stringify(first.alternatives),
    );
    // El presupuesto del plan sigue contando sus operaciones: nunca menos de
    // lo que costaría sin caché.
    expect(second.credits).toEqual(first.credits);

    const key = first.front.find((a) => a.itinerary.stops.length >= 2)!
      .itinerary.key;
    await planner.validate(first, key);
    await planner.validate(second, key);
    expect(road.calls.routeThrough).toBe(1);
  });

  it("no reutiliza una respuesta cancelada", async () => {
    const road = fakeRoad(600);
    const list = road.register(stations(600, 50));
    const controller = new AbortController();
    const legs = road.provider.legs;
    road.provider.legs = (input, signal) => {
      if (road.calls.legs === 0) controller.abort();
      return legs(input, signal);
    };
    const planner = createTripPlanner(withRoutingCache(road.provider));
    expect(
      await planner.plan(request(road, list, { signal: controller.signal })),
    ).toMatchObject({ status: "error", error: { kind: "aborted" } });
    expect(ok(await planner.plan(request(road, list))).needsRefuel).toBe(true);
    // La ruta base sí se guardó; las matrices canceladas se piden otra vez.
    expect(road.calls).toMatchObject({ route: 1, legs: 2 });
  });
});
