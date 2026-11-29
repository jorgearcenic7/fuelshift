import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from "maplibre-gl";

import type { RefuelFeatureCollection } from "@/domain/refuel/map-features";

// Capas del planificador de rutas. El trazado va bajo las etiquetas del mapa
// base (los nombres de lugar siguen legibles); extremos y gasolineras, encima.
// Jerarquía: halo blanco que separa la ruta del fondo, contorno azul marino y
// relleno azul de marca, como en los navegadores habituales.

export const TRIP_SOURCE = "trip";
export const TRIP_STATION_LAYER = "trip-stations";

export const ROUTE_COLORS = {
  halo: "#ffffff",
  casing: "#0d3463",
  line: "#1f62b0",
  origin: "#1f62b0",
  destination: "#0f1d2e",
  focus: "#1f62b0",
} as const;

/** Mismos tonos que las etiquetas de rentabilidad del panel (globals.css). */
const PROFITABILITY_COLOR: ExpressionSpecification = [
  "match",
  ["get", "profitability"],
  "worthwhile",
  "#0c7a54",
  "not-worthwhile",
  "#b8322a",
  "negligible",
  "#a8740c",
  "#14406f",
];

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

/** Gasolineras numeradas siempre: las mejores por ahorro neto y la elegida. */
export const ALWAYS_NUMBERED = 5;

const prominent = (stationId: string | null): ExpressionSpecification => [
  "any",
  isFocused(stationId),
  ["<=", ["get", "rank"], ALWAYS_NUMBERED],
];

/**
 * Con el mapa alejado, el resto de gasolineras son puntos pequeños para que
 * los números no se amontonen; al acercar, todas muestran su número.
 */
function stationRadius(stationId: string | null): ExpressionSpecification {
  const radius = (minor: number): ExpressionSpecification => [
    "case",
    isFocused(stationId),
    15,
    ["<=", ["get", "rank"], ALWAYS_NUMBERED],
    12,
    minor,
  ];
  return ["interpolate", ["linear"], ["zoom"], 8, radius(5), 10, radius(11)];
}

function rankOpacity(stationId: string | null): ExpressionSpecification {
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    8.5,
    ["case", prominent(stationId), 1, 0],
    9.5,
    1,
  ];
}

export function addTripLayers(
  map: MapLibreMap,
  data: RefuelFeatureCollection,
  focusedId: string | null,
) {
  // Primera capa de texto del mapa base: la ruta se inserta justo debajo.
  const firstLabel = map
    .getStyle()
    .layers.find((layer) => layer.type === "symbol")?.id;
  map.addSource(TRIP_SOURCE, { type: "geojson", data });
  const routeFilter: ExpressionSpecification = ["==", ["get", "kind"], "route"];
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
    id: "trip-focus-ring",
    type: "circle",
    source: TRIP_SOURCE,
    filter: ["all", ["==", ["get", "kind"], "station"], isFocused(focusedId)],
    paint: {
      "circle-color": ROUTE_COLORS.focus,
      "circle-opacity": 0.2,
      "circle-radius": 24,
      "circle-stroke-color": ROUTE_COLORS.focus,
      "circle-stroke-width": 2,
      "circle-stroke-opacity": 0.55,
    },
  });
  map.addLayer({
    id: TRIP_STATION_LAYER,
    type: "circle",
    source: TRIP_SOURCE,
    filter: ["==", ["get", "kind"], "station"],
    // Las mejores, encima de las demás cuando se solapan.
    layout: { "circle-sort-key": ["-", 0, ["get", "rank"]] },
    paint: {
      "circle-color": PROFITABILITY_COLOR,
      "circle-radius": stationRadius(focusedId),
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": ["case", isFocused(focusedId), 3.5, 2],
    },
  });
  map.addLayer({
    id: "trip-station-rank",
    type: "symbol",
    source: TRIP_SOURCE,
    filter: ["==", ["get", "kind"], "station"],
    layout: {
      "text-field": ["to-string", ["get", "rank"]],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["case", isFocused(focusedId), 14, 12],
      // Cada número pertenece a su círculo: no se oculta por colisión.
      "text-allow-overlap": true,
      "text-ignore-placement": true,
      "symbol-sort-key": ["-", 0, ["get", "rank"]],
    },
    paint: {
      "text-color": "#ffffff",
      "text-opacity": rankOpacity(focusedId),
    },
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

export function setTripData(map: MapLibreMap, data: RefuelFeatureCollection) {
  (map.getSource(TRIP_SOURCE) as GeoJSONSource | undefined)?.setData(data);
}

export function setTripFocus(map: MapLibreMap, focusedId: string | null) {
  if (!map.getLayer(TRIP_STATION_LAYER)) return;
  map.setFilter("trip-focus-ring", [
    "all",
    ["==", ["get", "kind"], "station"],
    isFocused(focusedId),
  ]);
  map.setPaintProperty(
    TRIP_STATION_LAYER,
    "circle-radius",
    stationRadius(focusedId),
  );
  map.setPaintProperty(TRIP_STATION_LAYER, "circle-stroke-width", [
    "case",
    isFocused(focusedId),
    3.5,
    2,
  ]);
  map.setPaintProperty(
    "trip-station-rank",
    "text-opacity",
    rankOpacity(focusedId),
  );
  map.setLayoutProperty("trip-station-rank", "text-size", [
    "case",
    isFocused(focusedId),
    14,
    12,
  ]);
}
