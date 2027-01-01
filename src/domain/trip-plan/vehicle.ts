import {
  isRefuelFuel,
  REFUEL_INPUT_LIMITS,
  type RefuelFuel,
} from "@/domain/refuel/economics";
import type { InputLimit } from "@/domain/energy-comparison";
import type { FuelCode } from "@/domain/stations";

/**
 * Vehículo de combustión para el optimizador de varias paradas. Cantidades en
 * la unidad del precio del producto (litros o kilos, `quantityUnit`), consumo
 * en esa unidad por cada 100 km y tiempos en segundos.
 *
 * Se separa lo que se guarda como preferencia del vehículo de lo que cambia en
 * cada viaje (combustible inicial y margen de tiempo), para que la interfaz
 * solo pregunte esto último.
 */
export interface TripVehicle {
  fuel: RefuelFuel;
  tankCapacity: number;
  consumptionPer100Km: number;
  /**
   * Mínimo que debe quedar en el depósito. Solo se gasta para llegar a la
   * primera gasolinera si no hay otra forma (ADR 0025).
   */
  reserve: number;
  /** Mínimo al llegar; nunca inferior a `reserve`. */
  arrivalReserve: number;
  /** Parte fija de cada parada (entrar, pagar y salir), sin el desvío. */
  refuelSeconds: number;
  /**
   * Caudal del surtidor en la unidad del producto por minuto (ADR 0016). La
   * parada dura `refuelSeconds` más lo que tarda en cargar lo comprado.
   * null o ausente: la parada dura solo `refuelSeconds`.
   */
  refuelUnitsPerMinute?: number | null;
  /** Paradas máximas; null, sin límite propio (el motor aplica el suyo). */
  maxStops: number | null;
  /** Cantidad mínima que merece una parada; ausente, sin mínimo. */
  minPurchase?: number;
  /** Llenar el depósito en cada parada en lugar de comprar lo necesario. */
  fillTank?: boolean;
}

export interface TripConditions {
  /** Combustible disponible al salir, ya convertido a la unidad del producto. */
  initialFuel: number;
}

/** Formas previstas de indicar el combustible inicial en la interfaz. */
export type InitialFuelInput =
  | { kind: "amount"; value: number }
  | { kind: "percent"; value: number }
  | { kind: "fraction"; numerator: number; denominator: number };

export const TRIP_VEHICLE_LIMITS = {
  tankCapacity: { min: 5, max: 250 },
  consumptionPer100Km: REFUEL_INPUT_LIMITS.consumptionPer100Km,
  reserve: { min: 0, max: 100 },
  arrivalReserve: { min: 0, max: 250 },
  refuelSeconds: { min: 0, max: 3600 },
  refuelUnitsPerMinute: { min: 1, max: 200 },
  // Igual que las paradas que admite la validación del Worker (ADR 0008).
  maxStops: { min: 0, max: 4, integer: true },
} as const satisfies Record<string, InputLimit>;

/** Valor de partida de la estrategia equilibrada, configurable en la interfaz. */
export const DEFAULT_BALANCED_EXTRA_SECONDS = 15 * 60;

/**
 * Paradas que explora el motor cuando el usuario no fija un máximo. Coincide
 * con las paradas de `/v1/route`: un itinerario más largo nunca podría
 * validarse. Cuatro paradas cubren cualquier viaje peninsular habitual.
 */
export const ENGINE_MAX_STOPS = 4;

export type VehicleField = keyof Omit<TripVehicle, "fuel"> | "fuel";
export type ConditionField = keyof TripConditions;

export type InputIssue =
  | "not-finite"
  | "out-of-range"
  | "not-integer"
  | "unsupported-fuel"
  /** Incoherente con otro campo (reserva mayor que el depósito, etc.). */
  | "relation";

export interface FieldIssue<F extends string> {
  field: F;
  issue: InputIssue;
}

function checkLimit<F extends string>(
  field: F,
  value: number,
  limit: InputLimit,
): FieldIssue<F> | null {
  if (!Number.isFinite(value)) return { field, issue: "not-finite" };
  if (limit.integer && !Number.isInteger(value)) {
    return { field, issue: "not-integer" };
  }
  if (value < limit.min || value > limit.max) {
    return { field, issue: "out-of-range" };
  }
  return null;
}

export function validateTripVehicle(
  vehicle: TripVehicle,
): FieldIssue<VehicleField>[] {
  const issues: FieldIssue<VehicleField>[] = [];
  if (!isRefuelFuel(vehicle.fuel as FuelCode)) {
    issues.push({ field: "fuel", issue: "unsupported-fuel" });
  }
  for (const field of [
    "tankCapacity",
    "consumptionPer100Km",
    "reserve",
    "arrivalReserve",
    "refuelSeconds",
  ] as const) {
    const issue = checkLimit(field, vehicle[field], TRIP_VEHICLE_LIMITS[field]);
    if (issue) issues.push(issue);
  }
  if (
    vehicle.refuelUnitsPerMinute !== undefined &&
    vehicle.refuelUnitsPerMinute !== null
  ) {
    const issue = checkLimit(
      "refuelUnitsPerMinute",
      vehicle.refuelUnitsPerMinute,
      TRIP_VEHICLE_LIMITS.refuelUnitsPerMinute,
    );
    if (issue) issues.push(issue);
  }
  if (
    vehicle.minPurchase !== undefined &&
    !(vehicle.minPurchase >= 0 && vehicle.minPurchase <= vehicle.tankCapacity)
  ) {
    issues.push({ field: "minPurchase", issue: "out-of-range" });
  }
  if (vehicle.maxStops !== null) {
    const issue = checkLimit(
      "maxStops",
      vehicle.maxStops,
      TRIP_VEHICLE_LIMITS.maxStops,
    );
    if (issue) issues.push(issue);
  }
  if (issues.length > 0) return issues;

  // Relaciones: la reserva debe dejar depósito útil y la de llegada no puede
  // ser menor que la del trayecto, porque la llegada es un punto del trayecto.
  if (vehicle.reserve >= vehicle.tankCapacity) {
    issues.push({ field: "reserve", issue: "relation" });
  }
  if (
    vehicle.arrivalReserve < vehicle.reserve ||
    vehicle.arrivalReserve > vehicle.tankCapacity
  ) {
    issues.push({ field: "arrivalReserve", issue: "relation" });
  }
  return issues;
}

export function validateTripConditions(
  conditions: TripConditions,
  vehicle: TripVehicle,
): FieldIssue<ConditionField>[] {
  const { initialFuel } = conditions;
  if (!Number.isFinite(initialFuel)) {
    return [{ field: "initialFuel", issue: "not-finite" }];
  }
  if (initialFuel < 0 || initialFuel > vehicle.tankCapacity) {
    return [{ field: "initialFuel", issue: "out-of-range" }];
  }
  // Salir por debajo de la reserva no es un dato inválido: es un viaje
  // inviable con esa restricción, y el motor lo devuelve tipado.
  return [];
}

/**
 * Convierte la forma elegida por el usuario a la unidad del producto. Devuelve
 * null si el valor no es interpretable o queda fuera del depósito.
 */
export function resolveInitialFuel(
  input: InitialFuelInput,
  tankCapacity: number,
): number | null {
  if (!Number.isFinite(tankCapacity) || tankCapacity <= 0) return null;
  let amount: number;
  switch (input.kind) {
    case "amount":
      amount = input.value;
      break;
    case "percent":
      amount = (input.value / 100) * tankCapacity;
      break;
    case "fraction":
      if (
        !Number.isInteger(input.numerator) ||
        !Number.isInteger(input.denominator) ||
        input.denominator <= 0
      ) {
        return null;
      }
      amount = (input.numerator / input.denominator) * tankCapacity;
      break;
  }
  if (!Number.isFinite(amount) || amount < 0 || amount > tankCapacity) {
    return null;
  }
  return amount;
}
