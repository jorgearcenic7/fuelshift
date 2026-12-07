import { describe, expect, it } from "vitest";

import { RoutingError, type RoadLeg } from "@/domain/refuel/road-routing";
import type { Coordinates } from "@/domain/stations";
import {
  matrixCredits,
  spentCredits,
  validationsUsed,
  type CreditLedger,
} from "./credits";
import {
  confirmItineraryRoute,
  fitCandidatesToBudget,
  freshnessOf,
  geometryState,
  reachedProvider,
  requestBaseRoute,
  requestCorridorLegs,
  type CreditAccount,
  type TripRoutingProvider,
} from "./orchestration";
import { fakeRoad, pointAt } from "./test-road";

const ledger = (
  maxCredits = 70,
  maxValidations = 2,
  records: CreditLedger["records"] = [],
): CreditLedger => ({ limits: { maxCredits, maxValidations }, records });

const account = (value = ledger()): CreditAccount => ({ ledger: value });

const operations = (value: CreditLedger) =>
  value.records.map((r) => [r.operation, r.credits, r.measured]);

const abortedSignal = () => {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
};

describe("ruta base", () => {
  it("registra los créditos medidos con la respuesta", async () => {
    const road = fakeRoad(600);
    const credits = account();
    const route = await requestBaseRoute(
      road.provider,
      road.origin,
      road.destination,
      credits,
    );
    expect(route.leg.distanceMeters).toBeCloseTo(600_000, 3);
    // 1 por el tramo + 1 de recargo por superar 500 km.
    expect(operations(credits.ledger)).toEqual([["route", 2, true]]);
  });

  it("cuenta el mínimo si el fallo pudo llegar al proveedor, también al cancelar", async () => {
    for (const [options, signal] of [
      [
        { fail: { route: new RoutingError("unavailable", "Caído") } },
        undefined,
      ],
      [{}, abortedSignal()],
    ] as const) {
      const road = fakeRoad(600, options);
      const credits = account();
      await expect(
        requestBaseRoute(
          road.provider,
          road.origin,
          road.destination,
          credits,
          signal,
        ),
      ).rejects.toBeInstanceOf(RoutingError);
      expect(operations(credits.ledger)).toEqual([["route", 1, false]]);
    }
  });

  it("no cuenta nada si el Worker rechaza antes de llamar al proveedor", async () => {
    for (const kind of [
      "rate-limited",
      "invalid-request",
      "disabled",
    ] as const) {
      const road = fakeRoad(600, {
        fail: { route: new RoutingError(kind, "Rechazo") },
      });
      const credits = account();
      await expect(
        requestBaseRoute(road.provider, road.origin, road.destination, credits),
      ).rejects.toMatchObject({ kind });
      expect(credits.ledger.records).toEqual([]);
    }
    expect(reachedProvider(new Error("defecto"))).toBe(true);
  });

  it("rechaza respuestas de otro proveedor", async () => {
    const road = fakeRoad(300);
    const credits = account();
    await expect(
      requestBaseRoute(
        { ...road.provider, id: "openrouteservice" },
        road.origin,
        road.destination,
        credits,
      ),
    ).rejects.toMatchObject({ kind: "invalid-response" });
  });
});

describe("ajuste de candidatas al presupuesto", () => {
  const route = fakeRoad(1100);
  const sites = Array.from({ length: 15 }, (_, i) => ({
    id: `S${i}`,
    location: pointAt(60 + i * 65, 0.5),
    alongKm: 60 + i * 65,
  }));
  const siteOf = (site: (typeof sites)[number]) => site;
  const base = {
    provider: "geoapify" as const,
    computedAt: "2026-11-29T10:00:00Z",
    leg: { distanceMeters: 1_100_000, durationSeconds: 39_600 },
    geometry: [route.origin, route.destination],
  };

  it("conserva todas si caben y recorta repartiendo por el corredor si no", () => {
    const spent = ledger(70, 2, [
      { operation: "route", credits: 3, measured: true },
    ]);
    expect(
      fitCandidatesToBudget(sites, siteOf, base, spent, "geoapify"),
    ).toEqual(sites);
    const tight = ledger(26, 2, spent.records);
    const kept = fitCandidatesToBudget(sites, siteOf, base, tight, "geoapify");
    expect(kept.length).toBeLessThan(sites.length);
    expect(kept.length).toBeGreaterThan(1);
    // El orden a lo largo del trazado se conserva y quedan candidatas en ambos extremos.
    expect(kept.map((s) => s.alongKm)).toEqual(
      [...kept.map((s) => s.alongKm)].sort((a, b) => a - b),
    );
    expect(kept[0].id).toBe("S0");
  });

  it("no depende de la identidad de las coordenadas y sitúa cada candidata una vez", () => {
    const tight = ledger(26, 2, [
      { operation: "route", credits: 3, measured: true },
    ]);
    const expected = fitCandidatesToBudget(
      sites,
      siteOf,
      base,
      tight,
      "geoapify",
    );
    let calls = 0;
    // Adaptador que construye coordenadas nuevas en cada llamada.
    const copying = (site: (typeof sites)[number]) => {
      calls += 1;
      return { location: { ...site.location }, alongKm: site.alongKm };
    };
    expect(
      fitCandidatesToBudget(sites, copying, base, tight, "geoapify"),
    ).toEqual(expected);
    expect(calls).toBe(sites.length);
  });

  it("cuenta una vez las coordenadas coincidentes y conserva todas sus candidatas", () => {
    const short = {
      ...base,
      leg: { distanceMeters: 300_000, durationSeconds: 10_800 },
    };
    const point = pointAt(100, 0.5);
    const shared = [
      { id: "A", location: point, alongKm: 100 },
      { id: "B", location: { ...point }, alongKm: 100 },
      { id: "C", location: pointAt(200, 0.5), alongKm: 200 },
    ];
    // Dos puntos distintos, sin recargos: 4 créditos. Contar A y B por
    // separado exigiría 6 y obligaría a recortar.
    const exact = ledger(4, 0);
    expect(
      fitCandidatesToBudget(
        shared,
        (s) => ({ location: { ...s.location }, alongKm: s.alongKm }),
        short,
        exact,
        "geoapify",
      ).map((s) => s.id),
    ).toEqual(["A", "B", "C"]);

    // La posición de un punto repetido es la de la primera candidata que lo
    // usa: a 100 km de 1100 km lleva 2 de recargo (4 créditos); a 700 km, 1.
    const first = [
      { id: "A", location: point, alongKm: 100 },
      { id: "B", location: { ...point }, alongKm: 700 },
    ];
    const three = ledger(3, 0);
    expect(() =>
      fitCandidatesToBudget(first, siteOf, base, three, "geoapify"),
    ).toThrow(expect.objectContaining({ kind: "quota-exceeded" }));
    expect(
      fitCandidatesToBudget(
        [...first].reverse(),
        siteOf,
        base,
        three,
        "geoapify",
      ).map((s) => s.id),
    ).toEqual(["B", "A"]);
  });

  it("rechaza sin consultar si ni una sola candidata cabe", () => {
    const spent = ledger(3, 2, [
      { operation: "route", credits: 3, measured: true },
    ]);
    expect(() =>
      fitCandidatesToBudget(sites, siteOf, base, spent, "geoapify"),
    ).toThrow(
      expect.objectContaining({ kind: "quota-exceeded", provider: "geoapify" }),
    );
  });
});

describe("matrices del corredor", () => {
  it("pide cada punto distinto una vez y alinea los tramos con las candidatas", async () => {
    const road = fakeRoad(600);
    const a = pointAt(100, 0.5);
    const b = pointAt(300, 0.5);
    const credits = account();
    const legs = await requestCorridorLegs(
      road.provider,
      road.origin,
      road.destination,
      [a, b, { ...a }],
      credits,
    );
    expect(road.calls.locations).toEqual([2]);
    expect(legs.toSite).toHaveLength(3);
    expect(legs.toSite[2]).toEqual(legs.toSite[0]);
    expect(legs.fromSite[2]).toEqual(legs.fromSite[0]);
    expect(operations(credits.ledger)).toEqual([
      [
        "legs",
        matrixCredits(1, 2, [100_500, 300_500]) +
          matrixCredits(2, 1, [500_500, 300_500]),
        true,
      ],
    ]);
  });

  it("cuenta el mínimo de lo enviado si falla o se cancela", async () => {
    for (const [options, signal] of [
      [
        { fail: { legs: new RoutingError("quota-exceeded", "Límite") } },
        undefined,
      ],
      [{}, abortedSignal()],
    ] as const) {
      const road = fakeRoad(600, options);
      const credits = account();
      await expect(
        requestCorridorLegs(
          road.provider,
          road.origin,
          road.destination,
          [pointAt(100), pointAt(200), pointAt(300)],
          credits,
          signal,
        ),
      ).rejects.toBeInstanceOf(RoutingError);
      expect(operations(credits.ledger)).toEqual([["legs", 6, false]]);
    }
  });

  it("rechaza matrices de otras dimensiones o de otro proveedor", async () => {
    const road = fakeRoad(600);
    const short: TripRoutingProvider = {
      ...road.provider,
      legs: async (request, signal) => {
        const full = await road.provider.legs(request, signal);
        return {
          ...full,
          fromStation: {
            ...full.fromStation,
            cells: full.fromStation.cells.slice(1),
          },
        };
      },
    };
    const foreign: TripRoutingProvider = {
      ...road.provider,
      legs: async (request, signal) => {
        const full = await road.provider.legs(request, signal);
        return {
          ...full,
          toStation: { ...full.toStation, provider: "openrouteservice" },
        };
      },
    };
    for (const provider of [short, foreign]) {
      const credits = account();
      await expect(
        requestCorridorLegs(
          provider,
          road.origin,
          road.destination,
          [pointAt(100), pointAt(200)],
          credits,
        ),
      ).rejects.toMatchObject({ kind: "invalid-response" });
      expect(credits.ledger.records).toEqual([]);
    }
  });
});

describe("confirmación de un itinerario", () => {
  const stopsAt = (...km: number[]) => km.map((k) => pointAt(k, 0.5));
  const waypointsOf = (
    road: ReturnType<typeof fakeRoad>,
    stops: Coordinates[],
  ) => [road.origin, ...stops, road.destination];
  const expectedFor = (km: number) => {
    // Los mismos tramos que devolverían las matrices del corredor.
    const total = 600;
    return [
      { distanceMeters: (km + 0.5) * 1000, durationSeconds: km * 36 + 30 },
      {
        distanceMeters: (total - km + 0.5) * 1000,
        durationSeconds: (total - km) * 36 + 30,
      },
    ] satisfies RoadLeg[];
  };

  it("no consulta si se han agotado las validaciones o los créditos", async () => {
    const road = fakeRoad(600);
    const request = {
      waypoints: waypointsOf(road, stopsAt(200, 400)),
      estimatedMeters: 601_000,
      expectedLegs: [],
    };
    expect(
      await confirmItineraryRoute(road.provider, request, ledger(70, 0)),
    ).toEqual({ status: "budget-exhausted", reason: "validations" });
    expect(
      await confirmItineraryRoute(road.provider, request, ledger(3, 2)),
    ).toEqual({ status: "budget-exhausted", reason: "credits" });
    expect(road.calls).toMatchObject({ route: 0, routeThrough: 0 });
  });

  it("confirma varias paradas con `routeThrough` y una con `via`", async () => {
    const road = fakeRoad(600);
    const multi = await confirmItineraryRoute(
      road.provider,
      {
        waypoints: waypointsOf(road, stopsAt(200, 400)),
        estimatedMeters: 601_000,
        expectedLegs: [],
      },
      ledger(),
    );
    expect(multi).toMatchObject({ status: "confirmed" });
    if (multi.status !== "confirmed") throw new Error(multi.status);
    expect(multi.legs).toHaveLength(3);
    expect(operations(multi.credits)).toEqual([["validation", 4, true]]);

    const single = await confirmItineraryRoute(
      road.provider,
      {
        waypoints: waypointsOf(road, stopsAt(200)),
        estimatedMeters: 601_000,
        expectedLegs: expectedFor(200),
      },
      ledger(),
    );
    expect(single).toMatchObject({ status: "confirmed" });
    expect(road.calls).toMatchObject({ route: 1, routeThrough: 1 });
  });

  it("sin legs en la respuesta de una parada contrasta el total con los tramos esperados", async () => {
    const road = fakeRoad(600, { withRouteThrough: false, routeLegs: false });
    const expectedLegs = expectedFor(200);
    const matching = await confirmItineraryRoute(
      road.provider,
      {
        waypoints: waypointsOf(road, stopsAt(200)),
        estimatedMeters: 601_000,
        expectedLegs,
      },
      ledger(),
    );
    if (matching.status !== "confirmed") throw new Error(matching.status);
    expect(matching.legs).toBe(expectedLegs);

    const mismatch = await confirmItineraryRoute(
      road.provider,
      {
        waypoints: waypointsOf(road, stopsAt(200)),
        estimatedMeters: 601_000,
        // Los tramos esperados suman 20 km más que la ruta real.
        expectedLegs: expectedFor(200).map((leg, i) =>
          i === 0
            ? { ...leg, distanceMeters: leg.distanceMeters + 20_000 }
            : leg,
        ),
      },
      ledger(),
    );
    // Se pidió y se cobró, pero los tramos no se confirman.
    expect(mismatch.status).toBe("route-mismatch");
    if (mismatch.status === "route-mismatch")
      expect(operations(mismatch.credits)).toEqual([["validation", 3, true]]);
  });

  it("no finge validar lo que el proveedor no admite", async () => {
    const legacy = fakeRoad(600, { withRouteThrough: false });
    expect(
      await confirmItineraryRoute(
        legacy.provider,
        {
          waypoints: waypointsOf(legacy, stopsAt(200, 400)),
          estimatedMeters: 601_000,
          expectedLegs: [],
        },
        ledger(),
      ),
    ).toEqual({
      status: "unsupported",
      reason: "multi-stop-route-unavailable",
    });
    const road = fakeRoad(600);
    expect(
      await confirmItineraryRoute(
        road.provider,
        {
          waypoints: waypointsOf(road, stopsAt(100, 200, 300, 400, 500)),
          estimatedMeters: 601_000,
          expectedLegs: [],
        },
        ledger(100),
      ),
    ).toEqual({ status: "unsupported", reason: "too-many-stops" });
    expect(legacy.calls.route + road.calls.routeThrough).toBe(0);
  });

  it("una cancelación cuenta la validación: no libera créditos ni reintentos", async () => {
    const road = fakeRoad(600);
    const outcome = await confirmItineraryRoute(
      road.provider,
      {
        waypoints: waypointsOf(road, stopsAt(200, 400)),
        estimatedMeters: 601_000,
        expectedLegs: [],
      },
      ledger(70, 1),
      abortedSignal(),
    );
    expect(outcome).toMatchObject({
      status: "provider-error",
      error: { kind: "aborted" },
    });
    if (outcome.status !== "provider-error") throw new Error(outcome.status);
    expect(operations(outcome.credits)).toEqual([["validation", 3, false]]);
    expect(validationsUsed(outcome.credits)).toBe(1);
    expect(
      await confirmItineraryRoute(
        road.provider,
        {
          waypoints: waypointsOf(road, stopsAt(200, 400)),
          estimatedMeters: 601_000,
          expectedLegs: [],
        },
        outcome.credits,
      ),
    ).toEqual({ status: "budget-exhausted", reason: "validations" });
    expect(road.calls.routeThrough).toBe(1);
  });

  it("devuelve los fallos tipados y deja pasar los defectos", async () => {
    const limited = fakeRoad(600, {
      fail: { routeThrough: new RoutingError("rate-limited", "Espera") },
    });
    const rejected = await confirmItineraryRoute(
      limited.provider,
      {
        waypoints: waypointsOf(limited, stopsAt(200, 400)),
        estimatedMeters: 601_000,
        expectedLegs: [],
      },
      ledger(),
    );
    expect(rejected).toMatchObject({ status: "provider-error" });
    if (rejected.status === "provider-error")
      expect(spentCredits(rejected.credits)).toBe(0);

    const road = fakeRoad(600);
    const incoherent: TripRoutingProvider = {
      ...road.provider,
      routeThrough: async (waypoints, signal) => {
        const route = await road.provider.routeThrough!(waypoints, signal);
        return { ...route, legs: route.legs.slice(1) };
      },
    };
    expect(
      await confirmItineraryRoute(
        incoherent,
        {
          waypoints: waypointsOf(road, stopsAt(200, 400)),
          estimatedMeters: 601_000,
          expectedLegs: [],
        },
        ledger(),
      ),
    ).toMatchObject({
      status: "provider-error",
      error: { kind: "invalid-response" },
    });

    const broken = fakeRoad(600, {
      fail: { routeThrough: new TypeError("x") },
    });
    await expect(
      confirmItineraryRoute(
        broken.provider,
        {
          waypoints: waypointsOf(broken, stopsAt(200, 400)),
          estimatedMeters: 601_000,
          expectedLegs: [],
        },
        ledger(),
      ),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe("estado geométrico de una alternativa", () => {
  const legs: RoadLeg[] = [
    { distanceMeters: 1000, durationSeconds: 60 },
    { distanceMeters: 2000, durationSeconds: 120 },
  ];
  const direct = [pointAt(0), pointAt(10)];
  const confirmed = [pointAt(0), pointAt(5), pointAt(10)];

  it("distingue ruta directa, estimada, confirmada, superada e inviable", () => {
    const base = {
      direct: false,
      legs,
      infeasible: false,
      known: undefined,
      directGeometry: direct,
    };
    expect(geometryState({ ...base, direct: true, legs: [] })).toEqual({
      validation: "validated",
      geometry: direct,
      confirmation: "current",
    });
    expect(geometryState(base)).toEqual({
      validation: "estimated",
      geometry: null,
      confirmation: "none",
    });
    // Redondeo de 1 m y 1 s admitido; más, no.
    const rounded = legs.map((l) => ({
      distanceMeters: l.distanceMeters + 1,
      durationSeconds: l.durationSeconds - 1,
    }));
    expect(
      geometryState({ ...base, known: { legs: rounded, geometry: confirmed } }),
    ).toEqual({
      validation: "validated",
      geometry: confirmed,
      confirmation: "current",
    });
    const drifted = legs.map((l) => ({
      ...l,
      distanceMeters: l.distanceMeters + 2,
    }));
    expect(
      geometryState({ ...base, known: { legs: drifted, geometry: confirmed } }),
    ).toEqual({
      validation: "estimated",
      geometry: null,
      confirmation: "superseded",
    });
    expect(
      geometryState({
        ...base,
        infeasible: true,
        known: { legs, geometry: confirmed },
      }),
    ).toEqual({
      validation: "infeasible",
      geometry: null,
      confirmation: "current",
    });
  });

  it("marca como desfasada una fecha ilegible", () => {
    expect(freshnessOf("no es una fecha", Date.now()).stale).toBe(true);
  });
});
