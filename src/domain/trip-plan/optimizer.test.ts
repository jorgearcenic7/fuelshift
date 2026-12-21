import { describe, expect, it } from "vitest";

import {
  findGraphIssues,
  withConfirmedLegs,
  type PlanningGraph,
} from "./graph";
import { testStation } from "@/domain/refuel/test-stations";

import { describeItinerary } from "./itinerary";
import {
  fuelForDistance,
  optimizeRefuelling,
  stopSeconds,
  type FuelModel,
} from "./optimizer";
import { allocateOnPath } from "./path";
import {
  fuelModel,
  lineGraph,
  seededRandom,
  type LineStation,
} from "./test-fixtures";

const station = (
  id: string,
  x: number,
  price: number,
  out = 0,
  back = 0,
): LineStation => ({
  id,
  x,
  out,
  back,
  price,
});

const ok = (graph: PlanningGraph, model: FuelModel) => {
  const result = optimizeRefuelling(graph, model);
  if (result.status !== "ok")
    throw new Error(`Inviable: ${result.reasons.join(", ")}`);
  return result;
};

const ids = (graph: PlanningGraph, stops: { node: number }[]) =>
  stops.map((stop) => graph.nodes[stop.node].id);

describe("optimizeRefuelling: casos dirigidos", () => {
  it("no para si el combustible inicial basta con la reserva de llegada", () => {
    const graph = lineGraph(300, [station("A", 100, 1.2)]);
    const result = ok(graph, fuelModel({ initialFuel: 40 }));
    expect(result.front).toHaveLength(1);
    expect(result.front[0]).toMatchObject({
      stops: [],
      cost: 0,
      arrivalFuel: 10,
    });
    expect(result.exhaustive).toBe(true);
  });

  it("con el depósito lleno y un viaje corto no compra nada aunque haya estaciones baratas", () => {
    const graph = lineGraph(200, [
      station("A", 50, 0.9),
      station("B", 150, 0.8),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 50 }));
    expect(result.front.map((plan) => plan.stops.length)).toEqual([0]);
  });

  it("planifica una parada y, si compensa, una segunda más barata", () => {
    // Útil: 45 L = 450 km; inicial útil 35 L = 350 km. B (400 km) no es alcanzable al salir.
    const graph = lineGraph(600, [
      station("A", 200, 1.5),
      station("B", 400, 1.4),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 40 }));
    expect(result.front.map((plan) => ids(graph, plan.stops))).toEqual([
      ["A"],
      ["A", "B"],
    ]);
    const [single, double] = result.front;
    expect(single.cost).toBeCloseTo(25 * 1.5, 9);
    // En A compra lo justo para llegar a B (más barata) con el depósito útil vacío.
    expect(double.stops.map((stop) => stop.purchase)).toEqual([5, 20]);
    expect(double.cost).toBeCloseTo(5 * 1.5 + 20 * 1.4, 9);
    expect(double.stops[1].arrivalFuel).toBe(5);
    expect(double.durationSeconds - single.durationSeconds).toBe(300);
    for (const plan of result.front) expect(plan.arrivalFuel).toBeCloseTo(5, 9);
  });

  it("llena el depósito cuando la parada siguiente es más cara", () => {
    // A barata, B cara: en A se llena y en B se compra solo lo que falta.
    const graph = lineGraph(900, [
      station("A", 300, 1.3),
      station("B", 600, 1.6),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 40 }));
    const plan = result.front.find((p) => p.stops.length === 2)!;
    expect(plan.stops[0]).toMatchObject({
      arrivalFuel: 10,
      purchase: 40,
      departureFuel: 50,
    });
    expect(plan.stops[1]).toMatchObject({ arrivalFuel: 20, purchase: 15 });
    expect(plan.arrivalFuel).toBeCloseTo(5, 9);
  });

  it("descarta estaciones inalcanzables y respeta la capacidad", () => {
    // A queda fuera del alcance inicial (útil 15 L = 150 km); solo sirve B.
    const graph = lineGraph(400, [
      station("B", 100, 1.6),
      station("A", 200, 1.0),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 20 }));
    for (const plan of result.front) {
      expect(ids(graph, plan.stops)[0]).toBe("B");
      for (const stop of plan.stops)
        expect(stop.departureFuel).toBeLessThanOrEqual(50 + 1e-9);
    }
  });

  it("respeta la reserva al llegar a cada parada y la de llegada a destino", () => {
    const graph = lineGraph(700, [
      station("A", 250, 1.4),
      station("B", 450, 1.45),
    ]);
    const model = fuelModel({
      initialFuel: 35,
      reserve: 8,
      arrivalReserve: 15,
    });
    for (const plan of ok(graph, model).front) {
      for (const stop of plan.stops)
        expect(stop.arrivalFuel).toBeGreaterThanOrEqual(8 - 1e-9);
      expect(plan.arrivalFuel).toBeCloseTo(15, 9);
    }
  });

  it("con precios idénticos prefiere menos paradas y compra lo justo", () => {
    const graph = lineGraph(600, [
      station("A", 200, 1.5),
      station("B", 400, 1.5),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 40 }));
    expect(result.front).toHaveLength(1);
    expect(ids(graph, result.front[0].stops)).toEqual(["A"]);
  });

  it("una estación barata con un desvío excesivo solo gana si compensa el combustible del desvío", () => {
    const graph = lineGraph(600, [
      station("Cerca", 250, 1.5),
      station("Lejos", 250, 1.4, 40, 40),
    ]);
    const result = ok(graph, fuelModel({ initialFuel: 40 }));
    const near = result.front.find(
      (p) => ids(graph, p.stops).join() === "Cerca",
    );
    const far = result.front.find(
      (p) => ids(graph, p.stops).join() === "Lejos",
    );
    // Cerca: 25 L × 1,5 = 37,5 €. Lejos: (25 + 8) L × 1,4 = 46,2 €: dominada.
    expect(near?.cost).toBeCloseTo(37.5, 9);
    expect(far).toBeUndefined();
  });

  it("limita el número de paradas y explica la inviabilidad", () => {
    const graph = lineGraph(1000, [
      station("A", 300, 1.5),
      station("B", 600, 1.5),
      station("C", 800, 1.5),
    ]);
    const model = fuelModel({ initialFuel: 40 });
    expect(ok(graph, model).front[0].stops).toHaveLength(2);
    const limited = optimizeRefuelling(graph, { ...model, maxStops: 1 });
    expect(limited).toMatchObject({
      status: "infeasible",
      reasons: ["max-stops-exceeded"],
    });
  });

  it("devuelve motivos de inviabilidad tipados", () => {
    const model = fuelModel({ initialFuel: 20 });
    expect(optimizeRefuelling(lineGraph(400, []), model)).toMatchObject({
      reasons: ["no-candidates"],
    });
    expect(
      optimizeRefuelling(lineGraph(400, [station("A", 200, 1)]), model),
    ).toMatchObject({
      reasons: ["first-stop-unreachable"],
    });
    expect(
      optimizeRefuelling(
        lineGraph(1200, [station("A", 100, 1), station("B", 700, 1)]),
        model,
      ),
    ).toMatchObject({ reasons: ["gap-exceeds-range"] });
    expect(
      optimizeRefuelling(
        lineGraph(500, [station("A", 100, 1)]),
        fuelModel({ initialFuel: 20, arrivalReserve: 20 }),
      ),
    ).toMatchObject({ reasons: ["arrival-reserve-unreachable"] });
    expect(
      optimizeRefuelling(lineGraph(400, []), fuelModel({ initialFuel: 3 })),
    ).toMatchObject({
      reasons: ["initial-fuel-below-reserve"],
    });
    const noRoute: PlanningGraph = { ...lineGraph(400, []), direct: null };
    expect(optimizeRefuelling(noRoute, model)).toMatchObject({
      reasons: ["no-route"],
    });
  });

  it("es determinista y marca la búsqueda como no exhaustiva al recortar etiquetas", () => {
    const random = seededRandom(7);
    const stations = Array.from({ length: 25 }, (_, i) =>
      station(
        `S${i}`,
        20 + i * 40,
        1.3 + Math.round(random() * 40) / 100,
        Math.round(random() * 3),
        0,
      ),
    );
    const graph = lineGraph(1050, stations);
    const model = fuelModel({ initialFuel: 30, refuelSeconds: 240 });
    const first = optimizeRefuelling(graph, model);
    expect(JSON.stringify(optimizeRefuelling(graph, model))).toBe(
      JSON.stringify(first),
    );
    const capped = optimizeRefuelling(graph, model, { maxLabelsPerState: 1 });
    expect(capped).toMatchObject({ status: "ok", exhaustive: false });
    if (capped.status === "ok")
      expect(capped.stats.truncatedLabels).toBeGreaterThan(0);
  });

  it("rechaza grafos inconsistentes antes de optimizar", () => {
    const graph = lineGraph(400, [station("A", 100, 1), station("A", 200, 0)]);
    expect(findGraphIssues(graph).sort()).toEqual([
      "duplicate-node",
      "invalid-price",
    ]);
    const broken: PlanningGraph = {
      ...graph,
      fromOrigin: [
        { distanceMeters: -5, durationSeconds: 1, source: "provider" },
        null,
      ],
    };
    expect(findGraphIssues(broken)).toContain("invalid-edge");
    expect(findGraphIssues({ ...graph, toDestination: [] })).toEqual([
      "shape-mismatch",
    ]);
  });

  it("sustituye tramos estimados por los confirmados", () => {
    const graph = lineGraph(600, [
      station("A", 200, 1.5),
      station("B", 400, 1.4),
    ]);
    const legs = [
      { distanceMeters: 210_000, durationSeconds: 7600 },
      { distanceMeters: 205_000, durationSeconds: 7400 },
      { distanceMeters: 190_000, durationSeconds: 6900 },
    ];
    const confirmed = withConfirmedLegs(graph, [0, 1], legs);
    expect(confirmed.fromOrigin[0]).toMatchObject({ distanceMeters: 210_000 });
    expect(confirmed.between[0][1]).toMatchObject({ distanceMeters: 205_000 });
    expect(confirmed.toDestination[1]).toMatchObject({
      distanceMeters: 190_000,
    });
    expect(withConfirmedLegs(graph, [], [legs[0]]).direct).toMatchObject({
      distanceMeters: 210_000,
    });
    expect(() => withConfirmedLegs(graph, [0], legs)).toThrow(RangeError);
  });
});

/**
 * Oráculo independiente: enumera todas las secuencias ordenadas y, para cada
 * una, busca las compras por programación dinámica sobre litros enteros (sin el
 * lema del optimizador). Con datos enteros es exacto: la matriz de restricciones
 * de una ruta fija es de intervalos (totalmente unimodular), así que el óptimo
 * continuo tiene compras enteras. Cada parada debe comprar al menos 1 L.
 */
function oracleCost(
  legFuel: number[],
  prices: number[],
  model: FuelModel,
): number | null {
  let states = new Map<number, number>();
  const first = model.initialFuel - legFuel[0];
  if (model.initialFuel < model.reserve || first < model.reserve) return null;
  states.set(first, 0);
  for (let stop = 0; stop < legFuel.length - 1; stop += 1) {
    const next = new Map<number, number>();
    for (const [fuel, cost] of states) {
      for (let buy = 1; fuel + buy <= model.tankCapacity; buy += 1) {
        const after = fuel + buy - legFuel[stop + 1];
        if (after < model.reserve) continue;
        const total = cost + buy * prices[stop];
        if (total < (next.get(after) ?? Infinity)) next.set(after, total);
      }
    }
    states = next;
  }
  let best: number | null = null;
  for (const [fuel, cost] of states) {
    if (fuel >= model.arrivalReserve && (best === null || cost < best))
      best = cost;
  }
  return best;
}
function oracleFront(
  graph: PlanningGraph,
  model: FuelModel,
): [number, number][] {
  const n = graph.nodes.length;
  const maxStops = model.maxStops ?? 6;
  const fuel = (meters: number) =>
    fuelForDistance(meters, model.consumptionPer100Km);
  const points: [number, number][] = [];
  for (let mask = 0; mask < 1 << n; mask += 1) {
    const nodes = [...Array(n).keys()].filter((i) => mask & (1 << i));
    if (nodes.length > maxStops) continue;
    const edges =
      nodes.length === 0
        ? [graph.direct!]
        : [
            graph.fromOrigin[nodes[0]]!,
            ...nodes.slice(1).map((v, k) => graph.between[nodes[k]][v]!),
            graph.toDestination[nodes[nodes.length - 1]]!,
          ];
    const prices = nodes.map((i) => graph.nodes[i].price);
    const cost = oracleCost(
      edges.map((e) => Math.round(fuel(e.distanceMeters))),
      prices,
      model,
    );
    if (cost === null) continue;
    const time =
      edges.reduce((sum, e) => sum + e.durationSeconds, 0) +
      nodes.length * model.refuelSeconds;
    points.push([cost, time]);
  }
  const front = points.filter(
    ([c, t]) =>
      !points.some(
        ([c2, t2]) => c2 <= c + 1e-9 && t2 <= t && (c2 < c - 1e-9 || t2 < t),
      ),
  );
  const unique = new Map(
    front.map(([c, t]) => [`${c.toFixed(6)}|${t}`, [c, t] as [number, number]]),
  );
  return [...unique.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function randomScenario(seed: number) {
  const random = seededRandom(seed);
  const int = (min: number, max: number) =>
    min + Math.floor(random() * (max - min + 1));
  const length = int(20, 90) * 10;
  const count = int(0, 7);
  const stations = Array.from({ length: count }, (_, i) =>
    station(
      `E${i}`,
      int(1, length / 10 - 1) * 10,
      int(120, 180) / 100,
      int(0, 2) * 10,
      int(0, 2) * 10,
    ),
  );
  const tankCapacity = int(25, 60);
  const reserve = int(0, 6);
  const model = fuelModel({
    tankCapacity,
    reserve,
    arrivalReserve: reserve + int(0, 6),
    initialFuel: int(Math.max(0, reserve - 1), tankCapacity),
    refuelSeconds: [0, 180, 300][int(0, 2)],
    maxStops: [null, 1, 2, 3][int(0, 3)],
  });
  return { graph: lineGraph(length, stations), model };
}

describe("optimizeRefuelling frente al oráculo de fuerza bruta", () => {
  it("coincide en la frontera de Pareto en 400 escenarios aleatorios con semilla", () => {
    let feasible = 0;
    let multiStop = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const { graph, model } = randomScenario(seed);
      const expected = oracleFront(graph, model);
      const result = optimizeRefuelling(graph, model);
      if (expected.length === 0) {
        expect(result.status, `semilla ${seed}`).toBe("infeasible");
        continue;
      }
      feasible += 1;
      expect(result.status, `semilla ${seed}`).toBe("ok");
      if (result.status !== "ok") continue;
      expect(result.exhaustive).toBe(true);
      const actual = result.front.map((plan) => [
        plan.cost,
        plan.durationSeconds,
      ]);
      expect(actual.length, `semilla ${seed}`).toBe(expected.length);
      actual.forEach(([cost, time], i) => {
        expect(cost, `semilla ${seed}`).toBeCloseTo(expected[i][0], 6);
        expect(time, `semilla ${seed}`).toBeCloseTo(expected[i][1], 6);
      });
      if (result.front.some((plan) => plan.stops.length > 1)) multiStop += 1;
    }
    // Comprobación de que la batería cubre casos variados, no solo inviables.
    expect(feasible).toBeGreaterThan(150);
    expect(multiStop).toBeGreaterThan(30);
  });

  it("el reparto voraz por tramo coincide con el oráculo para secuencias fijas", () => {
    const random = seededRandom(99);
    for (let round = 0; round < 300; round += 1) {
      const stops = 1 + Math.floor(random() * 4);
      const legFuel = Array.from(
        { length: stops + 1 },
        () => 5 + Math.floor(random() * 30),
      );
      const prices = Array.from(
        { length: stops },
        () => 1.2 + Math.floor(random() * 50) / 100,
      );
      const model = fuelModel({
        tankCapacity: 40,
        reserve: 3,
        arrivalReserve: 3 + Math.floor(random() * 5),
        initialFuel: 10 + Math.floor(random() * 31),
      });
      const greedy = allocateOnPath(legFuel, prices, model);
      // El oráculo exige ≥ 1 L por parada; el voraz admite paradas sin compra.
      // Se comparan solo los casos en que el voraz compra en todas.
      const expected = oracleCost(legFuel, prices, model);
      if (!greedy.feasible) {
        expect(expected).toBeNull();
        continue;
      }
      if (greedy.unnecessaryStops.length > 0) continue;
      expect(greedy.cost).toBeCloseTo(expected!, 9);
    }
  });
});

describe("rendimiento", () => {
  it("resuelve 30 candidatas y 6 paradas en un tiempo acotado", () => {
    const random = seededRandom(2026);
    const stations = Array.from({ length: 30 }, (_, i) =>
      station(
        `R${i}`,
        30 + i * 40,
        1.35 + Math.round(random() * 30) / 100,
        Math.round(random() * 4),
        Math.round(random() * 4),
      ),
    );
    const graph = lineGraph(1250, stations);
    const model = fuelModel({ tankCapacity: 45, initialFuel: 25, maxStops: 6 });
    const started = performance.now();
    const result = optimizeRefuelling(graph, model);
    const elapsed = performance.now() - started;
    expect(result.status).toBe("ok");
    // Margen amplio para CI; en local tarda unos milisegundos.
    expect(elapsed).toBeLessThan(500);
  });
});

describe("tiempo de repostaje según lo comprado (ADR 0016)", () => {
  const graph = lineGraph(600, [
    station("A", 200, 1.5),
    station("B", 400, 1.4),
  ]);
  const variable = fuelModel({
    initialFuel: 30,
    refuelSeconds: 240,
    refuelUnitsPerMinute: 30,
  });

  it("suma la parte fija y el llenado de cada parada", () => {
    expect(stopSeconds(variable, 30)).toBe(240 + 60);
    expect(stopSeconds(fuelModel({ refuelSeconds: 300 }), 30)).toBe(300);
    expect(
      stopSeconds(
        fuelModel({ refuelSeconds: 300, refuelUnitsPerMinute: null }),
        30,
      ),
    ).toBe(300);
  });

  it("el tiempo de una secuencia no depende del reparto de los litros", () => {
    const result = ok(graph, variable);
    const context = {
      graph,
      stations: graph.nodes.map((n) => testStation(n.id, 40, -3)),
      detours: graph.nodes.map(() => null),
      model: variable,
    };
    for (const plan of result.front) {
      const itinerary = describeItinerary(plan, context);
      const pumping = (itinerary.purchased / 30) * 60;
      expect(itinerary.refuelSeconds).toBeCloseTo(
        itinerary.stops.length * 240 + pumping,
        6,
      );
      expect(itinerary.totalSeconds).toBeCloseTo(plan.durationSeconds, 6);
      for (const stop of itinerary.stops) {
        expect(stop.refuelSeconds).toBeCloseTo(
          240 + (stop.purchase / 30) * 60,
          6,
        );
      }
    }
  });

  it("una parada que compra poco tarda menos que una que llena", () => {
    const result = ok(graph, variable);
    const stops = result.front.flatMap((plan) => plan.stops);
    const small = Math.min(...stops.map((s) => s.purchase));
    const large = Math.max(...stops.map((s) => s.purchase));
    expect(stopSeconds(variable, small)).toBeLessThanOrEqual(
      stopSeconds(variable, large),
    );
  });
});
