import { isStale } from "@/domain/freshness";
import { uniqueLocations } from "@/domain/refuel/candidates";
import {
  coarsenCoordinates,
  isValidCoordinates,
  RoutingError,
  type RoadLeg,
  type RoadRoute,
  type RoadRoutingProvider,
  type RoutingProviderId,
} from "@/domain/refuel/road-routing";
import type { Coordinates, Station } from "@/domain/stations";
import {
  buildCorridorModel,
  CORRIDOR_PRESELECTION,
  preselectAlongCorridor,
  type CorridorModel,
  type CorridorPreselectionOptions,
  type CorridorWindow,
} from "./corridor";
import {
  canAfford,
  DEFAULT_PLAN_BUDGET,
  estimateLegsCredits,
  matrixCredits,
  record,
  routeCredits,
  validationsUsed,
  type CreditLedger,
  type PlanBudgetLimits,
} from "./credits";
import { withConfirmedLegs } from "./graph";
import type { ValidationStatus } from "./itinerary";
import {
  fuelForDistance,
  optimizeRefuelling,
  type FuelModel,
  type InfeasibilityReason,
} from "./optimizer";
import { allocateOnPath } from "./path";
import {
  computeReference,
  selectStrategies,
  type PlanAlternative,
  type StrategyId,
  type StrategySelection,
} from "./strategies";
import {
  DEFAULT_BALANCED_EXTRA_SECONDS,
  ENGINE_MAX_STOPS,
  validateTripConditions,
  validateTripVehicle,
  type ConditionField,
  type FieldIssue,
  type TripConditions,
  type TripVehicle,
  type VehicleField,
} from "./vehicle";

/**
 * Orquestación de una planificación de varias paradas. Consultas al proveedor,
 * en este orden y siempre a través del contrato común:
 * 1. Ruta directa (1 crédito + recargo por distancia).
 * 2. Si el combustible no basta, una operación `legs` con las candidatas
 *    preseleccionadas en local, ajustadas al presupuesto del plan.
 * 3. Validación bajo demanda de la alternativa que el usuario quiera ver, con
 *    una ruta que pasa por todas sus paradas y sus legs reales.
 * Cambiar el combustible inicial o el margen de tiempo se recalcula en local
 * con `replanLocally`, sin consultas.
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

export interface PriceFreshness {
  retrievedAt: string;
  stale: boolean;
}

export interface TripPlanRequest<T extends Station> {
  stations: readonly T[];
  origin: Coordinates;
  destination: Coordinates;
  vehicle: TripVehicle;
  conditions: TripConditions;
  pricesRetrievedAt: string;
  extraSeconds?: number;
  initialFuelPricePerUnit?: number | null;
  budget?: Partial<PlanBudgetLimits>;
  preselection?: CorridorPreselectionOptions;
  now?: number;
  signal?: AbortSignal;
}

export interface AlternativeView<T extends Station> extends PlanAlternative<T> {
  /** Trazado real, solo si la alternativa está validada. */
  geometry: Coordinates[] | null;
  /**
   * - `none`: nunca se ha pedido su ruta completa;
   * - `current`: sus métricas salen de los legs de su propia ruta validada;
   * - `superseded`: se validó, pero una validación posterior cambió algún tramo
   *   compartido. Ya no se presenta como confirmada.
   */
  confirmation: "none" | "current" | "superseded";
}

export interface TripPlan<T extends Station> {
  provider: RoutingProviderId;
  freshness: PriceFreshness;
  route: RoadRoute;
  needsRefuel: boolean;
  alternatives: AlternativeView<T>[];
  front: AlternativeView<T>[];
  reference: StrategySelection<T>["reference"];
  /** false si el optimizador recortó etiquetas por memoria. */
  exhaustive: boolean;
  /** Ámbito del cálculo: el óptimo es relativo a estas candidatas y tramos. */
  scope: {
    candidates: number;
    unreachable: T[];
    inconsistent: string[];
    windows: CorridorWindow[];
    estimatedLegs: boolean;
  };
  credits: CreditLedger;
  session: PlanSession<T>;
}

/** Estado necesario para recalcular en local y validar sin repetir consultas. */
export interface PlanSession<T extends Station> {
  origin: Coordinates;
  destination: Coordinates;
  vehicle: TripVehicle;
  conditions: TripConditions;
  extraSeconds: number;
  initialFuelPricePerUnit: number | null;
  provider: RoutingProviderId;
  freshness: PriceFreshness;
  route: RoadRoute;
  corridor: CorridorModel<T> | null;
  windows: CorridorWindow[];
  credits: CreditLedger;
  /** Identifica la planificación y sus recálculos, para no gastar dos veces el presupuesto. */
  planId: string;
  /**
   * Secuencias cuyos tramos se confirmaron con una ruta real, con su trazado.
   * Solo registra datos del proveedor: la viabilidad se recalcula siempre con el
   * vehículo y el combustible vigentes.
   */
  validations: ReadonlyMap<
    string,
    { legs: readonly RoadLeg[]; geometry: Coordinates[] }
  >;
}

export type TripPlanResult<T extends Station> =
  | { status: "ok"; plan: TripPlan<T> }
  | {
      status: "invalid-input";
      vehicle: FieldIssue<VehicleField>[];
      conditions: FieldIssue<ConditionField>[];
      coordinates: ("origin" | "destination")[];
    }
  | {
      status: "infeasible";
      reasons: InfeasibilityReason[];
      freshness: PriceFreshness;
      route: RoadRoute | null;
      credits: CreditLedger;
    }
  /** Un cambio que exige nuevas consultas (otro combustible, o ahora hace falta repostar). */
  | {
      status: "requires-new-plan";
      reason: "fuel-changed" | "refuel-now-needed" | "vehicle-changed";
    }
  | { status: "error"; error: RoutingError; credits: CreditLedger };

function freshnessOf(retrievedAt: string, now: number): PriceFreshness {
  const readable = Number.isFinite(new Date(retrievedAt).getTime());
  return { retrievedAt, stale: !readable || isStale(retrievedAt, now) };
}

function modelOf(vehicle: TripVehicle, conditions: TripConditions): FuelModel {
  return {
    tankCapacity: vehicle.tankCapacity,
    reserve: vehicle.reserve,
    arrivalReserve: vehicle.arrivalReserve,
    consumptionPer100Km: vehicle.consumptionPer100Km,
    initialFuel: conditions.initialFuel,
    refuelSeconds: vehicle.refuelSeconds,
    maxStops: vehicle.maxStops,
  };
}

const sameProvider = (
  expected: RoutingProviderId,
  actual: RoutingProviderId,
) => {
  if (expected !== actual) {
    throw new RoutingError(
      "invalid-response",
      "La respuesta procede de otro proveedor: las distancias no serían comparables.",
      expected,
    );
  }
};

/** Calcula estrategias y frontera con el estado de la sesión, sin red. */
function evaluate<T extends Station>(
  session: PlanSession<T>,
): TripPlanResult<T> {
  const model = modelOf(session.vehicle, session.conditions);
  const options = { engineMaxStops: ENGINE_MAX_STOPS };
  const corridor = session.corridor ?? emptyCorridor<T>(session.route);
  const result = optimizeRefuelling(corridor.graph, model, options);
  if (result.status !== "ok") {
    return {
      status: "infeasible",
      reasons: result.reasons,
      freshness: session.freshness,
      route: session.route,
      credits: session.credits,
    };
  }
  const context = {
    graph: corridor.graph,
    stations: corridor.stations,
    detours: corridor.detours,
    model,
  };
  const reference = computeReference(context, options);
  const selection = selectStrategies(result.front, context, reference, {
    extraSeconds: session.extraSeconds,
    initialFuelPricePerUnit: session.initialFuelPricePerUnit,
  });
  const view = (alternative: PlanAlternative<T>): AlternativeView<T> => {
    const known = session.validations.get(alternative.itinerary.key);
    // Sin paradas, el itinerario es la propia ruta directa del proveedor.
    const direct = alternative.itinerary.stops.length === 0;
    // Solo está confirmada si cada tramo coincide con los de su propia ruta:
    // otra validación puede haber sustituido un tramo compartido.
    const confirmation: AlternativeView<T>["confirmation"] = !known
      ? "none"
      : sameLegs(alternative.itinerary.legs, known.legs)
        ? "current"
        : "superseded";
    const status: ValidationStatus = direct
      ? "validated"
      : alternative.itinerary.validation === "infeasible"
        ? "infeasible"
        : confirmation === "current"
          ? "validated"
          : "estimated";
    return {
      ...alternative,
      itinerary: { ...alternative.itinerary, validation: status },
      geometry: direct
        ? session.route.geometry
        : status === "validated"
          ? (known?.geometry ?? null)
          : null,
      confirmation: direct ? "current" : confirmation,
    };
  };
  return {
    status: "ok",
    plan: {
      provider: session.provider,
      freshness: session.freshness,
      route: session.route,
      needsRefuel: session.corridor !== null,
      alternatives: selection.alternatives.map(view),
      front: selection.front.map(view),
      reference: selection.reference,
      exhaustive: result.exhaustive,
      scope: {
        candidates: corridor.stations.length,
        unreachable: corridor.unreachable,
        inconsistent: corridor.inconsistent,
        windows: session.windows,
        estimatedLegs: corridor.graph.between.some((row) =>
          row.some((e) => e?.source === "estimate"),
        ),
      },
      credits: session.credits,
      session,
    },
  };
}

function emptyCorridor<T extends Station>(route: RoadRoute): CorridorModel<T> {
  return buildCorridorModel<T>(route, []);
}

let planCounter = 0;

/**
 * El Worker rechaza estos casos antes de reservar y de llamar al proveedor
 * (límite por visitante, petición inválida o servicio apagado). Cualquier otro
 * fallo, incluidos cancelaciones y tiempos agotados, pudo cobrarse.
 */
function reachedProvider(error: unknown): boolean {
  return !(
    error instanceof RoutingError &&
    ["rate-limited", "invalid-request", "disabled"].includes(error.kind)
  );
}

export async function planTrip<T extends Station>(
  provider: TripRoutingProvider,
  request: TripPlanRequest<T>,
): Promise<TripPlanResult<T>> {
  const vehicleIssues = validateTripVehicle(request.vehicle);
  const conditionIssues =
    vehicleIssues.length === 0
      ? validateTripConditions(request.conditions, request.vehicle)
      : [];
  const coordinates = (["origin", "destination"] as const).filter(
    (field) => !isValidCoordinates(request[field]),
  );
  if (
    vehicleIssues.length > 0 ||
    conditionIssues.length > 0 ||
    coordinates.length > 0
  ) {
    return {
      status: "invalid-input",
      vehicle: vehicleIssues,
      conditions: conditionIssues,
      coordinates,
    };
  }

  const origin = coarsenCoordinates(request.origin);
  const destination = coarsenCoordinates(request.destination);
  const freshness = freshnessOf(
    request.pricesRetrievedAt,
    request.now ?? Date.now(),
  );
  let credits: CreditLedger = {
    limits: { ...DEFAULT_PLAN_BUDGET, ...request.budget },
    records: [],
  };
  const model = modelOf(request.vehicle, request.conditions);

  try {
    let route: RoadRoute;
    try {
      route = await provider.route([origin, destination], request.signal);
    } catch (error) {
      if (reachedProvider(error)) {
        credits = record(credits, {
          operation: "route",
          credits: 1,
          measured: false,
        });
      }
      throw error;
    }
    sameProvider(provider.id, route.provider);
    credits = record(credits, {
      operation: "route",
      credits: routeCredits(2, route.leg.distanceMeters),
      measured: true,
    });

    const base: PlanSession<T> = {
      origin,
      destination,
      vehicle: request.vehicle,
      conditions: request.conditions,
      extraSeconds: request.extraSeconds ?? DEFAULT_BALANCED_EXTRA_SECONDS,
      initialFuelPricePerUnit: request.initialFuelPricePerUnit ?? null,
      provider: provider.id,
      freshness,
      route,
      corridor: null,
      windows: [],
      credits,
      planId: `plan-${(planCounter += 1)}`,
      validations: new Map(),
    };

    const preselection = preselectAlongCorridor(
      request.stations,
      request.vehicle.fuel,
      route,
      model,
      {
        ...(request.preselection ?? CORRIDOR_PRESELECTION),
        maxCandidates: Math.min(
          (request.preselection ?? CORRIDOR_PRESELECTION).maxCandidates,
          provider.maxLocations,
        ),
      },
    );
    // Sin necesidad de repostar no se pide ninguna matriz.
    if (!preselection.needed) return evaluate(base);
    if (preselection.candidates.length === 0) {
      return {
        status: "infeasible",
        reasons: ["no-candidates"],
        freshness,
        route,
        credits,
      };
    }

    // Ajuste al presupuesto: se retiran candidatas repartidas a lo largo del
    // corredor hasta que la estimación quepa junto a una validación.
    let candidates = preselection.candidates;
    const estimate = (list: typeof candidates) => {
      const unique = uniqueLocations(
        list.map((c) => c.station.location),
      ).locations;
      const along = unique.map(
        (point) =>
          list.find((c) => c.station.location === point)!.alongKm * 1000,
      );
      return estimateLegsCredits(route.leg.distanceMeters, along);
    };
    while (
      candidates.length > 1 &&
      !canAfford(
        credits,
        estimate(candidates) + reservedForValidation(credits, route),
      )
    ) {
      candidates = thin(candidates);
    }
    if (!canAfford(credits, estimate(candidates))) {
      return {
        status: "error",
        error: new RoutingError(
          "quota-exceeded",
          "El presupuesto de créditos del plan no alcanza.",
          provider.id,
        ),
        credits,
      };
    }

    const { locations, indexOf } = uniqueLocations(
      candidates.map((c) => c.station.location),
    );
    let legs;
    try {
      legs = await provider.legs(
        { start: origin, end: destination, locations },
        request.signal,
      );
    } catch (error) {
      if (reachedProvider(error)) {
        credits = record(credits, {
          operation: "legs",
          credits: 2 * locations.length,
          measured: false,
        });
      }
      throw error;
    }
    sameProvider(provider.id, legs.toStation.provider);
    sameProvider(provider.id, legs.fromStation.provider);
    const to = legs.toStation.cells[0];
    const from = legs.fromStation.cells.map((row) => row[0]);
    if (to?.length !== locations.length || from.length !== locations.length) {
      throw new RoutingError(
        "invalid-response",
        "La matriz no tiene las dimensiones pedidas.",
        provider.id,
      );
    }
    credits = record(credits, {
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

    const corridor = buildCorridorModel(
      route,
      candidates.map((candidate, index) => ({
        station: candidate.station,
        price: candidate.price,
        toStation: to[indexOf[index]],
        fromStation: from[indexOf[index]],
      })),
    );
    return evaluate({
      ...base,
      corridor,
      windows: preselection.windows,
      credits,
    });
  } catch (error) {
    if (error instanceof RoutingError)
      return { status: "error", error, credits };
    throw error;
  }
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

export interface LocalChanges {
  conditions?: TripConditions;
  vehicle?: TripVehicle;
  extraSeconds?: number;
  initialFuelPricePerUnit?: number | null;
}

/**
 * Recalcula con otros datos del vehículo o del viaje reutilizando la ruta y
 * las matrices ya pagadas. Se conservan los tramos confirmados (son datos del
 * proveedor); la viabilidad de cada itinerario se vuelve a calcular.
 */
export function replanLocally<T extends Station>(
  session: PlanSession<T>,
  changes: LocalChanges,
): TripPlanResult<T> {
  const vehicle = changes.vehicle ?? session.vehicle;
  const conditions = changes.conditions ?? session.conditions;
  if (vehicle.fuel !== session.vehicle.fuel) {
    return { status: "requires-new-plan", reason: "fuel-changed" };
  }
  const vehicleIssues = validateTripVehicle(vehicle);
  const conditionIssues =
    vehicleIssues.length === 0
      ? validateTripConditions(conditions, vehicle)
      : [];
  if (vehicleIssues.length > 0 || conditionIssues.length > 0) {
    return {
      status: "invalid-input",
      vehicle: vehicleIssues,
      conditions: conditionIssues,
      coordinates: [],
    };
  }
  const next: PlanSession<T> = {
    ...session,
    vehicle,
    conditions,
    extraSeconds: changes.extraSeconds ?? session.extraSeconds,
    initialFuelPricePerUnit:
      changes.initialFuelPricePerUnit === undefined
        ? session.initialFuelPricePerUnit
        : changes.initialFuelPricePerUnit,
  };
  if (!session.corridor) {
    const model = modelOf(vehicle, conditions);
    const direct = fuelForDistance(
      session.route.leg.distanceMeters,
      model.consumptionPer100Km,
    );
    if (model.initialFuel - direct < model.arrivalReserve - 1e-9) {
      return { status: "requires-new-plan", reason: "refuel-now-needed" };
    }
  }
  const result = evaluate(next);
  // Otra autonomía puede necesitar candidatas distintas de las preseleccionadas.
  const rangeChanged =
    vehicle.tankCapacity !== session.vehicle.tankCapacity ||
    vehicle.reserve !== session.vehicle.reserve ||
    vehicle.consumptionPer100Km !== session.vehicle.consumptionPer100Km;
  if (result.status === "infeasible" && rangeChanged) {
    return { status: "requires-new-plan", reason: "vehicle-changed" };
  }
  return result;
}

export type ValidationOutcome<T extends Station> =
  | {
      status: "validated" | "reoptimized" | "infeasible";
      /** Plan recalculado con los tramos confirmados. */
      plan: TripPlan<T>;
      /** Claves validadas en esta llamada, en orden. */
      validated: string[];
      /** De ellas, las que con los tramos reales incumplen reserva o capacidad. */
      rejected: string[];
    }
  | {
      status: "not-evaluated" | "budget-exhausted";
      plan: TripPlan<T>;
      /** Claves que sí se validaron antes de detenerse. */
      validated: string[];
      reason:
        | "multi-stop-route-unavailable"
        | "too-many-stops"
        | "route-mismatch"
        | "unknown-alternative"
        | "provider-error"
        | "credits"
        | "validations";
      error?: RoutingError;
    };

const LEG_TOLERANCE = (meters: number) => Math.max(50, meters * 0.01);

/**
 * Mismos tramos que la ruta validada, salvo el redondeo de la respuesta (1 m y
 * 1 s). Más holgura dejaría mostrar como confirmadas métricas que ya no salen
 * de la geometría de esa ruta.
 */
function sameLegs(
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

export interface ValidationOptions {
  /**
   * Estrategia que se sigue si la alternativa deja de ser la elegida al
   * confirmar sus tramos. Sin ella, solo se valida la alternativa pedida.
   */
  strategy?: StrategyId;
  signal?: AbortSignal;
}

function strategyPick<T extends Station>(
  plan: TripPlan<T>,
  strategy: StrategyId | null,
  key: string,
): AlternativeView<T> | null {
  if (strategy) {
    return (
      plan.alternatives.find((a) => a.strategies.includes(strategy)) ?? null
    );
  }
  return plan.front.find((a) => a.itinerary.key === key) ?? null;
}

/**
 * Valida una alternativa con una ruta real que pasa por todas sus paradas en
 * orden. Con los legs confirmados se recalculan cantidades, reserva, tiempo y
 * coste, y se vuelve a optimizar. Si se indica una estrategia y la alternativa
 * deja de ser su elegida, se valida la nueva mientras quede presupuesto
 * (`maxValidations` y `maxCredits` por planificación).
 */
export async function validateAlternative<T extends Station>(
  provider: TripRoutingProvider,
  plan: TripPlan<T>,
  key: string,
  options: ValidationOptions = {},
): Promise<ValidationOutcome<T>> {
  const { signal } = options;
  let current = plan;
  const initial = current.front.find((a) => a.itinerary.key === key);
  if (!initial)
    return {
      status: "not-evaluated",
      plan,
      validated: [],
      reason: "unknown-alternative",
    };
  const strategy = options.strategy ?? null;
  const validated: string[] = [];
  const rejected: string[] = [];
  let changed = false;
  let target: AlternativeView<T> | null = initial;

  while (target && target.itinerary.validation !== "validated") {
    // Ya probada en esta llamada y descartada con los datos reales.
    if (validated.includes(target.itinerary.key)) break;
    const session = current.session;
    const corridor = session.corridor!;
    const stops = target.itinerary.stops;
    const nodes = stops.map((stop) =>
      corridor.graph.nodes.findIndex((n) => n.id === stop.stationId),
    );
    const waypoints = [
      session.origin,
      ...stops.map((stop) => stop.location),
      session.destination,
    ];
    const estimateCredits = routeCredits(
      waypoints.length,
      target.itinerary.distanceMeters,
    );

    if (
      validationsUsed(session.credits) >= session.credits.limits.maxValidations
    ) {
      return {
        status: "budget-exhausted",
        plan: current,
        validated,
        reason: "validations",
      };
    }
    if (!canAfford(session.credits, estimateCredits)) {
      return {
        status: "budget-exhausted",
        plan: current,
        validated,
        reason: "credits",
      };
    }

    let legs: RoadLeg[];
    let geometry: Coordinates[];
    let credits = session.credits;
    try {
      // Una parada usa siempre `via` (contrato anterior, también en Workers
      // antiguos), que ya devuelve sus legs; `routeThrough`, desde dos.
      if (
        provider.routeThrough &&
        stops.length >= 2 &&
        stops.length <= (provider.maxVias ?? 0)
      ) {
        const route = await provider.routeThrough(waypoints, signal);
        sameProvider(provider.id, route.provider);
        if (
          route.legs.length !== stops.length + 1 ||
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
        legs = route.legs;
        geometry = route.geometry;
        credits = record(credits, {
          operation: "validation",
          credits: routeCredits(waypoints.length, route.leg.distanceMeters),
          measured: true,
        });
      } else if (stops.length === 1) {
        // Una parada con `via`. Si la respuesta no trae legs (Worker
        // anterior a la ADR 0008), basta con que el total coincida con las dos
        // matrices, que ya son datos del proveedor.
        const route = await provider.route(waypoints, signal);
        sameProvider(provider.id, route.provider);
        credits = record(credits, {
          operation: "validation",
          credits: routeCredits(3, route.leg.distanceMeters),
          measured: true,
        });
        const expected = target.itinerary.legs;
        if (route.legs?.length === 2) {
          // El Worker actual devuelve también los legs de la ruta con `via`.
          legs = route.legs;
          geometry = route.geometry;
        } else {
          const distance =
            expected[0].distanceMeters + expected[1].distanceMeters;
          const duration =
            expected[0].durationSeconds + expected[1].durationSeconds;
          if (
            Math.abs(route.leg.distanceMeters - distance) >
              LEG_TOLERANCE(distance) ||
            Math.abs(route.leg.durationSeconds - duration) >
              Math.max(60, duration * 0.01)
          ) {
            const nextSession = { ...session, credits };
            return {
              status: "not-evaluated",
              plan: rebuild(nextSession, current),
              validated,
              reason: "route-mismatch",
            };
          }
          legs = expected;
          geometry = route.geometry;
        }
      } else {
        return {
          status: "not-evaluated",
          plan: current,
          validated,
          reason: provider.routeThrough
            ? "too-many-stops"
            : "multi-stop-route-unavailable",
        };
      }
    } catch (error) {
      if (!(error instanceof RoutingError)) throw error;
      // Una llamada que pudo llegar al proveedor se cuenta como cobrada al
      // menos por su mínimo; un rechazo previo del Worker no gasta nada.
      const failed = reachedProvider(error)
        ? record(session.credits, {
            operation: "validation",
            credits: waypoints.length - 1,
            measured: false,
          })
        : session.credits;
      return {
        status: "not-evaluated",
        plan: rebuild({ ...session, credits: failed }, current),
        validated,
        reason: "provider-error",
        error,
      };
    }

    const graph = withConfirmedLegs(corridor.graph, nodes, legs);
    const model = modelOf(session.vehicle, session.conditions);
    const allocation = allocateOnPath(
      legs.map((leg) =>
        fuelForDistance(leg.distanceMeters, model.consumptionPer100Km),
      ),
      stops.map((stop) => stop.pricePerUnit),
      model,
    );
    const validations = new Map(session.validations);
    validations.set(target.itinerary.key, { legs, geometry });
    validated.push(target.itinerary.key);
    // Contraste independiente del optimizador: reparto voraz sobre los legs reales.
    if (!allocation.feasible || allocation.unnecessaryStops.length > 0) {
      rejected.push(target.itinerary.key);
    }
    const nextSession: PlanSession<T> = {
      ...session,
      corridor: { ...corridor, graph },
      credits,
      validations,
    };
    current = rebuild(nextSession, current);
    const next: AlternativeView<T> | null = strategyPick(
      current,
      strategy,
      target.itinerary.key,
    );
    if (!next || next.itinerary.key !== target.itinerary.key) changed = true;
    target = next;
  }

  return {
    status:
      !target || target.itinerary.validation !== "validated"
        ? "infeasible"
        : changed
          ? "reoptimized"
          : "validated",
    plan: current,
    validated,
    rejected,
  };
}

/** Recalcula un plan a partir de una sesión; si deja de ser viable, conserva el anterior marcado. */
function rebuild<T extends Station>(
  session: PlanSession<T>,
  previous: TripPlan<T>,
): TripPlan<T> {
  const result = evaluate(session);
  if (result.status === "ok") return result.plan;
  const mark = (alternative: AlternativeView<T>): AlternativeView<T> => ({
    ...alternative,
    itinerary: { ...alternative.itinerary, validation: "infeasible" },
    geometry: null,
  });
  return {
    ...previous,
    alternatives: previous.alternatives.map(mark),
    front: previous.front.map(mark),
    credits: session.credits,
    session,
  };
}

/**
 * Huella de las estaciones que pueden influir en el plan (identificador,
 * posición y precio del combustible elegido). FNV-1a de 32 bits: basta para
 * distinguir conjuntos en una misma sesión, no es una función criptográfica.
 */
export function stationsFingerprint(
  stations: readonly Station[],
  fuel: TripVehicle["fuel"],
): string {
  let hash = 0x811c9dc5;
  for (const station of stations) {
    const text = `${station.id}|${station.location.latitude}|${station.location.longitude}|${station.fuels[fuel] ?? ""};`;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return `${stations.length}:${hash.toString(16)}`;
}

/** Clave de deduplicación: todo lo que cambia las consultas o el resultado. */
export function planKey(request: TripPlanRequest<Station>): string {
  return JSON.stringify([
    coarsenCoordinates(request.origin),
    coarsenCoordinates(request.destination),
    request.vehicle,
    request.conditions,
    request.pricesRetrievedAt,
    stationsFingerprint(request.stations, request.vehicle.fuel),
    request.extraSeconds ?? null,
    request.initialFuelPricePerUnit ?? null,
    request.budget ?? null,
    request.preselection ?? null,
  ]);
}

const ABORTED = () =>
  new RoutingError("aborted", "Cálculo sustituido por otro más reciente.");

/**
 * Planificador con una sola planificación activa: una petición idéntica en
 * curso se comparte (no se paga dos veces) y una distinta cancela la anterior.
 * La promesa compartida sigue la señal del primer solicitante.
 * Cancelar no recupera créditos de lo ya enviado al proveedor, pero evita las
 * consultas siguientes, y una respuesta tardía de un cálculo sustituido se
 * descarta en lugar de mostrarse.
 */
export function createTripPlanner(provider: TripRoutingProvider) {
  let active: {
    key: string;
    controller: AbortController;
    promise: Promise<TripPlanResult<Station>>;
  } | null = null;
  const latest = new Map<string, TripPlan<Station>>();
  const pending = new Map<string, Promise<ValidationOutcome<Station>>>();
  let queue: Promise<void> = Promise.resolve();
  return {
    plan<T extends Station>(
      request: TripPlanRequest<T>,
    ): Promise<TripPlanResult<T>> {
      const key = planKey(request);
      if (active && active.key === key && !active.controller.signal.aborted) {
        return active.promise as Promise<TripPlanResult<T>>;
      }
      active?.controller.abort();
      const controller = new AbortController();
      const forward = () => controller.abort();
      request.signal?.addEventListener("abort", forward, { once: true });
      if (request.signal?.aborted) controller.abort();
      const promise: Promise<TripPlanResult<T>> = planTrip(provider, {
        ...request,
        signal: controller.signal,
      })
        .then((result) =>
          controller.signal.aborted && result.status !== "error"
            ? {
                status: "error" as const,
                error: ABORTED(),
                credits: creditsOf(result),
              }
            : result,
        )
        .finally(() => {
          request.signal?.removeEventListener("abort", forward);
          if (active?.controller === controller) active = null;
        });
      active = {
        key,
        controller,
        promise: promise as Promise<TripPlanResult<Station>>,
      };
      return promise;
    },
    cancel() {
      active?.controller.abort();
    },
    /**
     * Valida siempre sobre la versión más reciente de la planificación y de una
     * en una, para que dos clics seguidos o un plan antiguo no repitan rutas ni
     * se salten el presupuesto. Una validación idéntica en curso se comparte.
     */
    validate<T extends Station>(
      plan: TripPlan<T>,
      key: string,
      options: ValidationOptions = {},
    ): Promise<ValidationOutcome<T>> {
      const id = `${plan.session.planId}|${key}|${options.strategy ?? ""}`;
      const running = pending.get(id);
      if (running) return running as Promise<ValidationOutcome<T>>;
      const tracked = queue
        .then(() => {
          const base = (latest.get(plan.session.planId) ?? plan) as TripPlan<T>;
          return validateAlternative(provider, base, key, options);
        })
        .then((outcome) => {
          latest.set(plan.session.planId, outcome.plan as TripPlan<Station>);
          return outcome;
        })
        .finally(() => pending.delete(id));
      pending.set(id, tracked as Promise<ValidationOutcome<Station>>);
      queue = tracked.then(
        () => undefined,
        () => undefined,
      );
      return tracked;
    },
    /** Recálculo local sobre la versión más reciente, con lo ya validado y gastado. */
    replan<T extends Station>(
      plan: TripPlan<T>,
      changes: LocalChanges,
    ): TripPlanResult<T> {
      const base = (latest.get(plan.session.planId) ?? plan) as TripPlan<T>;
      const result = replanLocally(base.session, changes);
      if (result.status === "ok") {
        latest.set(plan.session.planId, result.plan as TripPlan<Station>);
      }
      return result;
    },
  };
}

function creditsOf<T extends Station>(result: TripPlanResult<T>): CreditLedger {
  if (result.status === "ok") return result.plan.credits;
  if (result.status === "infeasible" || result.status === "error")
    return result.credits;
  return { limits: DEFAULT_PLAN_BUDGET, records: [] };
}
