import type { PlanningEdge, PlanningGraph } from "./graph";

/**
 * Optimizador de repostajes de varias paradas para vehículos de combustión.
 *
 * Modelo: el consumo es proporcional a la distancia (L/100 km o kg/100 km), el
 * depósito tiene capacidad fija y el combustible no baja de la reserva, salvo en
 * el primer tramo si es la única forma de llegar a una gasolinera (ADR 0025).
 * Se trabaja con el combustible por encima de la reserva («útil»), de modo que
 * la reserva equivale a un depósito vacío del problema clásico.
 *
 * Algoritmo: programación dinámica exacta sobre el grafo acíclico de
 * `graph.ts`, con etiquetas de Pareto (coste, tiempo, paradas). El combustible
 * no se discretiza: según el lema de Khuller, Malekian y Mestre («To fill or not
 * to fill: the gas station problem», 2011), en una solución óptima en la que
 * cada parada compra algo, al salir de u hacia la siguiente parada v
 * - si v es más cara que u, se llena el depósito en u;
 * - si no, se compra lo justo para llegar a v con el depósito útil vacío.
 * Por tanto, el combustible al llegar a v solo puede ser 0, U − f(u, v) para
 * alguna u más barata, o el inicial menos f(origen, v): como mucho n + 2 valores.
 *
 * Por qué sigue valiendo con las condiciones de FuelShift:
 * - la reserva es constante y se resta de la capacidad;
 * - el combustible inicial actúa como una compra gratuita en el origen;
 * - la reserva de llegada se suma a la necesidad del último tramo;
 * - el tiempo y los desvíos dependen solo de la secuencia de paradas, no del
 *   reparto de los litros: cada parada suma una parte fija y lo que tarda el
 *   surtidor en cargar lo comprado (ADR 0016), y lo comprado en total en una
 *   secuencia es fijo (consumo + reserva de llegada − combustible inicial). El
 *   lema reparte las compras sin alterar ese total, y la frontera de Pareto se
 *   forma sobre secuencias;
 * - quitar una parada que no compra nada no empeora coste ni tiempo si los
 *   tramos cumplen la desigualdad triangular (el modelo de corredor la cumple;
 *   los datos reales del proveedor, casi siempre). Por eso cada parada debe
 *   comprar una cantidad positiva y se evitan repostajes innecesarios.
 *
 * Límites declarados: el óptimo es relativo a las estaciones del grafo y a sus
 * tramos (estimados o confirmados), no un óptimo global sobre la red. Si una
 * etiqueta se descarta por el límite de memoria, `exhaustive` vale false.
 */

export interface FuelModel {
  tankCapacity: number;
  reserve: number;
  /** Mínimo al llegar a la primera parada; ausente, `reserve` (ADR 0025). */
  firstLegReserve?: number;
  arrivalReserve: number;
  consumptionPer100Km: number;
  initialFuel: number;
  /** Parte fija de cada parada. */
  refuelSeconds: number;
  /** Caudal del surtidor por minuto; null o ausente, sin parte variable. */
  refuelUnitsPerMinute?: number | null;
  /** null: sin límite propio. */
  maxStops: number | null;
  /** Mínimo por parada; solo lo aplica `refuel-policy.ts`. */
  minPurchase?: number;
  /** Llenar el depósito en cada parada; solo lo aplica `refuel-policy.ts`. */
  fillTank?: boolean;
}

/** Parte de la reserva que puede gastar el primer tramo; 0 si no hace falta. */
export function firstLegSlack(
  model: Pick<FuelModel, "reserve" | "firstLegReserve">,
): number {
  return Math.max(0, model.reserve - (model.firstLegReserve ?? model.reserve));
}

/** Duración de una parada que compra `purchase` (litros o kilos). */
export function stopSeconds(model: FuelModel, purchase: number): number {
  const rate = model.refuelUnitsPerMinute;
  return rate
    ? model.refuelSeconds + (purchase / rate) * 60
    : model.refuelSeconds;
}

export interface PlannedStop {
  /** Índice del nodo en `graph.nodes`. */
  node: number;
  /** Combustible al llegar y al salir, en la unidad del producto (con reserva). */
  arrivalFuel: number;
  purchase: number;
  departureFuel: number;
}

export interface PlanCandidate {
  stops: PlannedStop[];
  /** Desembolso: suma de compras por su precio. */
  cost: number;
  /**
   * Coste con el que se comparan alternativas: el desembolso menos el
   * combustible que sobra al llegar. Ausente si coincide con `cost`.
   */
  comparableCost?: number;
  /** Conducción más tiempo de parada. */
  durationSeconds: number;
  distanceMeters: number;
  arrivalFuel: number;
}

export type InfeasibilityReason =
  | "initial-fuel-below-reserve"
  | "no-route"
  | "no-candidates"
  /** Ninguna estación alcanzable con el combustible inicial. */
  | "first-stop-unreachable"
  /** Algún hueco entre estaciones supera la autonomía con el depósito lleno. */
  | "gap-exceeds-range"
  /** Llegar con la reserva pedida exige más de un depósito desde la última parada. */
  | "arrival-reserve-unreachable"
  | "max-stops-exceeded"
  /** Alcanzable con el depósito lleno, pero los tramos no cumplen la desigualdad triangular. */
  | "inconsistent-legs";

export interface OptimizerStats {
  states: number;
  labels: number;
  transitions: number;
  /** Etiquetas descartadas por el límite de memoria. */
  truncatedLabels: number;
}

export type OptimizationResult =
  | {
      status: "ok";
      /** No dominadas por coste y tiempo, de más rápida a más barata. */
      front: PlanCandidate[];
      /** true si ninguna etiqueta se ha descartado por el límite de memoria. */
      exhaustive: boolean;
      stats: OptimizerStats;
    }
  | {
      status: "infeasible";
      reasons: InfeasibilityReason[];
      stats: OptimizerStats;
    };

export interface OptimizerOptions {
  /** Etiquetas por estado (estación, combustible al llegar). */
  maxLabelsPerState?: number;
  /** Paradas máximas si el vehículo no fija un límite. */
  engineMaxStops?: number;
}

const DEFAULT_MAX_LABELS_PER_STATE = 48;

/** Holguras numéricas; los desempates prácticos se aplican en `strategies.ts`. */
const FUEL_EPSILON = 1e-9;
const COST_EPSILON = 1e-9;
const TIME_EPSILON = 1e-6;
/** Una parada debe comprar más que esto para no ser innecesaria. */
export const MIN_PURCHASE = 1e-6;

interface Label {
  node: number;
  /** Combustible útil al llegar (por encima de la reserva). */
  arrival: number;
  cost: number;
  time: number;
  distance: number;
  stops: number;
  prev: Label | null;
  /** Compra hecha en `prev.node` al salir hacia este nodo. */
  purchaseAtPrev: number;
  /** Identificadores de la secuencia, para desempates deterministas. */
  sequence: string[];
}

export function fuelForDistance(
  distanceMeters: number,
  consumptionPer100Km: number,
): number {
  return (distanceMeters / 100_000) * consumptionPer100Km;
}

function compareSequences(left: string[], right: string[]): number {
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

/** Desempate total y determinista: coste, tiempo, paradas, distancia, identificadores. */
function compareLabels(left: Label, right: Label): number {
  if (Math.abs(left.cost - right.cost) > COST_EPSILON) {
    return left.cost - right.cost;
  }
  if (Math.abs(left.time - right.time) > TIME_EPSILON) {
    return left.time - right.time;
  }
  return (
    left.stops - right.stops ||
    left.distance - right.distance ||
    compareSequences(left.sequence, right.sequence)
  );
}

function covers(a: Label, b: Label, withStops: boolean): boolean {
  return (
    a.cost <= b.cost + COST_EPSILON &&
    a.time <= b.time + TIME_EPSILON &&
    (!withStops || a.stops <= b.stops)
  );
}

/**
 * Inserta en un conjunto de Pareto. Si dos etiquetas empatan en todo lo que
 * importa, se conserva la mejor según `compareLabels`.
 */
function insertLabel(
  set: Label[],
  label: Label,
  withStops: boolean,
): Label[] | null {
  for (const other of set) {
    if (
      covers(other, label, withStops) &&
      (!covers(label, other, withStops) || compareLabels(other, label) <= 0)
    ) {
      return null;
    }
  }
  const kept = set.filter((other) => !covers(label, other, withStops));
  kept.push(label);
  return kept;
}

function arrivalKey(arrival: number): number {
  return Math.round(arrival * 1e9);
}

function toCandidate(label: Label, model: FuelModel): PlanCandidate {
  const chain: Label[] = [];
  for (let item: Label | null = label; item; item = item.prev) {
    chain.unshift(item);
  }
  // chain[0] es la primera parada (o el destino si no hay paradas); el último
  // elemento es la etiqueta del destino.
  const stopLabels = chain.slice(0, -1);
  const stops = stopLabels.map((stop, index) => {
    const purchase = chain[index + 1].purchaseAtPrev;
    const arrivalFuel = stop.arrival + model.reserve;
    return {
      node: stop.node,
      arrivalFuel,
      purchase,
      departureFuel: arrivalFuel + purchase,
    };
  });
  return {
    stops,
    cost: label.cost,
    durationSeconds: label.time,
    distanceMeters: label.distance,
    arrivalFuel: label.arrival + model.reserve,
  };
}

const emptyStats = (): OptimizerStats => ({
  states: 0,
  labels: 0,
  transitions: 0,
  truncatedLabels: 0,
});

export function optimizeRefuelling(
  graph: PlanningGraph,
  model: FuelModel,
  options: OptimizerOptions = {},
): OptimizationResult {
  const stats = emptyStats();
  const maxLabels = options.maxLabelsPerState ?? DEFAULT_MAX_LABELS_PER_STATE;
  const maxStops = model.maxStops ?? options.engineMaxStops ?? 6;
  const usable = model.tankCapacity - model.reserve;
  const start = model.initialFuel - model.reserve;
  const slack = firstLegSlack(model);
  const target = model.arrivalReserve - model.reserve;
  const fuel = (edge: PlanningEdge) =>
    fuelForDistance(edge.distanceMeters, model.consumptionPer100Km);
  const n = graph.nodes.length;

  if (start < -slack - FUEL_EPSILON) {
    return {
      status: "infeasible",
      reasons: ["initial-fuel-below-reserve"],
      stats,
    };
  }

  const finals: Label[] = [];
  if (graph.direct && start - fuel(graph.direct) >= target - FUEL_EPSILON) {
    finals.push({
      node: -1,
      arrival: start - fuel(graph.direct),
      cost: 0,
      time: graph.direct.durationSeconds,
      distance: graph.direct.distanceMeters,
      stops: 0,
      prev: null,
      purchaseAtPrev: 0,
      sequence: [],
    });
  }

  // Estados por estación: combustible útil al llegar → etiquetas de Pareto.
  const states: Map<number, Label[]>[] = Array.from(
    { length: n },
    () => new Map(),
  );
  let truncated = false;
  const add = (label: Label) => {
    const byArrival = states[label.node];
    const key = arrivalKey(label.arrival);
    const current = byArrival.get(key) ?? [];
    const next = insertLabel(current, label, true);
    if (!next) return;
    if (next.length > maxLabels) {
      // Se conservan la mitad más barata y la mitad más rápida, para no perder
      // un extremo de la frontera.
      const byCost = [...next].sort(compareLabels);
      const kept = new Set(byCost.slice(0, Math.ceil(maxLabels / 2)));
      const byTime = byCost
        .filter((item) => !kept.has(item))
        .sort((a, b) => a.time - b.time || compareLabels(a, b));
      for (const item of byTime) {
        if (kept.size >= maxLabels) break;
        kept.add(item);
      }
      stats.truncatedLabels += next.length - kept.size;
      truncated = true;
      byArrival.set(
        key,
        byCost.filter((item) => kept.has(item)),
      );
      return;
    }
    byArrival.set(key, next);
  };

  if (maxStops >= 1) {
    for (let v = 0; v < n; v += 1) {
      const edge = graph.fromOrigin[v];
      if (!edge) continue;
      const arrival = start - fuel(edge);
      if (arrival < -slack - FUEL_EPSILON) continue;
      stats.transitions += 1;
      add({
        node: v,
        // Negativo: por debajo de la reserva, que se repone en esta parada.
        arrival: Math.max(-slack, arrival),
        cost: 0,
        time: edge.durationSeconds,
        distance: edge.distanceMeters,
        stops: 1,
        prev: null,
        purchaseAtPrev: 0,
        sequence: [graph.nodes[v].id],
      });
    }
  }

  // Orden topológico: todas las etiquetas de u llegan desde nodos anteriores.
  for (let u = 0; u < n; u += 1) {
    const price = graph.nodes[u].price;
    stats.states += states[u].size;
    for (const labels of states[u].values()) {
      for (const label of labels) {
        stats.labels += 1;
        const departure = (edge: PlanningEdge, purchase: number) => ({
          cost: label.cost + purchase * price,
          time:
            label.time + stopSeconds(model, purchase) + edge.durationSeconds,
          distance: label.distance + edge.distanceMeters,
          prev: label,
          purchaseAtPrev: purchase,
        });

        const last = graph.toDestination[u];
        if (last) {
          const need = fuel(last) + target;
          const purchase = need - label.arrival;
          if (need <= usable + FUEL_EPSILON && purchase > MIN_PURCHASE) {
            stats.transitions += 1;
            finals.push({
              ...departure(last, purchase),
              node: -1,
              arrival: target,
              stops: label.stops,
              sequence: label.sequence,
            });
          }
        }

        if (label.stops >= maxStops) continue;
        for (let v = u + 1; v < n; v += 1) {
          const edge = graph.between[u][v];
          if (!edge) continue;
          const leg = fuel(edge);
          if (leg > usable + FUEL_EPSILON) continue;
          const cheaperOrEqual = graph.nodes[v].price <= price;
          // Lema: lo justo si la siguiente no es más cara; llenar si lo es.
          const purchase = cheaperOrEqual
            ? leg - label.arrival
            : usable - label.arrival;
          if (purchase <= MIN_PURCHASE) continue;
          const arrival = cheaperOrEqual ? 0 : usable - leg;
          stats.transitions += 1;
          add({
            ...departure(edge, purchase),
            node: v,
            arrival: Math.max(0, arrival),
            stops: label.stops + 1,
            sequence: [...label.sequence, graph.nodes[v].id],
          });
        }
      }
    }
  }

  // Frontera final por coste y tiempo; a igualdad, menos paradas y menos distancia.
  let front: Label[] = [];
  for (const label of finals) {
    front = insertLabel(front, label, false) ?? front;
  }
  if (front.length === 0) {
    return {
      status: "infeasible",
      reasons: diagnose(graph, model, maxStops),
      stats,
    };
  }
  front.sort(
    (left, right) => left.time - right.time || compareLabels(left, right),
  );
  return {
    status: "ok",
    front: front.map((label) => toCandidate(label, model)),
    exhaustive: !truncated,
    stats,
  };
}

/**
 * Explica por qué no hay itinerario, comprobando alcanzabilidad con el depósito
 * lleno en cada parada (cota optimista e independiente de los precios).
 */
function diagnose(
  graph: PlanningGraph,
  model: FuelModel,
  maxStops: number,
): InfeasibilityReason[] {
  const n = graph.nodes.length;
  const usable = model.tankCapacity - model.reserve;
  const start = model.initialFuel - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  const fuel = (edge: PlanningEdge) =>
    fuelForDistance(edge.distanceMeters, model.consumptionPer100Km);

  const hasAnyRoute =
    graph.direct !== null ||
    graph.fromOrigin.some((edge, v) => edge && graph.toDestination[v]);
  if (!hasAnyRoute) return ["no-route"];
  if (n === 0) return ["no-candidates"];

  // Mínimo de paradas para alcanzar cada estación, con el depósito lleno al salir.
  const minStops = Array<number>(n).fill(Infinity);
  for (let v = 0; v < n; v += 1) {
    const edge = graph.fromOrigin[v];
    if (edge && fuel(edge) <= start + firstLegSlack(model) + FUEL_EPSILON)
      minStops[v] = 1;
  }
  if (minStops.every((value) => value === Infinity)) {
    return ["first-stop-unreachable"];
  }
  for (let u = 0; u < n; u += 1) {
    if (minStops[u] === Infinity) continue;
    for (let v = u + 1; v < n; v += 1) {
      const edge = graph.between[u][v];
      if (edge && fuel(edge) <= usable + FUEL_EPSILON) {
        minStops[v] = Math.min(minStops[v], minStops[u] + 1);
      }
    }
  }
  let reachesEnd = Infinity;
  let reachesEndWithoutReserve = false;
  for (let u = 0; u < n; u += 1) {
    const edge = graph.toDestination[u];
    if (minStops[u] === Infinity || !edge) continue;
    if (fuel(edge) + target <= usable + FUEL_EPSILON) {
      reachesEnd = Math.min(reachesEnd, minStops[u]);
    } else if (fuel(edge) <= usable + FUEL_EPSILON) {
      reachesEndWithoutReserve = true;
    }
  }
  if (reachesEnd === Infinity) {
    return [
      reachesEndWithoutReserve
        ? "arrival-reserve-unreachable"
        : "gap-exceeds-range",
    ];
  }
  if (reachesEnd > maxStops) return ["max-stops-exceeded"];
  // Alcanzable con el depósito lleno pero sin compras positivas en cada parada:
  // ocurre si los tramos no cumplen la desigualdad triangular.
  return ["inconsistent-legs"];
}
