import {
  cachedOpeningHours,
  openStateAt,
  stationTimeZone,
  type OpenState,
} from "@/domain/opening-hours";
import type { Station } from "@/domain/stations";
import type { Itinerary } from "./itinerary";
import { REST_POLICY } from "./rests";

/**
 * Horario a la llegada (ADR 0026). Cuenta la hora a la que se llega a cada
 * gasolinera, no la de ahora. Solo se descarta lo que consta como cerrado: un
 * horario que no se reconoce se admite y la ficha lo avisa.
 */

/** Colchón fijo por desvíos y repostajes anteriores, y por llegar sin prisa. */
const MARGIN_SECONDS = 20 * 60;
/** Lo que añaden los descansos recomendados: 20 minutos cada 2 horas. */
const REST_SHARE = REST_POLICY.restSeconds / REST_POLICY.maxDrivingSeconds;

type Scheduled = Pick<Station, "opening_hours" | "provinceId">;

function stateAt(station: Scheduled, time: number): OpenState {
  return openStateAt(
    cachedOpeningHours(station.opening_hours),
    new Date(time),
    stationTimeZone(station.provinceId),
  );
}

/**
 * Cerrada al pasar por ella, tras `drivingSeconds` de conducción desde
 * `departAt`, o a punto de cerrar: también se mira el final del colchón.
 */
export function closedOnArrival(
  station: Scheduled,
  departAt: number,
  drivingSeconds: number,
): boolean {
  const early = departAt + drivingSeconds * 1000;
  const late = early + (MARGIN_SECONDS + drivingSeconds * REST_SHARE) * 1000;
  return (
    stateAt(station, early) === "closed" || stateAt(station, late) === "closed"
  );
}

/** `closing`: abierta al llegar sin descansar, cerrada si se hacen los descansos. */
export type ArrivalState = OpenState | "closing";

export interface StopArrival {
  /** Sin contar los descansos recomendados. */
  time: number;
  timeZone: string;
  state: ArrivalState;
}

/** Hora de llegada y horario de cada parada, en orden. */
export function stopArrivals(
  itinerary: Pick<Itinerary, "stops" | "legs" | "rests">,
  departAt: number,
): StopArrival[] {
  let seconds = 0;
  return itinerary.stops.map((stop, index) => {
    seconds += itinerary.legs[index]!.durationSeconds;
    const time = departAt + seconds * 1000;
    seconds += stop.refuelSeconds;
    const rested = itinerary.rests.reduce((total, rest) => {
      if (rest.kind === "stop")
        return rest.stop <= index ? total + rest.extraSeconds : total;
      return rest.leg <= index ? total + REST_POLICY.restSeconds : total;
    }, 0);
    const state = stateAt(stop.station, time);
    return {
      time,
      timeZone: stationTimeZone(stop.station.provinceId),
      state:
        state === "open" &&
        stateAt(stop.station, time + rested * 1000) === "closed"
          ? "closing"
          : state,
    };
  });
}
