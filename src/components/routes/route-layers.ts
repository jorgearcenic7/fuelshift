import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from "maplibre-gl";

import type { TripFeatureCollection } from "@/domain/routes/trip-view";

// Capas del planificador de rutas. El trazado va bajo las etiquetas del mapa
// base (los nombres de lugar siguen legibles); extremos y paradas, encima.
// Jerarquía: halo blanco que separa la ruta del fondo, contorno azul marino y
// relleno azul de marca. Las paradas del itinerario elegido van numeradas por
// orden cronológico; las de las otras estrategias, como puntos discretos que
// se pueden pulsar para elegir esa alternativa.

export const TRIP_SOURCE = "trip";
export const TRIP_STOP_LAYER = "trip-stops";
export const TRIP_ALT_LAYER = "trip-alt-stops";

export const ROUTE_COLORS = {
  halo: "#ffffff",
  casing: "#0d3463",
  line: "#1f62b0",
  origin: "#1f62b0",
  destination: "#0f1d2e",
  stop: "#1f62b0",
  small: "#a8740c",
  alternative: "#55687d",
} as const;

const byZoom = (low: number, high: number): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  5,
  low,
  13,
  high,
];

const isFocused = (stationId: string | null): ExpressionSpecification => [
  "==",
  ["get", "stationId"],
  stationId ?? "",
];

const ofKind = (kind: string): ExpressionSpecification => [
  "==",
  ["get", "kind"],
  kind,
];

export function addTripLayers(
  map: MapLibreMap,
  data: TripFeatureCollection,
  focusedId: string | null,
) {
  // Primera capa de texto del mapa base: la ruta se inserta justo debajo.
  const firstLabel = map
    .getStyle()
    .layers.find((layer) => layer.type === "symbol")?.id;
  map.addSource(TRIP_SOURCE, { type: "geojson", data });
  const routeFilter = ofKind("route");
  map.addLayer(
    {
      id: "trip-route-halo",
      type: "line",
      source: TRIP_SOURCE,
      filter: routeFilter,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ROUTE_COLORS.halo, "line-width": byZoom(9, 16) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: "trip-route-casing",
      type: "line",
      source: TRIP_SOURCE,
      filter: routeFilter,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ROUTE_COLORS.casing, "line-width": byZoom(6, 11) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: "trip-route-line",
      type: "line",
      source: TRIP_SOURCE,
      filter: routeFilter,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ROUTE_COLORS.line, "line-width": byZoom(3.5, 7) },
    },
    firstLabel,
  );
  map.addLayer({
    id: TRIP_ALT_LAYER,
    type: "circle",
    source: TRIP_SOURCE,
    filter: ofKind("alt-stop"),
    paint: {
      "circle-color": "#ffffff",
      "circle-radius": byZoom(5, 8),
      "circle-stroke-color": ROUTE_COLORS.alternative,
      "circle-stroke-width": 2.5,
    },
  });
  map.addLayer({
    id: "trip-focus-ring",
    type: "circle",
    source: TRIP_SOURCE,
    filter: ["all", ofKind("stop"), isFocused(focusedId)],
    paint: {
      "circle-color": ROUTE_COLORS.stop,
      "circle-opacity": 0.2,
      "circle-radius": 24,
      "circle-stroke-color": ROUTE_COLORS.stop,
      "circle-stroke-width": 2,
      "circle-stroke-opacity": 0.55,
    },
  });
  map.addLayer({
    id: TRIP_STOP_LAYER,
    type: "circle",
    source: TRIP_SOURCE,
    filter: ofKind("stop"),
    paint: {
      "circle-color": [
        "case",
        ["==", ["get", "small"], true],
        ROUTE_COLORS.small,
        ROUTE_COLORS.stop,
      ],
      "circle-radius": ["case", isFocused(focusedId), 15, 13],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": ["case", isFocused(focusedId), 3.5, 2.5],
    },
  });
  map.addLayer({
    id: "trip-stop-number",
    type: "symbol",
    source: TRIP_SOURCE,
    filter: ofKind("stop"),
    layout: {
      "text-field": ["to-string", ["get", "position"]],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["case", isFocused(focusedId), 14, 13],
      // Cada número pertenece a su círculo: no se oculta por colisión.
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: "trip-endpoints",
    type: "circle",
    source: TRIP_SOURCE,
    filter: ["in", ["get", "kind"], ["literal", ["origin", "destination"]]],
    paint: {
      "circle-color": [
        "match",
        ["get", "kind"],
        "origin",
        "#ffffff",
        ROUTE_COLORS.destination,
      ],
      "circle-radius": ["match", ["get", "kind"], "origin", 7, 9],
      "circle-stroke-color": [
        "match",
        ["get", "kind"],
        "origin",
        ROUTE_COLORS.origin,
        "#ffffff",
      ],
      "circle-stroke-width": ["match", ["get", "kind"], "origin", 4, 3.5],
    },
  });
}

export function setTripData(map: MapLibreMap, data: TripFeatureCollection) {
  (map.getSource(TRIP_SOURCE) as GeoJSONSource | undefined)?.setData(data);
}

export function setTripFocus(map: MapLibreMap, focusedId: string | null) {
  if (!map.getLayer(TRIP_STOP_LAYER)) return;
  map.setFilter("trip-focus-ring", [
    "all",
    ofKind("stop"),
    isFocused(focusedId),
  ]);
  map.setPaintProperty(TRIP_STOP_LAYER, "circle-radius", [
    "case",
    isFocused(focusedId),
    15,
    13,
  ]);
  map.setPaintProperty(TRIP_STOP_LAYER, "circle-stroke-width", [
    "case",
    isFocused(focusedId),
    3.5,
    2.5,
  ]);
  map.setLayoutProperty("trip-stop-number", "text-size", [
    "case",
    isFocused(focusedId),
    14,
    13,
  ]);
}
