import {
  RoutingError,
  type RoadLeg,
  type RoadRoute,
} from "@/domain/refuel/road-routing";
import { testStation } from "@/domain/refuel/test-stations";
import type { Coordinates, Station } from "@/domain/stations";
import type { ItineraryRoute, TripRoutingProvider } from "./orchestration";

/**
 * Carretera simulada para pruebas, nunca usada en la web: un meridiano que
 * sale de (38, −3,7) hacia el norte. Una estación a `along` km del origen y
 * `offset` km al este se alcanza saliendo de la carretera y volviendo por el
 * mismo acceso. Carretera a 100 km/h y accesos a 60 km/h.
 */
export const KM_PER_DEGREE = 111.195;
const START = { latitude: 38, longitude: -3.7 };

export const pointAt = (alongKm: number, offsetKm = 0): Coordinates => {
  const latitude = START.latitude + alongKm / KM_PER_DEGREE;
  return {
    latitude,
    longitude:
      START.longitude +
      offsetKm / (KM_PER_DEGREE * Math.cos((latitude * Math.PI) / 180)),
  };
};

const position = ({ latitude, longitude }: Coordinates) => ({
  along: (latitude - START.latitude) * KM_PER_DEGREE,
  offset:
    (longitude - START.longitude) *
    KM_PER_DEGREE *
    Math.cos((latitude * Math.PI) / 180),
});

const leg = (roadKm: number, accessKm: number): RoadLeg => ({
  distanceMeters: (roadKm + accessKm) * 1000,
  durationSeconds: roadKm * 36 + accessKm * 60,
});

export function roadStation(
  id: string,
  alongKm: number,
  price: number | null,
  offsetKm = 0.5,
): Station {
  const { latitude, longitude } = pointAt(alongKm, offsetKm);
  return testStation(
    id,
    latitude,
    longitude,
    price === null ? {} : { diesel_a: price.toFixed(3) },
  );
}

export interface FakeRoadOptions {
  /** Km añadidos al tramo real entre dos estaciones (la estimación no los ve). */
  extraBetweenKm?: number;
  /** Ids sin ruta por carretera. */
  isolated?: string[];
  /** Puntos cuyo acceso real desde el origen es mucho más corto que el trazado. */
  shortcut?: Coordinates[];
  withRouteThrough?: boolean;
  fail?: Partial<Record<"route" | "legs" | "routeThrough", Error>>;
  /** Respuestas que ignoran la cancelación y llegan tarde. */
  ignoreAbort?: boolean;
  /** false: la ruta con una parada solo devuelve el total (Worker anterior). */
  routeLegs?: boolean;
  /** Km que cada validación sucesiva añade a todos sus tramos (rutas distintas). */
  driftKmPerValidation?: number;
}

export function fakeRoad(lengthKm: number, options: FakeRoadOptions = {}) {
  const calls = {
    route: 0,
    legs: 0,
    routeThrough: 0,
    locations: [] as number[],
  };
  const geometry = Array.from(
    { length: Math.round(lengthKm / 10) + 1 },
    (_, k) => pointAt(Math.min(lengthKm, k * 10)),
  );
  const destination = pointAt(lengthKm);
  const same = (a: Coordinates, b: Coordinates) =>
    Math.abs(a.latitude - b.latitude) < 1e-4 &&
    Math.abs(a.longitude - b.longitude) < 1e-4;
  const isShortcut = (point: Coordinates) =>
    (options.shortcut ?? []).some((p) => same(p, point));

  const between = (a: Coordinates, b: Coordinates): RoadLeg => {
    const pa = position(a);
    const pb = position(b);
    const isEnd = (p: Coordinates) => same(p, START) || same(p, destination);
    const extra = !isEnd(a) && !isEnd(b) ? (options.extraBetweenKm ?? 0) : 0;
    if (isShortcut(b) && same(a, START))
      return leg(pb.along * 0.5, Math.abs(pb.offset));
    return leg(
      Math.abs(pb.along - pa.along) + extra,
      Math.abs(pa.offset) + Math.abs(pb.offset),
    );
  };

  const settle = async <T>(
    signal: AbortSignal | undefined,
    value: () => T,
  ): Promise<T> => {
    await Promise.resolve();
    if (signal?.aborted && !options.ignoreAbort) {
      throw new RoutingError("aborted", "Búsqueda cancelada.", "geoapify");
    }
    return value();
  };

  const sum = (legs: RoadLeg[]): RoadLeg => ({
    distanceMeters: legs.reduce(
      (total, item) => total + item.distanceMeters,
      0,
    ),
    durationSeconds: legs.reduce(
      (total, item) => total + item.durationSeconds,
      0,
    ),
  });

  const provider: TripRoutingProvider = {
    id: "geoapify",
    maxLocations: 15,
    ...(options.withRouteThrough === false ? {} : { maxVias: 4 }),
    async route(waypoints, signal) {
      calls.route += 1;
      if (options.fail?.route) throw options.fail.route;
      return settle(signal, (): RoadRoute => {
        const legs = waypoints
          .slice(1)
          .map((point, i) => between(waypoints[i], point));
        return {
          provider: "geoapify",
          computedAt: "2026-11-29T10:00:00Z",
          leg: sum(legs),
          ...(options.routeLegs === false ? {} : { legs }),
          geometry: waypoints.length === 2 ? geometry : [...waypoints],
        };
      });
    },
    async legs({ start, end, locations }, signal) {
      calls.legs += 1;
      calls.locations.push(locations.length);
      if (options.fail?.legs) throw options.fail.legs;
      return settle(signal, () => {
        const isolated = (point: Coordinates) =>
          (options.isolated ?? []).some((id) => same(point, pointFor(id)));
        return {
          toStation: {
            provider: "geoapify" as const,
            computedAt: "2026-11-29T10:00:00Z",
            cells: [
              locations.map((p) => (isolated(p) ? null : between(start, p))),
            ],
          },
          fromStation: {
            provider: "geoapify" as const,
            computedAt: "2026-11-29T10:00:00Z",
            cells: locations.map((p) => [isolated(p) ? null : between(p, end)]),
          },
        };
      });
    },
  };
  if (options.withRouteThrough !== false) {
    provider.routeThrough = async (waypoints, signal) => {
      calls.routeThrough += 1;
      if (options.fail?.routeThrough) throw options.fail.routeThrough;
      return settle(signal, (): ItineraryRoute => {
        const drift =
          (options.driftKmPerValidation ?? 0) * (calls.routeThrough - 1) * 1000;
        const legs = waypoints.slice(1).map((point, i) => {
          const base = between(waypoints[i], point);
          return { ...base, distanceMeters: base.distanceMeters + drift };
        });
        return {
          provider: "geoapify",
          computedAt: "2026-11-29T10:00:00Z",
          leg: sum(legs),
          legs,
          geometry: [...waypoints],
        };
      });
    };
  }
  const registry = new Map<string, Coordinates>();
  const pointFor = (id: string) =>
    registry.get(id) ?? { latitude: 0, longitude: 0 };
  return {
    provider,
    calls,
    origin: START,
    destination,
    register(stations: Station[]) {
      for (const station of stations)
        registry.set(station.id, station.location);
      return stations;
    },
  };
}
