import type { RoadLeg } from "@/domain/refuel/road-routing";

/**
 * Descansos recomendados (ADR 0016). La DGT recomienda interrumpir la
 * conducción cada 2 horas o cada 200 km, con pausas de al menos 20-30 minutos
 * (https://www.dgt.es/muevete-con-seguridad/evita-conductas-de-riesgo/Conducir-con-sueno-o-cansancio).
 * Para turismos es una recomendación, no una obligación: el tiempo con
 * descansos se muestra aparte y no cambia la elección de paradas.
 *
 * Regla de FuelShift para que los descansos coincidan con las paradas:
 * - una parada que ya dura 20 minutos o más (una recarga eléctrica, por
 *   ejemplo) cuenta como descanso;
 * - en una parada más corta se descansa si desde el último descanso se ha
 *   conducido al menos 1 hora o 100 km: solo se añade lo que falta hasta los
 *   20 minutos;
 * - si aun así se alcanzan 2 horas o 200 km sin parar, se propone un descanso
 *   en ruta en ese punto, suponiendo velocidad uniforme dentro del tramo.
 */
export const REST_POLICY = {
  maxDrivingSeconds: 2 * 3600,
  maxDrivingMeters: 200_000,
  restSeconds: 20 * 60,
  stopRestAfterSeconds: 3600,
  stopRestAfterMeters: 100_000,
} as const;

export type RestPolicy = typeof REST_POLICY;

export type RestEvent =
  /** Se aprovecha la parada `stop` (desde 1); `extraSeconds` alarga la parada. */
  | { kind: "stop"; stop: number; extraSeconds: number }
  /** Descanso en ruta durante el tramo `leg` (desde 0), tras esa conducción. */
  | {
      kind: "road";
      leg: number;
      drivenSeconds: number;
      drivenMeters: number;
    };

export interface RestPlan {
  events: RestEvent[];
  /** Tiempo que los descansos añaden al viaje. */
  extraSeconds: number;
}

/** Holgura para no proponer un descanso por un redondeo al final de un tramo. */
const EPSILON = 1e-9;

/**
 * `stopSeconds[i]` es la duración de la parada entre `legs[i]` y `legs[i + 1]`;
 * debe haber exactamente una parada menos que tramos.
 */
export function planRests(
  legs: readonly RoadLeg[],
  stopSeconds: readonly number[],
  policy: RestPolicy = REST_POLICY,
): RestPlan {
  if (legs.length === 0 || stopSeconds.length !== legs.length - 1) {
    throw new RangeError("Debe haber una parada entre cada par de tramos.");
  }
  const events: RestEvent[] = [];
  let extraSeconds = 0;
  let sinceSeconds = 0;
  let sinceMeters = 0;
  let drivenSeconds = 0;
  let drivenMeters = 0;

  legs.forEach((leg, index) => {
    let seconds = leg.durationSeconds;
    let meters = leg.distanceMeters;
    for (;;) {
      const bySeconds =
        seconds > 0
          ? (policy.maxDrivingSeconds - sinceSeconds) / seconds
          : Infinity;
      const byMeters =
        meters > 0
          ? (policy.maxDrivingMeters - sinceMeters) / meters
          : Infinity;
      const fraction = Math.min(bySeconds, byMeters);
      if (fraction >= 1 - EPSILON) break;
      const part = Math.max(0, fraction);
      drivenSeconds += seconds * part;
      drivenMeters += meters * part;
      seconds -= seconds * part;
      meters -= meters * part;
      events.push({ kind: "road", leg: index, drivenSeconds, drivenMeters });
      extraSeconds += policy.restSeconds;
      sinceSeconds = 0;
      sinceMeters = 0;
    }
    sinceSeconds += seconds;
    sinceMeters += meters;
    drivenSeconds += seconds;
    drivenMeters += meters;

    if (index === legs.length - 1) return;
    const stop = stopSeconds[index];
    if (stop >= policy.restSeconds) {
      sinceSeconds = 0;
      sinceMeters = 0;
    } else if (
      sinceSeconds >= policy.stopRestAfterSeconds - EPSILON ||
      sinceMeters >= policy.stopRestAfterMeters - EPSILON
    ) {
      const extra = policy.restSeconds - Math.max(0, stop);
      events.push({ kind: "stop", stop: index + 1, extraSeconds: extra });
      extraSeconds += extra;
      sinceSeconds = 0;
      sinceMeters = 0;
    }
  });

  return { events, extraSeconds };
}
