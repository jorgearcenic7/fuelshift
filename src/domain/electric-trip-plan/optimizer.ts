import type { Coordinates } from "@/domain/stations";
import { distanceInKm } from "@/domain/stations";
import { parseRouteBody } from "@/domain/refuel/routing-api";
import type { PlanningEdge } from "@/domain/trip-plan/graph";
import type { ElectricTripConditions } from "@/domain/trip-plan/engines";
import {
  estimateChargingSession,
  dcReference,
  type ChargingSession,
} from "./charging";
import { assessConnector, type ElectricConnector } from "./connectors";
import type { ElectricGraph } from "./planning-types";
import {
  quoteChargingSession,
  resolvePersonalTariff,
  type ChargingQuote,
  type PersonalTariff,
} from "./tariffs";
import {
  assertElectricConditions,
  energyForDistanceKwh,
  type ElectricVehicle,
} from "./vehicle";
import { nonNegative, positive } from "./validation";

export interface ElectricOptimizationOptions {
  /** Fracción de SOC; 0,01 en producción, malla más fina solo para sensibilidad. */
  socStep?: number;
  maxLabels?: number;
  maxTransitions?: number;
  signal?: AbortSignal;
  departureTime?: string;
  timeZone?: string;
}

export interface ElectricStop {
  nodeIndex: number;
  connector: ElectricConnector;
  session: ChargingSession;
  quote: ChargingQuote;
  hours: "verified" | "unverified";
  occupancy: "unverified";
}

export interface ElectricPath {
  key: string;
  sequence: number[];
  stops: ElectricStop[];
  legs: PlanningEdge[];
  durationSeconds: number;
  distanceMeters: number;
  purchasedCostEuros: number | null;
  /** Consumo atribuible al inventario inicial, no su valoración monetaria. */
  initialEnergyUsedKwh: number;
  finalSoc: number;
  validation: "estimated";
}

export interface ElectricOptimizationCoverage {
  socStep: number;
  generatedLabels: number;
  transitions: number;
  maxFrontierSize: number;
  dominatedLabels: number;
  economicEnabled: boolean;
  exhaustive: false;
  reasons: string[];
}

export interface ElectricStrategies<T = ElectricPath> {
  fastest: T | null;
  balanced: T | null;
  /** Más rápida entre las que no superan el mínimo de compra en el margen. */
  economic: T | null;
  /** Mínimo estricto de compra; puede coincidir con `economic`. */
  cheapest: T | null;
}

export interface ElectricPathRequest {
  sequence: readonly number[];
  stops: readonly { connector: ElectricConnector; toSoc: number }[];
}

const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const connectorKey = (c: ElectricConnector) =>
  JSON.stringify([c.siteId, c.evseId, c.connectorId]);

function abort(signal?: AbortSignal): void {
  signal?.throwIfAborted();
}

function assertGraph(graph: ElectricGraph): void {
  const n = graph.nodes.length;
  if (
    n > 15 ||
    graph.fromOrigin.length !== n ||
    graph.toDestination.length !== n ||
    graph.between.length !== n ||
    graph.between.some((row) => row.length !== n)
  )
    throw new RangeError("electricGraph: dimensiones o cupo inválidos");
  const ids = new Set<string>();
  for (let i = 0; i < n; i++) {
    const node = graph.nodes[i];
    if (
      !node.site.id ||
      ids.has(node.site.id) ||
      !Number.isFinite(node.alongKm) ||
      node.alongKm < 0 ||
      (i > 0 && node.alongKm < graph.nodes[i - 1].alongKm)
    )
      throw new RangeError("electricGraph: identidad o progreso inválidos");
    ids.add(node.site.id);
    const { latitude, longitude } = node.site.location;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    )
      throw new RangeError("electricGraph: coordenadas inválidas");
    const connectors = new Set<string>();
    for (const connector of node.site.connectors) {
      if (
        connector.siteId !== node.site.id ||
        connectors.has(connectorKey(connector))
      )
        throw new RangeError("electricGraph: conector ajeno o repetido");
      connectors.add(connectorKey(connector));
    }
    for (const interval of node.site.openingIntervals ?? []) {
      const start = Date.parse(interval.from),
        end = Date.parse(interval.to);
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start >= end ||
        !/(Z|[+-]\d\d:\d\d)$/.test(interval.from) ||
        !/(Z|[+-]\d\d:\d\d)$/.test(interval.to)
      )
        throw new RangeError("openingIntervals: intervalo absoluto inválido");
    }
  }
  for (const edge of [
    graph.direct,
    ...graph.fromOrigin,
    ...graph.toDestination,
    ...graph.between.flat(),
  ]) {
    if (
      edge !== null &&
      (!Number.isFinite(edge.distanceMeters) ||
        !Number.isFinite(edge.durationSeconds) ||
        edge.distanceMeters < 0 ||
        edge.durationSeconds < 0 ||
        !["provider", "estimate"].includes(edge.source))
    )
      throw new RangeError("electricGraph: tramo inválido");
  }
}

function departure(options: ElectricOptimizationOptions): number | null {
  if (!options.departureTime || !options.timeZone) return null;
  const time = Date.parse(options.departureTime);
  if (
    !Number.isFinite(time) ||
    !/(Z|[+-]\d\d:\d\d)$/.test(options.departureTime)
  )
    throw new RangeError("departureTime: falta instante absoluto");
  // La zona debe ser explícita y válida aunque los intervalos ya sean absolutos.
  new Intl.DateTimeFormat("en", { timeZone: options.timeZone });
  return time;
}

function hoursAt(
  graph: ElectricGraph,
  index: number,
  arrivalSeconds: number,
  stopSeconds: number,
  start: number | null,
): "verified" | "unverified" | "closed" {
  const intervals = graph.nodes[index].site.openingIntervals;
  if (start === null || intervals === undefined) return "unverified";
  const arrival = start + arrivalSeconds * 1000;
  const end = arrival + stopSeconds * 1000;
  return intervals.some(
    (interval) =>
      arrival >= Date.parse(interval.from) && end <= Date.parse(interval.to),
  )
    ? "verified"
    : "closed";
}

function compatible(
  graph: ElectricGraph,
  vehicle: ElectricVehicle,
  conditions: ElectricTripConditions,
) {
  return graph.nodes.map((node) =>
    node.site.connectors
      .filter((c) => assessConnector(vehicle, c, conditions.includeAc).usable)
      .slice()
      .sort((a, b) => lexical(connectorKey(a), connectorKey(b))),
  );
}

function edgeFor(
  graph: ElectricGraph,
  previous: number,
  next: number,
): PlanningEdge | null {
  if (next === graph.nodes.length)
    return previous < 0 ? graph.direct : graph.toDestination[previous];
  return previous < 0 ? graph.fromOrigin[next] : graph.between[previous][next];
}

function separated(
  points: readonly Coordinates[],
  point: Coordinates,
): boolean {
  return points.every(
    (previous) => distanceInKm(previous, point) * 1000 >= 100,
  );
}

/** Reproduce cada cantidad con energía continua; no acepta un SOC de llegada redondeado. */
export function evaluateElectricPath(
  graph: ElectricGraph,
  vehicle: ElectricVehicle,
  conditions: ElectricTripConditions,
  tariffs: readonly PersonalTariff[],
  request: ElectricPathRequest,
  options: ElectricOptimizationOptions = {},
): ElectricPath | null {
  assertElectricConditions(vehicle, conditions);
  assertGraph(graph);
  abort(options.signal);
  const start = departure(options);
  if (
    request.sequence.length > 4 ||
    request.sequence.length !== request.stops.length
  )
    return null;
  if (graph.origin && graph.destination) {
    const vias = request.sequence.map(
      (index) => graph.nodes[index]?.site.location,
    );
    const body = {
      start: graph.origin,
      end: graph.destination,
      ...(vias.length === 1
        ? { via: vias[0] }
        : vias.length > 1
          ? { vias }
          : {}),
    };
    if (!parseRouteBody(body)) return null;
  }
  const capacity = vehicle.usableCapacityKwh;
  const reserve = capacity * vehicle.reserveStateOfCharge;
  const initial = capacity * conditions.initialStateOfCharge;
  let energy = initial,
    time = 0,
    distance = 0,
    cost: number | null = 0,
    consumed = 0,
    previous = -1;
  const stops: ElectricStop[] = [],
    legs: PlanningEdge[] = [],
    points: Coordinates[] = [];
  for (let k = 0; k <= request.sequence.length; k++) {
    abort(options.signal);
    const next = request.sequence[k] ?? graph.nodes.length;
    if (
      !Number.isInteger(next) ||
      next <= previous ||
      next > graph.nodes.length ||
      (k < request.sequence.length && next === graph.nodes.length)
    )
      return null;
    const edge = edgeFor(graph, previous, next);
    if (!edge) return null;
    const used = energyForDistanceKwh(vehicle, edge.distanceMeters / 1000);
    energy -= used;
    consumed += used;
    if (energy < reserve) return null;
    time += edge.durationSeconds;
    distance += edge.distanceMeters;
    legs.push(edge);
    if (next === graph.nodes.length) break;
    const site = graph.nodes[next].site;
    if (!separated(points, site.location)) return null;
    points.push(site.location);
    const chosen = request.stops[k];
    const connector = site.connectors.find(
      (c) => connectorKey(c) === connectorKey(chosen.connector),
    );
    if (
      !connector ||
      !Number.isFinite(chosen.toSoc) ||
      chosen.toSoc <= energy / capacity ||
      chosen.toSoc > 1
    )
      return null;
    const session = estimateChargingSession(
      vehicle,
      connector,
      energy / capacity,
      chosen.toSoc,
      conditions.includeAc,
    );
    if (session.status !== "estimated" || !session.isChargingStop) return null;
    const hours = hoursAt(graph, next, time, session.totalSeconds, start);
    if (hours === "closed") return null;
    const quote = quoteChargingSession(
      session,
      resolvePersonalTariff(connector, tariffs),
    );
    cost =
      cost !== null && quote.status === "priced"
        ? cost + quote.totalEuros
        : null;
    energy += session.storedKwh;
    // Nunca se recorta una sobrecarga a 100 % ni se añade energía por redondeo.
    if (energy > capacity) return null;
    time += session.totalSeconds;
    stops.push({
      nodeIndex: next,
      connector,
      session,
      quote,
      hours,
      occupancy: "unverified",
    });
    previous = next;
  }
  nonNegative(time, "durationSeconds");
  nonNegative(distance, "distanceMeters");
  if (cost !== null) nonNegative(cost, "purchasedCostEuros");
  const key = JSON.stringify(
    stops.map((stop) => [
      graph.nodes[stop.nodeIndex].site.id,
      connectorKey(stop.connector),
      stop.session.toSoc,
    ]),
  );
  return {
    key,
    sequence: [...request.sequence],
    stops,
    legs,
    durationSeconds: time,
    distanceMeters: distance,
    purchasedCostEuros: cost,
    initialEnergyUsedKwh: Math.min(initial, consumed),
    finalSoc: energy / capacity,
    validation: "estimated",
  };
}

/**
 * Margen de compra, en euros, dentro del cual dos planes se tratan como
 * equivalentes en coste (ADR 0012). Las tarifas son simulaciones
 * del usuario y la carga es estimada: unos céntimos no justifican más paradas
 * ni más tiempo. El mínimo estricto se conserva aparte en `cheapest`.
 */
export const ECONOMIC_TOLERANCE_EUROS = 0.5;

/** Los criterios usan el mismo conjunto; no se omiten opciones sin tarifa. */
export function selectElectricStrategies<
  T extends Omit<ElectricPath, "validation">,
>(plans: readonly T[], economicEnabled: boolean): ElectricStrategies<T> {
  const byTime = (a: T, b: T) =>
    a.durationSeconds - b.durationSeconds || lexical(a.key, b.key);
  const fastest = [...plans].sort(byTime)[0] ?? null;
  const balanced = fastest
    ? plans
        .filter((p) => p.durationSeconds <= fastest.durationSeconds + 900)
        .sort((a, b) => a.stops.length - b.stops.length || byTime(a, b))[0]
    : null;
  const priced = economicEnabled
    ? plans.filter((p) => p.purchasedCostEuros !== null)
    : [];
  const cheapest =
    [...priced].sort(
      (a, b) => a.purchasedCostEuros! - b.purchasedCostEuros! || byTime(a, b),
    )[0] ?? null;
  // Entre compras prácticamente iguales decide el tiempo, después las paradas
  // y por último el importe exacto. El margen se mide siempre desde el mínimo
  // estricto, nunca encadenado entre planes, para que no se acumule.
  const economic = cheapest
    ? priced
        .filter(
          (p) =>
            // 1e-9 absorbe el redondeo binario de importes como 30,37 + 0,50.
            p.purchasedCostEuros! <=
            cheapest.purchasedCostEuros! + ECONOMIC_TOLERANCE_EUROS + 1e-9,
        )
        .sort(
          (a, b) =>
            a.durationSeconds - b.durationSeconds ||
            a.stops.length - b.stops.length ||
            a.purchasedCostEuros! - b.purchasedCostEuros! ||
            lexical(a.key, b.key),
        )[0]
    : null;
  return { fastest, balanced, economic, cheapest };
}

interface Label {
  node: number;
  energy: number;
  time: number;
  cost: number;
  sequence: number[];
  stops: { connector: ElectricConnector; toSoc: number }[];
  /** Un historial incompatible con otra parada no domina a otro que sí la admite. */
  conflicts: string;
  straightKm: number;
}

function targets(
  graph: ElectricGraph,
  index: number,
  vehicle: ElectricVehicle,
  connector: ElectricConnector,
  soc: number,
  step: number,
): number[] {
  const values = new Set<number>([1, 0.8, vehicle.reserveStateOfCharge]);
  const count = Math.ceil(1 / step);
  for (let i = 1; i < count; i++) values.add(i * step);
  if (
    assessConnector(vehicle, connector, true).usable &&
    connector.powerType === "DC"
  ) {
    const ref = dcReference(vehicle).referenceKw;
    const cap = Math.min(vehicle.dcMaxPowerKw!, connector.maxPowerKw!);
    if (vehicle.taperAtFull < 1)
      values.add(0.8 + ((1 - cap / ref) * 0.2) / (1 - vehicle.taperAtFull));
  }
  for (const edge of [
    graph.toDestination[index],
    ...graph.between[index].slice(index + 1),
  ]) {
    if (!edge) continue;
    const required =
      vehicle.reserveStateOfCharge +
      energyForDistanceKwh(vehicle, edge.distanceMeters / 1000) /
        vehicle.usableCapacityKwh;
    values.add(required);
    // Este margen se compra realmente; no aumenta la energía de llegada.
    values.add(required + 4 * Number.EPSILON);
  }
  return [...values]
    .filter((value) => value > soc && value <= 1)
    .sort((a, b) => a - b);
}

export function optimizeElectric(
  graph: ElectricGraph,
  vehicle: ElectricVehicle,
  conditions: ElectricTripConditions,
  tariffs: readonly PersonalTariff[],
  options: ElectricOptimizationOptions = {},
): {
  plans: ElectricPath[];
  strategies: ElectricStrategies;
  coverage: ElectricOptimizationCoverage;
} {
  assertElectricConditions(vehicle, conditions);
  assertGraph(graph);
  abort(options.signal);
  const step = options.socStep ?? 0.01;
  if (!Number.isFinite(step) || step < 0.001 || step > 0.01)
    throw new RangeError("socStep: debe estar entre 0,001 y 0,01");
  const maxLabels = options.maxLabels ?? 1000,
    maxTransitions = options.maxTransitions ?? 20000;
  for (const limit of [maxLabels, maxTransitions])
    if (!Number.isInteger(positive(limit, "explorationLimit")))
      throw new RangeError("explorationLimit");
  if (maxLabels > 50000 || maxTransitions > 2000000)
    throw new RangeError("explorationLimit: supera el máximo local del motor");
  const start = departure(options);
  const connectors = compatible(graph, vehicle, conditions);
  const economicEnabled = connectors.every((list) =>
    list.every((c) => resolvePersonalTariff(c, tariffs).status === "available"),
  );
  const coverage: ElectricOptimizationCoverage = {
    socStep: step,
    generatedLabels: 0,
    transitions: 0,
    maxFrontierSize: 1,
    dominatedLabels: 0,
    economicEnabled,
    exhaustive: false,
    reasons: ["soc-discretization", "max-four-stops"],
  };
  if (!economicEnabled) coverage.reasons.push("insufficient-tariffs");
  coverage.reasons.push("unverified-occupancy");
  if (
    start === null ||
    graph.nodes.some((node) => node.site.openingIntervals === undefined)
  )
    coverage.reasons.push("unverified-hours");
  const capacity = vehicle.usableCapacityKwh,
    reserve = capacity * vehicle.reserveStateOfCharge;
  const frontiers: Label[][] = graph.nodes.map(() => []);
  const perNodeLimit = Math.min(32, maxLabels);
  const nodeTransitions = Array.from(
    { length: graph.nodes.length + 1 },
    () => 0,
  );
  const nodeTransitionLimit = Math.ceil(
    maxTransitions / (graph.nodes.length + 1),
  );
  const targetLists = connectors.map((list, index) =>
    list.map((connector) =>
      targets(graph, index, vehicle, connector, -1, step),
    ),
  );
  const resolutions = connectors.map((list) =>
    list.map((connector) => resolvePersonalTariff(connector, tariffs)),
  );
  const initial: Label = {
    node: -1,
    energy: capacity * conditions.initialStateOfCharge,
    time: 0,
    cost: 0,
    sequence: [],
    stops: [],
    conflicts: "",
    straightKm: 0,
  };
  const fastestByStops: (ElectricPath | undefined)[] = [];
  const cheapestByStops: (ElectricPath | undefined)[] = [];
  // Además, todas las rutas completas no dominadas en tiempo, compra y paradas.
  // Los récords por número de paradas perdían la económica de la ADR 0012
  // cuando no era ni la más rápida ni la más barata (revisión independiente, P1).
  const completions: ElectricPath[] = [];
  let limited = false;
  const flag = (reason: string) => {
    if (!coverage.reasons.includes(reason)) coverage.reasons.push(reason);
  };
  const hasHours =
    start !== null &&
    graph.nodes.some((n) => n.site.openingIntervals !== undefined);
  const conflictsFor = (sequence: readonly number[], next: number) =>
    graph.nodes
      .map((node, j) =>
        j > next &&
        sequence.some(
          (i) =>
            distanceInKm(graph.nodes[i].site.location, node.site.location) *
              1000 <
            100,
        )
          ? j
          : -1,
      )
      .filter((j) => j >= 0)
      .join(",");
  const dominates = (a: Label, b: Label) =>
    a.conflicts === b.conflicts &&
    a.straightKm <= b.straightKm &&
    (!hasHours || a.time === b.time) &&
    a.energy >= b.energy &&
    a.time <= b.time &&
    (!economicEnabled || a.cost <= b.cost) &&
    a.stops.length <= b.stops.length;
  // `a` cubre a `b` si no es peor en tiempo, compra (solo con todas las tarifas
  // conocidas) ni paradas y, a igual tiempo, su clave no es mayor. Así ningún
  // plan cubierto puede ganar un criterio ni un desempate de
  // `selectElectricStrategies`, y descartarlo no cambia ninguna estrategia.
  const covers = (
    a: { time: number; cost: number; stops: number; key: string },
    b: { time: number; cost: number; stops: number; key: string },
  ) =>
    a.time <= b.time &&
    (!economicEnabled || a.cost <= b.cost) &&
    a.stops <= b.stops &&
    (a.time < b.time || lexical(a.key, b.key) <= 0);
  const summary = (path: ElectricPath) => ({
    time: path.durationSeconds,
    cost: path.purchasedCostEuros ?? 0,
    stops: path.stops.length,
    key: path.key,
  });
  const saveCompletion = (label: Label) => {
    const last =
      label.node < 0 ? graph.direct : graph.toDestination[label.node];
    if (
      !last ||
      label.energy - energyForDistanceKwh(vehicle, last.distanceMeters / 1000) <
        reserve
    )
      return;
    const count = label.stops.length;
    const time = label.time + last.durationSeconds;
    const fastest = fastestByStops[count];
    const cheapest = cheapestByStops[count];
    const key = JSON.stringify(
      label.stops.map((stop, k) => [
        graph.nodes[label.sequence[k]].site.id,
        connectorKey(stop.connector),
        stop.toSoc,
      ]),
    );
    const improvesTime =
      !fastest ||
      time < fastest.durationSeconds ||
      (time === fastest.durationSeconds && lexical(key, fastest.key) < 0);
    const improvesCost =
      economicEnabled &&
      (!cheapest ||
        label.cost < cheapest.purchasedCostEuros! ||
        (label.cost === cheapest.purchasedCostEuros &&
          (time < cheapest.durationSeconds ||
            (time === cheapest.durationSeconds &&
              lexical(key, cheapest.key) < 0))));
    const candidate = { time, cost: label.cost, stops: count, key };
    // Se evita la evaluación completa de lo que ya no puede ganar.
    const uncovered = !completions.some((path) =>
      covers(summary(path), candidate),
    );
    if (!improvesTime && !improvesCost && !uncovered) return;
    const completed = evaluateElectricPath(
      graph,
      vehicle,
      conditions,
      tariffs,
      label,
      options,
    );
    if (!completed) return;
    if (improvesTime) fastestByStops[count] = completed;
    if (improvesCost) cheapestByStops[count] = completed;
    const added = summary(completed);
    if (completions.some((path) => covers(summary(path), added))) return;
    const kept = completions.filter((path) => !covers(added, summary(path)));
    completions.length = 0;
    completions.push(...kept, completed);
  };
  // El límite local conserva diversidad de batería y de número de paradas.
  // No cambia dominancia ni redondea energía: descarta estados y lo declara.
  const trimFrontier = (list: Label[]): Label[] => {
    if (list.length <= perNodeLimit) return list;
    flag("frontier-limit");
    const groups = new Map<number, Label[]>();
    for (const label of list) {
      const group = groups.get(label.stops.length) ?? [];
      group.push(label);
      groups.set(label.stops.length, group);
    }
    const retained: Label[] = [];
    const ordered = [...groups.entries()].sort((a, b) => a[0] - b[0]);
    let remaining = perNodeLimit;
    for (let k = 0; k < ordered.length; k++) {
      const group = ordered[k][1].sort(
        (a, b) =>
          a.energy - b.energy ||
          a.time - b.time ||
          a.cost - b.cost ||
          lexical(JSON.stringify(a.sequence), JSON.stringify(b.sequence)),
      );
      const count = Math.min(
        group.length,
        Math.ceil(remaining / (ordered.length - k)),
      );
      for (let i = 0; i < count; i++)
        retained.push(
          group[
            count === 1
              ? group.length - 1
              : Math.floor((i * (group.length - 1)) / (count - 1))
          ],
        );
      remaining -= count;
    }
    return retained;
  };
  const visit = (label: Label) => {
    abort(options.signal);
    saveCompletion(label);
    if (label.stops.length === 4) return;
    for (let index = label.node + 1; index < graph.nodes.length; index++) {
      const edge = edgeFor(graph, label.node, index);
      if (!edge) continue;
      if (
        !separated(
          label.sequence.map((i) => graph.nodes[i].site.location),
          graph.nodes[index].site.location,
        )
      ) {
        flag("worker-minimum-separation");
        continue;
      }
      const arriving =
        label.energy -
        energyForDistanceKwh(vehicle, edge.distanceMeters / 1000);
      if (arriving < reserve) continue;
      const sequence = [...label.sequence, index];
      if (
        graph.origin &&
        graph.destination &&
        sequence.length >= 2 &&
        !parseRouteBody({
          start: graph.origin,
          end: graph.destination,
          vias: sequence.map((i) => graph.nodes[i].site.location),
        })
      ) {
        flag("worker-geometry-restrictions");
        continue;
      }
      const straightKm =
        label.straightKm +
        (label.node < 0
          ? graph.origin
            ? distanceInKm(graph.origin, graph.nodes[index].site.location)
            : 0
          : distanceInKm(
              graph.nodes[label.node].site.location,
              graph.nodes[index].site.location,
            ));
      const conflicts = conflictsFor(sequence, index);
      for (let ci = 0; ci < connectors[index].length; ci++) {
        const connector = connectors[index][ci];
        const resolution = resolutions[index][ci];
        for (const target of targetLists[index][ci]) {
          if (target <= arriving / capacity) continue;
          if (coverage.transitions >= maxTransitions) {
            flag("transition-limit");
            limited = true;
            return;
          }
          if (nodeTransitions[label.node + 1] >= nodeTransitionLimit) {
            flag("node-transition-limit");
            flag("transition-limit");
            return;
          }
          coverage.transitions++;
          nodeTransitions[label.node + 1]++;
          abort(options.signal);
          const session = estimateChargingSession(
            vehicle,
            connector,
            arriving / capacity,
            target,
            conditions.includeAc,
          );
          if (session.status !== "estimated") continue;
          const energy = arriving + session.storedKwh;
          if (energy > capacity) continue;
          if (
            hoursAt(
              graph,
              index,
              label.time + edge.durationSeconds,
              session.totalSeconds,
              start,
            ) === "closed"
          ) {
            flag("closed-at-arrival");
            continue;
          }
          const quote = quoteChargingSession(session, resolution);
          const next: Label = {
            node: index,
            energy,
            time: label.time + edge.durationSeconds + session.totalSeconds,
            cost:
              label.cost + (quote.status === "priced" ? quote.totalEuros : 0),
            sequence,
            stops: [...label.stops, { connector, toSoc: target }],
            conflicts,
            straightKm,
          };
          // Un objetivo exacto de llegada conserva su solución aunque el haz
          // de estados intermedios deba reducirse después.
          saveCompletion(next);
          const list = frontiers[index];
          if (list.some((old) => dominates(old, next))) {
            coverage.dominatedLabels++;
            continue;
          }
          const retained = trimFrontier([
            ...list.filter((old) => !dominates(next, old)),
            next,
          ]);
          const live =
            frontiers.reduce((sum, frontier) => sum + frontier.length, 0) -
            list.length +
            retained.length;
          if (live > maxLabels) {
            flag("label-limit");
            limited = true;
            return;
          }
          frontiers[index] = retained;
          coverage.generatedLabels++;
          coverage.maxFrontierSize = Math.max(
            coverage.maxFrontierSize,
            frontiers.reduce((sum, list) => sum + list.length, 0),
          );
        }
      }
    }
  };
  visit(initial);
  for (let index = 0; index < frontiers.length && !limited; index++) {
    const list = [...frontiers[index]].sort(
      (a, b) =>
        b.energy - a.energy ||
        a.time - b.time ||
        a.cost - b.cost ||
        b.energy - a.energy ||
        lexical(JSON.stringify(a.sequence), JSON.stringify(b.sequence)),
    );
    for (const label of list) {
      visit(label);
      if (limited) break;
    }
  }
  // Las rutas no cubiertas contienen a cualquier ganadora de las cuatro
  // estrategias, incluida la económica con margen. Los récords por número de
  // paradas se mantienen para no retirar alternativas que ya se devolvían.
  const plans = new Map<string, ElectricPath>();
  for (const path of [...fastestByStops, ...cheapestByStops, ...completions])
    if (path) plans.set(path.key, path);
  const result = [...plans.values()].sort(
    (a, b) => a.durationSeconds - b.durationSeconds || lexical(a.key, b.key),
  );
  coverage.reasons = [...new Set(coverage.reasons)];
  return {
    plans: result,
    strategies: selectElectricStrategies(result, economicEnabled),
    coverage,
  };
}
