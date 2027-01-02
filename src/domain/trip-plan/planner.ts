import {
  coarsenCoordinates,
  isValidCoordinates,
  RoutingError,
  type RoadRoute,
  type RoutingProviderId,
} from "@/domain/refuel/road-routing";
import type { Coordinates, Station } from "@/domain/stations";
import { createPlanCoordinator } from "./coordinator";
import { approximateCorridorLegs } from "./approximate-legs";
import {
  buildCorridorModel,
  CORRIDOR_PRESELECTION,
  preselectAlongCorridor,
  type CorridorModel,
  type CorridorPreselectionOptions,
  type CorridorWindow,
} from "./corridor";
import {
  DEFAULT_PLAN_BUDGET,
  mergeValidationCredits,
  type CreditLedger,
  type PlanBudgetLimits,
} from "./credits";
import { withConfirmedLegs } from "./graph";
import {
  confirmItineraryRoute,
  fitCandidatesToBudget,
  freshnessOf,
  geometryState,
  requestBaseRoute,
  requestCorridorLegs,
  type ConfirmedRoute,
  type CreditAccount,
  type DataFreshness,
  type GeometryConfirmation,
  type PlanEnvelope,
  type TripRoutingProvider,
} from "./orchestration";
import {
  fuelForDistance,
  type FuelModel,
  type InfeasibilityReason,
} from "./optimizer";
import type { PlanningGraph } from "./graph";
import { firstLegReserve } from "./first-leg";
import { allocateOnPath } from "./path";
import { planRefuelling, sequenceFits } from "./refuel-policy";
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
 * Motor de combustión sobre la orquestación común (`orchestration.ts` y
 * `coordinator.ts`). Consultas al proveedor, en este orden:
 * 1. Ruta directa (1 crédito + recargo por distancia).
 * 2. Si el combustible no basta, una operación `legs` con las candidatas
 *    preseleccionadas en local, ajustadas al presupuesto del plan.
 * 3. Validación bajo demanda de la alternativa que el usuario quiera ver, con
 *    una ruta que pasa por todas sus paradas y sus legs reales.
 * Cambiar el combustible inicial o el margen de tiempo se recalcula en local
 * con `replanLocally`, sin consultas. Lo propio de este motor es el modelo de
 * litros o kilos, el optimizador y sus estrategias; su API no cambia.
 */

export type { ItineraryRoute, TripRoutingProvider } from "./orchestration";

/** Antigüedad de los precios oficiales usados en el plan. */
export type PriceFreshness = DataFreshness;

export interface TripPlanRequest<T extends Station> {
  stations: readonly T[];
  origin: Coordinates;
  destination: Coordinates;
  vehicle: TripVehicle;
  conditions: TripConditions;
  pricesRetrievedAt: string;
  /** Hora de salida; con ella se evitan las gasolineras cerradas al llegar. */
  departAt?: number | null;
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
  /** Véase `GeometryConfirmation`. */
  confirmation: GeometryConfirmation;
}

export interface TripPlan<T extends Station> extends PlanEnvelope<T> {
  needsRefuel: boolean;
  alternatives: AlternativeView<T>[];
  front: AlternativeView<T>[];
  reference: StrategySelection<T>["reference"];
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
  departAt: number | null;
  /** Gasolineras del recorrido descartadas por estar cerradas al llegar. */
  closedStations: number;
  /** Modo de reserva: el acceso a las gasolineras es aproximado (ADR 0027). */
  approximateAccess: boolean;
  corridor: CorridorModel<T> | null;
  windows: CorridorWindow[];
  /** Combustible al salir con el que se eligieron las candidatas. */
  searchedFuel: number;
  credits: CreditLedger;
  /** Identifica la planificación y sus recálculos, para no gastar dos veces el presupuesto. */
  planId: string;
  /**
   * Secuencias cuyos tramos se confirmaron con una ruta real, con su trazado.
   * Solo registra datos del proveedor: la viabilidad se recalcula siempre con el
   * vehículo y el combustible vigentes.
   */
  validations: ReadonlyMap<string, ConfirmedRoute>;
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
      closedStations: number;
      credits: CreditLedger;
    }
  /** Un cambio que exige nuevas consultas (otro combustible, o ahora hace falta repostar). */
  | {
      status: "requires-new-plan";
      reason:
        | "fuel-changed"
        | "refuel-now-needed"
        | "vehicle-changed"
        | "closer-stations-needed";
    }
  | { status: "error"; error: RoutingError; credits: CreditLedger };

function modelOf(vehicle: TripVehicle, conditions: TripConditions): FuelModel {
  return {
    tankCapacity: vehicle.tankCapacity,
    reserve: vehicle.reserve,
    arrivalReserve: vehicle.arrivalReserve,
    consumptionPer100Km: vehicle.consumptionPer100Km,
    initialFuel: conditions.initialFuel,
    refuelSeconds: vehicle.refuelSeconds,
    refuelUnitsPerMinute: vehicle.refuelUnitsPerMinute ?? null,
    maxStops: vehicle.maxStops,
    minPurchase: vehicle.minPurchase,
    fillTank: vehicle.fillTank,
  };
}

/** El modelo de la sesión, con lo que el primer tramo puede gastar de reserva. */
function sessionModel<T extends Station>(
  session: PlanSession<T>,
  graph: PlanningGraph | null,
): FuelModel {
  const model = modelOf(session.vehicle, session.conditions);
  return {
    ...model,
    firstLegReserve: firstLegReserve(
      model,
      (graph?.fromOrigin ?? []).flatMap((edge) =>
        edge ? [edge.distanceMeters] : [],
      ),
    ),
  };
}

/** Calcula estrategias y frontera con el estado de la sesión, sin red. */
function evaluate<T extends Station>(
  session: PlanSession<T>,
): TripPlanResult<T> {
  const options = { engineMaxStops: ENGINE_MAX_STOPS };
  const corridor = session.corridor ?? emptyCorridor<T>(session.route);
  const model = sessionModel(session, corridor.graph);
  const result = planRefuelling(corridor.graph, model, options);
  if (result.status !== "ok") {
    return {
      status: "infeasible",
      reasons: result.reasons,
      freshness: session.freshness,
      route: session.route,
      closedStations: session.closedStations,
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
    const state = geometryState({
      direct: alternative.itinerary.stops.length === 0,
      legs: alternative.itinerary.legs,
      infeasible: alternative.itinerary.validation === "infeasible",
      known: session.validations.get(alternative.itinerary.key),
      directGeometry: session.route.geometry,
    });
    return {
      ...alternative,
      itinerary: { ...alternative.itinerary, validation: state.validation },
      geometry: state.geometry,
      confirmation: state.confirmation,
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
  const account: CreditAccount = {
    ledger: {
      limits: { ...DEFAULT_PLAN_BUDGET, ...request.budget },
      records: [],
    },
  };
  const model = modelOf(request.vehicle, request.conditions);

  try {
    const route = await requestBaseRoute(
      provider,
      origin,
      destination,
      account,
      request.signal,
    );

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
      departAt: request.departAt ?? null,
      closedStations: 0,
      approximateAccess: false,
      corridor: null,
      searchedFuel: request.conditions.initialFuel,
      windows: [],
      credits: account.ledger,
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
      base.departAt,
    );
    // Sin necesidad de repostar no se pide ninguna matriz.
    if (!preselection.needed) return evaluate(base);
    if (preselection.candidates.length === 0) {
      return {
        status: "infeasible",
        reasons: ["no-candidates"],
        freshness,
        route,
        closedStations: preselection.closed,
        credits: account.ledger,
      };
    }

    const candidates = fitCandidatesToBudget(
      preselection.candidates,
      (candidate) => ({
        location: candidate.station.location,
        alongKm: candidate.alongKm,
      }),
      route,
      account.ledger,
      provider.id,
    );
    const points = candidates.map((candidate) => candidate.station.location);
    let approximateAccess = false;
    const legs = await requestCorridorLegs(
      provider,
      origin,
      destination,
      points,
      account,
      request.signal,
    ).catch((error: unknown) => {
      // Sin créditos compartidos para los accesos se aproximan en local. Un
      // límite por visitante u otro fallo sigue siendo un error.
      if (!(error instanceof RoutingError && error.kind === "quota-exceeded"))
        throw error;
      approximateAccess = true;
      return approximateCorridorLegs(route, points);
    });

    const corridor = buildCorridorModel(
      route,
      candidates.map((candidate, index) => ({
        station: candidate.station,
        price: candidate.price,
        toStation: legs.toSite[index],
        fromStation: legs.fromSite[index],
      })),
      approximateAccess ? "estimate" : "provider",
    );
    return evaluate({
      ...base,
      corridor,
      approximateAccess,
      closedStations: preselection.closed,
      windows: preselection.windows,
      credits: account.ledger,
    });
  } catch (error) {
    if (error instanceof RoutingError)
      return { status: "error", error, credits: account.ledger };
    throw error;
  }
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
  // Con menos combustible o más reserva que al buscar candidatas puede haber
  // gasolineras más cercanas que no se pidieron: ni se da por imposible ni se
  // apura la reserva con las que hay.
  const keepsReserve =
    !session.corridor ||
    sessionModel(next, session.corridor.graph).firstLegReserve ===
      vehicle.reserve;
  if ((result.status === "infeasible" || !keepsReserve) && rangeChanged) {
    return { status: "requires-new-plan", reason: "vehicle-changed" };
  }
  const reachesNone =
    result.status === "infeasible" &&
    result.reasons.some(
      (reason) =>
        reason === "first-stop-unreachable" ||
        reason === "initial-fuel-below-reserve",
    );
  if (
    (reachesNone || !keepsReserve) &&
    conditions.initialFuel < session.searchedFuel - 1e-9
  ) {
    return { status: "requires-new-plan", reason: "closer-stations-needed" };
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
        | "validations"
        | "inputs-changed";
      error?: RoutingError;
    };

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
    const confirmation = await confirmItineraryRoute(
      provider,
      {
        waypoints,
        estimatedMeters: target.itinerary.distanceMeters,
        expectedLegs: target.itinerary.legs,
      },
      session.credits,
      signal,
    );
    switch (confirmation.status) {
      case "budget-exhausted":
        return {
          status: "budget-exhausted",
          plan: current,
          validated,
          reason: confirmation.reason,
        };
      case "unsupported":
        return {
          status: "not-evaluated",
          plan: current,
          validated,
          reason: confirmation.reason,
        };
      case "route-mismatch":
        return {
          status: "not-evaluated",
          plan: rebuild({ ...session, credits: confirmation.credits }, current),
          validated,
          reason: "route-mismatch",
        };
      case "provider-error":
        return {
          status: "not-evaluated",
          plan: rebuild({ ...session, credits: confirmation.credits }, current),
          validated,
          reason: "provider-error",
          error: confirmation.error,
        };
    }
    const { legs, geometry, credits } = confirmation;

    const graph = withConfirmedLegs(corridor.graph, nodes, legs);
    const model = sessionModel(session, graph);
    const legFuel = legs.map((leg) =>
      fuelForDistance(leg.distanceMeters, model.consumptionPer100Km),
    );
    const prices = stops.map((stop) => stop.pricePerUnit);
    const allocation = allocateOnPath(legFuel, prices, model);
    // Con mínimo por parada o llenado, ninguna parada sobra por no hacer falta.
    const fits =
      (allocation.feasible && allocation.unnecessaryStops.length === 0) ||
      sequenceFits(legFuel, prices, model);
    const validations = new Map(session.validations);
    validations.set(target.itinerary.key, { legs, geometry });
    validated.push(target.itinerary.key);
    // Contraste independiente del optimizador: reparto voraz sobre los legs reales.
    if (!fits) rejected.push(target.itinerary.key);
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
    request.departAt ?? null,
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
 * Planificador de combustión con una sola planificación activa (véase
 * `createPlanCoordinator`): una petición idéntica en curso se comparte, una
 * distinta cancela la anterior y las validaciones se encolan sobre la versión
 * más reciente del plan, dentro de su presupuesto.
 */
export function createTripPlanner(provider: TripRoutingProvider) {
  const coordinator = createPlanCoordinator<
    TripPlanRequest<Station>,
    TripPlanResult<Station>,
    TripPlan<Station>,
    LocalChanges,
    ValidationOptions,
    ValidationOutcome<Station>
  >({
    key: planKey,
    plan: (request) => planTrip(provider, request),
    aborted: (result) =>
      result.status === "error"
        ? result
        : { status: "error", error: ABORTED(), credits: creditsOf(result) },
    planOf: (result) => (result.status === "ok" ? result.plan : null),
    validate: (plan, key, options) =>
      validateAlternative(provider, plan, key, options),
    supersededValidation: (started, current, outcome) => {
      const credits = mergeValidationCredits(
        current.credits,
        started.credits,
        outcome.plan.credits,
      );
      return {
        status: "not-evaluated",
        reason: "inputs-changed",
        validated: [],
        plan: { ...current, credits, session: { ...current.session, credits } },
        ...("error" in outcome && outcome.error
          ? { error: outcome.error }
          : {}),
      };
    },
    replan: (plan, changes) => replanLocally(plan.session, changes),
  });
  return {
    plan<T extends Station>(
      request: TripPlanRequest<T>,
    ): Promise<TripPlanResult<T>> {
      return coordinator.plan(request) as Promise<TripPlanResult<T>>;
    },
    cancel: coordinator.cancel,
    validate<T extends Station>(
      plan: TripPlan<T>,
      key: string,
      options: ValidationOptions = {},
    ): Promise<ValidationOutcome<T>> {
      return coordinator.validate(
        plan as TripPlan<Station>,
        key,
        options,
      ) as Promise<ValidationOutcome<T>>;
    },
    replan<T extends Station>(
      plan: TripPlan<T>,
      changes: LocalChanges,
    ): TripPlanResult<T> {
      return coordinator.replan(
        plan as TripPlan<Station>,
        changes,
      ) as TripPlanResult<T>;
    },
  };
}

function creditsOf<T extends Station>(result: TripPlanResult<T>): CreditLedger {
  if (result.status === "ok") return result.plan.credits;
  if (result.status === "infeasible" || result.status === "error")
    return result.credits;
  return { limits: DEFAULT_PLAN_BUDGET, records: [] };
}
