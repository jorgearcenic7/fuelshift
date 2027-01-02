import type { RoadLeg, RoadRoute } from "@/domain/refuel/road-routing";
import type { Coordinates } from "@/domain/stations";
import {
  cumulativeLengthsKm,
  locateOnPolyline,
  routeTimeProfile,
} from "./corridor";
import type { CorridorLegs } from "./orchestration";

/**
 * Modo de reserva (ADR 0027): acceso a cada gasolinera calculado en local
 * cuando se agotan los créditos de la matriz. La ruta sigue siendo la del
 * proveedor; solo se aproxima el rodeo, por lo alto, para no quedarse corto
 * de combustible. Son supuestos de FuelShift, no datos oficiales.
 */

/** Carretera frente a línea recta en accesos cortos. */
const ACCESS_ROAD_FACTOR = 1.8;
/** Salida, rotondas y entrada aunque la gasolinera esté junto a la vía. */
const ACCESS_FIXED_METERS = 500;
const ACCESS_METERS_PER_SECOND = 35 / 3.6;

export function approximateCorridorLegs(
  route: RoadRoute,
  points: readonly Coordinates[],
): CorridorLegs {
  const { distanceMeters: length, durationSeconds: duration } = route.leg;
  const cumulative = cumulativeLengthsKm(route.geometry);
  const lengthKm = cumulative[cumulative.length - 1] ?? 0;
  const secondsAt = routeTimeProfile(route, cumulative);
  const legs = points.map((point): [RoadLeg, RoadLeg] | null => {
    const location = locateOnPolyline(point, route.geometry, cumulative);
    if (!location || !(lengthKm > 0)) return null;
    const fraction = location.alongKm / lengthKm;
    const access =
      ACCESS_FIXED_METERS + location.offsetKm * 1000 * ACCESS_ROAD_FACTOR;
    const accessSeconds = access / ACCESS_METERS_PER_SECOND;
    const seconds = secondsAt(fraction);
    return [
      {
        distanceMeters: fraction * length + access,
        durationSeconds: seconds + accessSeconds,
      },
      {
        distanceMeters: (1 - fraction) * length + access,
        durationSeconds: duration - seconds + accessSeconds,
      },
    ];
  });
  return {
    toSite: legs.map((pair) => pair?.[0] ?? null),
    fromSite: legs.map((pair) => pair?.[1] ?? null),
  };
}
