import { describe, expect, it } from "vitest";

import { createWorkerRoutingProvider } from "@/data/road-routing/worker-client";
import { RoutingError } from "@/domain/refuel/road-routing";

import { handleRequest } from "../src/index";
import { createHarness, ipFor, madrid, ORIGIN, post } from "./harness";

/**
 * Contrato de varias paradas (ADR 0008) y protección de cuotas. Todo es
 * simulado: Geoapify es un `fetch` falso que cuenta lo que habría cobrado.
 */
const barcelona = { latitude: 41.3874, longitude: 2.1686 };
const guadalajara = { latitude: 40.6329, longitude: -3.1669 };
const calatayud = { latitude: 41.3532, longitude: -1.6431 };
const zaragoza = { latitude: 41.6488, longitude: -0.8891 };
const lleida = { latitude: 41.6176, longitude: 0.62 };
const itinerary = {
  start: madrid,
  end: barcelona,
  vias: [guadalajara, calatayud, zaragoza, lleida],
};

const MINUTE = 60_000;

describe("/v1/route con varias paradas", () => {
  it("devuelve un leg por tramo y liquida al menos lo que cobra el proveedor", async () => {
    const harness = createHarness();
    const response = await harness.send(post("/v1/route", itinerary));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.legs).toHaveLength(5);
    const sum = body.legs.reduce(
      (total: number, leg: { distanceMeters: number }) =>
        total + leg.distanceMeters,
      0,
    );
    expect(sum).toBeCloseTo(body.leg.distanceMeters, 3);
    // 6 puntos = 5 créditos + 1 recargo (≈ 680 km). Nunca menos de lo cobrado.
    expect(harness.provider.stats().charged).toBe(6);
    expect(harness.spent("routing")).toBeGreaterThanOrEqual(6);
    expect(harness.provider.stats().requests[0]).toContain(
      "intermediate_waypoint_mode=stopover",
    );
  });

  it("mantiene el contrato anterior con `via` y añade sus dos legs", async () => {
    const harness = createHarness();
    const response = await harness.send(
      post("/v1/route", { start: madrid, end: barcelona, via: zaragoza }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual([
      "computedAt",
      "geometry",
      "leg",
      "legs",
      "provider",
    ]);
    expect(body.legs).toHaveLength(2);
    // Ida y vuelta al origen con una parada sigue permitida («cerca de mí»).
    const roundTrip = await harness.send(
      post(
        "/v1/route",
        { start: madrid, end: madrid, via: guadalajara },
        ipFor(2),
      ),
    );
    expect(roundTrip.status).toBe(200);
  });

  const near = {
    latitude: madrid.latitude + 0.0005,
    longitude: madrid.longitude,
  };
  const tampered: [string, unknown][] = [
    ["cinco paradas", { ...itinerary, vias: [...itinerary.vias, near] }],
    ["`via` y `vias` a la vez", { ...itinerary, via: zaragoza }],
    ["lista vacía", { ...itinerary, vias: [] }],
    ["`vias` que no es una lista", { ...itinerary, vias: zaragoza }],
    ["parada repetida", { ...itinerary, vias: [zaragoza, zaragoza] }],
    ["parada pegada al origen", { ...itinerary, vias: [near, zaragoza] }],
    [
      "ida y vuelta con varias paradas",
      { start: madrid, end: madrid, vias: [guadalajara, calatayud] },
    ],
    [
      "recorrido en zigzag",
      {
        start: madrid,
        end: guadalajara,
        vias: [barcelona, { latitude: 37.39, longitude: -5.99 }],
      },
    ],
    [
      "parada en otro territorio",
      { ...itinerary, vias: [zaragoza, { latitude: 39.57, longitude: 2.65 }] },
    ],
    [
      "parada fuera de España",
      { ...itinerary, vias: [zaragoza, { latitude: 48.85, longitude: 2.35 }] },
    ],
    ["clave extra", { ...itinerary, optimize: true }],
    [
      "coordenada como texto",
      { ...itinerary, vias: [{ latitude: "41", longitude: 0 }, zaragoza] },
    ],
  ];

  it.each(tampered)("rechaza %s sin reservar ni llamar", async (_, body) => {
    const harness = createHarness();
    const response = await harness.send(post("/v1/route", body));
    expect(response.status).toBe(400);
    expect(harness.provider.stats().calls).toBe(0);
    expect(harness.spent()).toBe(0);
  });

  it("sin legs del proveedor responde «no disponible» y conserva lo cobrado", async () => {
    for (const legs of ["missing", "short"] as const) {
      const harness = createHarness();
      harness.provider.setLegs(legs);
      const response = await harness.send(post("/v1/route", itinerary));
      expect(response.status).toBe(503);
      expect(harness.provider.stats().calls).toBe(1);
      expect(harness.spent("routing")).toBeGreaterThanOrEqual(
        harness.provider.stats().charged,
      );
    }
  });
});

describe("compatibilidad y recuperación", () => {
  it("con `via` y sin legs del proveedor responde como antes, sin cobrar de más", async () => {
    const harness = createHarness();
    harness.provider.setLegs("missing");
    const response = await harness.send(
      post("/v1/route", { start: madrid, end: barcelona, via: zaragoza }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).legs).toEqual([]);
    expect(harness.spent("routing")).toBeGreaterThanOrEqual(
      harness.provider.stats().charged,
    );
  });

  it("si el reintento no obtiene reserva tras un primer intento cobrado, responde «no disponible»", async () => {
    // El primer intento falla (5xx); sin presupuesto para reservar otra vez,
    // el visitante no recibe un 429 que haría pensar que no se cobró nada.
    const harness = createHarness({
      mode: "503",
      limits: {
        endpointCredits: { matrix: 1650, routing: 7, autocomplete: 300 },
      },
    });
    const response = await harness.send(post("/v1/route", itinerary));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("unavailable");
    expect(harness.provider.stats().calls).toBe(1);
  });

  it("mantiene viva la operación con `waitUntil` aunque el visitante se desconecte", async () => {
    const harness = createHarness();
    const pending: Promise<unknown>[] = [];
    const response = await handleRequest(
      post("/v1/route", itinerary),
      harness.env,
      {
        fetch: harness.provider.fetch,
        now: () => Date.parse("2026-11-26T12:00:00Z"),
        waitUntil: (promise) => pending.push(promise),
      },
    );
    expect(response.status).toBe(200);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    // Liquidada: una operación nueva no queda bloqueada por concurrencia.
    expect(
      harness.db
        .prepare(
          "SELECT COUNT(*) AS n FROM reservations WHERE status = 'in_flight'",
        )
        .get(),
    ).toEqual({ n: 0 });
  });
});

describe("protección de cuotas con itinerarios", () => {
  it("reserva el recargo estimado antes de llamar y corta si no cabe", async () => {
    // 5 créditos fijos + 1 de recargo estimado: con 5 libres no se llama.
    const harness = createHarness({
      limits: {
        endpointCredits: { matrix: 1650, routing: 5, autocomplete: 300 },
      },
    });
    const response = await harness.send(post("/v1/route", itinerary));
    expect(response.status).toBe(503);
    expect(harness.provider.stats().calls).toBe(0);
  });

  it("liquida al alza un recargo real mayor que el estimado y corta lo siguiente", async () => {
    const harness = createHarness({
      roadFactor: 5,
      limits: {
        visitor: {
          searchesPerMinute: 100,
          searchesPerDay: 100,
          autocompletePerMinute: 20,
          autocompletePerDay: 100,
        },
        endpointCredits: { matrix: 1650, routing: 15, autocomplete: 300 },
      },
    });
    // Recta ≈ 505 km; real ≈ 2600 km: 5 + 5 recargos frente a 6 reservados.
    expect((await harness.send(post("/v1/route", itinerary))).status).toBe(200);
    expect(harness.spent("routing")).toBe(harness.provider.stats().charged);
    expect(harness.spent("routing")).toBe(10);
    harness.advance(31_000);
    const next = await harness.send(post("/v1/route", itinerary, ipFor(2)));
    expect(next.status).toBe(503);
    expect(harness.provider.stats().calls).toBe(1);
  });

  it("muchos itinerarios simultáneos nunca superan el cupo de ruta ni dejan cobros sin contar", async () => {
    const harness = createHarness({
      limits: {
        visitor: {
          searchesPerMinute: 1e9,
          searchesPerDay: 1e9,
          autocompletePerMinute: 1e9,
          autocompletePerDay: 1e9,
        },
        global: {
          searchesPerMinute: 1e9,
          autocompletePerMinute: 1e9,
          maxInFlight: 1e9,
          requestsPerSecond: 1e9,
        },
      },
    });
    for (let round = 0; round < 120; round += 1) {
      await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          harness.send(post("/v1/route", itinerary, ipFor(round * 10 + i))),
        ),
      );
      harness.advance(31_000);
    }
    expect(harness.spent("routing")).toBeLessThanOrEqual(450);
    expect(harness.spent()).toBeLessThanOrEqual(2400);
    expect(harness.provider.stats().charged).toBeLessThanOrEqual(
      harness.spent(),
    );
    // Solo una operación en curso a la vez: la ráfaga no lanza llamadas en paralelo.
    expect(harness.provider.stats().calls).toBeLessThanOrEqual(450 / 6);
  }, 30_000);

  it("un timeout conserva la reserva completa y el reintento se reserva aparte", async () => {
    // Plazo corto: se prueba la reserva, no la duración (dos esperas de 8 s).
    const harness = createHarness({
      mode: "hang",
      limits: { providerTimeoutMs: 10 },
    });
    const response = await harness.send(post("/v1/route", itinerary));
    expect(response.status).toBe(503);
    // Dos intentos (el original y un reintento), cada uno con su reserva de 6.
    expect(harness.provider.stats().calls).toBe(2);
    expect(harness.spent("routing")).toBe(12);
  }, 30_000);

  it("una repetición idéntica en 30 s se rechaza sin coste", async () => {
    const harness = createHarness();
    expect((await harness.send(post("/v1/route", itinerary))).status).toBe(200);
    const spent = harness.spent();
    const again = await harness.send(post("/v1/route", itinerary));
    expect(again.status).toBe(409);
    expect(harness.spent()).toBe(spent);
    expect(harness.provider.stats().calls).toBe(1);
  });

  it("los límites actuales por visitante permiten un itinerario completo con sus dos validaciones", async () => {
    const harness = createHarness();
    const ip = "198.51.100.7";
    const legs = {
      start: madrid,
      end: barcelona,
      locations: [guadalajara, calatayud, zaragoza, lleida],
    };
    // Una planificación: ruta directa, tramos de las candidatas y validación.
    expect(
      (
        await harness.send(
          post("/v1/route", { start: madrid, end: barcelona }, ip),
        )
      ).status,
    ).toBe(200);
    expect((await harness.send(post("/v1/legs", legs, ip))).status).toBe(200);
    expect((await harness.send(post("/v1/route", itinerary, ip))).status).toBe(
      200,
    );
    // Las dos validaciones caben en el mismo minuto; la sexta operación, no.
    const validate = (vias: (typeof zaragoza)[]) =>
      harness.send(post("/v1/route", { ...itinerary, vias }, ip));
    harness.advance(1001);
    expect((await validate([zaragoza, lleida])).status).toBe(200);
    expect((await validate([calatayud, lleida])).status).toBe(200);
    expect((await validate([guadalajara, lleida])).status).toBe(429);
    harness.advance(MINUTE + 1);
    expect((await validate([guadalajara, lleida])).status).toBe(200);
  });

  it("15 operaciones al día por visitante: cinco planificaciones completas", async () => {
    const harness = createHarness();
    const ip = "198.51.100.8";
    let accepted = 0;
    for (let i = 0; i < 17; i += 1) {
      const end = {
        latitude: barcelona.latitude,
        longitude: barcelona.longitude - i * 0.01,
      };
      const response = await harness.send(
        post("/v1/route", { start: madrid, end, vias: [zaragoza, lleida] }, ip),
      );
      if (response.status === 200) accepted += 1;
      harness.advance(MINUTE + 1);
    }
    expect(accepted).toBe(15);
  });
});

describe("cliente del Worker con varias paradas", () => {
  function clientFor(harness: ReturnType<typeof createHarness>) {
    const fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const request = new Request(String(input), init);
      request.headers.set("Origin", ORIGIN);
      request.headers.set("CF-Connecting-IP", "203.0.113.9");
      return harness.send(request);
    }) as typeof globalThis.fetch;
    return createWorkerRoutingProvider({
      baseUrl: "https://rutas.example",
      fetch,
    });
  }

  it("valida un itinerario con legs reales a través del Worker", async () => {
    const harness = createHarness();
    const provider = clientFor(harness);
    expect(provider.maxVias).toBe(4);
    const route = await provider.routeThrough!([
      madrid,
      guadalajara,
      zaragoza,
      barcelona,
    ]);
    expect(route.legs).toHaveLength(3);
    expect(route.geometry.length).toBeGreaterThan(1);
    // La ruta de una parada sigue usando `via` y ahora trae sus legs.
    harness.advance(31_000);
    const single = await provider.route([madrid, zaragoza, barcelona]);
    expect(single.legs).toHaveLength(2);
  });

  it("rechaza en local itinerarios sin paradas o con demasiadas", async () => {
    const provider = clientFor(createHarness());
    for (const waypoints of [
      [madrid, barcelona],
      [madrid, guadalajara, calatayud, zaragoza, lleida, near(), barcelona],
    ]) {
      await expect(provider.routeThrough!(waypoints)).rejects.toBeInstanceOf(
        RoutingError,
      );
    }
  });

  it("no da por validado un itinerario si el Worker no devuelve todos los legs", async () => {
    const fetch = (async () =>
      Response.json({
        provider: "geoapify",
        computedAt: "2026-11-29T12:00:00Z",
        leg: { distanceMeters: 1000, durationSeconds: 60 },
        legs: [{ distanceMeters: 1000, durationSeconds: 60 }],
        geometry: [madrid, barcelona],
      })) as unknown as typeof globalThis.fetch;
    const provider = createWorkerRoutingProvider({
      baseUrl: "https://rutas.example",
      fetch,
    });
    await expect(
      provider.routeThrough!([madrid, zaragoza, barcelona]),
    ).rejects.toMatchObject({ kind: "invalid-response" });
  });
});

function near() {
  return { latitude: 41.2, longitude: 1.5 };
}
