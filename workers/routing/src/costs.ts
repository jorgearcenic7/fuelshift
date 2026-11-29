import type { RoadLeg } from "@/domain/refuel/road-routing";
import { distanceInKm, type Coordinates } from "@/domain/stations";

/**
 * Coste en créditos de Geoapify, consultado el 2026-11-26 en
 * https://www.geoapify.com/pricing-details/,
 * https://apidocs.geoapify.com/docs/route-matrix/ y
 * https://apidocs.geoapify.com/docs/routing/:
 *
 * - Matriz: max(N, M) × min(N, M, 10); +1 por cada opción `avoid`
 *   (green_zones, tolls, ferries, highways), +1 por país excluido,
 *   +ceil(lugares evitados / 20), +1 por polígono evitado; y
 *   +floor(distancia / 500 km) por **cada** distancia devuelta.
 * - Ruta: puntos − 1; +1 por opción `avoid`, +1 por polígono o lote de
 *   lugares evitados, +1 por par con `route_details`, +1 por par con
 *   `elevation`; y +floor(distancia / 500 km).
 * - Autocompletado: 1 crédito.
 * - Reintentos: cada intento es una petición nueva y se reserva aparte.
 * - Peticiones fallidas o sin respuesta: Geoapify no publica si las cobra; se
 *   contabilizan como cobradas.
 *
 * La parte fija se conoce antes de llamar. El recargo por distancia no: depende
 * de la ruta que calcule el proveedor (rodeos, ferris, cortes de carretera) y
 * ninguna estimación geográfica lo acota. Por eso matriz y ruta no tienen cota
 * máxima verificable y solo se permiten con la garantía escrita del proveedor
 * de que superar la cuota no genera cargos (ver `chargePolicy`).
 *
 * Desde la ADR 0008 se reserva además una estimación del recargo con la línea
 * recta × `ROAD_DISTANCE_FACTOR`. No es una cota: si el coste real la supera, la
 * liquidación sube; si queda por debajo, la reserva se mantiene (no hay
 * devoluciones de peticiones enviadas). Así el presupuesto corta antes y la
 * diferencia que puede rebasarlo se limita a la de una sola operación, porque
 * solo hay una en curso a la vez.
 */
const SURCHARGE_METERS = 500_000;

/**
 * Relación carretera / línea recta para estimar el recargo antes de llamar.
 * Por encima de lo habitual en la península (≈ 1,2 en Madrid–Barcelona y
 * ≈ 1,3 en A Coruña–Málaga), para errar hacia reservar de más.
 */
export const ROAD_DISTANCE_FACTOR = 1.35;

/** Opciones con recargo. El adaptador actual no envía ninguna. */
export interface GeoapifyModifiers {
  avoidToggles: number;
  excludedCountries: number;
  avoidLocations: number;
  avoidPolygons: number;
  routeDetails: boolean;
  elevation: boolean;
}

export const NO_MODIFIERS: Readonly<GeoapifyModifiers> = {
  avoidToggles: 0,
  excludedCountries: 0,
  avoidLocations: 0,
  avoidPolygons: 0,
  routeDetails: false,
  elevation: false,
};

/**
 * Cota previa a la petición:
 * - `fixed`: el coste es exactamente `credits`, sea cual sea la respuesta;
 * - `unbounded`: `minimumCredits` es seguro, pero el total puede ser mayor
 *   sin límite conocido antes de llamar.
 */
export type CostBound =
  | { kind: "fixed"; credits: number }
  | {
      kind: "unbounded";
      minimumCredits: number;
      /** Mínimo más el recargo estimado; es lo que se reserva. */
      estimatedCredits: number;
    };

const distanceSurcharge = (meters: number) =>
  Math.floor(meters / SURCHARGE_METERS);

export function matrixBaseCredits(sources: number, targets: number): number {
  return Math.max(sources, targets) * Math.min(sources, targets, 10);
}

function matrixModifierCredits(modifiers: GeoapifyModifiers): number {
  return (
    modifiers.avoidToggles +
    modifiers.excludedCountries +
    Math.ceil(modifiers.avoidLocations / 20) +
    modifiers.avoidPolygons
  );
}

function routeModifierCredits(
  modifiers: GeoapifyModifiers,
  pairs: number,
): number {
  return (
    modifiers.avoidToggles +
    modifiers.avoidPolygons +
    (modifiers.avoidLocations > 0 ? 1 : 0) +
    (modifiers.routeDetails ? pairs : 0) +
    (modifiers.elevation ? pairs : 0)
  );
}

/** Distancia estimada por carretera de cada celda, en metros. */
export function matrixCost(
  sources: number,
  targets: number,
  modifiers: GeoapifyModifiers = NO_MODIFIERS,
  estimatedCellMeters: readonly number[] = [],
): CostBound {
  const minimumCredits =
    matrixBaseCredits(sources, targets) + matrixModifierCredits(modifiers);
  return {
    kind: "unbounded",
    minimumCredits,
    estimatedCredits:
      minimumCredits +
      estimatedCellMeters.reduce(
        (sum, meters) => sum + distanceSurcharge(meters),
        0,
      ),
  };
}

export function matrixActualCredits(
  cells: (RoadLeg | null)[][],
  modifiers: GeoapifyModifiers = NO_MODIFIERS,
): number {
  const rows = cells.length;
  const columns = cells[0]?.length ?? 0;
  if (rows === 0 || columns === 0) return 0;
  const surcharge = cells
    .flat()
    .reduce(
      (total, leg) => total + (leg ? distanceSurcharge(leg.distanceMeters) : 0),
      0,
    );
  return (
    matrixBaseCredits(rows, columns) +
    matrixModifierCredits(modifiers) +
    surcharge
  );
}

export function routeCost(
  waypoints: number,
  modifiers: GeoapifyModifiers = NO_MODIFIERS,
  estimatedMeters = 0,
): CostBound {
  const pairs = waypoints - 1;
  const minimumCredits = pairs + routeModifierCredits(modifiers, pairs);
  return {
    kind: "unbounded",
    minimumCredits,
    estimatedCredits: minimumCredits + distanceSurcharge(estimatedMeters),
  };
}

/** Línea recta × `ROAD_DISTANCE_FACTOR` entre dos puntos, en metros. */
export function estimatedRoadMeters(a: Coordinates, b: Coordinates): number {
  return distanceInKm(a, b) * 1000 * ROAD_DISTANCE_FACTOR;
}

export function routeActualCredits(
  leg: RoadLeg,
  waypoints: number,
  modifiers: GeoapifyModifiers = NO_MODIFIERS,
): number {
  const pairs = waypoints - 1;
  return (
    pairs +
    routeModifierCredits(modifiers, pairs) +
    distanceSurcharge(leg.distanceMeters)
  );
}

export const AUTOCOMPLETE_CREDITS = 1;

export function autocompleteCost(): CostBound {
  return { kind: "fixed", credits: AUTOCOMPLETE_CREDITS };
}

/**
 * Valor exacto que el propietario asigna a `GEOAPIFY_CHARGE_GUARANTEE` al
 * activar matriz y ruta. Geoapify confirmó por escrito el 27 de noviembre de
 * 2026 que el plan Free no genera cargos al superar la cuota: responde con
 * HTTP 429 (ADR 0007). El valor sigue siendo obligatorio para que un despliegue
 * sin él, como el de `wrangler.toml`, mantenga bloqueado lo que no tiene cota.
 * Se compara exactamente: mayúsculas, espacios o valores vacíos bloquean.
 */
export const CHARGE_GUARANTEE_CONFIRMED = "confirmada-por-escrito";

export type ChargeDecision =
  | { allowed: true; reserveCredits: number }
  | { allowed: false; reason: "cost-unbounded" };

/**
 * Política económica previa a cada petición:
 * - coste fijo: se reserva exactamente ese coste;
 * - coste sin cota: bloqueado salvo garantía escrita; con ella se reserva el
 *   mínimo más el recargo estimado y se liquida el máximo entre lo reservado y
 *   el coste real, que sigue contando en el presupuesto y corta peticiones
 *   posteriores.
 */
export function chargePolicy(
  bound: CostBound,
  guarantee: string | undefined,
): ChargeDecision {
  if (bound.kind === "fixed") {
    return { allowed: true, reserveCredits: bound.credits };
  }
  if (guarantee !== CHARGE_GUARANTEE_CONFIRMED) {
    return { allowed: false, reason: "cost-unbounded" };
  }
  return {
    allowed: true,
    reserveCredits: Math.max(bound.minimumCredits, bound.estimatedCredits),
  };
}
