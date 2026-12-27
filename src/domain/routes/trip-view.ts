import { describeRoutingError } from "@/domain/refuel/outcome";
import type { RoutingError } from "@/domain/refuel/road-routing";
import type { Coordinates, Station } from "@/domain/stations";
import { validationsUsed } from "@/domain/trip-plan/credits";
import type { InfeasibilityReason } from "@/domain/trip-plan/optimizer";
import type {
  AlternativeView,
  TripPlan,
  ValidationOutcome,
} from "@/domain/trip-plan/planner";
import type { Saving, StrategyId } from "@/domain/trip-plan/strategies";
import {
  practicalAlternative,
  smallStops,
} from "@/domain/trip-plan/usefulness";
import { ENGINE_MAX_STOPS } from "@/domain/trip-plan/vehicle";
import { formatDuration, formatEuros, formatPrice } from "@/lib/format";
import { formatQuantity, type EnergyVocabulary } from "./energy";

/**
 * Presentación del plan de varias paradas: qué alternativa se muestra, en qué
 * estado está (estimada, confirmada, inviable o pendiente), cómo se explica un
 * fallo y qué se dibuja en el mapa. Todo es cálculo puro sobre el resultado del
 * motor (`src/domain/trip-plan/`); nada consulta al proveedor.
 */

export const STRATEGY_ORDER: readonly StrategyId[] = [
  "fastest",
  "balanced",
  "cheapest",
];

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  fastest: "Más rápida",
  balanced: "Equilibrada",
  cheapest: "Más económica",
};

/** Lo que el usuario ha elegido: una estrategia (sigue al plan) o una alternativa concreta. */
export type TripSelection =
  | { kind: "strategy"; strategy: StrategyId }
  | { kind: "alternative"; key: string };

export const DEFAULT_SELECTION: TripSelection = {
  kind: "strategy",
  strategy: "balanced",
};

export function alternativeForStrategy<T extends Station>(
  plan: TripPlan<T>,
  strategy: StrategyId,
): AlternativeView<T> | null {
  return plan.alternatives.find((a) => a.strategies.includes(strategy)) ?? null;
}

/**
 * Alternativa mostrada. Una alternativa fijada que deja de existir tras un
 * recálculo vuelve a la equilibrada, y esta a la más rápida si no la hay.
 */
export function resolveSelection<T extends Station>(
  plan: TripPlan<T>,
  selection: TripSelection,
): AlternativeView<T> | null {
  if (selection.kind === "alternative") {
    const pinned = plan.front.find((a) => a.itinerary.key === selection.key);
    if (pinned) return pinned;
  } else {
    const chosen = alternativeForStrategy(plan, selection.strategy);
    if (chosen) return chosen;
  }
  return (
    alternativeForStrategy(plan, "balanced") ??
    alternativeForStrategy(plan, "fastest") ??
    plan.front[0] ??
    null
  );
}

// --- Estado de cada alternativa ---

/** Intento de confirmación hecho por el usuario sobre una alternativa. */
export type ValidationAttempt =
  | { phase: "running" }
  | { phase: "failed"; notice: TripNotice };

export type DisplayStatus =
  | "confirmed"
  | "estimated"
  | "superseded"
  | "validating"
  | "pending"
  | "infeasible";

export interface TripNotice {
  tone: "info" | "warning" | "error";
  title: string;
  message: string;
  /** Límite por minuto del servicio: la interfaz ofrece reintentar tras esperar. */
  retryAfterSeconds?: number;
}

export function displayStatus(
  alternative: AlternativeView<Station>,
  attempt: ValidationAttempt | null,
): DisplayStatus {
  if (alternative.itinerary.validation === "validated") return "confirmed";
  if (alternative.itinerary.validation === "infeasible") return "infeasible";
  if (attempt?.phase === "running") return "validating";
  if (attempt?.phase === "failed") return "pending";
  if (alternative.confirmation === "superseded") return "superseded";
  return "estimated";
}

export const STATUS_COPY: Record<
  DisplayStatus,
  { label: string; detail: string }
> = {
  confirmed: {
    label: "Confirmado",
    detail:
      "Distancias y tiempos de la ruta real por carretera que pasa por todas las paradas.",
  },
  estimated: {
    label: "Estimado",
    detail:
      "Tramos aproximados con los datos del recorrido. Confírmalo con la ruta real antes de salir.",
  },
  superseded: {
    label: "Estimado",
    detail:
      "Se confirmó, pero otra confirmación cambió un tramo compartido. Vuelve a ser una estimación.",
  },
  validating: {
    label: "Confirmando…",
    detail: "Consultando la ruta real por todas las paradas.",
  },
  pending: {
    label: "Pendiente de confirmar",
    detail:
      "No se ha podido confirmar con la ruta real; sigue siendo una estimación.",
  },
  infeasible: {
    label: "Inviable",
    detail:
      "Con la ruta real no se cumple la reserva mínima o la capacidad del depósito.",
  },
};

/** Confirmaciones que quedan en esta planificación (límite del navegador, ADR 0008). */
export function remainingValidations(plan: TripPlan<Station>): number {
  return Math.max(
    0,
    plan.credits.limits.maxValidations - validationsUsed(plan.credits),
  );
}

/** Una alternativa sin paradas o ya confirmada no necesita otra consulta. */
export function canValidate(alternative: AlternativeView<Station>): boolean {
  return (
    alternative.itinerary.stops.length > 0 &&
    alternative.itinerary.validation === "estimated"
  );
}

// --- Mensajes ---

const RANGE_REASONS: readonly InfeasibilityReason[] = [
  "initial-fuel-below-reserve",
  "first-stop-unreachable",
  "gap-exceeds-range",
  "arrival-reserve-unreachable",
  "max-stops-exceeded",
];

const REASON_COPY: Record<InfeasibilityReason, string> = {
  "initial-fuel-below-reserve":
    "Sales con menos combustible que la reserva mínima.",
  "no-route": "No hay ruta por carretera entre la salida y el destino.",
  "no-candidates":
    "No hay gasolineras con precio de este combustible cerca del recorrido.",
  "first-stop-unreachable":
    "Con el combustible de salida no llegas a ninguna gasolinera del recorrido sin bajar de la reserva.",
  "gap-exceeds-range":
    "Hay un tramo sin gasolineras más largo que la autonomía con el depósito lleno.",
  "arrival-reserve-unreachable":
    "Desde la última gasolinera no se llega al destino con la reserva mínima.",
  "max-stops-exceeded": `Harían falta más de ${ENGINE_MAX_STOPS} paradas, el máximo que se puede planificar y confirmar.`,
  "inconsistent-legs":
    "Las distancias del servicio de rutas no son coherentes entre sí. Inténtalo más tarde.",
};

export function describeInfeasibility(
  reasons: readonly InfeasibilityReason[],
): TripNotice {
  const range = reasons.some((reason) => RANGE_REASONS.includes(reason));
  const messages = [...new Set(reasons.map((reason) => REASON_COPY[reason]))];
  return {
    tone: "warning",
    title: range ? "Autonomía insuficiente" : "Viaje no viable",
    message:
      messages.join(" ") ||
      "No hay ningún itinerario que cumpla la reserva y la capacidad del depósito.",
  };
}

export function describeNewPlanNeeded(
  reason: "fuel-changed" | "refuel-now-needed" | "vehicle-changed",
): TripNotice {
  const message = {
    "fuel-changed":
      "Has cambiado de combustible. Vuelve a calcular para comparar sus precios.",
    "refuel-now-needed":
      "Con este combustible al salir ya hace falta repostar. Vuelve a calcular para buscar gasolineras.",
    "vehicle-changed":
      "Con estos datos del vehículo hacen falta otras gasolineras. Vuelve a calcular.",
  }[reason];
  return { tone: "info", title: "Vuelve a calcular", message };
}

export function noticeFromRoutingError(error: RoutingError): TripNotice | null {
  const notice = describeRoutingError(error);
  if (!notice) return null;
  return {
    tone:
      notice.kind === "quota" ||
      notice.kind === "rate-limited" ||
      notice.kind === "disabled"
        ? "warning"
        : "error",
    title: notice.title,
    message: notice.message,
    ...(notice.kind === "rate-limited" ? { retryAfterSeconds: 60 } : {}),
  };
}

/**
 * Resultado de una confirmación, para la alternativa pedida. `null` cuando no
 * hay nada que avisar: el estado de la alternativa ya lo dice.
 */
export function describeValidation(
  outcome: ValidationOutcome<Station>,
): TripNotice | null {
  switch (outcome.status) {
    case "validated":
      return null;
    case "reoptimized":
      return {
        tone: "info",
        title: "Itinerario actualizado",
        message:
          "La ruta real cambió algún tramo y FuelShift ha recalculado el itinerario con esas distancias.",
      };
    case "infeasible":
      return {
        tone: "warning",
        title: "No se cumple con la ruta real",
        message:
          "Con las distancias reales este itinerario incumple la reserva o la capacidad del depósito. Elige otra alternativa.",
      };
    case "budget-exhausted":
      return {
        tone: "warning",
        title: "Sin confirmaciones disponibles",
        message:
          outcome.reason === "validations"
            ? "Ya has usado las confirmaciones de esta planificación. Vuelve a calcular para confirmar otra alternativa."
            : "El presupuesto de consultas de esta planificación no alcanza para confirmarla. Vuelve a calcular más tarde.",
      };
    case "not-evaluated":
      break;
  }
  switch (outcome.reason) {
    case "provider-error":
      if (outcome.error?.kind === "aborted") return null;
      if (outcome.error?.kind === "invalid-request") {
        // Un Worker anterior a la ADR 0008 rechaza `vias` antes de reservar
        // (sin coste); el actual, paradas a menos de 100 m o en zigzag.
        return {
          tone: "warning",
          title: "No se puede confirmar este itinerario",
          message:
            "El servicio de rutas no admite confirmar estas paradas. El itinerario sigue siendo una estimación.",
        };
      }
      return outcome.error
        ? noticeFromRoutingError(outcome.error)
        : {
            tone: "error",
            title: "Servicio de rutas no disponible",
            message: "No se ha podido confirmar. Inténtalo más tarde.",
          };
    case "route-mismatch":
      return {
        tone: "warning",
        title: "La ruta real no coincide",
        message:
          "La ruta por la gasolinera no coincide con la estimación. El itinerario sigue siendo una estimación.",
      };
    case "multi-stop-route-unavailable":
    case "too-many-stops":
      return {
        tone: "warning",
        title: "No se puede confirmar este itinerario",
        message: `El servicio de rutas confirma itinerarios de hasta ${ENGINE_MAX_STOPS} paradas. Sigue siendo una estimación.`,
      };
    default:
      return {
        tone: "info",
        title: "La alternativa ya no está disponible",
        message: "Elige otra alternativa del plan.",
      };
  }
}

/** Texto del ahorro frente a la referencia, sin inventar cifras no comparables. */
/**
 * Texto del ahorro frente a la referencia. Es «estimado» si el plan o la
 * referencia usan algún tramo estimado, aunque el itinerario mostrado esté
 * confirmado: la referencia no se confirma por separado.
 */
export function describeSaving(saving: Saving): {
  value: string | null;
  tone: "positive" | "negative" | "neutral";
  label: string;
  estimated: boolean;
} {
  if (saving.kind === "unavailable") {
    return {
      value: null,
      tone: "neutral",
      estimated: false,
      label:
        saving.reason === "no-reference"
          ? "Sin referencia comparable"
          : "No comparable: llegas con distinto combustible",
    };
  }
  const euros = saving.euros;
  const estimated = saving.estimated;
  const suffix = estimated ? " estimado" : "";
  if (Math.abs(euros) < 0.005) {
    return {
      value: null,
      tone: "neutral",
      estimated,
      label: `Mismo gasto${suffix} que la referencia`,
    };
  }
  return {
    value: euros.toFixed(2),
    tone: euros > 0 ? "positive" : "negative",
    estimated,
    label: euros > 0 ? `Ahorro${suffix}` : `Gasto adicional${suffix}`,
  };
}

// --- Preferencia de repostajes pequeños ---

export interface SmallStopAdvice<T extends Station> {
  /** Posiciones de las paradas pequeñas de la alternativa mostrada. */
  positions: number[];
  /** Alternativa con menos paradas pequeñas, si existe; con su sobrecoste y tiempo. */
  suggestion: {
    alternative: AlternativeView<T>;
    extraOutlay: number;
    extraSeconds: number;
    /** Paradas pequeñas que conserva la alternativa (menos que la mostrada). */
    smallStops: number;
  } | null;
}

export function smallStopAdvice<T extends Station>(
  plan: TripPlan<T>,
  selected: AlternativeView<T>,
  threshold: number | null,
): SmallStopAdvice<T> | null {
  const positions = smallStops(selected, threshold);
  if (positions.length === 0) return null;
  const practical = practicalAlternative(plan.front, threshold);
  const better =
    practical &&
    practical.alternative.itinerary.key !== selected.itinerary.key &&
    practical.smallStops.length < positions.length
      ? (practical.alternative as AlternativeView<T>)
      : null;
  return {
    positions,
    suggestion: better
      ? {
          alternative: better,
          extraOutlay: better.itinerary.outlay - selected.itinerary.outlay,
          extraSeconds:
            better.itinerary.totalSeconds - selected.itinerary.totalSeconds,
          smallStops: practical!.smallStops.length,
        }
      : null,
  };
}

/**
 * Máximo que puede empeorar la recomendación para evitar repostajes pequeños.
 * Por encima se mantiene la equilibrada y solo se avisa.
 */
export const PRACTICAL_MAX_EXTRA_OUTLAY = 3;
export const PRACTICAL_MAX_EXTRA_SECONDS = 15 * 60;

export interface PracticalRecommendation<T extends Station> {
  alternative: AlternativeView<T>;
  /** Litros del menor repostaje que se evita. */
  avoidedPurchase: number;
  extraOutlay: number;
  extraSeconds: number;
}

/**
 * Recomendación inicial cuando la equilibrada tiene repostajes pequeños y otra
 * alternativa con menos cuesta y tarda casi lo mismo. Null si no la mejora.
 */
export function practicalRecommendation<T extends Station>(
  plan: TripPlan<T>,
  threshold: number | null,
): PracticalRecommendation<T> | null {
  const balanced = resolveSelection(plan, DEFAULT_SELECTION);
  if (!balanced) return null;
  const suggestion = smallStopAdvice(plan, balanced, threshold)?.suggestion;
  if (
    !suggestion ||
    suggestion.alternative.itinerary.validation === "infeasible" ||
    suggestion.extraOutlay > PRACTICAL_MAX_EXTRA_OUTLAY ||
    suggestion.extraSeconds > PRACTICAL_MAX_EXTRA_SECONDS
  )
    return null;
  return {
    alternative: suggestion.alternative,
    avoidedPurchase: Math.min(
      ...balanced.itinerary.stops.map((stop) => stop.purchase),
    ),
    extraOutlay: suggestion.extraOutlay,
    extraSeconds: suggestion.extraSeconds,
  };
}

// --- Coste energético completo ---

/**
 * Balance energético de una alternativa en la unidad del vehículo (L, kg o
 * kWh en batería). `fromInitial` es lo que el viaje toma de la energía que ya
 * llevabas al salir: consumo menos compras, negativo si llegas con más.
 */
export interface EnergyBalance {
  consumed: number;
  purchased: number;
  fromInitial: number;
}

/**
 * Coste de toda la energía consumida en el viaje, distinto de lo pagado en
 * las paradas. Solo se valora con precios que el cálculo ya usa:
 * - `purchases`: sales y llegas con la misma energía, así que coincide con lo pagado.
 * - `user-price`: la energía inicial se valora al precio que indicó el usuario.
 * - `average-purchase-price`: estimación; todo el consumo al precio medio de
 *   las compras de esta alternativa (`unitPrice`), incluida la energía inicial.
 * Sin compras o con alguna compra sin precio no hay con qué valorarla.
 */
export type FullEnergyCost =
  | {
      kind: "known";
      euros: number;
      basis: "purchases" | "user-price" | "average-purchase-price";
      /** Precio medio aplicado, solo con `average-purchase-price`. */
      unitPrice: number | null;
      balance: EnergyBalance;
    }
  | {
      kind: "unknown";
      reason: "no-purchases" | "unpriced-purchases";
      balance: EnergyBalance;
    };

/** Diferencias menores entre consumo y compras se tratan como nulas. */
const BALANCE_TOLERANCE = 1e-6;

/**
 * Valora un balance con lo pagado en las paradas. `purchasedEuros` es null si
 * alguna compra no tiene precio; nunca se toma como 0.
 */
export function valueEnergyBalance(
  balance: EnergyBalance,
  purchasedEuros: number | null,
): FullEnergyCost {
  if (purchasedEuros === null)
    return { kind: "unknown", reason: "unpriced-purchases", balance };
  if (Math.abs(balance.fromInitial) <= BALANCE_TOLERANCE)
    return {
      kind: "known",
      euros: purchasedEuros,
      basis: "purchases",
      unitPrice: null,
      balance,
    };
  if (balance.purchased <= BALANCE_TOLERANCE)
    return { kind: "unknown", reason: "no-purchases", balance };
  const unitPrice = purchasedEuros / balance.purchased;
  return {
    kind: "known",
    euros: balance.consumed * unitPrice,
    basis: "average-purchase-price",
    unitPrice,
    balance,
  };
}

/**
 * Coste completo de una alternativa de combustión. Si el usuario ha dado
 * precio al combustible inicial, se usa la valoración del motor
 * (`tripEnergyCost`); si no, el precio medio pagado en sus paradas.
 */
export function fullEnergyCost(
  alternative: AlternativeView<Station>,
): FullEnergyCost {
  const { itinerary, tripEnergyCost } = alternative;
  const balance: EnergyBalance = {
    consumed: itinerary.consumed,
    purchased: itinerary.purchased,
    fromInitial: itinerary.consumed - itinerary.purchased,
  };
  if (
    tripEnergyCost.kind === "known" &&
    Math.abs(balance.fromInitial) > BALANCE_TOLERANCE
  )
    return {
      kind: "known",
      euros: tripEnergyCost.euros,
      basis: "user-price",
      unitPrice: null,
      balance,
    };
  return valueEnergyBalance(balance, itinerary.outlay);
}

/** Supuesto de la valoración, en una frase que acompaña siempre a la cifra. */
export function describeFullEnergyCost(
  cost: FullEnergyCost,
  vocabulary: EnergyVocabulary,
): string {
  const { unit, storageName } = vocabulary;
  const electric = vocabulary.source === "electric";
  const consumed = formatQuantity(cost.balance.consumed, unit);
  const article = electric ? "la" : "el";
  if (cost.kind === "unknown")
    return cost.reason === "unpriced-purchases"
      ? `Alguna ${vocabulary.stopName} no tiene una tarifa con precio final: no se pueden valorar los ${consumed} consumidos.`
      : `Sin compras en el viaje no hay un precio con el que valorar los ${consumed} que consumes de ${article} ${storageName}.`;
  if (cost.basis === "purchases")
    return `Coincide con lo pagado: sales y llegas con la misma energía en ${article} ${storageName}.`;
  if (cost.basis === "user-price")
    return `Incluye la energía que ya llevabas, valorada al precio que has indicado.`;
  const price = electric
    ? `${formatPrice(cost.unitPrice!)} € por kWh cargado en la batería, con pérdidas y cargos por sesión`
    : `${formatPrice(cost.unitPrice!)} €/${unit}`;
  const initial =
    cost.balance.fromInitial > 0
      ? `Incluye ${formatQuantity(cost.balance.fromInitial, unit)} de la energía con la que sales, valorados a ese precio porque se desconoce lo que te costaron.`
      : `Es menor que lo pagado porque llegas con ${formatQuantity(-cost.balance.fromInitial, unit)} más de los que llevabas al salir.`;
  return `Estimación: los ${consumed} consumidos al precio medio de las compras de este viaje (${price}). ${initial}`;
}

// --- Navegación externa ---

/**
 * Según la documentación de «Maps URLs», los navegadores móviles admiten tres
 * puntos intermedios como máximo; el resto de plataformas, nueve.
 */
export const GOOGLE_MAPS_MOBILE_WAYPOINTS = 3;

/** Qué datos recibe cada servicio externo y qué límites tiene. */
export function describeNavigationHandoff(stopCount: number): {
  google: string;
  waze: string;
  limit: string | null;
} {
  const stops =
    stopCount === 0
      ? ""
      : stopCount === 1
        ? ", de la parada"
        : `, de las ${stopCount} paradas`;
  return {
    google: `Google Maps recibe las coordenadas de la salida${stops} y del destino.`,
    waze:
      stopCount > 0
        ? "Waze y Apple Maps solo reciben las de la primera parada: no admiten paradas intermedias."
        : "Waze y Apple Maps solo reciben las del destino.",
    limit:
      stopCount > GOOGLE_MAPS_MOBILE_WAYPOINTS
        ? `En el navegador del móvil, Google Maps admite como máximo ${GOOGLE_MAPS_MOBILE_WAYPOINTS} paradas intermedias y puede omitir el resto: compruébalas antes de salir.`
        : null,
  };
}

const fixed = (point: Coordinates) =>
  `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;

/**
 * Enlace de Google Maps (URL pública «Maps URLs», sin clave) con las paradas
 * en orden. La aplicación calcula su propia ruta: puede no coincidir con la
 * estimada. Según su documentación, en navegadores móviles admite tres
 * paradas intermedias como máximo.
 */
export function googleMapsDirectionsUrl(
  origin: Coordinates,
  stops: readonly Coordinates[],
  destination: Coordinates,
): string {
  const params = new URLSearchParams({
    api: "1",
    origin: fixed(origin),
    destination: fixed(destination),
    travelmode: "driving",
  });
  if (stops.length > 0) params.set("waypoints", stops.map(fixed).join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Waze solo navega a un punto: la primera parada o, sin paradas, el destino. */
export function wazeUrl(point: Coordinates): string {
  const params = new URLSearchParams({ ll: fixed(point), navigate: "yes" });
  return `https://waze.com/ul?${params.toString()}`;
}

// --- Mapa ---

type LonLat = [number, number];
type PointFeature<P> = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: LonLat };
  properties: P;
};

export interface TripStopProperties {
  kind: "stop";
  stationId: string;
  /** Orden cronológico, desde 1. */
  position: number;
  small: boolean;
}

export interface TripAlternativeStopProperties {
  kind: "alt-stop";
  stationId: string;
  /** Alternativa a la que pertenece la parada; pulsarla la elige. */
  alternativeKey: string;
  strategy: StrategyId;
}

export type TripFeature =
  | {
      type: "Feature";
      geometry: { type: "LineString"; coordinates: LonLat[] };
      properties: { kind: "route"; confirmed: boolean };
    }
  | PointFeature<{ kind: "origin" | "destination" }>
  | PointFeature<TripStopProperties>
  | PointFeature<TripAlternativeStopProperties>;

export interface TripFeatureCollection {
  type: "FeatureCollection";
  features: TripFeature[];
}

const lonLat = ({ latitude, longitude }: Coordinates): LonLat => [
  longitude,
  latitude,
];

/**
 * Trazado, extremos, paradas numeradas de la alternativa elegida y, más
 * discretas, las paradas de las otras estrategias. El trazado es la ruta real
 * por todas las paradas si está confirmada; si no, la ruta directa del
 * proveedor (nunca una línea inventada entre gasolineras).
 */
export function tripPlanToGeoJSON<T extends Station>(
  plan: TripPlan<T>,
  selected: AlternativeView<T> | null,
  smallPositions: readonly number[] = [],
): TripFeatureCollection {
  const confirmed = Boolean(
    selected?.geometry && selected.itinerary.stops.length,
  );
  const geometry = selected?.geometry ?? plan.route.geometry;
  const features: TripFeature[] = [
    {
      type: "Feature",
      geometry: { type: "LineString", coordinates: geometry.map(lonLat) },
      properties: { kind: "route", confirmed },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: lonLat(plan.session.origin) },
      properties: { kind: "origin" },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: lonLat(plan.session.destination),
      },
      properties: { kind: "destination" },
    },
  ];
  const shown = new Set(
    selected?.itinerary.stops.map((stop) => stop.stationId) ?? [],
  );
  const others = new Set<string>();
  for (const strategy of STRATEGY_ORDER) {
    const alternative = alternativeForStrategy(plan, strategy);
    if (!alternative || alternative.itinerary.key === selected?.itinerary.key)
      continue;
    for (const stop of alternative.itinerary.stops) {
      if (shown.has(stop.stationId) || others.has(stop.stationId)) continue;
      others.add(stop.stationId);
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: lonLat(stop.location) },
        properties: {
          kind: "alt-stop",
          stationId: stop.stationId,
          alternativeKey: alternative.itinerary.key,
          strategy,
        },
      });
    }
  }
  for (const stop of selected?.itinerary.stops ?? []) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: lonLat(stop.location) },
      properties: {
        kind: "stop",
        stationId: stop.stationId,
        position: stop.position,
        small: smallPositions.includes(stop.position),
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Textos del aviso de repostajes pequeños. Es un aviso con umbral fijo
 * (`SMALL_STOP_THRESHOLD`), desactivable en el vehículo: no cambia el
 * optimizador y la alternativa propuesta tiene **menos** paradas pequeñas,
 * no necesariamente ninguna.
 */
export function describeSmallStopAdvice<T extends Station>(
  advice: SmallStopAdvice<T>,
): { title: string; detail: string; action: string | null } {
  const { positions, suggestion } = advice;
  const title =
    positions.length === 1
      ? `La parada ${positions[0]} compra poco.`
      : `Las paradas ${positions.slice(0, -1).join(", ")} y ${positions.at(-1)} compran poco.`;
  if (!suggestion) {
    return {
      title,
      detail:
        "No hay otra alternativa con menos repostajes pequeños; puedes desactivar el aviso en el vehículo.",
      action: null,
    };
  }
  const euros =
    suggestion.extraOutlay >= 0.005
      ? `cuesta ${formatEuros(suggestion.extraOutlay)} más`
      : suggestion.extraOutlay <= -0.005
        ? `cuesta ${formatEuros(-suggestion.extraOutlay)} menos`
        : "cuesta lo mismo";
  const time =
    suggestion.extraSeconds > 60
      ? ` y tarda ${formatDuration(suggestion.extraSeconds)} más`
      : suggestion.extraSeconds < -60
        ? ` y tarda ${formatDuration(-suggestion.extraSeconds)} menos`
        : "";
  const remaining = suggestion.smallStops;
  return {
    title,
    detail: `Una alternativa ${remaining === 0 ? "sin" : "con menos"} repostajes pequeños ${euros}${time}.`,
    action:
      remaining === 0
        ? "Ver la alternativa sin repostajes pequeños"
        : "Ver la alternativa con menos repostajes pequeños",
  };
}

/** Explica por qué no se muestra la equilibrada y qué cambia respecto a ella. */
export function describePracticalRecommendation<T extends Station>(
  recommendation: PracticalRecommendation<T>,
  vocabulary: EnergyVocabulary,
): string {
  const { avoidedPurchase, extraOutlay, extraSeconds } = recommendation;
  const outlay =
    Math.abs(extraOutlay) < 0.005
      ? "Pagas lo mismo"
      : `Pagas ${formatEuros(Math.abs(extraOutlay))} ${extraOutlay > 0 ? "más" : "menos"}`;
  const time =
    Math.abs(extraSeconds) <= 60
      ? ""
      : ` y tardas ${formatDuration(Math.abs(extraSeconds))} ${extraSeconds > 0 ? "más" : "menos"}`;
  return `Así evitas parar para echar solo ${formatQuantity(avoidedPurchase, vocabulary.unit)}. ${outlay}${time}.`;
}

/**
 * Aviso de cobertura incompleta: alguna provincia no se descargó y el plan solo
 * compara las gasolineras cargadas. `failed` llega de `loadMitecoStations`
 * como «Nombre: motivo».
 */
export function describeCoverage(failed: readonly string[]): TripNotice | null {
  if (failed.length === 0) return null;
  const names = failed.map((entry) => entry.split(":")[0]!.trim());
  const listed =
    names.length <= 3
      ? ` (${names.join(", ")})`
      : ` (${names.slice(0, 3).join(", ")} y ${names.length - 3} más)`;
  return {
    tone: "warning",
    title: "Cobertura incompleta",
    message: `No se pudieron cargar ${names.length === 1 ? "1 provincia" : `${names.length} provincias`}${listed}. El itinerario solo compara las gasolineras de las provincias cargadas: puede haber opciones mejores.`,
  };
}
