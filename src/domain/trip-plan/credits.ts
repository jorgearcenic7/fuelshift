/**
 * Créditos de Geoapify que consume una planificación, para el presupuesto por
 * itinerario del navegador y para comparar modelos. Fórmulas consultadas el
 * 29 de noviembre de 2026 (https://www.geoapify.com/pricing-details/,
 * https://apidocs.geoapify.com/docs/routing/ y /route-matrix/):
 * - ruta: puntos − 1, más 1 por cada 500 km de la longitud total si supera 500 km;
 * - matriz: max(N, M) × min(N, M, 10), más floor(distancia / 500 km) por cada
 *   distancia devuelta.
 *
 * El Worker liquida con sus propias fórmulas (`workers/routing/src/costs.ts`) y
 * es la única autoridad: este presupuesto limita lo que el navegador pide, no
 * sustituye las protecciones del servidor.
 */
const SURCHARGE_METERS = 500_000;

export const surcharge = (meters: number) =>
  Math.floor(Math.max(0, meters) / SURCHARGE_METERS);

export function routeCredits(
  waypoints: number,
  distanceMeters: number,
): number {
  return waypoints - 1 + surcharge(distanceMeters);
}

export function matrixCredits(
  sources: number,
  targets: number,
  distances: readonly (number | null)[],
): number {
  const base = Math.max(sources, targets) * Math.min(sources, targets, 10);
  return (
    base +
    distances.reduce<number>(
      (sum, d) => sum + (d === null ? 0 : surcharge(d)),
      0,
    )
  );
}

/**
 * Estimación previa de una operación `legs` (1 × N y N × 1) a partir de la
 * posición de cada punto en el trazado. Las distancias reales por carretera
 * son algo mayores, así que el recargo real puede superar al estimado.
 */
export function estimateLegsCredits(
  routeMeters: number,
  alongMeters: readonly number[],
): number {
  const n = alongMeters.length;
  if (n === 0) return 0;
  return (
    2 * n +
    alongMeters.reduce(
      (sum, x) => sum + surcharge(x) + surcharge(routeMeters - x),
      0,
    )
  );
}

export interface PlanBudgetLimits {
  /** Presupuesto preventivo del plan; los recargos reales pueden exceder la estimación. */
  maxCredits: number;
  /** Rutas completas para validar itinerarios por planificación. */
  maxValidations: number;
}

export const DEFAULT_PLAN_BUDGET: PlanBudgetLimits = {
  maxCredits: 70,
  maxValidations: 2,
};

export type CreditOperation = "route" | "legs" | "validation";

export interface CreditRecord {
  operation: CreditOperation;
  /** Créditos medidos con la respuesta, o el mínimo seguro si la llamada falló. */
  credits: number;
  measured: boolean;
}

/** Contabilidad de una planificación; inmutable para poder recalcular en local. */
export interface CreditLedger {
  limits: PlanBudgetLimits;
  records: readonly CreditRecord[];
}

export const spentCredits = (ledger: CreditLedger) =>
  ledger.records.reduce((sum, record) => sum + record.credits, 0);

export const validationsUsed = (ledger: CreditLedger) =>
  ledger.records.filter((record) => record.operation === "validation").length;

export function canAfford(ledger: CreditLedger, estimate: number): boolean {
  return spentCredits(ledger) + estimate <= ledger.limits.maxCredits;
}

export function record(
  ledger: CreditLedger,
  entry: CreditRecord,
): CreditLedger {
  return { ...ledger, records: [...ledger.records, entry] };
}

/** Una validación descartada sigue gastando; el prefijo ya estaba en el plan. */
export function mergeValidationCredits(
  current: CreditLedger,
  started: CreditLedger,
  completed: CreditLedger,
): CreditLedger {
  return {
    ...current,
    records: [
      ...current.records,
      ...completed.records.slice(started.records.length),
    ],
  };
}
