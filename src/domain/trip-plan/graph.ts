import type { RoadLeg } from "@/domain/refuel/road-routing";

/**
 * Grafo de planificación: origen, estaciones candidatas ordenadas a lo largo
 * del corredor y destino. Solo hay tramos hacia delante (i < j), de modo que es
 * un grafo dirigido acíclico y el orden de las paradas es siempre coherente con
 * el recorrido.
 *
 * Cada tramo declara su procedencia:
 * - `provider`: distancia y tiempo devueltos por el proveedor (matriz o legs);
 * - `estimate`: aproximación de FuelShift (modelo de corredor), nunca un dato
 *   confirmado.
 */
export type EdgeSource = "provider" | "estimate";

export interface PlanningEdge extends RoadLeg {
  source: EdgeSource;
}

export interface PlanningNode {
  id: string;
  /** Precio oficial en €/L o €/kg; siempre positivo. */
  price: number;
}

export interface PlanningGraph {
  nodes: readonly PlanningNode[];
  /** Origen → destino sin paradas; null si no hay ruta. */
  direct: PlanningEdge | null;
  fromOrigin: readonly (PlanningEdge | null)[];
  toDestination: readonly (PlanningEdge | null)[];
  /** `between[i][j]` solo tiene sentido para i < j; el resto se ignora. */
  between: readonly (readonly (PlanningEdge | null)[])[];
}

export type GraphIssue =
  | "duplicate-node"
  | "invalid-price"
  | "invalid-edge"
  | "shape-mismatch";

function validEdge(edge: PlanningEdge | null): boolean {
  return (
    edge === null ||
    (Number.isFinite(edge.distanceMeters) &&
      Number.isFinite(edge.durationSeconds) &&
      edge.distanceMeters >= 0 &&
      edge.durationSeconds >= 0)
  );
}

/** Datos inconsistentes se rechazan antes de optimizar, nunca se corrigen en silencio. */
export function findGraphIssues(graph: PlanningGraph): GraphIssue[] {
  const issues = new Set<GraphIssue>();
  const n = graph.nodes.length;
  if (
    graph.fromOrigin.length !== n ||
    graph.toDestination.length !== n ||
    graph.between.length !== n ||
    graph.between.some((row) => row.length !== n)
  ) {
    return ["shape-mismatch"];
  }
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (ids.has(node.id)) issues.add("duplicate-node");
    ids.add(node.id);
    if (!Number.isFinite(node.price) || node.price <= 0) {
      issues.add("invalid-price");
    }
  }
  const edges = [
    graph.direct,
    ...graph.fromOrigin,
    ...graph.toDestination,
    ...graph.between.flatMap((row, i) => row.filter((_, j) => j > i)),
  ];
  if (!edges.every(validEdge)) issues.add("invalid-edge");
  return [...issues];
}

/** Sustituye tramos por los confirmados (por ejemplo, los legs de una ruta real). */
export function withConfirmedLegs(
  graph: PlanningGraph,
  sequence: readonly number[],
  legs: readonly RoadLeg[],
): PlanningGraph {
  if (legs.length !== sequence.length + 1) {
    throw new RangeError("Debe haber un tramo más que paradas.");
  }
  const confirmed = (leg: RoadLeg): PlanningEdge => ({
    distanceMeters: leg.distanceMeters,
    durationSeconds: leg.durationSeconds,
    source: "provider",
  });
  const fromOrigin = [...graph.fromOrigin];
  const toDestination = [...graph.toDestination];
  const between = graph.between.map((row) => [...row]);
  let direct = graph.direct;
  if (sequence.length === 0) {
    direct = confirmed(legs[0]);
  } else {
    fromOrigin[sequence[0]] = confirmed(legs[0]);
    for (let k = 1; k < sequence.length; k += 1) {
      between[sequence[k - 1]][sequence[k]] = confirmed(legs[k]);
    }
    toDestination[sequence[sequence.length - 1]] = confirmed(
      legs[sequence.length],
    );
  }
  return { ...graph, direct, fromOrigin, toDestination, between };
}
