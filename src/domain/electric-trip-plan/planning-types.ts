import type { Coordinates } from "@/domain/stations";
import type { PlanningEdge } from "@/domain/trip-plan/graph";
import type { ElectricConnector } from "./connectors";

/** Una instalación conserva sus opciones reales: ninguna medida se hereda de otra. */
export interface ElectricSite {
  id: string;
  location: Coordinates;
  connectors: readonly ElectricConnector[];
  /** Intervalos absolutos acreditados; ausencia significa horario sin verificar. */
  openingIntervals?: readonly { from: string; to: string }[];
}

export interface ElectricCandidate {
  site: ElectricSite;
  alongKm: number;
  offsetKm: number;
}

export interface ElectricGraph {
  origin?: Coordinates;
  destination?: Coordinates;
  nodes: readonly ElectricCandidate[];
  direct: PlanningEdge | null;
  fromOrigin: readonly (PlanningEdge | null)[];
  toDestination: readonly (PlanningEdge | null)[];
  between: readonly (readonly (PlanningEdge | null)[])[];
}
