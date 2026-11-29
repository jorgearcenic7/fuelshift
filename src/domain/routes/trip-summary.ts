import type { RefuelOption, RefuelRanking } from "@/domain/refuel/economics";
import type { RoadLeg } from "@/domain/refuel/road-routing";
import type { Station } from "@/domain/stations";

/**
 * Cifras del resumen del viaje con el motor de una parada. Se separa lo que
 * viene del proveedor (ruta directa, sin paradas) de lo que calcula FuelShift
 * (desvío y ahorro de cada gasolinera), para no presentar el tiempo de
 * conducción como duración total con parada.
 */
export interface TripSummary<T extends { id: string } = Station> {
  /** Ruta directa de salida a destino, según el proveedor. */
  direct: RoadLeg;
  /** Gasolinera elegida o, si no hay, la de mayor ahorro neto. */
  stop: RefuelOption<T>;
  /** Puesto de esa parada en el orden por ahorro neto (el número del mapa). */
  rank: number;
  /** `true` si la parada mostrada es la primera del orden por ahorro neto. */
  stopIsBest: boolean;
  /** Ruta directa más el desvío atribuible a esa parada (sin tiempo de repostaje). */
  withStop: RoadLeg;
  /** Gasolineras con ruta comparadas. */
  compared: number;
}

export function summarizeTrip<T extends { id: string }>(
  direct: RoadLeg,
  ranking: RefuelRanking<T>,
  selectedId: string | null,
): TripSummary<T> {
  const best = ranking.options[0];
  const index = ranking.options.findIndex(
    (option) => option.station.id === selectedId,
  );
  const stop = index >= 0 ? ranking.options[index] : best;
  return {
    direct,
    stop,
    rank: Math.max(index, 0) + 1,
    stopIsBest: stop.station.id === best.station.id,
    withStop: {
      distanceMeters:
        direct.distanceMeters + stop.cost.attributable.distanceMeters,
      durationSeconds:
        direct.durationSeconds + stop.cost.attributable.durationSeconds,
    },
    compared: ranking.options.length,
  };
}
