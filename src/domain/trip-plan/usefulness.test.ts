import { describe, expect, it } from "vitest";

import { testStation } from "@/domain/refuel/test-stations";
import type { DescribeContext } from "./itinerary";
import { optimizeRefuelling } from "./optimizer";
import { computeReference, selectStrategies } from "./strategies";
import { fuelModel, lineGraph } from "./test-fixtures";
import {
  DEFAULT_MIN_USEFUL_PURCHASE,
  practicalAlternative,
  smallStops,
} from "./usefulness";

function frontFor() {
  // Óptimo: A + B, con solo 5 L en A. Alternativa cómoda: una parada en A.
  const graph = lineGraph(600, [
    { id: "A", x: 200, out: 0, back: 0, price: 1.5 },
    { id: "B", x: 400, out: 0, back: 0, price: 1.4 },
  ]);
  const context: DescribeContext<ReturnType<typeof testStation>> = {
    graph,
    stations: graph.nodes.map((n) => testStation(n.id, 40, -3)),
    detours: graph.nodes.map(() => null),
    model: fuelModel({ initialFuel: 40 }),
  };
  const result = optimizeRefuelling(graph, context.model);
  if (result.status !== "ok") throw new Error("inviable");
  return selectStrategies(result.front, context, computeReference(context), {
    extraSeconds: 900,
  }).front;
}

describe("cantidad mínima por parada (estudio, sin cambiar el optimizador)", () => {
  const front = frontFor();

  it("señala las paradas pequeñas y se puede desactivar", () => {
    const optimum = front.find((a) => a.itinerary.key === "A>B")!;
    expect(DEFAULT_MIN_USEFUL_PURCHASE).toBe(10);
    expect(smallStops(optimum, 10)).toEqual([1]);
    expect(smallStops(optimum, null)).toEqual([]);
    expect(smallStops(optimum, 0)).toEqual([]);
  });

  it("propone una alternativa sin paradas pequeñas sin ocultar el óptimo ni su sobrecoste", () => {
    const choice = practicalAlternative(front, 10)!;
    expect(choice.optimum.itinerary.key).toBe("A>B");
    expect(choice.alternative.itinerary.key).toBe("A");
    expect(choice.premium).toBeCloseTo(2, 9);
    expect(choice.smallStops).toEqual([]);
    expect(practicalAlternative(front, null)!.alternative.itinerary.key).toBe(
      "A>B",
    );
    expect(practicalAlternative([], 10)).toBeNull();
  });
});
