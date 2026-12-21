import type {
  ElectricAlternative,
  ElectricPlan,
  ElectricValidationOutcome,
} from "@/domain/electric-trip-plan/planner";
import { ECONOMIC_TOLERANCE_EUROS } from "@/domain/electric-trip-plan/optimizer";
import { describeRoutingError } from "@/domain/refuel/outcome";
import {
  RoutingError,
  type RoutingErrorKind,
} from "@/domain/refuel/road-routing";
import type { FuelProfilePoint } from "@/domain/trip-plan/itinerary";
import { planRests, type RestEvent } from "@/domain/trip-plan/rests";
import { formatDuration, formatEuros } from "@/lib/format";
import type { Coordinates } from "@/domain/stations";
import {
  valueEnergyBalance,
  type FullEnergyCost,
  type TripFeatureCollection,
  type TripFeature,
} from "./trip-view";

export type ElectricStrategyId = "fastest" | "balanced" | "economic";

/** Última confirmación pedida: a qué alternativa y estrategia se refiere. */
export interface ElectricValidationAttempt {
  key: string;
  strategy: ElectricStrategyId;
  status: ElectricValidationOutcome["status"];
  reason?: string;
  /** El clon entre hilos pierde `RoutingError.kind`; se envía aparte. */
  errorKind?: RoutingErrorKind;
}

const NOT_EVALUATED_COPY: Record<string, string> = {
  "inputs-changed":
    "Los datos del viaje cambiaron mientras se confirmaba. La confirmación no se ha aplicado.",
  "worker-constraints":
    "El servicio de rutas no admite confirmar estas paradas. Sigue siendo una estimación.",
  "too-many-stops":
    "El servicio de rutas no admite confirmar tantas paradas. Sigue siendo una estimación.",
  "multi-stop-route-unavailable":
    "El servicio de rutas no admite confirmar tantas paradas. Sigue siendo una estimación.",
  "route-mismatch":
    "La ruta real no coincide con la estimada. Sigue siendo una estimación.",
};

/**
 * Mensaje del resultado de una confirmación para la alternativa que se
 * muestra. «Confirmada» depende solo del estado real de la seleccionada: otra
 * estrategia puede compartir el trazado confirmado con otra clave (mismas
 * estaciones, otro objetivo de carga) o seguir estimada. Los demás resultados
 * valen para su alternativa o su estrategia, porque tras un recálculo la
 * alternativa de una estrategia puede cambiar de clave.
 */
export function describeElectricValidation(
  attempt: ElectricValidationAttempt | null,
  selected: ElectricAlternative,
  strategy: ElectricStrategyId,
): string | null {
  if (!attempt) return null;
  if (attempt.status === "validated")
    return selected.validation === "validated"
      ? "Ruta real confirmada. La batería, la carga y los costes siguen siendo estimaciones."
      : null;
  if (attempt.key !== selected.key && attempt.strategy !== strategy)
    return null;
  switch (attempt.status) {
    case "invalidated":
      return "Con la ruta real no se cumple la estimación anterior. Se han recalculado las opciones.";
    case "budget-exhausted":
      return attempt.reason === "validations"
        ? "Ya has usado las confirmaciones de este cálculo. Las demás opciones siguen siendo estimaciones."
        : "Este cálculo no tiene consultas suficientes para otra confirmación. Las demás opciones siguen siendo estimaciones.";
    case "not-evaluated":
      return (
        NOT_EVALUATED_COPY[attempt.reason ?? ""] ??
        "No se ha podido confirmar esta opción. Sigue siendo una estimación."
      );
    case "error": {
      if (attempt.errorKind === "aborted") return null;
      const notice = limitNotice(attempt.errorKind);
      return notice
        ? `${notice.title}. ${notice.message}`
        : "No se ha podido confirmar la ruta. Se mantiene la estimación.";
    }
  }
}

const LIMIT_KINDS: readonly RoutingErrorKind[] = [
  "quota-exceeded",
  "rate-limited",
  "plan-budget",
  "disabled",
];

/** Solo los límites de uso y el apagado tienen un aviso propio y común. */
function limitNotice(kind: RoutingErrorKind | undefined) {
  return kind && LIMIT_KINDS.includes(kind)
    ? describeRoutingError(new RoutingError(kind, ""))
    : null;
}

/** Aviso de un cálculo fallido con el tipo de error conservado entre hilos. */
export function describeElectricFailure(
  errorKind: RoutingErrorKind | undefined,
  fallback: string,
): { title: string; message: string } {
  const notice = limitNotice(errorKind);
  return notice
    ? { title: notice.title, message: notice.message }
    : { title: "No se pudo calcular", message: fallback };
}

/**
 * Nota de la estrategia económica. Indica el margen y, si el mínimo estricto
 * es otra alternativa, su importe y lo que exige: nunca se presenta una opción
 * más cara como la más barata.
 */
export function describeEconomicChoice(plan: ElectricPlan): string | null {
  const { economic } = plan.strategies;
  const cheapest = plan.cheapest;
  if (!economic || !cheapest || economic.purchasedCostEuros === null)
    return null;
  const base = `Económica: la opción más rápida entre las que cuestan como mucho ${formatEuros(ECONOMIC_TOLERANCE_EUROS)} más que la más barata.`;
  if (cheapest.key === economic.key) return `${base} Es también la más barata.`;
  const difference = economic.purchasedCostEuros - cheapest.purchasedCostEuros!;
  const stops = cheapest.stops.length;
  if (difference === 0)
    return `${base} Ambas opciones cuestan lo mismo. La otra opción de mínimo coste tiene ${stops} ${stops === 1 ? "recarga" : "recargas"} y ${formatDuration(cheapest.durationSeconds)} de viaje.`;
  // Por debajo de medio céntimo el importe redondeado sería «0,00 € menos»:
  // se dice que la diferencia es inferior a un céntimo.
  const less =
    difference < 0.005
      ? `menos de ${formatEuros(0.01)} menos`
      : `${formatEuros(difference)} menos`;
  return `${base} La más barata cuesta ${formatEuros(cheapest.purchasedCostEuros!)} (${less}), con ${stops} ${stops === 1 ? "recarga" : "recargas"} y ${formatDuration(cheapest.durationSeconds)} de viaje.`;
}

/** Proyección de SOC a porcentaje para el mismo SVG usado por combustión. */
export function batteryProfile(
  plan: ElectricPlan,
  alternative: ElectricAlternative,
): FuelProfilePoint[] {
  const points: FuelProfilePoint[] = [];
  let distance = 0;
  const push = (
    soc: number,
    event: FuelProfilePoint["event"],
    stop: number | null,
  ) => {
    points.push({
      distanceMeters: distance,
      fuel: soc * 100,
      event,
      stop,
      rangeMeters:
        ((Math.max(0, soc - plan.session.input.vehicle.reserveStateOfCharge) *
          plan.session.input.vehicle.usableCapacityKwh) /
          plan.session.input.vehicle.consumptionKwhPer100Km) *
        100_000,
    });
  };
  push(plan.session.input.conditions.initialStateOfCharge, "origin", null);
  alternative.stops.forEach((stop, i) => {
    distance += alternative.legs[i].distanceMeters;
    push(stop.session.fromSoc, "arrival", i + 1);
    push(stop.session.toSoc, "departure", i + 1);
  });
  distance += alternative.legs.at(-1)?.distanceMeters ?? 0;
  push(alternative.finalSoc, "destination", null);
  return points;
}

/**
 * Reparto del tiempo de una alternativa eléctrica. La duración del motor es
 * conducción más recargas; los desvíos se miden frente a la ruta directa del
 * proveedor y se acotan a cero si los tramos mezclan procedencias. No hay
 * desvío por parada: los tramos del motor van de una estación a la siguiente.
 */
export interface ElectricTimeBreakdown {
  drivingSeconds: number;
  /** Carga efectiva más los minutos operativos de cada parada. */
  chargingSeconds: number;
  activeChargingSeconds: number;
  operationalSeconds: number;
  directSeconds: number;
  extraDrivingSeconds: number;
  extraDistanceMeters: number;
  /**
   * Descansos recomendados (ADR 0016). Una recarga de 20 minutos o más ya
   * cuenta como descanso; no cambian la elección de paradas.
   */
  restSeconds: number;
  rests: RestEvent[];
}

export function electricTimeBreakdown(
  plan: ElectricPlan,
  alternative: ElectricAlternative,
): ElectricTimeBreakdown {
  const sum = (values: readonly number[]) =>
    values.reduce((total, value) => total + value, 0);
  const drivingSeconds = sum(alternative.legs.map((l) => l.durationSeconds));
  const direct = plan.session.route.leg;
  const rests = planRests(
    alternative.legs,
    alternative.stops.map((s) => s.session.totalSeconds),
  );
  return {
    drivingSeconds,
    chargingSeconds: sum(alternative.stops.map((s) => s.session.totalSeconds)),
    activeChargingSeconds: sum(
      alternative.stops.map((s) => s.session.activeSeconds),
    ),
    operationalSeconds: sum(
      alternative.stops.map((s) => s.session.operationalSeconds),
    ),
    directSeconds: direct.durationSeconds,
    extraDrivingSeconds: Math.max(0, drivingSeconds - direct.durationSeconds),
    extraDistanceMeters: Math.max(
      0,
      alternative.distanceMeters - direct.distanceMeters,
    ),
    restSeconds: rests.extraSeconds,
    rests: rests.events,
  };
}

/**
 * Coste energético completo de una alternativa eléctrica, en kWh de batería.
 * El consumo sale del balance (batería inicial − final + almacenado), igual
 * al de los tramos. Se valora con el coste medio por kWh almacenado de sus
 * recargas, que ya incluye pérdidas y cargos por sesión. No es un precio
 * oficial ni acredita ahorro: solo usa las tarifas personales del cálculo.
 */
export function electricEnergyCost(
  plan: ElectricPlan,
  alternative: ElectricAlternative,
): FullEnergyCost {
  const capacity = plan.session.input.vehicle.usableCapacityKwh;
  const initial = plan.session.input.conditions.initialStateOfCharge;
  const purchased = alternative.stops.reduce(
    (total, stop) => total + stop.session.storedKwh,
    0,
  );
  const fromInitial = (initial - alternative.finalSoc) * capacity;
  return valueEnergyBalance(
    { consumed: fromInitial + purchased, purchased, fromInitial },
    alternative.purchasedCostEuros,
  );
}

/** Ubicación de cada parada, en orden, para los enlaces de navegación. */
export function electricStopLocations(
  plan: ElectricPlan,
  alternative: ElectricAlternative,
): Coordinates[] {
  return alternative.stops.map(
    (stop) => plan.session.graph.nodes[stop.nodeIndex].site.location,
  );
}

/** Distancia recorrida al llegar a cada parada. */
export function electricStopDistances(
  alternative: ElectricAlternative,
): number[] {
  let distance = 0;
  return alternative.stops.map((_, i) => {
    distance += alternative.legs[i].distanceMeters;
    return distance;
  });
}

export function electricPlanToGeoJSON(
  plan: ElectricPlan,
  selected: ElectricAlternative,
): TripFeatureCollection {
  const xy = (point: {
    latitude: number;
    longitude: number;
  }): [number, number] => [point.longitude, point.latitude];
  const features: TripFeature[] = [
    {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: (selected.geometry ?? plan.session.route.geometry).map(xy),
      },
      properties: {
        kind: "route",
        confirmed: selected.validation === "validated",
      },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: xy(plan.session.input.origin) },
      properties: { kind: "origin" },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: xy(plan.session.input.destination),
      },
      properties: { kind: "destination" },
    },
  ];
  const seen = new Set(selected.stops.map((s) => s.connector.siteId));
  for (const strategy of ["fastest", "balanced", "economic"] as const) {
    const alternative = plan.strategies[strategy];
    if (!alternative || alternative.key === selected.key) continue;
    for (const stop of alternative.stops) {
      if (seen.has(stop.connector.siteId)) continue;
      seen.add(stop.connector.siteId);
      features.push({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: xy(
            plan.session.graph.nodes[stop.nodeIndex].site.location,
          ),
        },
        properties: {
          kind: "alt-stop",
          stationId: stop.connector.siteId,
          alternativeKey: alternative.key,
          strategy:
            strategy === "fastest"
              ? "fastest"
              : strategy === "balanced"
                ? "balanced"
                : "cheapest",
        },
      });
    }
  }
  selected.stops.forEach((stop, i) =>
    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: xy(plan.session.graph.nodes[stop.nodeIndex].site.location),
      },
      properties: {
        kind: "stop",
        stationId: stop.connector.siteId,
        position: i + 1,
        small: false,
      },
    }),
  );
  return { type: "FeatureCollection", features };
}

export const ELECTRIC_COVERAGE_COPY: Record<string, string> = {
  "soc-discretization":
    "Se prueban niveles de carga de punto en punto porcentual.",
  "max-four-stops": "Se consideran hasta cuatro recargas.",
  "unverified-occupancy": "No se sabe si los cargadores estarán libres.",
  "unverified-hours": "No se ha podido comprobar el horario a tu llegada.",
  "frontier-limit":
    "La búsqueda se ha acotado para responder a tiempo; puede haber opciones no evaluadas.",
  "node-transition-limit":
    "Se han acotado las combinaciones por estación; puede haber opciones no evaluadas.",
  "transition-limit":
    "Se ha alcanzado el límite de combinaciones; puede haber opciones no evaluadas.",
  "insufficient-tariffs":
    "Faltan tarifas con precio final para comparar el coste de todas las opciones.",
  "label-limit":
    "La búsqueda se ha detenido en su límite; puede haber opciones no evaluadas.",
  "worker-minimum-separation":
    "Se descartan paradas a menos de 100 m entre sí: el servicio de rutas no puede confirmarlas.",
  "worker-geometry-restrictions":
    "Se descartan combinaciones de paradas que el servicio de rutas no puede confirmar.",
  "closed-at-arrival":
    "Se descartan estaciones cerradas a la hora prevista de llegada.",
};
