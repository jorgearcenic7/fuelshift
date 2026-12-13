import {
  coarsenCoordinates,
  isValidCoordinates,
} from "@/domain/refuel/road-routing";
import type { Coordinates } from "@/domain/stations";

/**
 * Lugar de salida o llegada del planificador. La dirección procede del
 * autocompletado de Geoapify; el municipio, de los datos oficiales cargados
 * (sin consultas); la ubicación actual, del navegador y solo tras pulsar el
 * botón correspondiente.
 */
export type TripPlace =
  | { kind: "address"; label: string; location: Coordinates }
  | { kind: "place"; label: string; location: Coordinates }
  | { kind: "current-location"; location: Coordinates };

/** Longitud máxima de la etiqueta de una dirección: la misma que recorta el cliente del Worker. */
export const PLACE_LABEL_MAX_LENGTH = 200;

export function placeLabel(place: TripPlace): string {
  return place.kind === "current-location" ? "Mi ubicación" : place.label;
}

/**
 * Nombre corto para espacios estrechos: la primera parte de la dirección
 * («Madrid» de «Madrid, Comunidad de Madrid, España»).
 */
export function shortPlaceLabel(place: TripPlace): string {
  const label = placeLabel(place);
  return label.split(",")[0].trim() || label;
}

/**
 * Dos lugares en el mismo punto no forman un viaje: el Worker lo rechazaría.
 * Se comparan con la precisión que se envía al proveedor (unos 11 m).
 */
export function samePlace(left: TripPlace, right: TripPlace): boolean {
  const a = coarsenCoordinates(left.location);
  const b = coarsenCoordinates(right.location);
  return a.latitude === b.latitude && a.longitude === b.longitude;
}

export function isTripPlace(value: unknown): value is TripPlace {
  if (typeof value !== "object" || value === null) return false;
  const place = value as Record<string, unknown>;
  const location = place.location as Record<string, unknown> | undefined;
  if (
    typeof location !== "object" ||
    location === null ||
    typeof location.latitude !== "number" ||
    typeof location.longitude !== "number" ||
    !isValidCoordinates(location as unknown as Coordinates)
  ) {
    return false;
  }
  if (place.kind === "current-location") return true;
  return (
    (place.kind === "address" || place.kind === "place") &&
    typeof place.label === "string" &&
    place.label.trim().length > 0 &&
    place.label.length <= PLACE_LABEL_MAX_LENGTH
  );
}
