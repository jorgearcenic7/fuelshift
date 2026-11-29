import type { Station } from "@/domain/stations";
import type { PlanningGraph } from "./graph";
import {
  describeItinerary,
  type DescribeContext,
  type Itinerary,
} from "./itinerary";
import {
  optimizeRefuelling,
  type OptimizerOptions,
  type PlanCandidate,
} from "./optimizer";

/**
 * Estrategias sobre la frontera de Pareto (coste, tiempo) de un mismo trazado.
 * Son alternativas de repostaje, no rutas alternativas por carretera.
 *
 * - Más rápida: mínima duración total (conducción y paradas); a igualdad, la
 *   más barata.
 * - Más económica: mínimo desembolso con las restricciones del usuario.
 * - Equilibrada: mínimo desembolso sin superar en más de `extraSeconds` a la
 *   más rápida. No se pone precio al tiempo del usuario.
 */
export type StrategyId = "fastest" | "balanced" | "cheapest";

/** Diferencias menores se consideran empate práctico al elegir estrategia. */
export const PRACTICAL_COST_TIE = 0.005;
export const PRACTICAL_TIME_TIE = 1;

export type Saving =
  | {
      kind: "comparable";
      euros: number;
      /** true si el plan o la referencia usan algún tramo estimado. */
      estimated: boolean;
    }
  | { kind: "unavailable"; reason: "no-reference" }
  | {
      kind: "unavailable";
      reason: "different-arrival-fuel";
      /** Combustible al llegar del plan menos el de la referencia. */
      arrivalDifference: number;
    };

export type TripEnergyCost =
  | { kind: "known"; euros: number }
  /** El combustible que ya llevaba el depósito no tiene precio conocido. */
  | { kind: "unknown"; reason: "initial-fuel-unvalued" };

export interface PlanAlternative<T extends Station = Station> {
  itinerary: Itinerary<T>;
  strategies: StrategyId[];
  /** Frente a la referencia, con las mismas condiciones de salida y llegada. */
  saving: Saving;
  /**
   * Combustible de los desvíos valorado al precio medio pagado en el plan.
   * Informativo: ya forma parte del desembolso y no debe sumarse.
   */
  detourFuelCost: number;
  /**
   * Frente a la más rápida de la frontera: tiempo que añade y diferencia de
   * desembolso (negativa si ahorra). Para mostrar «+12 min, −4,80 €».
   */
  versusFastest: { extraSeconds: number; outlayDifference: number };
  tripEnergyCost: TripEnergyCost;
}

/**
 * Referencia del ahorro: lo que haría alguien que no compara precios. Se elige
 * el itinerario más rápido sin mirar precios (a igualdad, menos combustible y
 * menos paradas) y en cada parada se compra lo justo para llegar a la
 * siguiente, o a destino con la reserva de llegada. Se paga a los precios
 * reales de esas estaciones.
 */
export const REFERENCE_RULE = "fastest-price-agnostic-just-enough" as const;

export interface ReferencePlan<T extends Station = Station> {
  rule: typeof REFERENCE_RULE;
  itinerary: Itinerary<T>;
}

export function computeReference<T extends Station>(
  context: DescribeContext<T>,
  options: OptimizerOptions = {},
): ReferencePlan<T> | null {
  const uniform: PlanningGraph = {
    ...context.graph,
    nodes: context.graph.nodes.map((node) => ({ ...node, price: 1 })),
  };
  // Con precios iguales el lema siempre compra lo justo: es la regla de la referencia.
  const result = optimizeRefuelling(uniform, context.model, options);
  if (result.status !== "ok") return null;
  return {
    rule: REFERENCE_RULE,
    itinerary: describeItinerary(result.front[0], context),
  };
}

function savingAgainst(
  itinerary: Itinerary,
  reference: ReferencePlan | null,
): Saving {
  if (!reference) return { kind: "unavailable", reason: "no-reference" };
  if (
    Math.abs(itinerary.arrivalFuel - reference.itinerary.arrivalFuel) > 1e-6
  ) {
    return {
      kind: "unavailable",
      reason: "different-arrival-fuel",
      arrivalDifference:
        itinerary.arrivalFuel - reference.itinerary.arrivalFuel,
    };
  }
  return {
    kind: "comparable",
    euros: reference.itinerary.outlay - itinerary.outlay,
    estimated:
      itinerary.basis === "estimate" ||
      reference.itinerary.basis === "estimate",
  };
}

export interface StrategyOptions {
  extraSeconds: number;
  /** Precio que el usuario asigna al combustible que ya lleva; opcional. */
  initialFuelPricePerUnit?: number | null;
}

function pick<T extends Station>(
  front: readonly Itinerary<T>[],
  eligible: (itinerary: Itinerary<T>) => boolean,
  primary: "time" | "cost",
): Itinerary<T> | null {
  const pool = front.filter(eligible);
  if (pool.length === 0) return null;
  const metric = (it: Itinerary<T>) =>
    primary === "time" ? it.totalSeconds : it.outlay;
  const tie = primary === "time" ? PRACTICAL_TIME_TIE : PRACTICAL_COST_TIE;
  const best = Math.min(...pool.map(metric));
  const tied = pool.filter((it) => metric(it) <= best + tie);
  // Entre empates prácticos decide el otro criterio y después el orden de la frontera.
  return tied.reduce((winner, it) =>
    (
      primary === "time"
        ? it.outlay < winner.outlay
        : it.totalSeconds < winner.totalSeconds
    )
      ? it
      : winner,
  );
}

export interface StrategySelection<T extends Station = Station> {
  /** Alternativas distintas, cada una con las estrategias que la eligen. */
  alternatives: PlanAlternative<T>[];
  /** Toda la frontera, de más rápida a más barata, para el deslizador. */
  front: PlanAlternative<T>[];
  reference: ReferencePlan<T> | null;
}

export function selectStrategies<T extends Station>(
  candidates: readonly PlanCandidate[],
  context: DescribeContext<T>,
  reference: ReferencePlan<T> | null,
  options: StrategyOptions,
): StrategySelection<T> {
  const itineraries = candidates.map((candidate) =>
    describeItinerary(candidate, context),
  );
  const viable = itineraries.filter((it) => it.validation !== "infeasible");
  const enrich = (
    itinerary: Itinerary<T>,
  ): Omit<PlanAlternative<T>, "versusFastest"> => ({
    itinerary,
    strategies: [],
    saving: savingAgainst(itinerary, reference),
    detourFuelCost:
      itinerary.purchased > 0
        ? itinerary.detourFuel * (itinerary.outlay / itinerary.purchased)
        : 0,
    tripEnergyCost: energyCost(
      itinerary,
      options.initialFuelPricePerUnit ?? null,
    ),
  });
  if (viable.length === 0) return { alternatives: [], front: [], reference };
  const fastest = pick(viable, () => true, "time")!;
  const front = viable.map((itinerary) => ({
    ...enrich(itinerary),
    versusFastest: {
      extraSeconds: itinerary.totalSeconds - fastest.totalSeconds,
      outlayDifference: itinerary.outlay - fastest.outlay,
    },
  }));

  const cheapest = pick(viable, () => true, "cost")!;
  const limit = fastest.totalSeconds + Math.max(0, options.extraSeconds);
  const balanced = pick(
    viable,
    (it) => it.totalSeconds <= limit + PRACTICAL_TIME_TIE,
    "cost",
  )!;

  const byKey = new Map<string, PlanAlternative<T>>();
  for (const [strategy, itinerary] of [
    ["fastest", fastest],
    ["balanced", balanced],
    ["cheapest", cheapest],
  ] as const) {
    const alternative = front.find((item) => item.itinerary === itinerary)!;
    if (!alternative.strategies.includes(strategy))
      alternative.strategies.push(strategy);
    byKey.set(itinerary.key, alternative);
  }
  return { alternatives: [...byKey.values()], front, reference };
}

function energyCost(
  itinerary: Itinerary,
  initialPrice: number | null,
): TripEnergyCost {
  // Consumo = inicial + comprado − llegada: lo que el viaje toma del depósito
  // inicial es inicial − llegada, negativo si se llega con más de lo que se salió.
  const drawn = itinerary.initialFuel - itinerary.arrivalFuel;
  if (Math.abs(drawn) <= 1e-9)
    return { kind: "known", euros: itinerary.outlay };
  if (
    initialPrice === null ||
    !Number.isFinite(initialPrice) ||
    initialPrice <= 0
  ) {
    return { kind: "unknown", reason: "initial-fuel-unvalued" };
  }
  return { kind: "known", euros: itinerary.outlay + drawn * initialPrice };
}

/**
 * Para el deslizador del PR 3: la alternativa más barata que no supera en más
 * de `extraSeconds` a la más rápida. Se resuelve en local con la frontera ya
 * calculada, sin consultar al proveedor.
 */
export function selectWithinExtraTime<T extends Station>(
  front: readonly PlanAlternative<T>[],
  extraSeconds: number,
): PlanAlternative<T> | null {
  const itineraries = front.map((item) => item.itinerary);
  const fastest = pick(itineraries, () => true, "time");
  if (!fastest) return null;
  const limit = fastest.totalSeconds + Math.max(0, extraSeconds);
  const chosen = pick(
    itineraries,
    (it) => it.totalSeconds <= limit + PRACTICAL_TIME_TIE,
    "cost",
  );
  return front.find((item) => item.itinerary === chosen) ?? null;
}
