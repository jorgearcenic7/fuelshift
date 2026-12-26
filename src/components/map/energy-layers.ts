import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  Map as MapLibreMap,
} from "maplibre-gl";

import { powerClass, type ChargingSiteSummary } from "@/domain/charging";
import {
  getStationPrice,
  type FuelCode,
  type Station,
  type StationResult,
} from "@/domain/stations";

// Capas del mapa energético: gasolineras y cargadores en una única fuente
// GeoJSON con clustering nativo. Cada clúster suma cuántos puntos de cada tipo
// contiene. Los cargadores se distinguen por forma (cuadrado redondeado),
// icono (rayo) y color (violeta por potencia), no solo por color: el verde-
// amarillo-rojo queda reservado al precio de los carburantes.

const ENERGY_SOURCE = "stations";

/**
 * Último zoom agrupado. Con 13, a nivel de barrio ya se ven las instalaciones
 * sueltas y sus precios; la selección vuela un nivel por encima.
 */
export const CLUSTER_MAX_ZOOM = 13;
/**
 * Radio de agrupación en píxeles. Más amplio que los 44 anteriores: menos
 * grupos a la vista y separados lo bastante para que sus etiquetas no choquen.
 */
export const CLUSTER_RADIUS = 56;
/** Zoom a partir del cual cada gasolinera suelta muestra su precio. */
export const PRICE_LABEL_MIN_ZOOM = 13;

const CHARGING_COLORS = ["#7b5cc4", "#5a37a6", "#3b1d7d"] as const;
/** Clúster formado solo por cargadores y marca de recarga de los mixtos. */
const CHARGING_CLUSTER_COLOR = "#4a2b94";
const NAVY = "#14406f";
const BRAND = "#1f62b0";
const FONT_BOLD = ["Noto Sans Bold"];

const isFuel: ExpressionSpecification = ["==", ["get", "kind"], "fuel"];
const isCharging: ExpressionSpecification = ["==", ["get", "kind"], "charging"];
const clustered: ExpressionSpecification = ["has", "point_count"];
const unclustered: ExpressionSpecification = ["!", clustered];

const FUEL_POINT_FILTER: ExpressionSpecification = ["all", unclustered, isFuel];
const CHARGING_POINT_FILTER: ExpressionSpecification = [
  "all",
  unclustered,
  isCharging,
];
/** Grupos con alguna gasolinera: círculo con el total. */
export const FUEL_CLUSTER_FILTER: ExpressionSpecification = [
  "all",
  clustered,
  [">", ["get", "fuel"], 0],
];
/** Grupos con gasolineras y cargadores: anillo exterior y etiqueta de recarga. */
export const MIXED_CLUSTER_FILTER: ExpressionSpecification = [
  "all",
  clustered,
  [">", ["get", "fuel"], 0],
  [">", ["get", "charging"], 0],
];
/** Grupos solo de cargadores: cuadrado violeta, la misma forma que su marcador. */
export const CHARGING_CLUSTER_FILTER: ExpressionSpecification = [
  "all",
  clustered,
  ["==", ["get", "fuel"], 0],
];
/** Gasolineras sueltas con precio para el combustible elegido. */
export const PRICE_LABEL_FILTER: ExpressionSpecification = [
  "all",
  FUEL_POINT_FILTER,
  ["!=", ["get", "price"], null],
];

/** Recuentos por tipo dentro de cada clúster. */
export const CLUSTER_PROPERTIES = {
  fuel: ["+", ["case", isFuel, 1, 0]],
  charging: ["+", ["case", isCharging, 1, 0]],
} as const;

/** Capas que responden al clic y al tooltip de grupo. */
export const CLUSTER_LAYER_IDS = ["station-clusters", "charging-clusters"];
/** Capas coloreadas con la escala de precios (se actualizan juntas). */
export const PRICE_COLOR_LAYER_IDS = [
  "station-points",
  "station-point-selected",
];
const SELECTED_LAYER_IDS = [
  "selection-halo",
  "station-point-selected",
  "charging-point-selected",
] as const;

/**
 * Todas las capas de la fuente, de abajo arriba. La vista de calor y el
 * resultado de repostaje las ocultan juntas (price-heatmap-layer.ts).
 */
export const ENERGY_LAYER_IDS = [
  "station-cluster-halo",
  "station-cluster-charging-ring",
  "station-clusters",
  "station-cluster-count",
  "charging-clusters",
  "cluster-charging-label",
  "station-points-halo",
  "station-points",
  "charging-points-halo",
  "charging-points",
  ...SELECTED_LAYER_IDS,
  "charging-points-warning",
  "station-price-labels",
] as const;

export type EnergyFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point>;

// Solo lo que necesitan el estilo y los clics: los textos de los tooltips se
// buscan por identificador. Con 24 000 puntos, cada cadena de menos acorta el
// envío al Worker de MapLibre en cada cambio de filtro.
type EnergyFeature = GeoJSON.Feature<GeoJSON.Point>;

// Una entidad por gasolinera y combustible. La clave es su tabla de precios, que
// se conserva aunque el resultado se copie para añadir la distancia. Sin esto,
// cualquier filtro parecía cambiar las 11 000 y se reenviaban todas al Worker.
const fuelFeatureCache = new WeakMap<
  Station["fuels"],
  { fuel: FuelCode; feature: EnergyFeature }
>();

/** Entidades de las gasolineras para un combustible (cambian con el precio). */
export function fuelFeatures(
  stations: readonly StationResult[],
  fuel: FuelCode,
): EnergyFeature[] {
  return stations.map((station) => {
    const cached = fuelFeatureCache.get(station.fuels);
    if (cached?.fuel === fuel && cached.feature.properties!.id === station.id)
      return cached.feature;
    const feature: EnergyFeature = {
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
    };
    fuelFeatureCache.set(station.fuels, { fuel, feature });
    return feature;
  });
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
          pclass: site.groups.length ? powerClass(site.maxPowerKw) : -1,
          // Potencia máxima declarada incoherente: marca ámbar en el icono.
          warn: site.powerInconsistent ? 1 : 0,
        },
      };
      chargingFeatureCache.set(site, feature);
    }
    return feature;
  });
}

export function combineFeatures(
  fuel: readonly EnergyFeature[],
  charging: readonly EnergyFeature[],
): EnergyFeatureCollection {
  return { type: "FeatureCollection", features: [...fuel, ...charging] };
}

/**
 * Filtros de las capas de selección para un identificador (o ninguno). Solo
 * cambia el filtro con `setFilter`; la fuente no se toca.
 */
export function selectionFilters(
  selectedId: string | null,
): Record<(typeof SELECTED_LAYER_IDS)[number], FilterSpecification> {
  // Un identificador vacío no coincide con ninguna instalación.
  const isSelected: ExpressionSpecification = [
    "==",
    ["get", "id"],
    selectedId ?? "",
  ];
  return {
    "selection-halo": ["all", unclustered, isSelected],
    "station-point-selected": ["all", FUEL_POINT_FILTER, isSelected],
    "charging-point-selected": ["all", CHARGING_POINT_FILTER, isSelected],
  };
}

/** Recuento compacto en español: 1234 y 12.345 (sin la «k» inglesa). */
function countText(property: string): ExpressionSpecification {
  return ["number-format", ["get", property], { locale: "es-ES" }];
}

/** Precio con coma decimal y tres decimales, como en los surtidores. */
export const PRICE_LABEL_TEXT: ExpressionSpecification = [
  "number-format",
  ["get", "price"],
  { locale: "es-ES", "min-fraction-digits": 3, "max-fraction-digits": 3 },
];

/** Tamaño por número de puntos: tres escalones, como el radio del círculo. */
function bySize(
  small: number,
  medium: number,
  large: number,
): ExpressionSpecification {
  return ["step", ["get", "point_count"], small, 100, medium, 500, large];
}

const CLUSTER_RADIUS_EXPRESSION = bySize(17, 21, 26);
const isHover: ExpressionSpecification = [
  "boolean",
  ["feature-state", "hover"],
  false,
];

/**
 * Radio de las gasolineras sueltas: algo menor a zoom bajo (quedan pocas
 * fuera de un grupo) y mayor al acercarse, cuando lleva su precio al lado.
 */
function fuelRadius(extra: number): ExpressionSpecification {
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    6,
    ["case", isHover, 7.5 + extra, 4.5 + extra],
    11,
    ["case", isHover, 8 + extra, 5.5 + extra],
    15,
    ["case", isHover, 9 + extra, 7 + extra],
  ];
}

/** Capas de grupos: total, anillo de recarga, cuadrado de solo recarga. */
function clusterLayers(): LayerSpecification[] {
  return [
    // Halo translúcido bajo cada clúster con gasolineras para darle profundidad.
    {
      id: "station-cluster-halo",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: FUEL_CLUSTER_FILTER,
      paint: {
        "circle-color": BRAND,
        "circle-opacity": 0.07,
        "circle-radius": bySize(22, 26, 31),
      },
    },
    // Grupos mixtos: un segundo anillo violeta, separado del círculo por su
    // borde blanco. La forma (doble anillo) y la etiqueta con rayo indican
    // la recarga sin depender solo del color, y nada se superpone al número.
    {
      id: "station-cluster-charging-ring",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: MIXED_CLUSTER_FILTER,
      paint: {
        "circle-color": CHARGING_CLUSTER_COLOR,
        "circle-radius": bySize(21, 25, 30),
      },
    },
    {
      id: "station-clusters",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: FUEL_CLUSTER_FILTER,
      paint: {
        "circle-color": ["step", ["get", "point_count"], "#ffffff", 500, NAVY],
        "circle-radius": CLUSTER_RADIUS_EXPRESSION,
        "circle-stroke-color": [
          "case",
          [">", ["get", "charging"], 0],
          "#ffffff",
          "#5784a7",
        ],
        "circle-stroke-width": [
          "case",
          [">", ["get", "charging"], 0],
          2.5,
          1.5,
        ],
      },
    },
    {
      id: "station-cluster-count",
      type: "symbol",
      source: ENERGY_SOURCE,
      filter: FUEL_CLUSTER_FILTER,
      layout: {
        "text-field": countText("point_count"),
        // Fuente servida por OpenFreeMap; la predeterminada de MapLibre no existe allí.
        "text-font": FONT_BOLD,
        "text-size": bySize(12, 13, 13),
        // El total nunca desaparece; sí ocupa sitio para que las etiquetas
        // de recarga y de precio no lo tapen.
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": ["step", ["get", "point_count"], NAVY, 500, "#ffffff"],
      },
    },
    // Solo cargadores: cuadrado redondeado violeta con el total en blanco.
    {
      id: "charging-clusters",
      type: "symbol",
      source: ENERGY_SOURCE,
      filter: CHARGING_CLUSTER_FILTER,
      layout: {
        "icon-image": "charging-cluster",
        "icon-size": bySize(0.72, 0.84, 1),
        "icon-allow-overlap": true,
        "text-field": countText("point_count"),
        "text-font": FONT_BOLD,
        "text-size": bySize(12, 13, 13),
        "text-allow-overlap": true,
      },
      paint: { "text-color": "#ffffff" },
    },
    // Grupos mixtos: «⚡ 12» debajo del círculo, nunca encima del total. Si no
    // cabe sin pisar otra etiqueta se omite; el tooltip conserva el recuento.
    {
      id: "cluster-charging-label",
      type: "symbol",
      source: ENERGY_SOURCE,
      filter: MIXED_CLUSTER_FILTER,
      layout: {
        "text-field": [
          "format",
          ["image", "cluster-bolt"],
          {},
          " ",
          {},
          countText("charging"),
          {},
        ],
        "text-font": FONT_BOLD,
        "text-size": 11,
        "text-anchor": "top",
        // Justo bajo el anillo violeta (radio + 3 px de holgura, en em).
        "text-offset": [
          "step",
          ["get", "point_count"],
          ["literal", [0, 2.2]],
          100,
          ["literal", [0, 2.55]],
          500,
          ["literal", [0, 3]],
        ],
        "text-padding": 1,
      },
      paint: {
        "text-color": CHARGING_CLUSTER_COLOR,
        "text-halo-color": "#ffffff",
        "text-halo-width": 2,
      },
    },
  ];
}

/** Gasolineras sueltas: halo oscuro fino y círculo con el color del precio. */
function fuelPointLayers(
  priceColor: string | ExpressionSpecification,
): LayerSpecification[] {
  return [
    // Halo oscuro y fino: separa del mapa claro incluso el amarillo central.
    {
      id: "station-points-halo",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: FUEL_POINT_FILTER,
      paint: {
        "circle-color": "rgba(15, 29, 46, 0.32)",
        "circle-radius": fuelRadius(2.5),
      },
    },
    {
      id: "station-points",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: FUEL_POINT_FILTER,
      paint: {
        "circle-color": priceColor,
        "circle-radius": fuelRadius(0),
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": ["case", isHover, 3, 2],
      },
    },
  ];
}

/** Cargadores sueltos: icono por potencia, halo de paso del ratón. */
function chargingPointLayers(): LayerSpecification[] {
  return [
    // Paso del ratón (feature-state: sin reconstruir datos).
    {
      id: "charging-points-halo",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: CHARGING_POINT_FILTER,
      paint: {
        "circle-color": "rgba(59, 29, 125, 0.22)",
        "circle-radius": ["case", isHover, 16, 0],
      },
    },
    {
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
          -1,
          "charging-unknown",
          "charging-0",
        ],
        // Las ultrarrápidas, algo mayores; ninguna se oculta por colisión,
        // y ocupan sitio para que las etiquetas de precio no las tapen.
        "icon-size": ["match", ["get", "pclass"], 2, 1.12, 1],
        "icon-allow-overlap": true,
        // Las más potentes encima cuando se solapan.
        "symbol-sort-key": ["get", "power"],
      },
    },
  ];
}

/**
 * Instalación elegida, por encima del resto: halo azul con contorno marino y
 * el marcador ampliado. Sin transiciones, también con movimiento reducido.
 */
function selectionLayers(
  priceColor: string | ExpressionSpecification,
): LayerSpecification[] {
  const filters = selectionFilters(null);
  return [
    {
      id: "selection-halo",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: filters["selection-halo"],
      paint: {
        "circle-color": "rgba(31, 98, 176, 0.2)",
        "circle-radius": ["case", isCharging, 21, 17],
        "circle-stroke-color": NAVY,
        "circle-stroke-width": 2.5,
      },
    },
    {
      id: "station-point-selected",
      type: "circle",
      source: ENERGY_SOURCE,
      filter: filters["station-point-selected"],
      paint: {
        "circle-color": priceColor,
        "circle-radius": 9.5,
        "circle-stroke-color": NAVY,
        "circle-stroke-width": 3.5,
      },
    },
    {
      id: "charging-point-selected",
      type: "symbol",
      source: ENERGY_SOURCE,
      filter: filters["charging-point-selected"],
      layout: {
        "icon-image": [
          "match",
          ["get", "pclass"],
          2,
          "charging-2",
          1,
          "charging-1",
          -1,
          "charging-unknown",
          "charging-0",
        ],
        "icon-size": 1.3,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    },
  ];
}

/** Capas superiores: aviso de potencia y precio junto a cada gasolinera. */
function overlayLayers(): LayerSpecification[] {
  return [
    // Aviso de potencia declarada incoherente: un punto ámbar con borde blanco
    // en la esquina del icono. El color y la potencia del icono siguen siendo
    // los declarados; el texto del tooltip y de la ficha explica el aviso.
    {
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
    },
    // Precio al lado de cada gasolinera desde el zoom de barrio. Prueba cuatro
    // posiciones y, si ninguna cabe sin pisar otra etiqueta, un icono o un
    // total, se omite: nunca se solapan ni se cortan. Las más baratas se
    // colocan primero. La unidad está en la leyenda y en el tooltip.
    {
      id: "station-price-labels",
      type: "symbol",
      source: ENERGY_SOURCE,
      minzoom: PRICE_LABEL_MIN_ZOOM,
      filter: PRICE_LABEL_FILTER,
      layout: {
        "text-field": PRICE_LABEL_TEXT,
        "text-font": FONT_BOLD,
        "text-size": 11.5,
        "text-variable-anchor": ["left", "right", "top", "bottom"],
        "text-radial-offset": 0.95,
        "text-justify": "auto",
        "text-padding": 2,
        "symbol-sort-key": ["get", "price"],
      },
      paint: {
        "text-color": "#0f1d2e",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.5,
      },
    },
  ];
}

/** Especificación completa, en el orden de `ENERGY_LAYER_IDS`. */
export function energyLayers(
  priceColor: string | ExpressionSpecification,
): LayerSpecification[] {
  return [
    ...clusterLayers(),
    ...fuelPointLayers(priceColor),
    ...chargingPointLayers(),
    ...selectionLayers(priceColor),
    ...overlayLayers(),
  ];
}

const ICON_SIZE = 22;

function iconCanvas(width: number, height: number, pixelRatio: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext("2d")!;
  context.scale(pixelRatio, pixelRatio);
  return { canvas, context };
}

/** Rayo de 22 × 22 desplazado y escalado a la caja indicada. */
function drawBolt(
  context: CanvasRenderingContext2D,
  color: string,
  scale = 1,
  dx = 0,
  dy = 0,
) {
  const points: [number, number][] = [
    [12.4, 4.6],
    [6.6, 12.4],
    [10.6, 12.4],
    [9.4, 17.4],
    [15.4, 9.4],
    [11.4, 9.4],
  ];
  context.beginPath();
  points.forEach(([x, y], index) => {
    const [px, py] = [dx + x * scale, dy + y * scale];
    if (index === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  });
  context.closePath();
  context.fillStyle = color;
  context.fill();
}

/** Icono de recarga: cuadrado redondeado con borde blanco y un rayo. */
function drawChargingIcon(color: string, pixelRatio: number): ImageData {
  const { canvas, context } = iconCanvas(ICON_SIZE, ICON_SIZE, pixelRatio);
  const inset = 1.5;
  const box = ICON_SIZE - inset * 2;
  context.beginPath();
  context.roundRect(inset, inset, box, box, 6);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.stroke();
  drawBolt(context, "#ffffff");
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

const CLUSTER_ICON_SIZE = 46;

/** Grupo solo de cargadores: cuadrado redondeado para el recuento. */
function drawChargingClusterIcon(pixelRatio: number): ImageData {
  const size = CLUSTER_ICON_SIZE;
  const { canvas, context } = iconCanvas(size, size, pixelRatio);
  const inset = 1.5;
  context.beginPath();
  context.roundRect(inset, inset, size - inset * 2, size - inset * 2, 11);
  context.fillStyle = CHARGING_CLUSTER_COLOR;
  context.fill();
  context.lineWidth = 2.5;
  context.strokeStyle = "#ffffff";
  context.stroke();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Rayo pequeño de la etiqueta de los grupos mixtos, con contorno blanco. */
function drawClusterBolt(pixelRatio: number): ImageData {
  const { canvas, context } = iconCanvas(10, 12, pixelRatio);
  context.save();
  context.lineJoin = "round";
  context.lineWidth = 2.5;
  context.strokeStyle = "#ffffff";
  const scale = 0.72;
  const dx = -3;
  const dy = -2;
  drawBolt(context, CHARGING_CLUSTER_COLOR, scale, dx, dy);
  context.stroke();
  context.restore();
  drawBolt(context, CHARGING_CLUSTER_COLOR, scale, dx, dy);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function addChargingImages(map: MapLibreMap) {
  const pixelRatio = Math.max(2, Math.ceil(window.devicePixelRatio || 1));
  const add = (name: string, draw: () => ImageData) => {
    if (!map.hasImage(name)) map.addImage(name, draw(), { pixelRatio });
  };
  add("charging-unknown", () => drawChargingIcon("#64748b", pixelRatio));
  CHARGING_COLORS.forEach((color, index) => {
    add(`charging-${index}`, () => drawChargingIcon(color, pixelRatio));
  });
  add("charging-cluster", () => drawChargingClusterIcon(pixelRatio));
  add("cluster-bolt", () => drawClusterBolt(pixelRatio));
}

/** Imágenes y capas de la fuente común, en su orden de dibujo. */
export function addEnergyLayers(
  map: MapLibreMap,
  priceColor: string | ExpressionSpecification,
) {
  addChargingImages(map);
  for (const layer of energyLayers(priceColor)) map.addLayer(layer);
}
