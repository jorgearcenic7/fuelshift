import type { RoadLeg } from "@/domain/refuel/road-routing";
import type { Coordinates, Station } from "@/domain/stations";
import type { EdgeSource, PlanningEdge, PlanningGraph } from "./graph";
import { planRests, type RestEvent } from "./rests";
import {
  fuelForDistance,
  stopSeconds,
  type FuelModel,
  type PlanCandidate,
} from "./optimizer";

/**
 * Ficha de un itinerario con todo lo que necesitará la interfaz: paradas en
 * orden cronológico (no por ranking), métricas de tiempo, distancia, coste y
 * evolución del combustible. Los valores proceden del optimizador y de los
 * tramos del grafo; nada se completa con datos ficticios.
 */
export type ValidationStatus =
  /** Calculado con tramos estimados o matrices; aún sin ruta completa. */
  | "estimated"
  /** Confirmado con una ruta del proveedor que pasa por todas las paradas. */
  | "validated"
  /** La ruta real incumple la reserva o la capacidad. */
  | "infeasible"
  /** No se ha intentado validar (cancelado, error o proveedor sin soporte). */
  | "not-evaluated"
  /** El presupuesto de créditos del plan no alcanza para validarlo. */
  | "budget-exhausted";

export interface ItineraryStop<T extends Station = Station> {
  station: T;
  stationId: string;
  /** Posición cronológica, desde 1. */
  position: number;
  location: Coordinates;
  /** Marca publicada por MITECO; null si no consta. */
  name: string | null;
  address: string;
  /** Distancia recorrida al llegar a la estación. */
  cumulativeDistanceMeters: number;
  pricePerUnit: number;
  purchase: number;
  cost: number;
  arrivalFuel: number;
  departureFuel: number;
  /** Autonomía por encima de la reserva al llegar a la parada. */
  arrivalRangeMeters: number;
  /**
   * Tiempo y distancia que la estación añade al trayecto directo, según las
   * matrices del proveedor (ida y vuelta al corredor). Es una atribución por
   * parada: con varias paradas no tiene por qué sumar el desvío total.
   */
  detour: RoadLeg | null;
  /** Parte fija más lo que tarda el surtidor en cargar `purchase` (ADR 0016). */
  refuelSeconds: number;
}

export interface FuelProfilePoint {
  distanceMeters: number;
  fuel: number;
  event: "origin" | "arrival" | "departure" | "destination";
  /** Posición de la parada para `arrival` y `departure`. */
  stop: number | null;
  /** Autonomía por encima de la reserva con ese combustible. */
  rangeMeters: number;
}

export interface ItineraryLeg extends RoadLeg {
  source: EdgeSource;
  fuel: number;
}

export interface Itinerary<T extends Station = Station> {
  /** Clave estable de la secuencia de estaciones (vacía si no hay paradas). */
  key: string;
  stops: ItineraryStop<T>[];
  legs: ItineraryLeg[];
  /** Conducción más paradas: lo que compara el optimizador. */
  totalSeconds: number;
  drivingSeconds: number;
  refuelSeconds: number;
  /**
   * Tiempo que añaden los descansos recomendados (ADR 0016). No entra en
   * `totalSeconds` ni cambia la elección de paradas.
   */
  restSeconds: number;
  rests: RestEvent[];
  /** Conducción adicional respecto al trayecto directo; puede ser 0. */
  extraDrivingSeconds: number;
  distanceMeters: number;
  extraDistanceMeters: number;
  /** Desembolso total en repostajes. */
  outlay: number;
  /** Desembolso menos lo que vale el combustible que sobra al llegar. */
  comparableOutlay: number;
  purchased: number;
  consumed: number;
  /** Combustible gastado por encima del trayecto directo (desvíos). */
  detourFuel: number;
  initialFuel: number;
  arrivalFuel: number;
  /** Mínimo del viaje; solo el primer tramo puede bajar de la reserva. */
  minimumFuel: number;
  /** Autonomía por encima de la reserva al llegar a destino. */
  arrivalRangeMeters: number;
  reserve: number;
  fuelProfile: FuelProfilePoint[];
  /** `estimate` si algún tramo es una aproximación de FuelShift. */
  basis: EdgeSource;
  validation: ValidationStatus;
}

function sequenceKey(stationIds: readonly string[]): string {
  return stationIds.join(">");
}

function legsOf(
  graph: PlanningGraph,
  nodes: readonly number[],
): PlanningEdge[] | null {
  if (nodes.length === 0) return graph.direct ? [graph.direct] : null;
  const edges = [graph.fromOrigin[nodes[0]]];
  for (let k = 1; k < nodes.length; k += 1) {
    edges.push(graph.between[nodes[k - 1]][nodes[k]]);
  }
  edges.push(graph.toDestination[nodes[nodes.length - 1]]);
  return edges.every(Boolean) ? (edges as PlanningEdge[]) : null;
}

export interface DescribeContext<T extends Station> {
  graph: PlanningGraph;
  stations: readonly T[];
  /** Desvío atribuido a cada nodo; null si no se pudo calcular. */
  detours: readonly (RoadLeg | null)[];
  model: FuelModel;
}

/**
 * Recalcula combustible, coste y tiempos a partir de las compras y comprueba
 * de nuevo la reserva y la capacidad: un incumplimiento es un defecto del
 * optimizador o de los datos y se señala como `infeasible`.
 */
export function describeItinerary<T extends Station>(
  candidate: PlanCandidate,
  context: DescribeContext<T>,
  validation: ValidationStatus = "estimated",
): Itinerary<T> {
  const { graph, stations, detours, model } = context;
  const nodes = candidate.stops.map((stop) => stop.node);
  const edges = legsOf(graph, nodes);
  if (!edges) throw new RangeError("La secuencia usa tramos inexistentes.");

  const legs = edges.map((edge) => ({
    distanceMeters: edge.distanceMeters,
    durationSeconds: edge.durationSeconds,
    source: edge.source,
    fuel: fuelForDistance(edge.distanceMeters, model.consumptionPer100Km),
  }));

  let fuel = model.initialFuel;
  let distance = 0;
  let minimum = fuel;
  // La salida y la llegada a la primera parada pueden usar la reserva (ADR 0025).
  const firstMinimum =
    candidate.stops.length > 0
      ? (model.firstLegReserve ?? model.reserve)
      : model.reserve;
  let outlay = 0;
  let purchased = 0;
  let violated = false;
  const tolerance = 1e-6;
  const range = (amount: number) =>
    (Math.max(0, amount - model.reserve) / model.consumptionPer100Km) * 100_000;
  const fuelProfile: FuelProfilePoint[] = [
    {
      distanceMeters: 0,
      fuel,
      event: "origin",
      stop: null,
      rangeMeters: range(fuel),
    },
  ];
  const stops = candidate.stops.map((stop, index) => {
    fuel -= legs[index].fuel;
    distance += legs[index].distanceMeters;
    minimum = Math.min(minimum, fuel);
    if (fuel < (index === 0 ? firstMinimum : model.reserve) - tolerance)
      violated = true;
    const arrivalFuel = fuel;
    fuel += stop.purchase;
    if (fuel > model.tankCapacity + tolerance) violated = true;
    const node = graph.nodes[stop.node];
    const station = stations[stop.node];
    const cost = stop.purchase * node.price;
    outlay += cost;
    purchased += stop.purchase;
    fuelProfile.push(
      {
        distanceMeters: distance,
        fuel: arrivalFuel,
        event: "arrival",
        stop: index + 1,
        rangeMeters: range(arrivalFuel),
      },
      {
        distanceMeters: distance,
        fuel,
        event: "departure",
        stop: index + 1,
        rangeMeters: range(fuel),
      },
    );
    return {
      station,
      stationId: node.id,
      position: index + 1,
      location: station.location,
      name: station.brand,
      address: station.address,
      cumulativeDistanceMeters: distance,
      pricePerUnit: node.price,
      purchase: stop.purchase,
      cost,
      arrivalFuel,
      departureFuel: fuel,
      arrivalRangeMeters: range(arrivalFuel),
      detour: detours[stop.node] ?? null,
      refuelSeconds: stopSeconds(model, stop.purchase),
    };
  });
  const lastLeg = legs[legs.length - 1];
  fuel -= lastLeg.fuel;
  distance += lastLeg.distanceMeters;
  minimum = Math.min(minimum, fuel);
  fuelProfile.push({
    distanceMeters: distance,
    fuel,
    event: "destination",
    stop: null,
    rangeMeters: range(fuel),
  });
  if (fuel < Math.max(model.reserve, model.arrivalReserve) - tolerance) {
    violated = true;
  }

  const drivingSeconds = legs.reduce(
    (sum, leg) => sum + leg.durationSeconds,
    0,
  );
  const refuelSeconds = stops.reduce(
    (sum, stop) => sum + stop.refuelSeconds,
    0,
  );
  const rests = planRests(
    legs,
    stops.map((stop) => stop.refuelSeconds),
  );
  const consumed = legs.reduce((sum, leg) => sum + leg.fuel, 0);
  const direct = graph.direct;
  const directFuel = direct
    ? fuelForDistance(direct.distanceMeters, model.consumptionPer100Km)
    : consumed;

  return {
    key: sequenceKey(stops.map((stop) => stop.stationId)),
    stops,
    legs,
    totalSeconds: drivingSeconds + refuelSeconds,
    drivingSeconds,
    refuelSeconds,
    restSeconds: rests.extraSeconds,
    rests: rests.events,
    // Con tramos de distinta procedencia la resta puede salir negativa por
    // redondeos; se acota a cero en lugar de presentarla como un atajo.
    extraDrivingSeconds: Math.max(
      0,
      drivingSeconds - (direct?.durationSeconds ?? drivingSeconds),
    ),
    distanceMeters: distance,
    extraDistanceMeters: Math.max(
      0,
      distance - (direct?.distanceMeters ?? distance),
    ),
    outlay,
    comparableOutlay:
      outlay + ((candidate.comparableCost ?? candidate.cost) - candidate.cost),
    purchased,
    consumed,
    detourFuel: Math.max(0, consumed - directFuel),
    initialFuel: model.initialFuel,
    arrivalFuel: fuel,
    minimumFuel: minimum,
    arrivalRangeMeters: range(fuel),
    reserve: model.reserve,
    fuelProfile,
    basis: legs.some((leg) => leg.source === "estimate")
      ? "estimate"
      : "provider",
    validation: violated ? "infeasible" : validation,
  };
}
