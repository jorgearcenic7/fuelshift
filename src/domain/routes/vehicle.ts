import {
  findInvalidRefuelInputs,
  isRefuelFuel,
  type RefuelAssumptions,
  type RefuelFuel,
} from "@/domain/refuel/economics";
import { FUEL_LABELS, type FuelCode } from "@/domain/stations";

/**
 * Vehículo del planificador de rutas. En esta versión solo recoge los datos
 * que usa el motor de una parada (combustible, cantidad y consumo); la
 * capacidad del depósito y la reserva llegarán con el optimizador de varias
 * paradas. Se guarda únicamente en el navegador.
 */
export type RouteVehicle = RefuelAssumptions;

export const DEFAULT_ROUTE_VEHICLE: RouteVehicle = {
  fuel: "gasoline_95_e5",
  quantity: 40,
  consumptionPer100Km: 6.5,
};

export const VEHICLE_STORAGE_KEY = "fuelshift:vehiculo";

/** Combustibles de automoción, en el orden de la lista de MITECO. */
export const ROUTE_FUELS = (Object.keys(FUEL_LABELS) as FuelCode[]).filter(
  isRefuelFuel,
) as RefuelFuel[];

export function serializeVehicle(vehicle: RouteVehicle): string {
  return JSON.stringify({
    version: 1,
    fuel: vehicle.fuel,
    quantity: vehicle.quantity,
    consumptionPer100Km: vehicle.consumptionPer100Km,
  });
}

/**
 * Lee lo guardado con la misma validación que un formulario: cualquier valor
 * ausente, ajeno o fuera de rango descarta todo el registro.
 */
export function parseVehicle(raw: string | null): RouteVehicle | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.fuel !== "string" ||
    !Object.hasOwn(FUEL_LABELS, record.fuel) ||
    !isRefuelFuel(record.fuel as FuelCode) ||
    typeof record.quantity !== "number" ||
    typeof record.consumptionPer100Km !== "number"
  ) {
    return null;
  }
  const vehicle: RouteVehicle = {
    fuel: record.fuel as RefuelFuel,
    quantity: record.quantity,
    consumptionPer100Km: record.consumptionPer100Km,
  };
  return findInvalidRefuelInputs(vehicle).length === 0 ? vehicle : null;
}
