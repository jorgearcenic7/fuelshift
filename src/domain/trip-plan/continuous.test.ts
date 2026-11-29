import { describe, expect, it } from "vitest";

import type { PlanningEdge, PlanningGraph } from "./graph";
import { describeItinerary } from "./itinerary";
import {
  fuelForDistance,
  optimizeRefuelling,
  type FuelModel,
} from "./optimizer";
import { allocateOnPath } from "./path";
import { buildCorridorModel } from "./corridor";
import { pointAt, roadStation } from "./test-road";
import {
  fuelModel,
  lineGraph,
  seededRandom,
  type LineStation,
} from "./test-fixtures";
import { testStation } from "@/domain/refuel/test-stations";

/**
 * Oráculo continuo, independiente del lema y del voraz: para cada secuencia
 * ordenada de paradas resuelve el programa lineal de compras (mínimo coste con
 * reserva, capacidad y reserva de llegada) enumerando sus vértices. Un
 * programa lineal acotado alcanza el óptimo en un vértice, así que el
 * resultado es exacto salvo redondeo de coma flotante, también con datos
 * decimales. El oráculo de litros enteros de `optimizer.test.ts` solo cubre
 * datos enteros (matriz de intervalos totalmente unimodular).
 */
const TOLERANCE = 1e-9;

type Constraint = { a: number[]; b: number }; // a · x ≤ b

function solveLinear(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = m[r][col] / m[col][col];
      for (let c = col; c <= n; c += 1) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const pick = (start: number, acc: number[]) => {
    if (acc.length === k) return void out.push([...acc]);
    for (let i = start; i < n; i += 1) pick(i + 1, [...acc, i]);
  };
  pick(0, []);
  return out;
}

/** Mínimo coste de compras para una secuencia fija, o null si es inviable. */
function lpCost(
  legFuel: number[],
  prices: number[],
  model: FuelModel,
): number | null {
  const k = prices.length;
  const usable = model.tankCapacity - model.reserve;
  const start = model.initialFuel - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  if (start < -TOLERANCE) return null;
  const constraints: Constraint[] = [];
  let consumed = 0;
  for (let i = 0; i <= k; i += 1) {
    consumed += legFuel[i];
    // Llegada al punto i + 1 (parada o destino): start − consumo + compras previas ≥ 0 o ≥ target.
    const a = Array.from({ length: k }, (_, j) =>
      j <= i - 1 || (i === k && j < k) ? -1 : 0,
    );
    const floor = i === k ? target : 0;
    constraints.push({ a, b: start - consumed - floor });
    if (i < k) {
      // Salida de la parada i: llegada + compra ≤ útil.
      const up = Array.from({ length: k }, (_, j) => (j <= i ? 1 : 0));
      constraints.push({ a: up, b: usable - start + consumed });
    }
  }
  for (let j = 0; j < k; j += 1) {
    constraints.push({
      a: Array.from({ length: k }, (_, c) => (c === j ? -1 : 0)),
      b: 0,
    });
  }
  const feasible = (x: number[]) =>
    constraints.every(
      ({ a, b }) => a.reduce((s, v, j) => s + v * x[j], 0) <= b + TOLERANCE,
    );
  if (k === 0) return feasible([]) ? 0 : null;
  let best: number | null = null;
  for (const subset of combinations(constraints.length, k)) {
    const x = solveLinear(
      subset.map((i) => constraints[i].a),
      subset.map((i) => constraints[i].b),
    );
    if (!x || !feasible(x)) continue;
    const cost = x.reduce((s, v, j) => s + v * prices[j], 0);
    if (best === null || cost < best) best = cost;
  }
  return best;
}

function lpFront(graph: PlanningGraph, model: FuelModel): [number, number][] {
  const n = graph.nodes.length;
  const maxStops = model.maxStops ?? 6;
  const points: [number, number][] = [];
  for (let mask = 0; mask < 1 << n; mask += 1) {
    const nodes = [...Array(n).keys()].filter((i) => mask & (1 << i));
    if (nodes.length > maxStops) continue;
    const edges: (PlanningEdge | null)[] =
      nodes.length === 0
        ? [graph.direct]
        : [
            graph.fromOrigin[nodes[0]],
            ...nodes.slice(1).map((v, k) => graph.between[nodes[k]][v]),
            graph.toDestination[nodes[nodes.length - 1]],
          ];
    if (edges.some((e) => !e)) continue;
    const cost = lpCost(
      edges.map((e) =>
        fuelForDistance(e!.distanceMeters, model.consumptionPer100Km),
      ),
      nodes.map((i) => graph.nodes[i].price),
      model,
    );
    if (cost === null) continue;
    const time =
      edges.reduce((s, e) => s + e!.durationSeconds, 0) +
      nodes.length * model.refuelSeconds;
    points.push([cost, time]);
  }
  const eps = 1e-7;
  const front = points.filter(
    ([c, t]) =>
      !points.some(
        ([c2, t2]) =>
          c2 <= c + eps && t2 <= t + eps && (c2 < c - eps || t2 < t - eps),
      ),
  );
  const unique: [number, number][] = [];
  for (const point of front.sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const last = unique.at(-1);
    if (
      !last ||
      Math.abs(last[0] - point[0]) > eps ||
      Math.abs(last[1] - point[1]) > eps
    ) {
      unique.push(point);
    }
  }
  return unique;
}

function decimalScenario(seed: number) {
  const random = seededRandom(seed);
  const between = (min: number, max: number, decimals: number) =>
    Math.round((min + random() * (max - min)) * 10 ** decimals) /
    10 ** decimals;
  const length = between(250, 950, 1);
  const count = 1 + Math.floor(random() * 5);
  // Precios muy próximos: a veces idénticos, a veces separados por medio céntimo.
  const base = between(1.38, 1.62, 3);
  const stations: LineStation[] = Array.from({ length: count }, (_, i) => ({
    id: `D${i}`,
    x: between(5, length - 5, 1),
    out: between(0, 6, 2),
    back: between(0, 6, 2),
    price:
      random() < 0.3
        ? base
        : Math.round((base + between(-0.04, 0.04, 4)) * 10_000) / 10_000,
  }));
  const tankCapacity = between(32, 62, 2);
  const reserve = between(1.5, 7.5, 2);
  const model = fuelModel({
    tankCapacity,
    reserve,
    arrivalReserve: reserve + between(0, 8, 2),
    consumptionPer100Km: between(4.8, 9.6, 2),
    initialFuel: between(reserve, tankCapacity, 2),
    refuelSeconds: [0, 180.5, 300][Math.floor(random() * 3)],
    maxStops: [null, 1, 2, 3][Math.floor(random() * 4)],
  });
  return { graph: lineGraph(length, stations), model };
}

describe("frente al oráculo continuo de programación lineal", () => {
  it("coincide con capacidades, reservas, consumos y precios decimales en 300 escenarios", () => {
    let feasible = 0;
    let multi = 0;
    let fractional = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const { graph, model } = decimalScenario(seed);
      const expected = lpFront(graph, model);
      const result = optimizeRefuelling(graph, model);
      if (expected.length === 0) {
        expect(result.status, `semilla ${seed}`).toBe("infeasible");
        continue;
      }
      feasible += 1;
      expect(result.status, `semilla ${seed}`).toBe("ok");
      if (result.status !== "ok") continue;
      const actual = result.front.map((p) => [p.cost, p.durationSeconds]);
      expect(actual.length, `semilla ${seed}`).toBe(expected.length);
      actual.forEach(([cost, time], i) => {
        expect(Math.abs(cost - expected[i][0]), `semilla ${seed}`).toBeLessThan(
          1e-6,
        );
        expect(Math.abs(time - expected[i][1]), `semilla ${seed}`).toBeLessThan(
          1e-6,
        );
      });
      for (const plan of result.front) {
        if (plan.stops.length > 1) multi += 1;
        if (
          plan.stops.some(
            (s) => !Number.isInteger(Math.round(s.purchase * 1e6) / 1e6),
          )
        )
          fractional += 1;
      }
    }
    expect(feasible).toBeGreaterThan(120);
    expect(multi).toBeGreaterThan(20);
    expect(fractional).toBeGreaterThan(50);
  });

  it("respeta los límites de autonomía al micrólitro", () => {
    // Útil inicial: 40 − 5 = 35 L = 500 km a 7 L/100 km. A está justo al límite.
    for (const [x, reachable] of [
      [499.99, true],
      [500, true],
      [500.01, false],
    ] as const) {
      const graph = lineGraph(900, [
        { id: "A", x, out: 0, back: 0, price: 1.5 },
      ]);
      const model = fuelModel({
        consumptionPer100Km: 7,
        initialFuel: 40,
        tankCapacity: 55,
      });
      const result = optimizeRefuelling(graph, model);
      expect(result.status === "ok", `x = ${x}`).toBe(reachable);
      expect(lpFront(graph, model).length > 0).toBe(reachable);
    }
  });

  it("distingue diferencias mínimas de coste y tiempo sin perder alternativas", () => {
    // Dos estaciones casi iguales: B es 0,0001 €/L más barata y 1 s más lenta.
    const graph: PlanningGraph = {
      ...lineGraph(600, [
        { id: "A", x: 300, out: 0, back: 0, price: 1.5 },
        { id: "B", x: 300, out: 0, back: 0, price: 1.4999 },
      ]),
    };
    const slower = {
      ...graph.fromOrigin[1]!,
      durationSeconds: graph.fromOrigin[1]!.durationSeconds + 1,
    };
    const tweaked = { ...graph, fromOrigin: [graph.fromOrigin[0], slower] };
    const model = fuelModel({ initialFuel: 40 });
    const result = optimizeRefuelling(tweaked, model);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(
      result.front.map((p) =>
        p.stops.map((s) => tweaked.nodes[s.node].id).join(),
      ),
    ).toEqual(["A", "B"]);
    expect(result.front[0].cost - result.front[1].cost).toBeCloseTo(
      0.0001 * 25,
      9,
    );
    expect(lpFront(tweaked, model)).toHaveLength(2);
  });
});

describe("tramos estimados inconsistentes", () => {
  it("lo que devuelve el optimizador sigue siendo viable aunque los tramos no cumplan la desigualdad triangular", () => {
    const random = seededRandom(404);
    for (let round = 0; round < 200; round += 1) {
      const { graph, model } = decimalScenario(1000 + round);
      // Se acortan tramos entre estaciones al azar: pasar por i parece un atajo.
      const between = graph.between.map((row) =>
        row.map((edge) =>
          edge && random() < 0.5
            ? {
                ...edge,
                distanceMeters: edge.distanceMeters * 0.3,
                durationSeconds: edge.durationSeconds * 0.3,
              }
            : edge,
        ),
      );
      const broken = { ...graph, between };
      const result = optimizeRefuelling(broken, model);
      if (result.status !== "ok") {
        expect(result.reasons.length).toBe(1);
        continue;
      }
      const context = {
        graph: broken,
        stations: broken.nodes.map((n) => testStation(n.id, 40, -3)),
        detours: broken.nodes.map(() => null),
        model,
      };
      for (const plan of result.front) {
        expect(describeItinerary(plan, context).validation).toBe("estimated");
        const legs = describeItinerary(plan, context).legs.map((l) => l.fuel);
        expect(
          allocateOnPath(
            legs,
            plan.stops.map((s) => broken.nodes[s.node].price),
            model,
          ).feasible,
        ).toBe(true);
      }
    }
  });

  it("el modelo de corredor restituye la desigualdad triangular con matrices incoherentes", () => {
    const random = seededRandom(77);
    const geometry = Array.from({ length: 61 }, (_, k) => pointAt(k * 10));
    const route = {
      provider: "geoapify" as const,
      computedAt: "2026-11-29T10:00:00Z",
      leg: { distanceMeters: 600_000, durationSeconds: 21_600 },
      geometry,
    };
    for (let round = 0; round < 100; round += 1) {
      const candidates = Array.from({ length: 6 }, (_, i) => {
        const along = 20 + random() * 560;
        const noise = () => 0.6 + random() * 0.8; // velocidades y rodeos muy dispares
        return {
          station: roadStation(`C${i}`, along, 1.5, random() * 2),
          price: 1.5,
          toStation: {
            distanceMeters: along * 1000 * noise(),
            durationSeconds: along * 36 * noise(),
          },
          fromStation: {
            distanceMeters: (600 - along) * 1000 * noise(),
            durationSeconds: (600 - along) * 36 * noise(),
          },
        };
      });
      const { graph } = buildCorridorModel(route, candidates);
      const n = graph.nodes.length;
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          const e = graph.between[i][j];
          if (!e) continue;
          const oi = graph.fromOrigin[i]!;
          const oj = graph.fromOrigin[j]!;
          const id = graph.toDestination[i]!;
          const jd = graph.toDestination[j]!;
          expect(oi.distanceMeters + e.distanceMeters).toBeGreaterThanOrEqual(
            oj.distanceMeters - 1e-6,
          );
          expect(oi.durationSeconds + e.durationSeconds).toBeGreaterThanOrEqual(
            oj.durationSeconds - 1e-6,
          );
          expect(e.distanceMeters + jd.distanceMeters).toBeGreaterThanOrEqual(
            id.distanceMeters - 1e-6,
          );
          expect(e.durationSeconds + jd.durationSeconds).toBeGreaterThanOrEqual(
            id.durationSeconds - 1e-6,
          );
        }
      }
    }
  });
});
