import { DEFAULT_LIMITS } from "../src/limits";
import { describe, expect, it } from "vitest";

import { withRoutingCache } from "@/data/road-routing/cache";
import { createWorkerRoutingProvider } from "@/data/road-routing/worker-client";
import { findTripRefuel } from "@/domain/refuel/planner";
import { testStation } from "@/domain/refuel/test-stations";
import { spentCredits } from "@/domain/trip-plan/credits";
import {
  createTripPlanner,
  planTrip,
  validateAlternative,
} from "@/domain/trip-plan/planner";

import { createHarness, madrid, ORIGIN } from "./harness";

/**
 * Planificación de varias paradas de extremo a extremo sin red: motor de
 * dominio → cliente del navegador → Worker → Geoapify simulado. Comprueba que
 * los límites actuales por visitante bastan para un itinerario completo, que
 * el navegador mide lo que cobra el proveedor y que el Worker reserva al menos
 * eso (puede reservar algo más por la estimación conservadora).
 */
const barcelona = { latitude: 41.3874, longitude: 2.1686 };
const stations = Array.from({ length: 14 }, (_, i) => {
  const t = (i + 1) / 15;
  return testStation(
    `E${i}`,
    madrid.latitude + (barcelona.latitude - madrid.latitude) * t,
    madrid.longitude + (barcelona.longitude - madrid.longitude) * t,
    { diesel_a: (1.45 + ((i * 7) % 9) / 100).toFixed(3) },
  );
});

const vehicle = {
  fuel: "diesel_a" as const,
  tankCapacity: 30,
  consumptionPer100Km: 7,
  reserve: 5,
  arrivalReserve: 5,
  refuelSeconds: 300,
  maxStops: null,
};

function clientFor(harness: ReturnType<typeof createHarness>, ip: string) {
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(String(input), init);
    request.headers.set("Origin", ORIGIN);
    request.headers.set("CF-Connecting-IP", ip);
    return harness.send(request);
  }) as typeof globalThis.fetch;
  return createWorkerRoutingProvider({
    baseUrl: "https://rutas.example",
    fetch,
  });
}

const request = {
  stations,
  origin: madrid,
  destination: barcelona,
  vehicle,
  conditions: { initialFuel: 20 },
  pricesRetrievedAt: "2026-11-26T08:00:00Z",
  now: Date.parse("2026-11-26T12:00:00Z"),
};

describe("planificación de varias paradas a través del Worker", () => {
  it("completa ruta, tramos y validación con los límites actuales por visitante", async () => {
    const harness = createHarness();
    const provider = withRoutingCache(clientFor(harness, "198.51.100.20"));
    const result = await planTrip(provider, request);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const plan = result.plan;
    expect(plan.front.some((a) => a.itinerary.stops.length >= 2)).toBe(true);

    const cheapest = plan.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    const outcome = await validateAlternative(
      provider,
      plan,
      cheapest.itinerary.key,
    );
    expect(outcome.status).toBe("validated");
    const validated = outcome.plan.front.find(
      (a) => a.itinerary.key === cheapest.itinerary.key,
    )!;
    expect(validated).toMatchObject({
      confirmation: "current",
      itinerary: { validation: "validated", basis: "provider" },
    });
    expect(validated.geometry!.length).toBeGreaterThan(1);

    // Tres operaciones del visitante: dentro de 5 por minuto y 15 al día.
    const requests = harness.provider.stats().requests;
    expect(requests.filter((r) => r.startsWith("/v1/routing?"))).toHaveLength(
      2,
    );
    expect(
      requests.filter((r) => r.startsWith("/v1/routematrix")),
    ).toHaveLength(2);
    // El navegador mide lo que el proveedor cobra; el Worker reserva al menos eso.
    expect(spentCredits(outcome.plan.credits)).toBe(
      harness.provider.stats().charged,
    );
    expect(harness.spent()).toBeGreaterThanOrEqual(
      harness.provider.stats().charged,
    );

    // Volver a abrir la misma alternativa no repite la ruta (caché en memoria).
    await provider.routeThrough!([
      madrid,
      ...validated.itinerary.stops.map((s) => s.location),
      barcelona,
    ]);
    expect(harness.provider.stats().requests).toHaveLength(requests.length);
  });

  it("una validación por encima del límite por minuto se rechaza sin coste y se puede repetir después", async () => {
    // Límite reducido: con el real caben las dos validaciones del plan.
    const harness = createHarness({
      limits: { visitor: { ...DEFAULT_LIMITS.visitor, searchesPerMinute: 3 } },
    });
    const planner = createTripPlanner(clientFor(harness, "198.51.100.21"));
    const result = await planner.plan(request);
    if (result.status !== "ok") throw new Error(result.status);
    const [a, b] = result.plan.front.filter(
      (alt) => alt.itinerary.stops.length > 0,
    );
    expect(
      (await planner.validate(result.plan, a.itinerary.key)).status,
    ).not.toBe("not-evaluated");
    const spent = harness.spent();
    const limited = await planner.validate(result.plan, b.itinerary.key);
    expect(limited).toMatchObject({
      status: "not-evaluated",
      reason: "provider-error",
      error: { kind: "rate-limited" },
    });
    expect(harness.spent()).toBe(spent);
    harness.advance(60_001);
    const retried = await planner.validate(result.plan, b.itinerary.key);
    expect(["validated", "infeasible"]).toContain(retried.status);
  });

  it("no altera el repostaje de una parada del mapa (regresión)", async () => {
    const harness = createHarness();
    const provider = clientFor(harness, "198.51.100.22");
    const single = await findTripRefuel(provider, {
      stations,
      origin: madrid,
      destination: barcelona,
      assumptions: { fuel: "diesel_a", quantity: 30, consumptionPer100Km: 7 },
      pricesRetrievedAt: "2026-11-26T08:00:00Z",
      now: Date.parse("2026-11-26T12:00:00Z"),
    });
    expect(single.status).toBe("ok");
    expect(harness.provider.stats().charged).toBeLessThanOrEqual(
      harness.spent(),
    );
  });
});
