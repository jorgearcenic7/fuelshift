import {
  isRefuelFuel,
  quantityUnit,
  type RefuelFuel,
} from "@/domain/refuel/economics";
import { FUEL_LABELS, type FuelCode } from "@/domain/stations";
import { minStopPurchase } from "@/domain/trip-plan/refuel-policy";
import {
  TRIP_VEHICLE_LIMITS,
  validateTripVehicle,
  type TripConditions,
  type TripVehicle,
} from "@/domain/trip-plan/vehicle";

/**
 * Vehículo del planificador de rutas, guardado solo en el navegador. Recoge lo
 * que necesita el optimizador de varias paradas (depósito, consumo y reserva)
 * y dos datos del viaje que conviene recordar: el combustible al salir, en
 * porcentaje del depósito, y si en cada parada se llena el depósito.
 *
 * Cantidades en la unidad del precio del combustible (litros o kilos).
 */
export interface RouteVehicle {
  fuel: RefuelFuel;
  tankCapacity: number;
  consumptionPer100Km: number;
  /** Mínimo que debe quedar, también al llegar (excepción: ADR 0025). */
  reserve: number;
  /** Combustible al salir, en porcentaje del depósito (0–100). */
  initialPercent: number;
  /** Llenar el depósito en cada parada; si no, se compra lo necesario. */
  fillTank: boolean;
}

/**
 * Tiempo de cada parada, sin el desvío (ADR 0016). Supuestos de FuelShift, no
 * datos oficiales:
 * - productos en litros: 4 min fijos (entrar, pagar y salir) más el llenado a
 *   35 L/min, el valor bajo de los surtidores habituales de turismos;
 * - productos en kilos (GNC, GNL): sin un caudal fiable, 5 min fijos.
 */
export const ROUTE_REFUEL_BASE_SECONDS = 4 * 60;
export const ROUTE_PUMP_LITRES_PER_MINUTE = 35;
export const ROUTE_REFUEL_FIXED_SECONDS = 5 * 60;

/** Lo mínimo que se propone comprar en una parada con este vehículo. */
export function vehicleMinPurchase(vehicle: RouteVehicle): number {
  return minStopPurchase(vehicle.tankCapacity, vehicle.reserve);
}

export const DEFAULT_ROUTE_VEHICLE: RouteVehicle = {
  fuel: "gasoline_95_e5",
  tankCapacity: 50,
  consumptionPer100Km: 6.5,
  reserve: 5,
  initialPercent: 50,
  fillTank: false,
};

export const ROUTE_VEHICLE_LIMITS = {
  tankCapacity: TRIP_VEHICLE_LIMITS.tankCapacity,
  consumptionPer100Km: TRIP_VEHICLE_LIMITS.consumptionPer100Km,
  reserve: TRIP_VEHICLE_LIMITS.reserve,
  initialPercent: { min: 0, max: 100 },
} as const;

export type RouteVehicleField = keyof typeof ROUTE_VEHICLE_LIMITS;

export const VEHICLE_STORAGE_KEY = "fuelshift:vehiculo";

/** Combustibles de automoción, en el orden de la lista de MITECO. */
export const ROUTE_FUELS = (Object.keys(FUEL_LABELS) as FuelCode[]).filter(
  isRefuelFuel,
) as RefuelFuel[];

/** Datos para el optimizador: la reserva de llegada es la misma que la del trayecto. */
export function toTripVehicle(vehicle: RouteVehicle): TripVehicle {
  return {
    fuel: vehicle.fuel,
    tankCapacity: vehicle.tankCapacity,
    consumptionPer100Km: vehicle.consumptionPer100Km,
    reserve: vehicle.reserve,
    arrivalReserve: vehicle.reserve,
    ...(quantityUnit(vehicle.fuel) === "L"
      ? {
          refuelSeconds: ROUTE_REFUEL_BASE_SECONDS,
          refuelUnitsPerMinute: ROUTE_PUMP_LITRES_PER_MINUTE,
        }
      : {
          refuelSeconds: ROUTE_REFUEL_FIXED_SECONDS,
          refuelUnitsPerMinute: null,
        }),
    maxStops: null,
    minPurchase: vehicleMinPurchase(vehicle),
    fillTank: vehicle.fillTank,
  };
}

export function toTripConditions(vehicle: RouteVehicle): TripConditions {
  // Se redondea a centésimas: el porcentaje no tiene más precisión y así dos
  // vehículos equivalentes producen la misma clave de planificación.
  return {
    initialFuel:
      Math.round(vehicle.tankCapacity * vehicle.initialPercent) / 100,
  };
}

/** Campos fuera de rango o incoherentes (reserva igual o mayor que el depósito). */
export function findInvalidVehicleFields(
  vehicle: RouteVehicle,
): RouteVehicleField[] {
  const invalid = new Set<RouteVehicleField>();
  for (const field of Object.keys(
    ROUTE_VEHICLE_LIMITS,
  ) as RouteVehicleField[]) {
    const value = vehicle[field];
    const { min, max } = ROUTE_VEHICLE_LIMITS[field];
    if (!Number.isFinite(value) || value < min || value > max) {
      invalid.add(field);
    }
  }
  if (invalid.size === 0) {
    for (const issue of validateTripVehicle(toTripVehicle(vehicle))) {
      if (issue.field === "reserve" || issue.field === "arrivalReserve") {
        invalid.add("reserve");
      } else if (issue.field in ROUTE_VEHICLE_LIMITS) {
        invalid.add(issue.field as RouteVehicleField);
      }
    }
  }
  return [...invalid];
}

/**
 * Campo retirado que la versión anterior exige: sin él, una pestaña antigua
 * descartaría el vehículo guardado.
 */
export const LEGACY_VEHICLE_FIELDS = { avoidSmallStops: true } as const;

export function serializeVehicle(vehicle: RouteVehicle): string {
  return JSON.stringify({
    version: 2,
    fuel: vehicle.fuel,
    tankCapacity: vehicle.tankCapacity,
    consumptionPer100Km: vehicle.consumptionPer100Km,
    reserve: vehicle.reserve,
    initialPercent: vehicle.initialPercent,
    fillTank: vehicle.fillTank,
    ...LEGACY_VEHICLE_FIELDS,
  });
}

function knownFuel(value: unknown): RefuelFuel | null {
  return typeof value === "string" &&
    Object.hasOwn(FUEL_LABELS, value) &&
    isRefuelFuel(value as FuelCode)
    ? (value as RefuelFuel)
    : null;
}

/**
 * Lee lo guardado con la misma validación que el formulario: cualquier valor
 * ausente, ajeno o fuera de rango descarta todo el registro. La versión 1
 * (motor de una parada) solo conservaba combustible, cantidad y consumo: se
 * mantienen combustible y consumo y el resto toma los valores por defecto.
 *
 * Los registros de las versiones 1 y 2 no llevan discriminante de energía y
 * son siempre de combustión (ADR 0011). Un registro que declare otra energía
 * no se reinterpreta como combustión: se ignora sin borrarlo, porque solo se
 * escribe al guardar el formulario.
 */
export function parseVehicle(raw: string | null): RouteVehicle | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.kind !== undefined && record.kind !== "combustion") return null;
  const fuel = knownFuel(record.fuel);
  if (!fuel || typeof record.consumptionPer100Km !== "number") return null;

  let vehicle: RouteVehicle;
  if (record.version === 1) {
    vehicle = {
      ...DEFAULT_ROUTE_VEHICLE,
      fuel,
      consumptionPer100Km: record.consumptionPer100Km,
    };
  } else if (
    record.version === 2 &&
    typeof record.tankCapacity === "number" &&
    typeof record.reserve === "number" &&
    typeof record.initialPercent === "number"
  ) {
    vehicle = {
      fuel,
      tankCapacity: record.tankCapacity,
      consumptionPer100Km: record.consumptionPer100Km,
      reserve: record.reserve,
      initialPercent: record.initialPercent,
      // Ausente en los vehículos guardados antes de existir la opción.
      fillTank: record.fillTank === true,
    };
  } else {
    return null;
  }
  return findInvalidVehicleFields(vehicle).length === 0 ? vehicle : null;
}
