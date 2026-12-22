// Enlaces para llevar una instalación a una aplicación de navegación. Son URL
// públicas documentadas por cada servicio, sin clave ni SDK: la web no envía
// nada hasta que la persona pulsa el enlace, y entonces el servicio recibe las
// coordenadas del destino (y la salida solo en Google Maps y OpenStreetMap, si
// la persona ha compartido su ubicación).

import type { Coordinates } from "./stations";

const fixed = (point: Coordinates) =>
  `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;

/** Google Maps «Maps URLs»: indicaciones en coche hasta el destino. */
export function googleMapsDestinationUrl(
  destination: Coordinates,
  origin: Coordinates | null = null,
): string {
  const params = new URLSearchParams({
    api: "1",
    destination: fixed(destination),
    travelmode: "driving",
  });
  if (origin) params.set("origin", fixed(origin));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Waze: navega directamente al punto. */
export function wazeDestinationUrl(destination: Coordinates): string {
  const params = new URLSearchParams({
    ll: fixed(destination),
    navigate: "yes",
  });
  return `https://waze.com/ul?${params.toString()}`;
}

/** Apple Maps: indicaciones en coche (`dirflg=d`) hasta el destino. */
export function appleMapsDestinationUrl(destination: Coordinates): string {
  const params = new URLSearchParams({
    daddr: fixed(destination),
    dirflg: "d",
  });
  return `https://maps.apple.com/?${params.toString()}`;
}

/** OpenStreetMap con su enrutador público (OSRM), como alternativa abierta. */
export function openStreetMapDirectionsUrl(
  destination: Coordinates,
  origin: Coordinates | null = null,
): string {
  const route = `${origin ? fixed(origin) : ""};${fixed(destination)}`;
  return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${encodeURIComponent(route)}`;
}
