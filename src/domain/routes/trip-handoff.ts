import { isTripPlace, type TripPlace } from "./places";
import { parseVehicle, serializeVehicle, type RouteVehicle } from "./vehicle";

/**
 * Contexto que el panel «Durante un viaje» del mapa entrega al planificador de
 * rutas. Viaja por `sessionStorage` y no por la URL: así salida y destino no
 * quedan en el historial, en marcadores ni en la cabecera Referer. Se lee una
 * sola vez y caduca pronto.
 *
 * Solo se trasladan direcciones elegidas en el autocompletado. La ubicación
 * actual no se copia: el planificador vuelve a pedirla si hace falta.
 */
export const TRIP_HANDOFF_KEY = "fuelshift:rutas:contexto";
export const TRIP_HANDOFF_MAX_AGE_MS = 10 * 60_000;

export interface TripHandoff {
  vehicle: RouteVehicle;
  origin: Extract<TripPlace, { kind: "address" }> | null;
  destination: Extract<TripPlace, { kind: "address" }> | null;
}

export function serializeHandoff(handoff: TripHandoff, now: number): string {
  return JSON.stringify({
    version: 1,
    createdAt: now,
    vehicle: JSON.parse(serializeVehicle(handoff.vehicle)),
    origin: handoff.origin,
    destination: handoff.destination,
  });
}

function addressOrNull(
  value: unknown,
): Extract<TripPlace, { kind: "address" }> | null | undefined {
  if (value === null) return null;
  if (!isTripPlace(value) || value.kind !== "address") return undefined;
  return {
    kind: "address",
    label: value.label,
    location: {
      latitude: value.location.latitude,
      longitude: value.location.longitude,
    },
  };
}

/** `null` si falta, es ilegible, caducó o trae algún campo no válido. */
export function parseHandoff(
  raw: string | null,
  now: number,
): TripHandoff | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.createdAt !== "number" ||
    now - record.createdAt < 0 ||
    now - record.createdAt > TRIP_HANDOFF_MAX_AGE_MS
  ) {
    return null;
  }
  const vehicle = parseVehicle(JSON.stringify(record.vehicle ?? null));
  const origin = addressOrNull(record.origin);
  const destination = addressOrNull(record.destination);
  if (!vehicle || origin === undefined || destination === undefined) {
    return null;
  }
  return { vehicle, origin, destination };
}
