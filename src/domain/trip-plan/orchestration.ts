import { isStale } from "@/domain/freshness";
import { uniqueLocations } from "@/domain/refuel/candidates";
import {
  RoutingError,
  type RoadLeg,
  type RoadRoute,
  type RoadRoutingProvider,
  type RoutingProviderId,
} from "@/domain/refuel/road-routing";
import type { Coordinates } from "@/domain/stations";
import type { CorridorWindow } from "./corridor";
import {
  canAfford,
  estimateLegsCredits,
  matrixCredits,
  record,
  routeCredits,
  validationsUsed,
  type CreditLedger,
} from "./credits";
import type { ValidationStatus } from "./itinerary";

/**
 * Pasos de una planificación que no dependen de la energía del vehículo
 * (ADR 0011): ruta base, matrices del corredor, contabilidad de créditos y
 * confirmación de un itinerario con una ruta real. Cada motor decide qué
 * candidatas necesita y cómo calcula cantidades, tiempos y costes; aquí solo
 * se habla con el proveedor y se cuenta lo que cuesta.
 *
 * Ninguna función crea un presupuesto propio: todas gastan del `CreditLedger`
 * del plan, y el Worker sigue siendo la autoridad de las cuotas.
 */

export interface ItineraryRoute extends RoadRoute {
  /** Un leg por tramo entre puntos consecutivos, en orden. */
  legs: RoadLeg[];
}

export interface TripRoutingProvider extends RoadRoutingProvider {
  /**
   * Ruta con varias paradas intermedias y legs reales (ADR 0008). Opcional
   * para proveedores que no la ofrecen.
   */
  routeThrough?(
    waypoints: readonly Coordinates[],
    signal?: AbortSignal,
  ): Promise<ItineraryRoute>;
  /** Paradas intermedias que admite `routeThrough`. */
  readonly maxVias?: number;
}

/** Fecha del conjunto de datos oficial usado en el plan y si está desfasado. */
export interface DataFreshness {
  retrievedAt: string;
  stale: boolean;
}

export function freshnessOf(retrievedAt: string, now: number): DataFreshness {
  const readable = Number.isFinite(new Date(retrievedAt).getTime());
  return { retrievedAt, stale: !readable || isStale(retrievedAt, now) };
}

/** Cobertura del cálculo: el resultado es relativo a estas candidatas y tramos. */
export interface PlanScope<T> {
  candidates: number;
  /** Sin ruta por carretera: se excluyen, no se aproximan. */
  unreachable: T[];
  /** Acceso incoherente con el trazado. */
  inconsistent: string[];
  windows: CorridorWindow[];
  /** Algún tramo entre paradas es una estimación del corredor. */
  estimatedLegs: boolean;
}

/**
 * Lo que comparte el resultado de cualquier motor: procedencia de rutas y
 * datos, cobertura y créditos. Las magnitudes energéticas son de cada motor.
 */
export interface PlanEnvelope<T> {
  provider: RoutingProviderId;
  freshness: DataFreshness;
  route: RoadRoute;
  /** false si el motor recortó su exploración (memoria, estados o tiempo). */
  exhaustive: boolean;
  scope: PlanScope<T>;
  credits: CreditLedger;
}

export function assertSameProvider(
  expected: RoutingProviderId,
  actual: RoutingProviderId,
): void {
  if (expected !== actual) {
    throw new RoutingError(
      "invalid-response",
      "La respuesta procede de otro proveedor: las distancias no serían comparables.",
      expected,
    );
  }
}

/**
 * El Worker rechaza estos casos antes de reservar y de llamar al proveedor
 * (límite por visitante, petición inválida o servicio apagado). Cualquier otro
 * fallo, incluidos cancelaciones y tiempos agotados, pudo cobrarse.
 */
export function reachedProvider(error: unknown): boolean {
  return !(
    error instanceof RoutingError &&
    ["rate-limited", "invalid-request", "disabled"].includes(error.kind)
  );
}

/**
 * Contabilidad de una planificación en curso. Los pasos la actualizan antes
 * de propagar un fallo, de modo que el error devuelto incluye lo ya cobrado.
 */
export interface CreditAccount {
  ledger: CreditLedger;
}

/** Ruta directa entre origen y destino (1 crédito + recargo por distancia). */
export async function requestBaseRoute(
  provider: RoadRoutingProvider,
  origin: Coordinates,
  destination: Coordinates,
  account: CreditAccount,
  signal?: AbortSignal,
): Promise<RoadRoute> {
  let route: RoadRoute;
  try {
    route = await provider.route([origin, destination], signal);
  } catch (error) {
    if (reachedProvider(error)) {
      account.ledger = record(account.ledger, {
        operation: "route",
        credits: 1,
        measured: false,
      });
    }
    throw error;
  }
  assertSameProvider(provider.id, route.provider);
  account.ledger = record(account.ledger, {
    operation: "route",
    credits: routeCredits(2, route.leg.distanceMeters),
    measured: true,
  });
  return route;
}

/** Punto de una candidata y su posición a lo largo del trazado. */
export interface CorridorSite {
  location: Coordinates;
  alongKm: number;
}

/** Lo que cuesta como mínimo una validación con dos paradas. */
function reservedForValidation(ledger: CreditLedger, route: RoadRoute): number {
  return ledger.limits.maxValidations > 0
    ? routeCredits(4, route.leg.distanceMeters)
    : 0;
}

/** Retira una de cada tres candidatas, empezando por el final de cada grupo. */
function thin<C>(list: readonly C[]): C[] {
  if (list.length <= 2) return list.slice(0, list.length - 1);
  return list.filter((_, index) => index % 3 !== 2);
}

/**
 * Ajuste al presupuesto: se retiran candidatas repartidas a lo largo del
 * corredor hasta que la estimación de `legs` quepa junto a una validación.
 * Si ni una sola candidata cabe, se rechaza sin consultar.
 */
export function fitCandidatesToBudget<C>(
  preselected: readonly C[],
  siteOf: (candidate: C) => CorridorSite,
  route: RoadRoute,
  ledger: CreditLedger,
  providerId: RoutingProviderId,
): C[] {
  // Cada candidata se sitúa una sola vez; el recorte trabaja sobre estos pares.
  let entries = preselected.map((candidate) => ({
    candidate,
    site: siteOf(candidate),
  }));
  const estimate = (list: readonly (typeof entries)[number][]) => {
    // Un punto repetido se pide una vez; su posición es la de la primera
    // candidata que lo usa. Se asocia por índice, no por identidad del objeto.
    const { locations, indexOf } = uniqueLocations(
      list.map((entry) => entry.site.location),
    );
    const along: number[] = new Array(locations.length);
    indexOf.forEach((point, i) => {
      along[point] ??= list[i].site.alongKm * 1000;
    });
    return estimateLegsCredits(route.leg.distanceMeters, along);
  };
  while (
    entries.length > 1 &&
    !canAfford(ledger, estimate(entries) + reservedForValidation(ledger, route))
  ) {
    entries = thin(entries);
  }
  const candidates = entries.map((entry) => entry.candidate);
  if (!canAfford(ledger, estimate(entries))) {
    throw new RoutingError(
      "quota-exceeded",
      "El presupuesto de créditos del plan no alcanza.",
      providerId,
    );
  }
  return candidates;
}

/** Tramos origen → candidata y candidata → destino, alineados con las candidatas. */
export interface CorridorLegs {
  toSite: (RoadLeg | null)[];
  fromSite: (RoadLeg | null)[];
}

/**
 * Una sola operación `legs` (1 × N y N × 1) con los puntos distintos de las
 * candidatas. Comprueba proveedor y dimensiones y registra los créditos:
 * medidos con la respuesta o, si falló tras llegar al proveedor, el mínimo.
 */
export async function requestCorridorLegs(
  provider: RoadRoutingProvider,
  origin: Coordinates,
  destination: Coordinates,
  points: readonly Coordinates[],
  account: CreditAccount,
  signal?: AbortSignal,
): Promise<CorridorLegs> {
  const { locations, indexOf } = uniqueLocations(points);
  let legs;
  try {
    legs = await provider.legs(
      { start: origin, end: destination, locations },
      signal,
    );
  } catch (error) {
    if (reachedProvider(error)) {
      account.ledger = record(account.ledger, {
        operation: "legs",
        credits: 2 * locations.length,
        measured: false,
      });
    }
    throw error;
  }
  assertSameProvider(provider.id, legs.toStation.provider);
  assertSameProvider(provider.id, legs.fromStation.provider);
  const to = legs.toStation.cells[0];
  const from = legs.fromStation.cells.map((row) => row[0]);
  if (to?.length !== locations.length || from.length !== locations.length) {
    throw new RoutingError(
      "invalid-response",
      "La matriz no tiene las dimensiones pedidas.",
      provider.id,
    );
  }
  account.ledger = record(account.ledger, {
    operation: "legs",
    credits:
      matrixCredits(
        1,
        locations.length,
        to.map((leg) => leg?.distanceMeters ?? null),
      ) +
      matrixCredits(
        locations.length,
        1,
        from.map((leg) => leg?.distanceMeters ?? null),
      ),
    measured: true,
  });
  return {
    toSite: indexOf.map((index) => to[index]),
    fromSite: indexOf.map((index) => from[index]),
  };
}

/** Tramos y trazado de una secuencia confirmada con una ruta del proveedor. */
export interface ConfirmedRoute {
  legs: readonly RoadLeg[];
  geometry: Coordinates[];
}

/**
 * - `none`: nunca se ha pedido su ruta completa;
 * - `current`: sus métricas salen de los legs de su propia ruta validada;
 * - `superseded`: se validó, pero una validación posterior cambió algún tramo
 *   compartido. Ya no se presenta como confirmada.
 */
export type GeometryConfirmation = "none" | "current" | "superseded";

/**
 * Mismos tramos que la ruta validada, salvo el redondeo de la respuesta (1 m y
 * 1 s). Más holgura dejaría mostrar como confirmadas métricas que ya no salen
 * de la geometría de esa ruta.
 */
export function sameLegs(
  legs: readonly RoadLeg[],
  confirmed: readonly RoadLeg[],
): boolean {
  return (
    legs.length === confirmed.length &&
    legs.every(
      (leg, i) =>
        Math.abs(leg.distanceMeters - confirmed[i].distanceMeters) <= 1 &&
        Math.abs(leg.durationSeconds - confirmed[i].durationSeconds) <= 1,
    )
  );
}

/**
 * Estado geométrico de una alternativa a partir de lo que se ha confirmado.
 * Sin paradas, el itinerario es la propia ruta directa del proveedor. Con
 * paradas, solo está confirmada si cada tramo coincide con los de su propia
 * ruta: otra validación puede haber sustituido un tramo compartido. La
 * viabilidad energética la decide el motor (`infeasible`), no la geometría.
 */
export function geometryState(input: {
  direct: boolean;
  legs: readonly RoadLeg[];
  infeasible: boolean;
  known: ConfirmedRoute | undefined;
  directGeometry: Coordinates[];
}): {
  validation: ValidationStatus;
  geometry: Coordinates[] | null;
  confirmation: GeometryConfirmation;
} {
  const { direct, known } = input;
  const confirmation: GeometryConfirmation = !known
    ? "none"
    : sameLegs(input.legs, known.legs)
      ? "current"
      : "superseded";
  const validation: ValidationStatus = direct
    ? "validated"
    : input.infeasible
      ? "infeasible"
      : confirmation === "current"
        ? "validated"
        : "estimated";
  return {
    validation,
    geometry: direct
      ? input.directGeometry
      : validation === "validated"
        ? (known?.geometry ?? null)
        : null,
    confirmation: direct ? "current" : confirmation,
  };
}

export type RouteConfirmation =
  | ({ status: "confirmed"; credits: CreditLedger } & ConfirmedRoute)
  /** Sin consultar: el presupuesto del plan no lo permite. */
  | { status: "budget-exhausted"; reason: "validations" | "credits" }
  /** Sin consultar: el proveedor no admite tantas paradas. */
  | {
      status: "unsupported";
      reason: "too-many-stops" | "multi-stop-route-unavailable";
    }
  /** Consultado y cobrado: el total no coincide con los tramos esperados. */
  | { status: "route-mismatch"; credits: CreditLedger }
  /** Consultado (o rechazado antes por el Worker): fallo tipado del servicio. */
  | { status: "provider-error"; error: RoutingError; credits: CreditLedger };

const LEG_TOLERANCE = (meters: number) => Math.max(50, meters * 0.01);

/**
 * Confirma una secuencia de paradas con una ruta real que pasa por todas en
 * orden, dentro del presupuesto del plan (`maxValidations` y `maxCredits`).
 * `expectedLegs` son los tramos que el motor usó para estimar la secuencia;
 * solo sirven de contraste cuando la respuesta de una parada no trae legs.
 */
export async function confirmItineraryRoute(
  provider: TripRoutingProvider,
  request: {
    waypoints: readonly Coordinates[];
    estimatedMeters: number;
    expectedLegs: readonly RoadLeg[];
  },
  ledger: CreditLedger,
  signal?: AbortSignal,
): Promise<RouteConfirmation> {
  const { waypoints } = request;
  const stops = waypoints.length - 2;
  if (validationsUsed(ledger) >= ledger.limits.maxValidations) {
    return { status: "budget-exhausted", reason: "validations" };
  }
  if (
    !canAfford(ledger, routeCredits(waypoints.length, request.estimatedMeters))
  ) {
    return { status: "budget-exhausted", reason: "credits" };
  }

  let credits = ledger;
  try {
    // Una parada usa siempre `via` (contrato anterior, también en Workers
    // antiguos), que ya devuelve sus legs; `routeThrough`, desde dos.
    if (
      provider.routeThrough &&
      stops >= 2 &&
      stops <= (provider.maxVias ?? 0)
    ) {
      const route = await provider.routeThrough(waypoints, signal);
      assertSameProvider(provider.id, route.provider);
      if (
        route.legs.length !== stops + 1 ||
        !route.legs.every(
          (leg) =>
            Number.isFinite(leg.distanceMeters) &&
            Number.isFinite(leg.durationSeconds) &&
            leg.distanceMeters >= 0 &&
            leg.durationSeconds >= 0,
        )
      ) {
        throw new RoutingError(
          "invalid-response",
          "Los tramos de la ruta no son coherentes.",
          provider.id,
        );
      }
      credits = record(credits, {
        operation: "validation",
        credits: routeCredits(waypoints.length, route.leg.distanceMeters),
        measured: true,
      });
      return {
        status: "confirmed",
        credits,
        legs: route.legs,
        geometry: route.geometry,
      };
    }
    if (stops === 1) {
      // Una parada con `via`. Si la respuesta no trae legs (Worker anterior a
      // la ADR 0008), basta con que el total coincida con los dos tramos
      // esperados, que ya son datos del proveedor (matrices).
      const route = await provider.route(waypoints, signal);
      assertSameProvider(provider.id, route.provider);
      credits = record(credits, {
        operation: "validation",
        credits: routeCredits(3, route.leg.distanceMeters),
        measured: true,
      });
      if (route.legs?.length === 2) {
        // El Worker actual devuelve también los legs de la ruta con `via`.
        return {
          status: "confirmed",
          credits,
          legs: route.legs,
          geometry: route.geometry,
        };
      }
      const [first, second] = request.expectedLegs;
      const distance = first.distanceMeters + second.distanceMeters;
      const duration = first.durationSeconds + second.durationSeconds;
      if (
        Math.abs(route.leg.distanceMeters - distance) >
          LEG_TOLERANCE(distance) ||
        Math.abs(route.leg.durationSeconds - duration) >
          Math.max(60, duration * 0.01)
      ) {
        return { status: "route-mismatch", credits };
      }
      return {
        status: "confirmed",
        credits,
        legs: request.expectedLegs,
        geometry: route.geometry,
      };
    }
    return {
      status: "unsupported",
      reason: provider.routeThrough
        ? "too-many-stops"
        : "multi-stop-route-unavailable",
    };
  } catch (error) {
    if (!(error instanceof RoutingError)) throw error;
    // Una llamada que pudo llegar al proveedor se cuenta como cobrada al
    // menos por su mínimo; un rechazo previo del Worker no gasta nada.
    return {
      status: "provider-error",
      error,
      credits: reachedProvider(error)
        ? record(ledger, {
            operation: "validation",
            credits: waypoints.length - 1,
            measured: false,
          })
        : ledger,
    };
  }
}
