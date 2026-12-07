import type { TripConditions, TripVehicle } from "./vehicle";

/**
 * Entrada del planificador discriminada por energía (ADR 0011). Cada rama
 * lleva solo sus magnitudes y unidades:
 * - combustión: litros o kilos (la unidad del precio del producto), esa unidad
 *   por cada 100 km y segundos;
 * - eléctrico: kWh, kWh por cada 100 km, fracciones de carga entre 0 y 1, kW
 *   y segundos.
 * Ningún campo se reinterpreta en la otra rama: no se convierten litros en
 * capacidad de batería ni porcentajes de depósito en estado de carga.
 */
export type EnergyKind = "combustion" | "electric";

export interface CombustionPlanInput {
  kind: "combustion";
  vehicle: TripVehicle;
  conditions: TripConditions;
}

/**
 * Vehículo eléctrico con las entradas aprobadas en la ADR 0011 (D2). Es solo
 * el contrato de tipos: su validación, la curva y la compatibilidad de
 * conectores pertenecen al dominio eléctrico, y hasta entonces ningún cálculo
 * lo consume.
 */
export interface ElectricVehicleInput {
  /** Capacidad útil de la batería, kWh. */
  usableCapacityKwh: number;
  /** Consumo desde batería, kWh por cada 100 km. */
  consumptionKwhPer100Km: number;
  /** Mínimo durante el trayecto y al llegar, fracción de la capacidad útil (0–1). */
  reserveStateOfCharge: number;
  /** Estándares de conector que admite el vehículo, como los publica RIPREE. */
  connectorStandards: readonly string[];
  /** Potencia DC máxima del vehículo, kW; null si no carga en DC. */
  dcMaxPowerKw: number | null;
  /** Potencia del cargador embarcado AC, kW; null si no consta. */
  acMaxPowerKw: number | null;
  /** Declarado expresamente solo AC: la ausencia de un dato DC no basta. */
  acOnly: boolean;
  /** Tiempo 10–80 % de carga efectiva en segundos, aportado por el usuario. */
  chargeSeconds10To80: number | null;
  /** τ: fracción de la potencia de referencia al 100 % (0 < τ ≤ 1), supuesto. */
  taperAtFull: number;
}

export interface ElectricTripConditions {
  /** Estado de carga al salir, fracción de la capacidad útil (0–1). */
  initialStateOfCharge: number;
  /** Incluir puntos AC voluntariamente en un vehículo con DC (modo avanzado). */
  includeAc: boolean;
}

export interface ElectricPlanInput {
  kind: "electric";
  vehicle: ElectricVehicleInput;
  conditions: ElectricTripConditions;
}

export type PlanInput = CombustionPlanInput | ElectricPlanInput;

export type EngineAvailability =
  | { kind: "combustion"; status: "available" }
  | { kind: "electric"; status: "unavailable"; reason: "engine-pending" };

/**
 * Punto de entrada de cada motor. Solo existe el de combustión
 * (`createTripPlanner`). El eléctrico se declara no disponible: no consulta
 * rutas, no gasta créditos y no devuelve itinerarios, ni siquiera estimados.
 * Su motor se conectará a la misma orquestación (`orchestration.ts` y
 * `coordinator.ts`) cuando exista; se elige uno por petición, nunca ambos.
 */
export function engineAvailability(kind: EnergyKind): EngineAvailability {
  switch (kind) {
    case "combustion":
      return { kind, status: "available" };
    case "electric":
      return { kind, status: "unavailable", reason: "engine-pending" };
  }
}
