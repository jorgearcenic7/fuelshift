import type { PlanningEdge, PlanningGraph } from "./graph";
import {
  firstLegSlack,
  fuelForDistance,
  MIN_PURCHASE,
  optimizeRefuelling,
  stopSeconds,
  type FuelModel,
  type OptimizationResult,
  type OptimizerOptions,
  type PlanCandidate,
} from "./optimizer";

/**
 * Repostajes con una cantidad mínima por parada o llenando siempre el
 * depósito.
 *
 * Ninguna de las dos condiciones cabe en la programación dinámica de
 * `optimizer.ts`: con un mínimo ya no basta con «llenar o comprar lo justo»,
 * que es el lema en el que se apoya. Aquí se recorren todas las secuencias de
 * hasta `maxStops` paradas y se reparten las compras de cada una de forma
 * exacta. Con 15 candidatas y 4 paradas son como mucho 1940 secuencias.
 */

/** Mínimo por parada: 10 L (o kg), o medio depósito útil si es menor. */
export const MIN_STOP_PURCHASE = 10;

export function minStopPurchase(tankCapacity: number, reserve: number): number {
  return Math.min(MIN_STOP_PURCHASE, Math.max(0, tankCapacity - reserve) / 2);
}

const EPSILON = 1e-9;

/**
 * Compras óptimas para una secuencia fija, o null si no se puede cumplir.
 *
 * Con S_i = litros comprados hasta la parada i, llegar a la siguiente fija un
 * mínimo de S_i y la capacidad del depósito un máximo. Restando el mínimo por
 * parada (S_i − i·m) queda el problema clásico con compras no negativas, que
 * resuelve el reparto voraz: comprar lo justo hasta la siguiente parada igual
 * o más barata.
 */
export function allocateStops(
  legFuel: readonly number[],
  prices: readonly number[],
  model: Pick<
    FuelModel,
    | "tankCapacity"
    | "reserve"
    | "firstLegReserve"
    | "arrivalReserve"
    | "initialFuel"
    | "minPurchase"
    | "fillTank"
  >,
): number[] | null {
  const k = prices.length;
  const usable = model.tankCapacity - model.reserve;
  const start = model.initialFuel - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  const minimum = Math.max(0, model.minPurchase ?? 0);
  const slack = k > 0 ? firstLegSlack(model) : 0;
  if (start - legFuel[0] < -slack - EPSILON) return null;

  if (model.fillTank) {
    const purchases: number[] = [];
    let fuel = start - legFuel[0];
    for (let i = 0; i < k; i += 1) {
      const purchase = usable - fuel;
      if (purchase < Math.max(minimum, MIN_PURCHASE) - EPSILON) return null;
      purchases.push(purchase);
      fuel = usable - legFuel[i + 1];
      if (fuel < (i === k - 1 ? target : 0) - EPSILON) return null;
    }
    return purchases;
  }

  const low: number[] = [];
  const high: number[] = [];
  let travelled = legFuel[0];
  for (let i = 0; i < k; i += 1) {
    const reserved = (i + 1) * minimum;
    high.push(usable - start + travelled - reserved);
    travelled += legFuel[i + 1];
    const needed = travelled - start + (i === k - 1 ? target : 0) - reserved;
    low.push(Math.max(needed, i === 0 ? 0 : low[i - 1]));
  }
  for (let i = k - 2; i >= 0; i -= 1) high[i] = Math.min(high[i], high[i + 1]);
  if (low.some((value, i) => value > high[i] + EPSILON)) return null;

  const purchases: number[] = [];
  let bought = 0;
  for (let i = 0; i < k; i += 1) {
    let next = i + 1;
    while (next < k && prices[next] > prices[i]) next += 1;
    const goal = Math.min(high[i], Math.max(bought, low[next - 1]));
    purchases.push(goal - bought + minimum);
    bought = goal;
  }
  return purchases;
}

/** Relaja el mínimo solo si con él no hay ningún itinerario. */
function policyLevels(model: FuelModel): FuelModel[] {
  const minimum = model.minPurchase ?? 0;
  const levels =
    minimum > 0
      ? [
          { ...model, minPurchase: minimum },
          { ...model, minPurchase: minimum / 2 },
        ]
      : [];
  return model.fillTank ? [...levels, { ...model, minPurchase: 0 }] : levels;
}

/** ¿Cumple esta secuencia la reserva, la capacidad y la forma de repostar? */
export function sequenceFits(
  legFuel: readonly number[],
  prices: readonly number[],
  model: FuelModel,
): boolean {
  return policyLevels(model).some(
    (level) => allocateStops(legFuel, prices, level) !== null,
  );
}

/** Frontera de coste y tiempo que cumple la forma de repostar del vehículo. */
export function planRefuelling(
  graph: PlanningGraph,
  model: FuelModel,
  options: OptimizerOptions = {},
): OptimizationResult {
  for (const level of policyLevels(model)) {
    const result = enumerate(graph, level, options);
    if (result) return result;
  }
  return optimizeRefuelling(graph, model, options);
}

function enumerate(
  graph: PlanningGraph,
  model: FuelModel,
  options: OptimizerOptions,
): OptimizationResult | null {
  const maxStops = model.maxStops ?? options.engineMaxStops ?? 6;
  const usable = model.tankCapacity - model.reserve;
  const start = model.initialFuel - model.reserve;
  const n = graph.nodes.length;
  const fuel = (edge: PlanningEdge) =>
    fuelForDistance(edge.distanceMeters, model.consumptionPer100Km);
  // Lo que sobra al llegar se descuenta al precio más bajo del recorrido: así
  // no parece más caro parar una vez y llegar con el depósito medio lleno.
  const leftoverPrice =
    n > 0 ? Math.min(...graph.nodes.map((node) => node.price)) : 0;
  const found: PlanCandidate[] = [];
  let transitions = 0;

  const close = (nodes: number[], edges: PlanningEdge[]) => {
    transitions += 1;
    const legFuel = edges.map(fuel);
    const prices = nodes.map((node) => graph.nodes[node].price);
    const purchases = allocateStops(legFuel, prices, model);
    if (!purchases) return;
    let level = model.initialFuel;
    const stops = nodes.map((node, i) => {
      const arrivalFuel = level - legFuel[i];
      const departureFuel = arrivalFuel + purchases[i];
      level = departureFuel;
      return { node, arrivalFuel, purchase: purchases[i], departureFuel };
    });
    const arrivalFuel = level - legFuel[nodes.length];
    const cost = purchases.reduce((sum, v, i) => sum + v * prices[i], 0);
    found.push({
      stops,
      cost,
      comparableCost:
        cost - Math.max(0, arrivalFuel - model.arrivalReserve) * leftoverPrice,
      durationSeconds:
        edges.reduce((sum, edge) => sum + edge.durationSeconds, 0) +
        purchases.reduce((sum, v) => sum + stopSeconds(model, v), 0),
      distanceMeters: edges.reduce((sum, edge) => sum + edge.distanceMeters, 0),
      arrivalFuel,
    });
  };

  const extend = (nodes: number[], edges: PlanningEdge[]) => {
    const u = nodes[nodes.length - 1];
    const last = graph.toDestination[u];
    if (last && fuel(last) <= usable + EPSILON) close(nodes, [...edges, last]);
    if (nodes.length >= maxStops) return;
    for (let v = u + 1; v < n; v += 1) {
      const edge = graph.between[u][v];
      if (edge && fuel(edge) <= usable + EPSILON)
        extend([...nodes, v], [...edges, edge]);
    }
  };

  if (
    graph.direct &&
    model.initialFuel - fuel(graph.direct) >= model.arrivalReserve - EPSILON
  )
    close([], [graph.direct]);
  if (maxStops >= 1)
    for (let v = 0; v < n; v += 1) {
      const edge = graph.fromOrigin[v];
      if (edge && fuel(edge) <= start + firstLegSlack(model) + EPSILON)
        extend([v], [edge]);
    }
  if (found.length === 0) return null;

  const cost = (plan: PlanCandidate) => plan.comparableCost ?? plan.cost;
  const ids = (plan: PlanCandidate) =>
    plan.stops.map((stop) => graph.nodes[stop.node].id).join(">");
  found.sort(
    (a, b) =>
      a.durationSeconds - b.durationSeconds ||
      cost(a) - cost(b) ||
      a.stops.length - b.stops.length ||
      a.distanceMeters - b.distanceMeters ||
      (ids(a) < ids(b) ? -1 : 1),
  );
  const front: PlanCandidate[] = [];
  let best = Infinity;
  for (const plan of found)
    if (cost(plan) < best - EPSILON) {
      front.push(plan);
      best = cost(plan);
    }
  return {
    status: "ok",
    front,
    exhaustive: true,
    stats: {
      states: n,
      labels: found.length,
      transitions,
      truncatedLabels: 0,
    },
  };
}
