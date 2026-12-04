import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";

import { powerClass, type ChargingSiteSummary } from "@/domain/charging";
import {
  getStationPrice,
  type FuelCode,
  type StationResult,
} from "@/domain/stations";

// Capas del mapa energético: gasolineras y cargadores en una única fuente
// GeoJSON con clustering nativo. Cada clúster suma cuántos puntos de cada tipo
// contiene. Los cargadores se distinguen por forma (cuadrado redondeado),
// icono (rayo) y color (violeta por potencia), no solo por color: el verde-
// amarillo-rojo queda reservado al precio de los carburantes.

export const ENERGY_SOURCE = "stations";

export const CHARGING_COLORS = ["#7b5cc4", "#5a37a6", "#3b1d7d"] as const;
/** Clúster formado solo por cargadores. */
export const CHARGING_CLUSTER_COLOR = "#4a2b94";

export const CHARGING_LAYER_IDS = [
  "charging-points-halo",
  "charging-points",
  "charging-points-warning",
] as const;
export const CLUSTER_BADGE_LAYER_IDS = [
  "cluster-charging-badge",
  "cluster-charging-badge-count",
] as const;

const isFuel: ExpressionSpecification = ["==", ["get", "kind"], "fuel"];
const isCharging: ExpressionSpecification = ["==", ["get", "kind"], "charging"];
const unclustered: ExpressionSpecification = ["!", ["has", "point_count"]];

export const FUEL_POINT_FILTER: ExpressionSpecification = [
  "all",
  unclustered,
  isFuel,
];
export const CHARGING_POINT_FILTER: ExpressionSpecification = [
  "all",
  unclustered,
  isCharging,
];

/** Recuentos por tipo dentro de cada clúster. */
export const CLUSTER_PROPERTIES = {
  fuel: ["+", ["case", isFuel, 1, 0]],
  charging: ["+", ["case", isCharging, 1, 0]],
} as const;

export type EnergyFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point>;

// Solo lo que necesitan el estilo y los clics: los textos de los tooltips se
// buscan por identificador. Con 24 000 puntos, cada cadena de menos acorta el
// envío al Worker de MapLibre en cada cambio de filtro.
type EnergyFeature = GeoJSON.Feature<GeoJSON.Point>;

/** Entidades de las gasolineras para un combustible (cambian con el precio). */
export function fuelFeatures(
  stations: readonly StationResult[],
  fuel: FuelCode,
): EnergyFeature[] {
  return stations.map((station) => ({
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [station.location.longitude, station.location.latitude],
    },
    properties: {
      id: station.id,
      kind: "fuel",
      price: getStationPrice(station, fuel),
    },
  }));
}

// Una entidad por emplazamiento, creada una sola vez: filtrar cargadores solo
// cambia qué entidades se envían, no vuelve a construirlas.
const chargingFeatureCache = new WeakMap<ChargingSiteSummary, EnergyFeature>();

export function chargingFeatures(
  chargers: readonly ChargingSiteSummary[],
): EnergyFeature[] {
  return chargers.map((site) => {
    let feature = chargingFeatureCache.get(site);
    if (!feature) {
      feature = {
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [site.location.longitude, site.location.latitude],
        },
        properties: {
          id: site.key,
          kind: "charging",
          power: site.maxPowerKw,
          pclass: powerClass(site.maxPowerKw),
          // Potencia máxima declarada incoherente: marca ámbar en el icono.
          warn: site.powerInconsistent ? 1 : 0,
        },
      };
      chargingFeatureCache.set(site, feature);
    }
    return feature;
  });
}

/**
 * GeoJSON común. No incluye la selección (va en feature-state): elegir una
 * instalación no reconstruye ni reenvía los 24 000 puntos.
 */
export function toEnergyGeoJson(
  stations: readonly StationResult[],
  fuel: FuelCode,
  chargers: readonly ChargingSiteSummary[],
): EnergyFeatureCollection {
  return combineFeatures(
    fuelFeatures(stations, fuel),
    chargingFeatures(chargers),
  );
}

export function combineFeatures(
  fuel: readonly EnergyFeature[],
  charging: readonly EnergyFeature[],
): EnergyFeatureCollection {
  return { type: "FeatureCollection", features: [...fuel, ...charging] };
}

const ICON_SIZE = 22;

/** Icono de recarga: cuadrado redondeado con borde blanco y un rayo. */
function drawChargingIcon(color: string, pixelRatio: number): ImageData {
  const size = Math.round(ICON_SIZE * pixelRatio);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.scale(pixelRatio, pixelRatio);
  const inset = 1.5;
  const box = ICON_SIZE - inset * 2;
  context.beginPath();
  context.roundRect(inset, inset, box, box, 6);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.stroke();
  // Rayo centrado.
  context.beginPath();
  context.moveTo(12.4, 4.6);
  context.lineTo(6.6, 12.4);
  context.lineTo(10.6, 12.4);
  context.lineTo(9.4, 17.4);
  context.lineTo(15.4, 9.4);
  context.lineTo(11.4, 9.4);
  context.closePath();
  context.fillStyle = "#ffffff";
  context.fill();
  return context.getImageData(0, 0, size, size);
}

export function addChargingImages(map: MapLibreMap) {
  const pixelRatio = Math.max(2, Math.ceil(window.devicePixelRatio || 1));
  CHARGING_COLORS.forEach((color, index) => {
    const name = `charging-${index}`;
    if (!map.hasImage(name)) {
      map.addImage(name, drawChargingIcon(color, pixelRatio), { pixelRatio });
    }
  });
}

/** Capas de cargadores e indicador de recarga en los clústeres mixtos. */
export function addChargingLayers(map: MapLibreMap) {
  addChargingImages(map);
  // Indicador en los clústeres con gasolineras y cargadores: un círculo
  // violeta arriba a la derecha con el número de cargadores.
  const mixed: ExpressionSpecification = [
    "all",
    ["has", "point_count"],
    [">", ["get", "charging"], 0],
    [">", ["get", "fuel"], 0],
  ];
  map.addLayer({
    id: "cluster-charging-badge",
    type: "circle",
    source: ENERGY_SOURCE,
    filter: mixed,
    paint: {
      "circle-color": CHARGING_CLUSTER_COLOR,
      "circle-radius": 9,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
      "circle-translate": [15, -15],
    },
  });
  map.addLayer({
    id: "cluster-charging-badge-count",
    type: "symbol",
    source: ENERGY_SOURCE,
    filter: mixed,
    layout: {
      "text-field": [
        "case",
        [">=", ["get", "charging"], 1000],
        [
          "concat",
          ["to-string", ["round", ["/", ["get", "charging"], 1000]]],
          "k",
        ],
        ["to-string", ["get", "charging"]],
      ],
      "text-font": ["Noto Sans Bold"],
      "text-size": 10,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: {
      "text-color": "#ffffff",
      "text-translate": [15, -15],
    },
  });
  // Halo de selección y paso del ratón (feature-state: sin reconstruir datos).
  map.addLayer({
    id: "charging-points-halo",
    type: "circle",
    source: ENERGY_SOURCE,
    filter: CHARGING_POINT_FILTER,
    paint: {
      "circle-color": "rgba(59, 29, 125, 0.22)",
      "circle-radius": [
        "case",
        ["boolean", ["feature-state", "selected"], false],
        19,
        ["boolean", ["feature-state", "hover"], false],
        16,
        0,
      ],
      "circle-stroke-color": "#14406f",
      "circle-stroke-width": [
        "case",
        ["boolean", ["feature-state", "selected"], false],
        2.5,
        0,
      ],
    },
  });
  map.addLayer({
    id: "charging-points",
    type: "symbol",
    source: ENERGY_SOURCE,
    filter: CHARGING_POINT_FILTER,
    layout: {
      "icon-image": [
        "match",
        ["get", "pclass"],
        2,
        "charging-2",
        1,
        "charging-1",
        "charging-0",
      ],
      // Las ultrarrápidas, algo mayores; ninguna se oculta por colisión.
      "icon-size": ["match", ["get", "pclass"], 2, 1.12, 1],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      // Las más potentes encima cuando se solapan.
      "symbol-sort-key": ["get", "power"],
    },
  });
  // Aviso de potencia declarada incoherente: un punto ámbar con borde blanco
  // en la esquina del icono. El color y la potencia del icono siguen siendo
  // los declarados; el texto del tooltip y de la ficha explica el aviso.
  map.addLayer({
    id: "charging-points-warning",
    type: "circle",
    source: ENERGY_SOURCE,
    filter: ["all", CHARGING_POINT_FILTER, ["==", ["get", "warn"], 1]],
    paint: {
      "circle-color": "#e3a21a",
      "circle-radius": 4.5,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
      "circle-translate": [10, -10],
    },
  });
}
