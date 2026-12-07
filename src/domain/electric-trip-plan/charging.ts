import {
  assessConnector,
  type ElectricConnector,
  type ConnectorAssessment,
} from "./connectors";
import {
  acChargeSeconds,
  calibratedDcReferenceKw,
  CHARGING_EFFICIENCY,
  CHARGING_STOP_SECONDS,
  dcChargeSeconds,
} from "./curves";
import { assertElectricVehicle, type ElectricVehicle } from "./vehicle";
import { nonNegative, positive, stateOfCharge } from "./validation";

export type ChargingWarning =
  | "model-not-manufacturer-curve"
  | "assumed-90-percent-efficiency"
  | "unknown-vehicle-power-reference-side"
  | "unverified-connector-power"
  | "estimated-without-10-80"
  | "10-80-exceeds-vehicle-limit";

export const NO_DC_TIME_NOTICE =
  "Tiempo estimado sin dato 10–80 %; referencia basada en la potencia máxima indicada";

export function dcReference(vehicle: ElectricVehicle) {
  assertElectricVehicle(vehicle);
  if (vehicle.acOnly || vehicle.dcMaxPowerKw === null)
    throw new RangeError("dcMaxPowerKw: falta una referencia DC utilizable");
  const seconds = vehicle.chargeSeconds10To80;
  const referenceKw =
    seconds === null
      ? vehicle.dcMaxPowerKw
      : calibratedDcReferenceKw(vehicle.usableCapacityKwh, seconds);
  return {
    referenceKw,
    origin:
      seconds === null
        ? ("vehicle-max-assumption" as const)
        : ("user-10-80" as const),
    seconds10To80: seconds,
    source: vehicle.chargeTimeSource,
    exceedsVehicleLimit: referenceKw > vehicle.dcMaxPowerKw,
    notice: seconds === null ? NO_DC_TIME_NOTICE : null,
  };
}

export interface ChargingSession {
  status: "estimated";
  assessment: Extract<ConnectorAssessment, { usable: true }>;
  fromSoc: number;
  toSoc: number;
  storedKwh: number;
  suppliedKwh: number;
  lossesKwh: number;
  activeSeconds: number;
  operationalSeconds: number;
  totalSeconds: number;
  isChargingStop: boolean;
  efficiency: typeof CHARGING_EFFICIENCY;
  reference: ReturnType<typeof dcReference> | null;
  warnings: readonly ChargingWarning[];
}

/** Balance de una sesión, sin colas, desvíos, temperatura ni disponibilidad real. */
export function estimateChargingSession(
  vehicle: ElectricVehicle,
  connector: ElectricConnector,
  fromSoc: number,
  toSoc: number,
  includeAc = false,
):
  | ChargingSession
  | { status: "unavailable"; assessment: ConnectorAssessment } {
  stateOfCharge(fromSoc);
  stateOfCharge(toSoc);
  if (toSoc < fromSoc) throw new RangeError("toSoc: inferior a fromSoc");
  const assessment = assessConnector(vehicle, connector, includeAc);
  if (!assessment.usable) return { status: "unavailable", assessment };
  const storedKwh = nonNegative(
    (toSoc - fromSoc) * vehicle.usableCapacityKwh,
    "storedKwh",
  );
  const suppliedKwh = nonNegative(
    storedKwh / CHARGING_EFFICIENCY,
    "suppliedKwh",
  );
  if (toSoc > fromSoc) positive(storedKwh, "storedKwh");
  const reference = assessment.current === "DC" ? dcReference(vehicle) : null;
  const interval = {
    capacityKwh: vehicle.usableCapacityKwh,
    fromSoc,
    toSoc,
    vehicleMaxKw: assessment.vehicleMaxKw,
    connectorKw: assessment.connectorPowerKw,
  };
  const activeSeconds = reference
    ? dcChargeSeconds({
        ...interval,
        referenceKw: reference.referenceKw,
        tau: vehicle.taperAtFull,
      })
    : acChargeSeconds(interval);
  const operationalSeconds = storedKwh > 0 ? CHARGING_STOP_SECONDS : 0;
  const warnings: ChargingWarning[] = [
    "model-not-manufacturer-curve",
    "assumed-90-percent-efficiency",
  ];
  if (vehicle.powerReferenceSide === "unknown")
    warnings.push("unknown-vehicle-power-reference-side");
  if (assessment.consistency === "unverified")
    warnings.push("unverified-connector-power");
  if (reference?.notice) warnings.push("estimated-without-10-80");
  if (reference?.exceedsVehicleLimit)
    warnings.push("10-80-exceeds-vehicle-limit");
  return {
    status: "estimated",
    assessment,
    fromSoc,
    toSoc,
    storedKwh,
    suppliedKwh,
    lossesKwh: suppliedKwh - storedKwh,
    activeSeconds,
    operationalSeconds,
    totalSeconds: nonNegative(
      activeSeconds + operationalSeconds,
      "totalSeconds",
    ),
    isChargingStop: storedKwh > 0,
    efficiency: CHARGING_EFFICIENCY,
    reference,
    warnings,
  };
}
