import { describe, expect, it } from "vitest";

import type { RoadRoute } from "@/domain/refuel/road-routing";
import {
  buildCorridorModel,
  cumulativeLengthsKm,
  locateOnPolyline,
  nearRoute,
  preselectAlongCorridor,
  routeTimeProfile,
} from "./corridor";
import { estimateLegsCredits, matrixCredits, routeCredits } from "./credits";
import { seededRandom } from "./test-fixtures";
import { pointAt, roadStation } from "./test-road";

function straightRoute(lengthKm: number): RoadRoute {
  const geometry = Array.from(
    { length: Math.round(lengthKm / 10) + 1 },
    (_, k) => pointAt(k * 10),
  );
  const km = cumulativeLengthsKm(geometry).at(-1)!;
  return {
    provider: "geoapify",
    computedAt: "2026-11-29T10:00:00Z",
    leg: { distanceMeters: km * 1000, durationSeconds: km * 36 },
    geometry,
  };
}

const model = {
  tankCapacity: 40,
  reserve: 5,
  arrivalReserve: 5,
  initialFuel: 20,
  consumptionPer100Km: 7,
};

describe("locateOnPolyline", () => {
  it("devuelve la distancia al trazado y la posición a lo largo de él", () => {
    const route = straightRoute(100);
    const location = locateOnPolyline(pointAt(42, 1.5), route.geometry)!;
    expect(location.offsetKm).toBeCloseTo(1.5, 2);
    expect(location.alongKm).toBeCloseTo(42, 1);
    expect(locateOnPolyline(pointAt(1), [])).toBeNull();
  });
});

describe("buildCorridorModel", () => {
  const route = straightRoute(400);
  const legTo = (along: number, offset: number) => ({
    distanceMeters: (along + offset) * 1000,
    durationSeconds: along * 36 + offset * 60,
  });
  const legFrom = (along: number, offset: number) =>
    legTo(route.leg.distanceMeters / 1000 - along, offset);

  it("ordena por el corredor y estima los tramos entre estaciones", () => {
    const a = roadStation("A", 250, 1.4, 1);
    const b = roadStation("B", 100, 1.5, 2);
    const model = buildCorridorModel(route, [
      {
        station: a,
        price: 1.4,
        toStation: legTo(250, 1),
        fromStation: legFrom(250, 1),
      },
      {
        station: b,
        price: 1.5,
        toStation: legTo(100, 2),
        fromStation: legFrom(100, 2),
      },
    ]);
    expect(model.graph.nodes.map((n) => n.id)).toEqual(["B", "A"]);
    const estimate = model.graph.between[0][1]!;
    expect(estimate.source).toBe("estimate");
    // vuelta de B (2 km) + 150 km de corredor + ida a A (1 km).
    expect(estimate.distanceMeters / 1000).toBeCloseTo(153, 0);
    expect(model.graph.fromOrigin[0]?.source).toBe("provider");
    expect(model.detours[1]?.distanceMeters).toBeCloseTo(2000, -1);
    expect(model.graph.between[1][0]).toBeNull();
  });

  it("no deja que un tramo estimado acorte lo que mide el proveedor", () => {
    // B está en un tramo rápido: el proveedor tarda menos que la velocidad media.
    const a = roadStation("A", 100, 1.5, 1);
    const b = roadStation("B", 300, 1.4, 1);
    const fastB = { distanceMeters: 301_000, durationSeconds: 6000 };
    const model = buildCorridorModel(route, [
      {
        station: a,
        price: 1.5,
        toStation: legTo(100, 1),
        fromStation: legFrom(100, 1),
      },
      {
        station: b,
        price: 1.4,
        toStation: fastB,
        fromStation: legFrom(300, 1),
      },
    ]);
    const ab = model.graph.between[0][1]!;
    const oa = model.graph.fromOrigin[0]!;
    const ob = model.graph.fromOrigin[1]!;
    expect(oa.durationSeconds + ab.durationSeconds).toBeGreaterThanOrEqual(
      ob.durationSeconds,
    );
    expect(oa.distanceMeters + ab.distanceMeters).toBeGreaterThanOrEqual(
      ob.distanceMeters,
    );
  });

  it("marca accesos incoherentes, excluye los inalcanzables y no encadena el mismo emplazamiento", () => {
    const odd = roadStation("Atajo", 200, 1.3, 1);
    const twinA = roadStation("Gemela1", 300, 1.4, 1);
    const twinB = {
      ...roadStation("Gemela2", 300, 1.45, 1),
      location: twinA.location,
    };
    const lost = roadStation("Perdida", 150, 1.2, 1);
    const model = buildCorridorModel(route, [
      // El proveedor dice que se llega en 120 km aunque está a 200 km del origen.
      {
        station: odd,
        price: 1.3,
        toStation: legTo(120, 1),
        fromStation: legFrom(200, 1),
      },
      {
        station: twinA,
        price: 1.4,
        toStation: legTo(300, 1),
        fromStation: legFrom(300, 1),
      },
      {
        station: twinB,
        price: 1.45,
        toStation: legTo(300, 1),
        fromStation: legFrom(300, 1),
      },
      {
        station: lost,
        price: 1.2,
        toStation: null,
        fromStation: legFrom(150, 1),
      },
    ]);
    expect(model.inconsistent).toEqual(["Atajo"]);
    expect(model.unreachable.map((s) => s.id)).toEqual(["Perdida"]);
    const index = (id: string) =>
      model.graph.nodes.findIndex((n) => n.id === id);
    expect(model.graph.between[index("Atajo")][index("Gemela1")]).toBeNull();
    expect(model.graph.between[index("Gemela1")][index("Gemela2")]).toBeNull();
  });
});

describe("preselectAlongCorridor", () => {
  const stations = Array.from({ length: 40 }, (_, i) =>
    roadStation(`S${i}`, 10 + i * 27, 1.4 + (i % 5) / 100, 0.5),
  );

  it("no preselecciona nada si no hace falta repostar", () => {
    expect(
      preselectAlongCorridor(stations, "diesel_a", straightRoute(150), model),
    ).toEqual({ needed: false });
  });

  it("reparte el cupo por tramos de media autonomía y excluye las estaciones sin precio", () => {
    const route = straightRoute(1100);
    const withUnpriced = [
      ...stations,
      roadStation("SinPrecio", 500, null, 0.1),
    ];
    const result = preselectAlongCorridor(
      withUnpriced,
      "diesel_a",
      route,
      model,
    );
    if (!result.needed) throw new Error("debería necesitar repostar");
    expect(result.candidates).toHaveLength(15);
    expect(result.candidates.map((c) => c.station.id)).not.toContain(
      "SinPrecio",
    );
    // Autonomía útil 500 km → tramos de 250 km: cinco tramos para 1100 km.
    expect(result.windows).toHaveLength(5);
    expect(result.windows.reduce((sum, w) => sum + w.quota, 0)).toBe(15);
    for (const window of result.windows)
      expect(window.selected).toBeGreaterThan(0);
    const along = result.candidates.map((c) => c.alongKm);
    expect([...along].sort((a, b) => a - b)).toEqual(along);
  });

  it("incluye gasolineras al alcance de la salida aunque las mejores queden más lejos", () => {
    // Con 14 L útiles se llega a 200 km; lo barato y cercano empieza a los 210.
    const near = [
      roadStation("Alcance1", 60, 1.7, 1.5),
      roadStation("Alcance2", 150, 1.8, 1.5),
    ];
    const far = Array.from({ length: 40 }, (_, k) =>
      roadStation(`Lejos${k}`, 210 + k * 20, 1.3, 0.1),
    );
    const result = preselectAlongCorridor(
      [...near, ...far],
      "diesel_a",
      straightRoute(1100),
      { ...model, initialFuel: model.reserve + 14 },
    );
    if (!result.needed) throw new Error("debería necesitar repostar");
    const ids = result.candidates.map((c) => c.station.id);
    expect(ids).toHaveLength(15);
    expect(ids).toEqual(expect.arrayContaining(["Alcance1", "Alcance2"]));
    expect(result.windows.reduce((sum, w) => sum + w.selected, 0)).toBe(15);
  });

  it("amplía el pasillo solo en tramos sin estaciones cercanas y respeta el máximo", () => {
    const route = straightRoute(700);
    const sparse = [
      roadStation("Cerca1", 100, 1.5, 0.5),
      roadStation("Cerca2", 150, 1.45, 1),
      roadStation("Lejana", 400, 1.3, 4),
      roadStation("MuyLejana", 450, 1.2, 9),
    ];
    const result = preselectAlongCorridor(sparse, "diesel_a", route, model, {
      radiusKm: 2,
      wideRadiusKm: 6,
      maxCandidates: 2,
    });
    if (!result.needed) throw new Error("debería necesitar repostar");
    expect(result.candidates.map((c) => c.station.id)).toEqual([
      "Cerca1",
      "Lejana",
    ]);
    expect(result.windows.map((w) => w.widened)).toEqual([false, true, false]);
  });
});

describe("créditos estimados", () => {
  it("aplica las fórmulas publicadas de ruta y matriz", () => {
    expect(routeCredits(2, 499_999)).toBe(1);
    expect(routeCredits(5, 1_100_000)).toBe(6);
    expect(matrixCredits(1, 15, [100_000, 600_000, null, 1_000_000])).toBe(
      15 + 1 + 2,
    );
    expect(matrixCredits(12, 12, [])).toBe(120);
    // 2 × 2 de base; 100 km: 0 + 2 (1000 km al destino); 600 km: 1 + 1.
    expect(estimateLegsCredits(1_100_000, [100_000, 600_000])).toBe(8);
    expect(estimateLegsCredits(1_100_000, [])).toBe(0);
  });
});

describe("perfil de tiempo del trazado (ADR 0016)", () => {
  // 200 km: los primeros 100 por ciudad (2 h) y los siguientes por autovía (1 h).
  const route = (): RoadRoute => {
    const base = straightRoute(200);
    const middle = base.geometry.length >> 1;
    return {
      ...base,
      leg: { ...base.leg, durationSeconds: 3 * 3600 },
      timeline: [
        { index: 0, seconds: 0 },
        { index: middle, seconds: 2 * 3600 },
        { index: base.geometry.length - 1, seconds: 3 * 3600 },
      ],
    };
  };

  it("interpola con el perfil del proveedor y acota fuera del recorrido", () => {
    const at = routeTimeProfile(route());
    expect(at(0)).toBe(0);
    expect(at(0.25)).toBeCloseTo(3600, 0);
    expect(at(0.5)).toBeCloseTo(7200, 0);
    expect(at(0.75)).toBeCloseTo(9000, 0);
    expect(at(1)).toBeCloseTo(10_800, 0);
    expect(at(-1)).toBe(0);
    expect(at(2)).toBeCloseTo(10_800, 0);
    expect(at(Number.NaN)).toBe(0);
  });

  it("escala el perfil a la duración de la ruta", () => {
    const scaled = {
      ...route(),
      leg: { distanceMeters: 1, durationSeconds: 5400 },
    };
    expect(routeTimeProfile(scaled)(0.5)).toBeCloseTo(3600, 0);
  });

  it("supone velocidad uniforme sin perfil o con uno incoherente", () => {
    const { timeline, ...uniform } = route();
    expect(routeTimeProfile(uniform)(0.25)).toBeCloseTo(2700, 0);
    const broken = { ...route(), timeline: [...timeline!].reverse() };
    expect(routeTimeProfile(broken)(0.25)).toBeCloseTo(2700, 0);
    const still = {
      ...route(),
      timeline: timeline!.map((point) => ({ ...point, seconds: 0 })),
    };
    expect(routeTimeProfile(still)(0.25)).toBeCloseTo(2700, 0);
    expect(
      routeTimeProfile({ ...uniform, geometry: [pointAt(0)] })(0.5),
    ).toBeCloseTo(5400, 0);
  });

  it("reparte los tramos estimados según el tipo de vía", () => {
    const withProfile = route();
    const uniform: RoadRoute = { ...withProfile, timeline: undefined };
    // A en ciudad (km 50) y B en autovía (km 150), ambas en el trazado.
    const a = roadStation("A", 50, 1.5, 0.2);
    const b = roadStation("B", 150, 1.4, 0.2);
    const access = (along: number, seconds: number) => ({
      distanceMeters: along * 1000 + 200,
      durationSeconds: seconds,
    });
    const candidates = [
      {
        station: a,
        price: 1.5,
        toStation: access(50, 3600 + 30),
        fromStation: access(150, 7200 + 30),
      },
      {
        station: b,
        price: 1.4,
        toStation: access(150, 9000 + 30),
        fromStation: access(50, 1800 + 30),
      },
    ];
    const between = (r: RoadRoute) =>
      buildCorridorModel(r, candidates).graph.between[0][1]!.durationSeconds;
    // Con el perfil: 30 s de vuelta + 1,5 h de corredor + 30 s de ida. Con
    // velocidad uniforme el reparto falla y sobrestima la ida a B en 15 min.
    expect(between(withProfile)).toBeCloseTo(5460, 0);
    expect(between(uniform)).toBeCloseTo(6330, 0);
  });
});

describe("nearRoute", () => {
  it("nunca descarta un punto dentro del radio", () => {
    const random = seededRandom(7);
    const geometry = [{ latitude: 43.3, longitude: -5.8 }];
    for (let i = 1; i < 500; i += 1)
      geometry.push({
        latitude: geometry[i - 1].latitude - random() * 0.02,
        longitude: geometry[i - 1].longitude + (random() - 0.5) * 0.06,
      });
    const near = nearRoute(geometry, 6);
    let dropped = 0;
    for (let i = 0; i < 3000; i += 1) {
      const point = {
        latitude: 36 + random() * 8,
        longitude: -9 + random() * 8,
      };
      if (near(point)) continue;
      dropped += 1;
      expect(locateOnPolyline(point, geometry)!.offsetKm).toBeGreaterThan(6);
    }
    expect(dropped).toBeGreaterThan(1000);
  });
});
