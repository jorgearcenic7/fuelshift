import {
  isValidCoordinates,
  RoutingError,
  type RoadRoute,
} from "@/domain/refuel/road-routing";
import { parseLegsBody, parseRouteBody } from "@/domain/refuel/routing-api";
import type { Coordinates } from "@/domain/stations";
import { createPlanCoordinator } from "@/domain/trip-plan/coordinator";
import {
  canAfford,
  DEFAULT_PLAN_BUDGET,
  mergeValidationCredits,
  spentCredits,
  type CreditLedger,
  type PlanBudgetLimits,
} from "@/domain/trip-plan/credits";
import {
  confirmItineraryRoute,
  fitCandidatesToBudget,
  freshnessOf,
  requestBaseRoute,
  requestCorridorLegs,
  sameLegs,
  type ConfirmedRoute,
  type CreditAccount,
  type TripRoutingProvider,
} from "@/domain/trip-plan/orchestration";
import type { ElectricTripConditions } from "@/domain/trip-plan/engines";
import { buildElectricGraph, selectElectricCandidates } from "./candidates";
import {
  evaluateElectricPath,
  optimizeElectric,
  selectElectricStrategies,
  type ElectricPath,
} from "./optimizer";
import type { ElectricGraph, ElectricSite } from "./planning-types";
import type { PersonalTariff } from "./tariffs";
import {
  assertElectricConditions,
  travelEnergy,
  type ElectricVehicle,
} from "./vehicle";

export interface ElectricPlanRequest {
  sites: readonly ElectricSite[];
  origin: Coordinates;
  destination: Coordinates;
  vehicle: ElectricVehicle;
  conditions: ElectricTripConditions;
  tariffs: readonly PersonalTariff[];
  generation: string;
  retrievedAt: string;
  departureTime?: string;
  timeZone?: string;
  budget?: Partial<PlanBudgetLimits>;
  signal?: AbortSignal;
}

export interface ElectricAlternative extends Omit<ElectricPath, "validation"> {
  /** Solo confirma carretera; carga, precio personal y ocupación siguen estimados. */
  validation: "estimated" | "validated";
  geometry: Coordinates[] | null;
  charging: "estimated";
}

interface ElectricSession {
  planId: string;
  input: Omit<ElectricPlanRequest, "signal">;
  route: RoadRoute;
  graph: ElectricGraph;
  credits: CreditLedger;
  confirmations: ReadonlyMap<string, ConfirmedRoute>;
}

export interface ElectricPlan {
  session: ElectricSession;
  credits: CreditLedger;
  freshness: ReturnType<typeof freshnessOf>;
  alternatives: ElectricAlternative[];
  strategies: {
    fastest: ElectricAlternative | null;
    balanced: ElectricAlternative | null;
    economic: ElectricAlternative | null;
  };
  /**
   * Mínimo estricto de compra entre las alternativas comparables. No es una
   * estrategia seleccionable: se informa cuando difiere de la económica.
   */
  cheapest: ElectricAlternative | null;
  /** Selección y discretización acotan siempre el alcance, incluso sin poda. */
  coverage: {
    selection: ReturnType<typeof selectElectricCandidates>["coverage"] | null;
    exploration: ReturnType<typeof optimizeElectric>["coverage"];
    unreachable: string[];
    inconsistent: string[];
    budgetOmitted: string[];
    message: string;
  };
}

export type ElectricPlanResult =
  | { status: "ok" | "not-found"; plan: ElectricPlan }
  | { status: "invalid-input"; message: string; credits: CreditLedger }
  | { status: "error"; error: RoutingError; credits: CreditLedger };

export interface ElectricValidationOptions {
  strategy?: "fastest" | "balanced" | "economic";
  signal?: AbortSignal;
}
export interface ElectricValidationOutcome {
  status:
    | "validated"
    | "invalidated"
    | "not-evaluated"
    | "budget-exhausted"
    | "error";
  plan: ElectricPlan;
  reason?: string;
  error?: RoutingError;
}

const MESSAGE =
  "No se ha encontrado un itinerario con los candidatos y límites evaluados";
let nextPlanId = 0;
const aborted = () =>
  new RoutingError("aborted", "Cálculo eléctrico cancelado.");
function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw aborted();
}
function limits(input?: Partial<PlanBudgetLimits>): PlanBudgetLimits {
  const maxCredits = input?.maxCredits ?? DEFAULT_PLAN_BUDGET.maxCredits;
  const maxValidations =
    input?.maxValidations ?? DEFAULT_PLAN_BUDGET.maxValidations;
  if (
    !Number.isInteger(maxCredits) ||
    maxCredits < 1 ||
    maxCredits > 70 ||
    !Number.isInteger(maxValidations) ||
    maxValidations < 0 ||
    maxValidations > 2
  )
    throw new RangeError("Presupuesto: máximo 70 créditos y dos validaciones");
  return { maxCredits, maxValidations };
}

function emptyGraph(
  route: RoadRoute,
  input: ElectricPlanRequest,
): ElectricGraph {
  return {
    nodes: [],
    direct: { ...route.leg, source: "provider" },
    fromOrigin: [],
    toDestination: [],
    between: [],
    origin: input.origin,
    destination: input.destination,
  };
}

function evaluate(
  session: ElectricSession,
  previous: Pick<
    ElectricPlan["coverage"],
    "selection" | "unreachable" | "inconsistent" | "budgetOmitted"
  > | null = null,
): ElectricPlanResult {
  const { input, graph } = session;
  const result = optimizeElectric(
    graph,
    input.vehicle,
    input.conditions,
    input.tariffs,
    { departureTime: input.departureTime, timeZone: input.timeZone },
  );
  const alternatives: ElectricAlternative[] = result.plans.map((path) => {
    const known = session.confirmations.get(path.sequence.join(","));
    const confirmed =
      path.sequence.length === 0 ||
      (!!known && sameLegs(path.legs, known.legs));
    return {
      ...path,
      validation: confirmed ? "validated" : "estimated",
      geometry:
        path.sequence.length === 0
          ? session.route.geometry
          : confirmed
            ? known!.geometry
            : null,
      charging: "estimated",
    };
  });
  // El margen de 900 s se aplica dentro del mismo estado de validación.
  const chosen = selectElectricStrategies(
    alternatives,
    result.coverage.economicEnabled,
  );
  const pick = (path: { key: string } | null) =>
    alternatives.find((a) => a.key === path?.key) ?? null;
  const fastest = pick(chosen.fastest);
  const comparable = alternatives.filter(
    (a) => a.validation === fastest?.validation,
  );
  const strategies = selectElectricStrategies(
    comparable,
    result.coverage.economicEnabled,
  );
  const plan: ElectricPlan = {
    session,
    credits: session.credits,
    freshness: freshnessOf(input.retrievedAt, Date.now()),
    alternatives,
    strategies: {
      fastest,
      balanced: pick(strategies.balanced),
      economic: pick(strategies.economic),
    },
    cheapest: pick(strategies.cheapest),
    coverage: {
      selection: previous?.selection ?? null,
      exploration: result.coverage,
      unreachable: previous?.unreachable ?? [],
      inconsistent: previous?.inconsistent ?? [],
      budgetOmitted: previous?.budgetOmitted ?? [],
      message: alternatives.length
        ? "Resultado entre las estaciones evaluadas; la carga y la disponibilidad son estimaciones."
        : MESSAGE,
    },
  };
  return { status: alternatives.length ? "ok" : "not-found", plan };
}

function validRoute(route: RoadRoute): boolean {
  return (
    Number.isFinite(route.leg.distanceMeters) &&
    route.leg.distanceMeters >= 0 &&
    Number.isFinite(route.leg.durationSeconds) &&
    route.leg.durationSeconds >= 0 &&
    route.geometry.length >= 2 &&
    route.geometry.every(isValidCoordinates)
  );
}

/** Consultas y contabilidad exclusivamente a través de los pasos comunes de PR 2. */
export async function planElectricTrip(
  provider: TripRoutingProvider,
  request: ElectricPlanRequest,
): Promise<ElectricPlanResult> {
  const account: CreditAccount = {
    ledger: { limits: DEFAULT_PLAN_BUDGET, records: [] },
  };
  try {
    account.ledger = { limits: limits(request.budget), records: [] };
    assertElectricConditions(request.vehicle, request.conditions);
    if (
      !request.generation.trim() ||
      !Number.isFinite(Date.parse(request.retrievedAt)) ||
      !parseRouteBody({ start: request.origin, end: request.destination })
    )
      throw new RangeError("Coordenadas, generación o fecha inválidas");
    // La sesión posee una instantánea: mutaciones del llamador no conservan una confirmación obsoleta.
    const { signal, ...data } = request;
    const input = structuredClone(data);
    if (
      input.sites.some((site) =>
        site.connectors.some(
          (c) => c.provenance.generation !== input.generation,
        ),
      )
    )
      throw new RangeError("El catálogo mezcla generaciones de recarga");
    checkAbort(signal);
    const route = await requestBaseRoute(
      provider,
      input.origin,
      input.destination,
      account,
      signal,
    );
    checkAbort(signal);
    if (!validRoute(route))
      throw new RoutingError(
        "invalid-response",
        "Ruta base inválida",
        provider.id,
      );
    if (!canAfford(account.ledger, 0))
      throw new RoutingError(
        "plan-budget",
        "Presupuesto consumido por la ruta base",
        provider.id,
      );
    let graph = emptyGraph(route, input);
    let selection: ElectricPlan["coverage"]["selection"] = null;
    let unreachable: string[] = [],
      inconsistent: string[] = [],
      budgetOmitted: string[] = [];
    if (
      !travelEnergy(
        input.vehicle,
        input.conditions.initialStateOfCharge,
        route.leg.distanceMeters / 1000,
      ).feasible
    ) {
      const selected = selectElectricCandidates(
        input.sites,
        route,
        input.vehicle,
        input.conditions,
        { maxCandidates: Math.min(15, provider.maxLocations) },
      );
      selection = selected.coverage;
      const candidates = fitCandidatesToBudget(
        selected.candidates,
        (c) => ({ location: c.site.location, alongKm: c.alongKm }),
        route,
        account.ledger,
        provider.id,
      );
      budgetOmitted = selected.candidates
        .filter((c) => !candidates.includes(c))
        .map((c) => c.site.id);
      if (candidates.length) {
        const points = candidates.map((c) => c.site.location);
        if (
          !parseLegsBody({
            start: input.origin,
            end: input.destination,
            locations: points,
          })
        )
          throw new RangeError(
            "Candidatos incompatibles con el contrato de rutas",
          );
        checkAbort(signal);
        const legs = await requestCorridorLegs(
          provider,
          input.origin,
          input.destination,
          points,
          account,
          signal,
        );
        checkAbort(signal);
        const model = buildElectricGraph(route, candidates, legs);
        graph = {
          ...model.graph,
          origin: input.origin,
          destination: input.destination,
        };
        unreachable = model.unreachable;
        inconsistent = model.inconsistent;
      }
    }
    if (!canAfford(account.ledger, 0))
      throw new RoutingError(
        "plan-budget",
        "La medición real agotó el presupuesto; no se harán más consultas",
        provider.id,
      );
    return evaluate(
      {
        planId: `electric-${++nextPlanId}`,
        input,
        route,
        graph,
        credits: account.ledger,
        confirmations: new Map(),
      },
      { selection, unreachable, inconsistent, budgetOmitted },
    );
  } catch (error) {
    if (error instanceof RoutingError)
      return { status: "error", error, credits: account.ledger };
    if (error instanceof RangeError)
      return {
        status: "invalid-input",
        message: error.message,
        credits: account.ledger,
      };
    return {
      status: "error",
      error: new RoutingError(
        "unavailable",
        "Fallo del proveedor de rutas.",
        provider.id,
      ),
      credits: account.ledger,
    };
  }
}

function replaceLegs(
  graph: ElectricGraph,
  sequence: readonly number[],
  legs: ConfirmedRoute["legs"],
): ElectricGraph {
  const fromOrigin = [...graph.fromOrigin],
    toDestination = [...graph.toDestination],
    between = graph.between.map((row) => [...row]);
  const edge = (i: number) => ({ ...legs[i], source: "provider" as const });
  if (!sequence.length) return { ...graph, direct: edge(0) };
  fromOrigin[sequence[0]] = edge(0);
  for (let i = 1; i < sequence.length; i++)
    between[sequence[i - 1]][sequence[i]] = edge(i);
  toDestination[sequence[sequence.length - 1]] = edge(sequence.length);
  return { ...graph, fromOrigin, toDestination, between };
}

/** Una validación por acción; no confirma automáticamente otras estrategias. */
export async function validateElectricAlternative(
  provider: TripRoutingProvider,
  plan: ElectricPlan,
  key: string,
  options: ElectricValidationOptions = {},
): Promise<ElectricValidationOutcome> {
  const target = plan.alternatives.find((a) => a.key === key);
  if (!target)
    return { status: "not-evaluated", plan, reason: "unknown-alternative" };
  if (target.validation === "validated") return { status: "validated", plan };
  const session = plan.session,
    input = session.input;
  const points = [
    input.origin,
    ...target.sequence.map((i) => session.graph.nodes[i].site.location),
    input.destination,
  ];
  const body = {
    start: input.origin,
    end: input.destination,
    ...(target.sequence.length === 1
      ? { via: points[1] }
      : { vias: points.slice(1, -1) }),
  };
  if (!parseRouteBody(body))
    return { status: "not-evaluated", plan, reason: "worker-constraints" };
  try {
    checkAbort(options.signal);
    let actualLegsReceived = true;
    const normalizeError = (error: unknown) =>
      error instanceof RoutingError
        ? error
        : new RoutingError(
            "unavailable",
            "Fallo del proveedor durante la validación",
            provider.id,
          );
    const strictProvider: TripRoutingProvider = {
      id: provider.id,
      maxLocations: provider.maxLocations,
      maxVias: provider.maxVias,
      legs: provider.legs.bind(provider),
      routeThrough: provider.routeThrough
        ? async (waypoints, signal) => {
            try {
              return await provider.routeThrough!(waypoints, signal);
            } catch (error) {
              throw normalizeError(error);
            }
          }
        : undefined,
      route: async (waypoints, signal) => {
        try {
          const route = await provider.route(waypoints, signal);
          actualLegsReceived = route.legs?.length === waypoints.length - 1;
          return route;
        } catch (error) {
          throw normalizeError(error);
        }
      },
    };
    const confirmation = await confirmItineraryRoute(
      strictProvider,
      {
        waypoints: points,
        estimatedMeters: target.distanceMeters,
        expectedLegs: target.legs,
      },
      session.credits,
      options.signal,
    );
    if (confirmation.status !== "confirmed") {
      const credits =
        "credits" in confirmation ? confirmation.credits : session.credits;
      const next = { ...plan, credits, session: { ...session, credits } };
      return {
        status:
          confirmation.status === "budget-exhausted"
            ? "budget-exhausted"
            : confirmation.status === "provider-error"
              ? "error"
              : "not-evaluated",
        plan: next,
        reason:
          "reason" in confirmation ? confirmation.reason : confirmation.status,
        ...(confirmation.status === "provider-error"
          ? { error: confirmation.error }
          : {}),
      };
    }
    // Incluso una respuesta tardía se contabiliza, pero nunca confirma tras cancelar.
    const paid = {
      ...plan,
      credits: confirmation.credits,
      session: { ...session, credits: confirmation.credits },
    };
    if (options.signal?.aborted)
      return { status: "error", plan: paid, error: aborted() };
    if (!canAfford(confirmation.credits, 0))
      return { status: "budget-exhausted", plan: paid, reason: "credits" };
    if (
      !actualLegsReceived ||
      confirmation.legs.length !== target.sequence.length + 1 ||
      confirmation.legs.some(
        (l) =>
          !Number.isFinite(l.distanceMeters) ||
          l.distanceMeters < 0 ||
          !Number.isFinite(l.durationSeconds) ||
          l.durationSeconds < 0,
      ) ||
      confirmation.geometry.length < 2 ||
      !confirmation.geometry.every(isValidCoordinates)
    )
      return {
        status: "error",
        plan: paid,
        error: new RoutingError(
          "invalid-response",
          "Tramos confirmados inválidos",
          provider.id,
        ),
      };
    const graph = replaceLegs(
      session.graph,
      target.sequence,
      confirmation.legs,
    );
    const continuous = evaluateElectricPath(
      graph,
      input.vehicle,
      input.conditions,
      input.tariffs,
      {
        sequence: target.sequence,
        stops: target.stops.map((s) => ({
          connector: s.connector,
          toSoc: s.session.toSoc,
        })),
      },
      { departureTime: input.departureTime, timeZone: input.timeZone },
    );
    const confirmations = new Map(session.confirmations);
    confirmations.set(target.sequence.join(","), confirmation);
    const result = evaluate(
      { ...session, graph, credits: confirmation.credits, confirmations },
      plan.coverage,
    );
    if (result.status !== "ok" && result.status !== "not-found")
      return { status: "error", plan: paid, reason: "recalculation" };
    return {
      status: continuous ? "validated" : "invalidated",
      plan: result.plan,
      reason: continuous ? undefined : "energy-or-hours",
    };
  } catch (error) {
    return {
      status: "error",
      plan,
      error:
        error instanceof RoutingError
          ? error
          : new RoutingError(
              "invalid-response",
              "No se pudo validar la ruta eléctrica",
              provider.id,
            ),
    };
  }
}

export type ElectricLocalChanges = Partial<
  Pick<
    ElectricPlanRequest,
    | "vehicle"
    | "conditions"
    | "tariffs"
    | "generation"
    | "departureTime"
    | "timeZone"
  >
>;

export function replanElectric(
  plan: ElectricPlan,
  changes: ElectricLocalChanges,
): ElectricPlanResult {
  try {
    if (
      changes.generation !== undefined &&
      changes.generation !== plan.session.input.generation
    )
      return {
        status: "invalid-input",
        message: "La generación cambió: se necesita una planificación nueva",
        credits: plan.credits,
      };
    const input = { ...plan.session.input, ...structuredClone(changes) };
    assertElectricConditions(input.vehicle, input.conditions);
    // La selección anterior puede no cubrir los conectores de otro vehículo.
    if (changes.vehicle || changes.conditions?.includeAc !== undefined)
      return {
        status: "invalid-input",
        message:
          "Cambiar vehículo o compatibilidad requiere una planificación nueva",
        credits: plan.credits,
      };
    return evaluate(
      { ...plan.session, input, confirmations: new Map() },
      plan.coverage,
    );
  } catch (error) {
    return {
      status: "invalid-input",
      message: error instanceof Error ? error.message : "Entradas inválidas",
      credits: plan.credits,
    };
  }
}

export function createElectricTripPlanner(provider: TripRoutingProvider) {
  const coordinator = createPlanCoordinator<
    ElectricPlanRequest,
    ElectricPlanResult,
    ElectricPlan,
    ElectricLocalChanges,
    ElectricValidationOptions,
    ElectricValidationOutcome
  >({
    key: (request) => JSON.stringify({ ...request, signal: undefined }),
    plan: (request) => planElectricTrip(provider, request),
    aborted: (result) => ({
      status: "error",
      error: aborted(),
      credits: "plan" in result ? result.plan.credits : result.credits,
    }),
    planOf: (result) => ("plan" in result ? result.plan : null),
    validate: (plan, key, options) =>
      validateElectricAlternative(provider, plan, key, options),
    supersededValidation: (started, current, outcome) => {
      const credits = mergeValidationCredits(
        current.credits,
        started.credits,
        outcome.plan.credits,
      );
      return {
        status: "not-evaluated",
        reason: "inputs-changed",
        plan: { ...current, credits, session: { ...current.session, credits } },
        ...(outcome.error ? { error: outcome.error } : {}),
      };
    },
    replan: replanElectric,
  });
  return {
    plan: coordinator.plan,
    cancel: coordinator.cancel,
    replan: coordinator.replan,
    validate: (
      plan: ElectricPlan,
      key: string,
      options: ElectricValidationOptions = {},
    ) => coordinator.validate(plan, key, options),
  };
}

/** Métrica común disponible para informes, sin un presupuesto paralelo. */
export const electricCreditsSpent = (plan: ElectricPlan) =>
  spentCredits(plan.credits);
