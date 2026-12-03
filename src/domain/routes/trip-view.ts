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
import { formatDuration, formatEuros } from "@/lib/format";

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

// --- Navegación externa ---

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
