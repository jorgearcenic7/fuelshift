import { describe, expect, it } from "vitest";

import type { PlanningGraph } from "./graph";
import {
  optimizeRefuelling,
  type FuelModel,
  type PlanCandidate,
} from "./optimizer";
import {
  allocateStops,
  minStopPurchase,
  planRefuelling,
} from "./refuel-policy";
import { fuelModel, lineGraph, seededRandom } from "./test-fixtures";

const front = (graph: PlanningGraph, model: FuelModel): PlanCandidate[] => {
  const result = planRefuelling(graph, model, { engineMaxStops: 4 });
  if (result.status !== "ok") throw new Error(result.reasons.join(", "));
  return result.front;
};

/** Oráculo: con datos enteros el óptimo es entero; se prueban todas las compras. */
function bruteForce(
  legs: number[],
  prices: number[],
  model: FuelModel,
): number | null {
  const usable = model.tankCapacity - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  let best: number | null = null;
  const visit = (i: number, fuel: number, cost: number) => {
    if (fuel < 0) return;
    if (i === prices.length) {
      if (fuel >= target && (best === null || cost < best)) best = cost;
      return;
    }
    for (let buy = model.minPurchase ?? 0; fuel + buy <= usable; buy += 1)
      visit(i + 1, fuel + buy - legs[i + 1], cost + buy * prices[i]);
  };
  visit(0, model.initialFuel - model.reserve - legs[0], 0);
  return best;
}

describe("reparto con mínimo por parada", () => {
  it("coincide con probar todas las compras enteras", () => {
    const random = seededRandom(20261228);
    let feasible = 0;
    for (let round = 0; round < 600; round += 1) {
      const integer = (min: number, max: number) =>
        min + Math.floor(random() * (max - min + 1));
      const k = integer(1, 3);
      const model = fuelModel({
        tankCapacity: 25,
        reserve: 5,
        arrivalReserve: integer(5, 9),
        initialFuel: integer(8, 25),
        minPurchase: integer(0, 9),
      });
      const legs = Array.from({ length: k + 1 }, () => integer(1, 16));
      const prices = Array.from({ length: k }, () => integer(100, 190) / 100);
      const purchases = allocateStops(legs, prices, model);
      const expected = bruteForce(legs, prices, model);
      if (expected === null) {
        expect(purchases).toBeNull();
        continue;
      }
      feasible += 1;
      const cost = purchases!.reduce((sum, v, i) => sum + v * prices[i], 0);
      expect(cost).toBeCloseTo(expected, 9);
      expect(Math.min(...purchases!)).toBeGreaterThanOrEqual(
        model.minPurchase! - 1e-9,
      );
    }
    expect(feasible).toBeGreaterThan(150);
  });
});

describe("itinerarios sin repostajes simbólicos", () => {
  // Como el viaje Oviedo → Rota: cada estación algo más barata que la anterior
  // hace que comprar lo justo para llegar a la siguiente salga «óptimo».
  const graph = lineGraph(890, [
    { id: "leon", x: 95, out: 0.2, back: 0.2, price: 1.539 },
    { id: "benavente", x: 200, out: 0.2, back: 0.2, price: 1.459 },
    { id: "caceres", x: 480, out: 0.2, back: 0.2, price: 1.449 },
    { id: "zafra", x: 620, out: 0.2, back: 0.2, price: 1.419 },
    { id: "sevilla", x: 760, out: 0.2, back: 0.2, price: 1.399 },
  ]);
  const vehicle = {
    tankCapacity: 50,
    consumptionPer100Km: 6.5,
    initialFuel: 18,
  };

  it("sin mínimo aparecen compras ridículas; con él, ninguna", () => {
    const free = optimizeRefuelling(graph, fuelModel(vehicle));
    if (free.status !== "ok") throw new Error("inviable");
    expect(
      Math.min(...free.front.flatMap((p) => p.stops.map((s) => s.purchase))),
    ).toBeLessThan(5);

    const plans = front(graph, fuelModel({ ...vehicle, minPurchase: 10 }));
    for (const plan of plans)
      for (const stop of plan.stops) {
        expect(stop.purchase).toBeGreaterThanOrEqual(10 - 1e-9);
        expect(stop.arrivalFuel).toBeGreaterThanOrEqual(5 - 1e-9);
        expect(stop.departureFuel).toBeLessThanOrEqual(50 + 1e-9);
      }
  });

  it("llena el depósito en todas las paradas", () => {
    const plans = front(
      graph,
      fuelModel({ ...vehicle, minPurchase: 10, fillTank: true }),
    );
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans)
      for (const stop of plan.stops) {
        expect(stop.departureFuel).toBeCloseTo(50, 9);
        expect(stop.purchase).toBeGreaterThanOrEqual(10 - 1e-9);
      }
    // Con el depósito lleno bastan dos paradas para 890 km a 6,5 L/100 km.
    expect(Math.min(...plans.map((plan) => plan.stops.length))).toBe(2);
  });

  it("con un depósito pequeño baja el mínimo en vez de dejar el viaje sin plan", () => {
    expect(minStopPurchase(50, 5)).toBe(10);
    expect(minStopPurchase(13, 4)).toBe(4.5);
    const short = lineGraph(110, [
      { id: "unica", x: 20, out: 0, back: 0, price: 1.5 },
    ]);
    // Sale con 14 L de 15: en la única estación solo caben 3 L.
    const [plan] = front(
      short,
      fuelModel({ tankCapacity: 15, initialFuel: 14, minPurchase: 5 }),
    );
    expect(plan.stops).toHaveLength(1);
    expect(plan.stops[0].purchase).toBeGreaterThanOrEqual(2 - 1e-9);
  });

  it("no exige repostar si no hace falta", () => {
    const [plan] = front(
      lineGraph(100, []),
      fuelModel({ minPurchase: 10, fillTank: true }),
    );
    expect(plan.stops).toEqual([]);
    expect(plan.comparableCost).toBeCloseTo(0, 9);
  });
});
