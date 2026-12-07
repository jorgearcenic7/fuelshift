import {
  currentOf,
  legacyPowerConsistency,
  POWER_CONSISTENCY_STATES,
  type PowerConsistency,
  type PowerType,
} from "@/domain/charging";
import { assertElectricVehicle, type ElectricVehicle } from "./vehicle";
import { text } from "./validation";

export interface ConnectorIdentity {
  siteId: string;
  evseId: string;
  connectorId: string;
  operatorId: string;
}

export interface ElectricConnector extends ConnectorIdentity {
  standard: string;
  powerType: PowerType;
  maxPowerKw: number | null;
  schemaVersion: "1.1.0" | "1.2.0";
  powerInconsistent: boolean;
  /** Obligatorio para 1.2.0; 1.1.0 se adapta únicamente desde su booleano. */
  powerConsistency?: PowerConsistency;
  provenance: { source: string; generation: string; retrievedAt: string };
}

export type ConnectorUnavailableReason =
  | "inconsistent-power"
  | "incompatible-connector"
  | "ac-disabled"
  | "ac-only"
  | "missing-connector-power"
  | "missing-vehicle-power";

export function connectorConsistency(
  connector: ElectricConnector,
): PowerConsistency {
  for (const field of [
    "siteId",
    "evseId",
    "connectorId",
    "operatorId",
    "standard",
  ] as const)
    text(connector[field], field);
  for (const field of ["source", "generation", "retrievedAt"] as const)
    text(connector.provenance[field], field);
  if (typeof connector.powerInconsistent !== "boolean")
    throw new RangeError("powerInconsistent");
  if (
    ![
      "DC",
      "AC_1_PHASE",
      "AC_2_PHASE",
      "AC_2_PHASE_SPLIT",
      "AC_3_PHASE",
    ].includes(connector.powerType)
  )
    throw new RangeError("powerType");
  if (connector.schemaVersion === "1.1.0")
    return legacyPowerConsistency(connector.powerInconsistent);
  const state = connector.powerConsistency;
  if (
    connector.schemaVersion !== "1.2.0" ||
    state === undefined ||
    !POWER_CONSISTENCY_STATES.includes(state) ||
    (state === "inconsistent") !== connector.powerInconsistent ||
    (currentOf(connector.powerType) === "AC" && state === "consistent")
  )
    throw new RangeError("powerConsistency: contrato contradictorio");
  return state;
}

export type ConnectorAssessment = {
  connector: ElectricConnector;
  consistency: PowerConsistency;
} & (
  | { usable: false; reason: ConnectorUnavailableReason }
  | {
      usable: true;
      current: "AC" | "DC";
      connectorPowerKw: number;
      vehicleMaxKw: number;
    }
);

/** Nunca toma el estándar de un conector y la potencia de otro. No fusiona IDs. */
export function assessConnector(
  vehicle: ElectricVehicle,
  connector: ElectricConnector,
  includeAc = false,
): ConnectorAssessment {
  assertElectricVehicle(vehicle);
  if (typeof includeAc !== "boolean") throw new RangeError("includeAc");
  const consistency = connectorConsistency(connector);
  const base = { connector, consistency };
  const unavailable = (
    reason: ConnectorUnavailableReason,
  ): ConnectorAssessment => ({
    ...base,
    usable: false,
    reason,
  });
  if (consistency === "inconsistent") return unavailable("inconsistent-power");
  if (!vehicle.connectorStandards.includes(connector.standard))
    return unavailable("incompatible-connector");
  const current = currentOf(connector.powerType);
  if (current === "DC" && vehicle.acOnly) return unavailable("ac-only");
  if (current === "AC" && !vehicle.acOnly && !includeAc)
    return unavailable("ac-disabled");
  const connectorPowerKw = connector.maxPowerKw;
  if (
    connectorPowerKw === null ||
    !Number.isFinite(connectorPowerKw) ||
    connectorPowerKw <= 0
  )
    return unavailable("missing-connector-power");
  const vehicleMaxKw =
    current === "DC" ? vehicle.dcMaxPowerKw : vehicle.acMaxPowerKw;
  if (vehicleMaxKw === null) return unavailable("missing-vehicle-power");
  return { ...base, usable: true, current, connectorPowerKw, vehicleMaxKw };
}
