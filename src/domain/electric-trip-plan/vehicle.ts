import type {
  ElectricTripConditions,
  ElectricVehicleInput,
} from "@/domain/trip-plan/engines";
import { nonNegative, positive, stateOfCharge, text } from "./validation";

export const DEFAULT_TAPER_AT_FULL = 0.25;

/** Magnitudes eléctricas, sin persistencia ni conversión de vehículos de combustión. */
export interface ElectricVehicle extends ElectricVehicleInput {
  /** Lado declarado para las potencias aportadas; desconocido implica limitación. */
  powerReferenceSide: "vehicle-input" | "unknown";
  /** Procedencia aportada por el usuario del tiempo DC, nunca certificada aquí. */
  chargeTimeSource: string | null;
}

export function assertElectricVehicle(vehicle: ElectricVehicle): void {
  positive(vehicle.usableCapacityKwh, "usableCapacityKwh");
  positive(vehicle.consumptionKwhPer100Km, "consumptionKwhPer100Km");
  stateOfCharge(vehicle.reserveStateOfCharge);
  if (positive(vehicle.taperAtFull, "taperAtFull") > 1)
    throw new RangeError("taperAtFull: debe ser ≤ 1");
  for (const field of ["dcMaxPowerKw", "acMaxPowerKw"] as const)
    if (vehicle[field] !== null) positive(vehicle[field], field);
  if (typeof vehicle.acOnly !== "boolean") throw new RangeError("acOnly");
  if (vehicle.acOnly && vehicle.dcMaxPowerKw !== null)
    throw new RangeError("acOnly: incompatible con potencia DC");
  if (!vehicle.connectorStandards.length)
    throw new RangeError("connectorStandards: falta un conector");
  vehicle.connectorStandards.forEach((value) =>
    text(value, "connectorStandards"),
  );
  if (!["vehicle-input", "unknown"].includes(vehicle.powerReferenceSide))
    throw new RangeError("powerReferenceSide: referencia incompatible");
  if (vehicle.chargeSeconds10To80 !== null) {
    positive(vehicle.chargeSeconds10To80, "chargeSeconds10To80");
    text(vehicle.chargeTimeSource as string, "chargeTimeSource");
    if (vehicle.acOnly) throw new RangeError("chargeSeconds10To80: solo DC");
  } else if (vehicle.chargeTimeSource !== null) {
    throw new RangeError("chargeTimeSource: falta el tiempo DC");
  }
}

export function createElectricVehicle(
  input: Omit<ElectricVehicle, "taperAtFull"> & { taperAtFull?: number },
): ElectricVehicle {
  const vehicle = {
    ...input,
    taperAtFull:
      input.taperAtFull === undefined
        ? DEFAULT_TAPER_AT_FULL
        : input.taperAtFull,
    connectorStandards: [...input.connectorStandards],
  };
  assertElectricVehicle(vehicle);
  return vehicle;
}

export function assertElectricConditions(
  vehicle: ElectricVehicle,
  conditions: ElectricTripConditions,
): void {
  assertElectricVehicle(vehicle);
  stateOfCharge(conditions.initialStateOfCharge);
  if (conditions.initialStateOfCharge < vehicle.reserveStateOfCharge)
    throw new RangeError("initialStateOfCharge: inferior a la reserva");
  if (typeof conditions.includeAc !== "boolean")
    throw new RangeError("includeAc");
}

/** El consumo ya procede de batería; no se aplica el rendimiento de recarga. */
export function energyForDistanceKwh(
  vehicle: ElectricVehicle,
  distanceKm: number,
): number {
  assertElectricVehicle(vehicle);
  nonNegative(distanceKm, "distanceKm");
  return nonNegative(
    (distanceKm / 100) * vehicle.consumptionKwhPer100Km,
    "energyKwh",
  );
}

/** Autonomía hasta la reserva, con las entradas del usuario, no una homologación. */
export function availableRangeKm(
  vehicle: ElectricVehicle,
  soc: number,
): number {
  assertElectricVehicle(vehicle);
  stateOfCharge(soc);
  const initialKwh = soc * vehicle.usableCapacityKwh;
  const reserveKwh = vehicle.reserveStateOfCharge * vehicle.usableCapacityKwh;
  const availableKwh = Math.max(0, initialKwh - reserveKwh);
  const range = nonNegative(
    (availableKwh / vehicle.consumptionKwhPer100Km) * 100,
    "rangeKm",
  );
  const consumed = energyForDistanceKwh(vehicle, range);
  // La conversión inversa puede superar la reserva por unos ULP. Solo en ese
  // caso se reduce la distancia; nunca se añade energía ni se relaja la reserva.
  return consumed > availableKwh || initialKwh - consumed < reserveKwh
    ? range * (1 - 4 * Number.EPSILON)
    : range;
}

export function travelEnergy(
  vehicle: ElectricVehicle,
  fromSoc: number,
  distanceKm: number,
) {
  stateOfCharge(fromSoc);
  const consumedKwh = energyForDistanceKwh(vehicle, distanceKm);
  const initialKwh = vehicle.usableCapacityKwh * fromSoc;
  const reserveKwh = vehicle.usableCapacityKwh * vehicle.reserveStateOfCharge;
  const remainingKwh = initialKwh - consumedKwh;
  if (remainingKwh < reserveKwh)
    return {
      feasible: false as const,
      consumedKwh,
      missingKwh: nonNegative(reserveKwh - remainingKwh, "missingKwh"),
    };
  return {
    feasible: true as const,
    consumedKwh,
    remainingKwh,
    arrivalStateOfCharge: remainingKwh / vehicle.usableCapacityKwh,
  };
}
