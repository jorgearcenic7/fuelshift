import { describe, expect, it } from "vitest";

import { testStation } from "@/domain/refuel/test-stations";
import type { DescribeContext } from "./itinerary";
import { describeItinerary } from "./itinerary";
import { optimizeRefuelling, type PlanCandidate } from "./optimizer";
import {
  computeReference,
  selectStrategies,
  selectWithinExtraTime,
} from "./strategies";
import { fuelModel, lineGraph, type LineStation } from "./test-fixtures";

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

function contextFor(lengthKm: number, stations: LineStation[], overrides = {}) {
  const graph = lineGraph(lengthKm, stations);
  const context: DescribeContext<ReturnType<typeof testStation>> = {
    graph,
    stations: graph.nodes.map((node) => testStation(node.id, 40, -3)),
    detours: graph.nodes.map(() => null),
    model: fuelModel(overrides),
  };
  const result = optimizeRefuelling(graph, context.model);
  if (result.status !== "ok") throw new Error("inviable");
  return { context, front: result.front };
}

describe("selectStrategies", () => {
  // Frontera: A (rápida, 37,5 €) y A + B (5 min más, 35,5 €).
  const { context, front } = contextFor(
    600,
    [station("A", 200, 1.5), station("B", 400, 1.4)],
    {
      initialFuel: 40,
    },
  );
  const reference = computeReference(context);

  it("elige la más rápida, la más barata y la equilibrada dentro del margen", () => {
    const selection = selectStrategies(front, context, reference, {
      extraSeconds: 15 * 60,
    });
    expect(
      selection.alternatives.map((a) => [a.itinerary.key, a.strategies]),
    ).toEqual([
      ["A", ["fastest"]],
      ["A>B", ["balanced", "cheapest"]],
    ]);
    const tight = selectStrategies(front, context, reference, {
      extraSeconds: 60,
    });
    expect(
      tight.alternatives.map((a) => [a.itinerary.key, a.strategies]),
    ).toEqual([
      ["A", ["fastest", "balanced"]],
      ["A>B", ["cheapest"]],
    ]);
  });

  it("mide el ahorro frente a la referencia sin optimización de precios", () => {
    expect(reference?.itinerary.key).toBe("A");
    const selection = selectStrategies(front, context, reference, {
      extraSeconds: 900,
    });
    const cheapest = selection.alternatives.find((a) =>
      a.strategies.includes("cheapest"),
    )!;
    expect(cheapest.saving).toEqual({
      kind: "comparable",
      euros: expect.closeTo(2, 9),
      estimated: false,
    });
    expect(
      selectStrategies(front, context, null, { extraSeconds: 0 }).front[0]
        .saving,
    ).toEqual({
      kind: "unavailable",
      reason: "no-reference",
    });
  });

  it("solo da el coste energético del trayecto si el combustible inicial tiene precio", () => {
    const plain = selectStrategies(front, context, reference, {
      extraSeconds: 0,
    });
    expect(plain.front[0].tripEnergyCost).toEqual({
      kind: "unknown",
      reason: "initial-fuel-unvalued",
    });
    const valued = selectStrategies(front, context, reference, {
      extraSeconds: 0,
      initialFuelPricePerUnit: 1.6,
    });
    // Sale con 40 L y llega con 5: 35 L del depósito a 1,6 € más 37,5 € comprados.
    expect(valued.front[0].tripEnergyCost).toEqual({
      kind: "known",
      euros: expect.closeTo(93.5, 9),
    });
  });

  it("no compara ahorros con distinta llegada ni inventa alternativas", () => {
    const shifted = {
      ...reference!,
      itinerary: { ...reference!.itinerary, arrivalFuel: 9 },
    };
    expect(
      selectStrategies(front, context, shifted, { extraSeconds: 0 }).front[0]
        .saving,
    ).toEqual({
      kind: "unavailable",
      reason: "different-arrival-fuel",
      // El plan llega con 5 L y la referencia manipulada con 9.
      arrivalDifference: expect.closeTo(-4, 9),
    });
    const single = contextFor(300, [station("A", 100, 1.5)], {
      initialFuel: 40,
    });
    const selection = selectStrategies(
      single.front,
      single.context,
      computeReference(single.context),
      {
        extraSeconds: 900,
      },
    );
    expect(selection.alternatives).toHaveLength(1);
    expect(selection.alternatives[0].strategies).toEqual([
      "fastest",
      "balanced",
      "cheapest",
    ]);
  });
});

describe("selectWithinExtraTime", () => {
  it("resuelve el deslizador en local sobre la frontera", () => {
    const { context, front } = contextFor(
      900,
      [
        station("A", 150, 1.6),
        station("B", 300, 1.45, 5, 5),
        station("C", 500, 1.35, 10, 10),
        station("D", 700, 1.5),
      ],
      { initialFuel: 25 },
    );
    const selection = selectStrategies(
      front,
      context,
      computeReference(context),
      { extraSeconds: 0 },
    );
    const keys = [0, 300, 900, 3600, 36_000].map(
      (s) => selectWithinExtraTime(selection.front, s)?.itinerary.key,
    );
    expect(keys[0]).toBe(selection.front[0].itinerary.key);
    expect(keys.at(-1)).toBe(selection.front.at(-1)!.itinerary.key);
    const outlays = [0, 300, 900, 3600, 36_000].map(
      (s) => selectWithinExtraTime(selection.front, s)!.itinerary.outlay,
    );
    for (let i = 1; i < outlays.length; i += 1)
      expect(outlays[i]).toBeLessThanOrEqual(outlays[i - 1]);
    expect(selectWithinExtraTime([], 600)).toBeNull();
  });
});

describe("describeItinerary", () => {
  it("señala como inviable un reparto que incumple la reserva o la capacidad", () => {
    const { context, front } = contextFor(600, [station("A", 200, 1.5)], {
      initialFuel: 40,
    });
    const broken: PlanCandidate = {
      ...front[0],
      stops: front[0].stops.map((stop) => ({
        ...stop,
        purchase: stop.purchase - 10,
      })),
    };
    expect(describeItinerary(broken, context).validation).toBe("infeasible");
    const overfull: PlanCandidate = {
      ...front[0],
      stops: front[0].stops.map((stop) => ({ ...stop, purchase: 100 })),
    };
    expect(describeItinerary(overfull, context).validation).toBe("infeasible");
    const ghost: PlanCandidate = {
      ...front[0],
      stops: [
        { ...front[0].stops[0], node: 0 },
        { ...front[0].stops[0], node: 0 },
      ],
    };
    expect(() => describeItinerary(ghost, context)).toThrow(RangeError);
  });
});
