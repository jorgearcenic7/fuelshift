import type { RoadLegs, RoadRoute } from "@/domain/refuel/road-routing";
import type { Coordinates } from "@/domain/stations";
import type {
  ItineraryRoute,
  TripRoutingProvider,
} from "@/domain/trip-plan/orchestration";

export interface RoutingCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

const key = (points: readonly Coordinates[]) =>
  points.map((point) => `${point.latitude},${point.longitude}`).join(";");

/**
 * Memoria en el navegador para no repetir peticiones idénticas (volver a pulsar
 * «buscar» o cambiar litros o consumo, que no alteran las rutas). Solo vive en
 * la sesión: no se escribe en `localStorage` ni se envía a ningún sitio. Guarda
 * únicamente respuestas correctas, de modo que una cancelación o un fallo no
 * se reutilizan. Ahorra cuota, pero no es una garantía de coste: esa la da el
 * presupuesto persistente del Worker.
 */
export function withRoutingCache(
  provider: TripRoutingProvider,
  options: RoutingCacheOptions = {},
): TripRoutingProvider {
  const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  const maxEntries = options.maxEntries ?? 30;
  const now = options.now ?? Date.now;
  const entries = new Map<
    string,
    { storedAt: number; value: RoadLegs | RoadRoute | ItineraryRoute }
  >();

  async function cached<T extends RoadLegs | RoadRoute | ItineraryRoute>(
    entryKey: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const hit = entries.get(entryKey);
    if (hit && now() - hit.storedAt <= ttlMs) return hit.value as T;
    entries.delete(entryKey);

    const value = await load();
    entries.set(entryKey, { storedAt: now(), value });
    // Map conserva el orden de inserción: la primera clave es la más antigua.
    if (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value!);
    }
    return value;
  }

  const { routeThrough } = provider;
  return {
    id: provider.id,
    maxLocations: provider.maxLocations,
    // Un itinerario validado se reutiliza en la sesión: volver a abrir la
    // misma alternativa no repite la ruta ni gasta otra operación.
    ...(routeThrough
      ? {
          maxVias: provider.maxVias,
          routeThrough: (waypoints: readonly Coordinates[], signal?: AbortSignal) =>
            cached(`t|${key(waypoints)}`, () =>
              routeThrough.call(provider, waypoints, signal),
            ),
        }
      : {}),
    legs: (request, signal) =>
      cached(
        `l|${key([request.start, request.end])}|${key(request.locations)}`,
        () => provider.legs(request, signal),
      ),
    route: (waypoints, signal) =>
      cached(`r|${key(waypoints)}`, () => provider.route(waypoints, signal)),
  };
}
