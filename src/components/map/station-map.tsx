"use client";

import { collapseAttribution } from "@/components/map/collapse-attribution";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type GeoJSONSource,
  type ImageSource,
  Map as MapLibreMap,
  type MapLayerMouseEvent,
  Marker,
  Popup,
  prewarm,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";

import {
  chargerTooltip,
  isChargingKey,
  type ChargingSiteSummary,
} from "@/domain/charging";
import { priceUnit } from "@/domain/fuel-units";
import {
  MAP_ZOOM_LIMITS,
  SPAIN_INITIAL_BOUNDS,
} from "@/domain/map/territories";
import {
  featureBounds,
  type RefuelFeatureCollection,
} from "@/domain/refuel/map-features";
import {
  HEATMAP_REGIONS,
  type PriceHeatmap,
  type PriceScale,
} from "@/domain/price-heatmap";
import {
  type Coordinates,
  type FuelCode,
  type MapBounds,
  type StationResult,
} from "@/domain/stations";
import { formatCount, formatPrice } from "@/lib/format";

import {
  addEnergyLayers,
  chargingFeatures,
  CLUSTER_LAYER_IDS,
  CLUSTER_MAX_ZOOM,
  CLUSTER_PROPERTIES,
  CLUSTER_RADIUS,
  combineFeatures,
  fuelFeatures,
  PRICE_COLOR_LAYER_IDS,
  selectionFilters,
} from "./energy-layers";
import { configureCameraGestures, USER_INITIATED } from "./map-camera";
import { MapControls } from "./map-controls";
import { BASE_STYLE_URL, customizeBaseStyle } from "./map-style";
import {
  EMPTY_IMAGE,
  heatmapDataUrl,
  imageCoordinates,
  layerVisibility,
  pointColorExpression,
  STATION_LAYER_IDS,
  type MapView,
} from "./price-heatmap-layer";
import {
  addRefuelLayers,
  boundsKey,
  EMPTY_REFUEL,
  focusedRadius,
  focusedStroke,
  setRefuelData,
} from "./refuel-layers";

// Por encima del último nivel agrupado, para que la estación elegida se vea
// como punto propio y no dentro de un clúster.
const SELECTED_ZOOM = CLUSTER_MAX_ZOOM + 1;
/** Vuelo hacia la estación elegida: corto, para no hacer esperar. */
const FLY_DURATION_MS = 450;
// Con el zoom fijo, un mapa estrecho (móvil) solo muestra el centro de la
// península. Por debajo de este ancho se encuadra entera al cargar; por
// encima se conserva la vista inicial de siempre.
const NARROW_MAP_WIDTH = 640;
/** Margen al encuadrar un territorio: deja libres los controles flotantes. */
const TERRITORY_PADDING = { top: 72, bottom: 48, left: 48, right: 72 };
/** Zoom al ir a un lugar buscado: barrio o municipio con sus instalaciones. */
const PLACE_ZOOM = 13;
/** Zoom máximo al encuadrar un municipio o una provincia buscados. */
const PLACE_BOUNDS_MAX_ZOOM = 14;
/** Radio en píxeles para considerar que dos marcadores se solapan al pulsar. */
const OVERLAP_PX = 6;

/** Altas y bajas entre dos envíos; una entidad distinta cuenta como baja y alta. */
function energyDiff(
  sent: ReadonlyMap<string, GeoJSON.Feature>,
  next: ReadonlyMap<string, GeoJSON.Feature>,
): { remove: string[]; add: GeoJSON.Feature[] } {
  const remove: string[] = [];
  const add: GeoJSON.Feature[] = [];
  for (const [id, feature] of sent) {
    const current = next.get(id);
    if (current !== feature) remove.push(id);
  }
  for (const [id, feature] of next) {
    if (sent.get(id) !== feature) add.push(feature);
  }
  return { remove, add };
}

function describeCluster(count: number, charging: number): string {
  const fuel = count - charging;
  const parts = [
    fuel > 0
      ? `${formatCount(fuel)} ${fuel === 1 ? "gasolinera" : "gasolineras"}`
      : null,
    charging > 0
      ? `${formatCount(charging)} ${charging === 1 ? "cargador" : "cargadores"}`
      : null,
  ].filter(Boolean);
  return `${parts.join(" y ")} · pulsa para ampliar`;
}
setWorkerUrl(
  new URL(
    "maplibre-gl/dist/maplibre-gl-worker.mjs",
    import.meta.url,
  ).toString(),
);
// Los workers se descargan y arrancan mientras React hidrata, no después.
if (typeof window !== "undefined") prewarm();
const EMPTY_COLLECTION: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: "FeatureCollection",
  features: [],
};

/** Sustituye la imagen de cada región; sin datos, deja una transparente. */
function applyHeatImages(
  map: MapLibreMap,
  images: ReadonlyMap<string, string> | null,
) {
  for (const region of HEATMAP_REGIONS) {
    const source = map.getSource(`price-heat-${region.id}`) as
      | ImageSource
      | undefined;
    source?.updateImage({
      url: images?.get(region.id) ?? EMPTY_IMAGE,
      coordinates: imageCoordinates(region),
    });
  }
}

/**
 * Muestra las capas de la vista elegida y oculta las de la otra. Con un
 * resultado de repostaje a la vista, las estaciones generales se ocultan para
 * que solo se lean las comparadas.
 */
function applyLayerVisibility(
  map: MapLibreMap,
  view: MapView,
  refuelActive = false,
) {
  for (const [layer, visibility] of Object.entries(layerVisibility(view))) {
    const hidden =
      refuelActive && (STATION_LAYER_IDS as readonly string[]).includes(layer);
    map.setLayoutProperty(layer, "visibility", hidden ? "none" : visibility);
  }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Límites con superficie y coordenadas válidas; si no, se vuela al centro. */
function usableBounds(
  bounds: MapBounds | null | undefined,
): [[number, number], [number, number]] | null {
  if (!bounds) return null;
  const { west, south, east, north } = bounds;
  if (![west, south, east, north].every(Number.isFinite)) return null;
  if (east <= west || north <= south) return null;
  return [
    [west, south],
    [east, north],
  ];
}

/**
 * Ubicación de la instalación elegida: la recibida del conjunto completo o,
 * si no llega, la de las instalaciones filtradas.
 */
function selectedTarget(
  selectedId: string,
  location: Coordinates | null,
  stations: readonly StationResult[],
  chargers: readonly ChargingSiteSummary[],
): Coordinates | null {
  if (location) return location;
  return (
    (isChargingKey(selectedId)
      ? chargers.find((site) => site.key === selectedId)?.location
      : stations.find((candidate) => candidate.id === selectedId)?.location) ??
    null
  );
}

/** Muestra solo la instalación elegida en las capas de selección. */
function applySelection(map: MapLibreMap, selectedId: string | null) {
  for (const [layer, filter] of Object.entries(selectionFilters(selectedId))) {
    if (map.getLayer(layer)) map.setFilter(layer, filter);
  }
}

interface StationMapProps {
  stations: readonly StationResult[];
  /** Cargadores ya filtrados; se pintan en la misma fuente que las gasolineras. */
  chargers?: readonly ChargingSiteSummary[];
  /** Varias instalaciones bajo el puntero: se ofrece elegir entre ellas. */
  onOverlap?: (keys: string[]) => void;
  /**
   * Lugar buscado: el mapa vuela hasta él. `nonce` repite un mismo lugar. Con
   * `bounds` (municipio o provincia) encuadra su extensión en lugar del centro.
   */
  flyTo?: {
    location: Coordinates;
    nonce: number;
    bounds?: MapBounds | null;
  } | null;
  fuel: FuelCode;
  selectedId: string | null;
  /**
   * Ubicación de la instalación elegida, tomada del conjunto completo. Permite
   * volar a ella aunque un filtro la oculte (favoritos, enlaces compartidos).
   * Sin ella, se busca entre las instalaciones filtradas.
   */
  selectedLocation?: Coordinates | null;
  /** Estación resaltada desde la lista (o `null`). */
  hoveredId?: string | null;
  userLocation: Coordinates | null;
  onSelect: (stationId: string) => void;
  /** Avisa de la estación bajo el ratón en el mapa, para resaltarla en la lista. */
  onHoverChange?: (stationId: string | null) => void;
  /**
   * Zona visible tras la carga y tras cada movimiento iniciado por el usuario.
   * Los desplazamientos automáticos al seleccionar una estación no la cambian.
   */
  onBoundsChange?: (bounds: MapBounds) => void;
  view?: MapView;
  /** Superficie de precios del combustible; solo se dibuja en la vista "heat". */
  heatmap?: PriceHeatmap | null;
  /** Escala nacional P5–P95 con la que se colorea cada estación; `null` hasta calcularla. */
  colorScale?: PriceScale | null;
  /** Resultado de repostaje (ruta y gasolineras comparadas); `null` si no hay. */
  refuel?: RefuelFeatureCollection | null;
  refuelFocusId?: string | null;
  onRefuelSelect?: (stationId: string) => void;
  /**
   * Primer desenlace del mapa base: "ready" con el estilo listo para pintar o
   * "failed" si el estilo del proveedor no llega. Lo usa la pantalla de carga.
   */
  onBaseMapStatus?: (status: "ready" | "failed") => void;
  /**
   * Ancho en píxeles que tapa por la izquierda el panel flotante de escritorio
   * (ADR 0017). La cámara lo usa como margen: centrar, encuadrar y la zona
   * visible del ranking solo cuentan la parte del mapa que se ve.
   */
  leftInset?: number;
}

/**
 * Límites de la parte visible del lienzo, descontando el margen de la cámara
 * (el panel flotante). El norte siempre está arriba, así que basta con dos
 * esquinas.
 */
function visibleBounds(map: MapLibreMap) {
  const padding = map.getPadding();
  const left = padding.left ?? 0;
  const top = padding.top ?? 0;
  const right = padding.right ?? 0;
  const bottom = padding.bottom ?? 0;
  const { clientWidth, clientHeight } = map.getContainer();
  const northWest = map.unproject([left, top]);
  const southEast = map.unproject([
    Math.max(left + 1, clientWidth - right),
    Math.max(top + 1, clientHeight - bottom),
  ]);
  return {
    west: northWest.lng,
    north: northWest.lat,
    east: southEast.lng,
    south: southEast.lat,
  };
}

const NO_CHARGERS: readonly ChargingSiteSummary[] = [];

export function StationMap({
  stations,
  chargers = NO_CHARGERS,
  onOverlap,
  flyTo = null,
  fuel,
  selectedId,
  selectedLocation = null,
  hoveredId = null,
  userLocation,
  onSelect,
  onHoverChange,
  onBoundsChange,
  view = "stations",
  heatmap = null,
  colorScale = null,
  refuel = null,
  refuelFocusId = null,
  onRefuelSelect,
  onBaseMapStatus,
  leftInset = 0,
}: StationMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const dataRef =
    useRef<GeoJSON.FeatureCollection<GeoJSON.Point>>(EMPTY_COLLECTION);
  const onSelectRef = useRef(onSelect);
  const onHoverChangeRef = useRef(onHoverChange);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const onBaseMapStatusRef = useRef(onBaseMapStatus);
  const fuelRef = useRef(fuel);
  const leftInsetRef = useRef(leftInset);
  const [providerError, setProviderError] = useState(false);
  // Sin la selección: elegir una instalación no reconstruye el GeoJSON.
  // Por tipo: un filtro de recarga no reconstruye las gasolineras y viceversa.
  const fuelPoints = useMemo(
    () => fuelFeatures(stations, fuel),
    [stations, fuel],
  );
  const chargingPoints = useMemo(() => chargingFeatures(chargers), [chargers]);
  const geoJson = useMemo(
    () => combineFeatures(fuelPoints, chargingPoints),
    [fuelPoints, chargingPoints],
  );
  const onOverlapRef = useRef(onOverlap);
  const chargersRef = useRef(chargers);
  const selectedRef = useRef(selectedId);
  const selectedLocationRef = useRef(selectedLocation);

  const stationsRef = useRef(stations);
  // Una imagen PNG por región, generada solo cuando cambia la superficie.
  const heatImages = useMemo(
    () =>
      heatmap?.scale
        ? new Map(
            heatmap.rasters.map((raster) => [
              raster.region.id,
              heatmapDataUrl(raster, heatmap.scale!),
            ]),
          )
        : null,
    [heatmap],
  );
  const heatImagesRef = useRef(heatImages);
  const viewRef = useRef(view);
  const colorScaleRef = useRef(colorScale);
  const refuelRef = useRef(refuel);
  const refuelFocusRef = useRef(refuelFocusId);
  const onRefuelSelectRef = useRef(onRefuelSelect);
  const fittedKeyRef = useRef<string | null>(null);
  const refuelActive = (refuel?.features.length ?? 0) > 0;

  useEffect(() => {
    onSelectRef.current = onSelect;
    onOverlapRef.current = onOverlap;
    onHoverChangeRef.current = onHoverChange;
    onRefuelSelectRef.current = onRefuelSelect;
    fuelRef.current = fuel;
  }, [onSelect, onOverlap, onHoverChange, onRefuelSelect, fuel]);

  useEffect(() => {
    heatImagesRef.current = heatImages;
    const map = mapRef.current;
    if (map?.getLayer("station-points")) applyHeatImages(map, heatImages);
  }, [heatImages]);

  useEffect(() => {
    viewRef.current = view;
    const map = mapRef.current;
    if (map?.getLayer("station-points")) {
      applyLayerVisibility(map, view, refuelActive);
    }
  }, [view, refuelActive]);

  // Resultado de repostaje: datos, y encuadre solo cuando es una búsqueda
  // nueva (cambiar la referencia no mueve el mapa).
  useEffect(() => {
    refuelRef.current = refuel;
    const map = mapRef.current;
    if (!map?.getSource("refuel")) return;
    const data = refuel ?? EMPTY_REFUEL;
    setRefuelData(map, data);
    const key = boundsKey(data);
    const isNewSearch = key !== null && key !== fittedKeyRef.current;
    fittedKeyRef.current = key;
    if (!isNewSearch) return;
    map.fitBounds(featureBounds(data)!, {
      padding: { top: 72, bottom: 48, left: 48, right: 64 },
      maxZoom: 15,
      duration: prefersReducedMotion() ? 0 : 500,
    });
  }, [refuel]);

  useEffect(() => {
    refuelFocusRef.current = refuelFocusId;
    const map = mapRef.current;
    if (!map?.getLayer("refuel-points")) return;
    map.setPaintProperty(
      "refuel-points",
      "circle-radius",
      focusedRadius(refuelFocusId),
    );
    map.setPaintProperty(
      "refuel-points",
      "circle-stroke-width",
      focusedStroke(refuelFocusId),
    );
    const point = refuelRef.current?.features.find(
      (feature) =>
        feature.properties.kind === "station" &&
        feature.properties.stationId === refuelFocusId,
    );
    if (point?.geometry.type !== "Point") return;
    const [longitude, latitude] = point.geometry.coordinates;
    // Solo se desplaza si la gasolinera elegida no está a la vista.
    const visible = visibleBounds(map);
    if (
      longitude < visible.west ||
      longitude > visible.east ||
      latitude < visible.south ||
      latitude > visible.north
    ) {
      map.easeTo({
        center: [longitude, latitude],
        duration: prefersReducedMotion() ? 0 : 400,
      });
    }
  }, [refuelFocusId]);

  useEffect(() => {
    colorScaleRef.current = colorScale;
    const map = mapRef.current;
    if (map?.getLayer("station-points")) {
      for (const layer of PRICE_COLOR_LAYER_IDS) {
        map.setPaintProperty(
          layer,
          "circle-color",
          pointColorExpression(colorScale),
        );
      }
    }
  }, [colorScale]);

  useEffect(() => {
    onBoundsChangeRef.current = onBoundsChange;
  }, [onBoundsChange]);

  // El panel flotante cambia de ancho con la ventana: la cámara mantiene el
  // mismo centro geográfico en la parte visible y avisa de la nueva zona.
  useEffect(() => {
    leftInsetRef.current = leftInset;
    const map = mapRef.current;
    if (!map || map.getPadding().left === leftInset) return;
    map.setPadding({ top: 0, right: 0, bottom: 0, left: leftInset });
    map.fire("resize");
  }, [leftInset]);
  useEffect(() => {
    onBaseMapStatusRef.current = onBaseMapStatus;
  }, [onBaseMapStatus]);

  const stationsById = useMemo(
    () => new Map(stations.map((station) => [station.id, station])),
    [stations],
  );
  const chargersByKey = useMemo(
    () => new Map(chargers.map((site) => [site.key, site])),
    [chargers],
  );
  const stationsByIdRef = useRef(stationsById);
  const chargersByKeyRef = useRef(chargersByKey);
  useEffect(() => {
    stationsRef.current = stations;
    chargersRef.current = chargers;
    stationsByIdRef.current = stationsById;
    chargersByKeyRef.current = chargersByKey;
  }, [stations, chargers, stationsById, chargersByKey]);

  // Lo último enviado al Worker, por identificador, para mandar solo cambios.
  const sentRef = useRef<Map<string, GeoJSON.Feature> | null>(null);
  useEffect(() => {
    dataRef.current = geoJson;
    const source = mapRef.current?.getSource("stations") as
      | GeoJSONSource
      | undefined;
    if (source) {
      const next = new Map(
        geoJson.features.map((feature) => [
          String(feature.properties?.id),
          feature,
        ]),
      );
      const sent = sentRef.current;
      const diff = sent ? energyDiff(sent, next) : null;
      // Un filtro suele quitar o añadir un subconjunto: enviar la diferencia
      // evita serializar 24 000 puntos. Si cambia casi todo (otro
      // combustible), se sustituye entero. Bajas y altas cuestan distinto: lo
      // que se serializa son las altas (p. ej. los cargadores al llegar).
      if (diff && diff.add.length < next.size * 0.75) {
        void source.updateData(diff);
      } else {
        source.setData(geoJson);
      }
      sentRef.current = next;
    }
    // La selección es un filtro por identificador: sobrevive a los cambios de
    // datos y reaparece sola si un filtro devuelve la instalación.
  }, [geoJson]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialView =
      containerRef.current.clientWidth < NARROW_MAP_WIDTH
        ? { bounds: SPAIN_INITIAL_BOUNDS, fitBoundsOptions: { padding: 12 } }
        : { center: [-3.7, 40.2] as [number, number], zoom: 5.1 };
    const map = new MapLibreMap({
      container: containerRef.current,
      ...initialView,
      // España es el encuadre inicial, no un límite: sin `maxBounds`, para
      // poder seguir un viaje hacia Francia o Portugal y llegar a Canarias.
      ...MAP_ZOOM_LIMITS,
      // El estilo es de un proveedor fijo y las capas propias tienen pruebas:
      // comprobarlos contra la especificación en cada visita no aporta nada.
      validateStyle: false,
      // Con 24 000 puntos, la aparición de recuentos y etiquetas tras filtrar
      // se nota lenta con los 300 ms por defecto.
      fadeDuration: 120,
      attributionControl: {},
    });
    // El estilo se personaliza antes de pintarse (colores y nombres en español).
    map.setStyle(BASE_STYLE_URL, { transformStyle: customizeBaseStyle });
    map.setPadding({ top: 0, right: 0, bottom: 0, left: leftInsetRef.current });
    mapRef.current = map;
    // Solo en navegadores automatizados (pruebas E2E): permite comprobar la
    // cámara. En una visita normal no existe.
    if (navigator.webdriver) {
      (window as { __fuelshiftMap?: MapLibreMap }).__fuelshiftMap = map;
    }
    let styleLoaded = false;
    // Un fallo aislado de una tesela no inutiliza el mapa; solo se avisa si el
    // estilo del proveedor no llega a cargarse.
    map.on("error", () => {
      if (styleLoaded) return;
      setProviderError(true);
      onBaseMapStatusRef.current?.("failed");
    });
    configureCameraGestures(map);
    const cancelCollapse = collapseAttribution(map);
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");

    function emitBounds() {
      onBoundsChangeRef.current?.(visibleBounds(map));
    }
    map.on("moveend", (event) => {
      const userInitiated =
        event.originalEvent !== undefined ||
        (event as { userInitiated?: boolean }).userInitiated === true;
      if (userInitiated) emitBounds();
    });
    map.on("resize", emitBounds);

    const timeout = window.setTimeout(() => {
      if (map.loaded()) return;
      setProviderError(true);
      if (!styleLoaded) onBaseMapStatusRef.current?.("failed");
    }, 12_000);

    // Un único tooltip, reutilizado por grupos y estaciones.
    const tooltip = new Popup({
      closeButton: false,
      closeOnClick: false,
      className: "fs-tip",
      offset: 14,
      maxWidth: "none",
    });
    let tooltipKey: string | null = null;
    function showTooltip(
      key: string,
      coordinates: [number, number],
      text: string,
    ) {
      if (tooltip.isOpen() && tooltipKey === key) return;
      tooltipKey = key;
      tooltip.setLngLat(coordinates).setText(text);
      // addTo desmonta un popup ya abierto: hacerlo por mousemove reinicia la
      // entrada y reconstruye el DOM aunque no cambie el grupo o la estación.
      if (!tooltip.isOpen()) tooltip.addTo(map);
    }
    // Textos de los tooltips por identificador (no viajan en el GeoJSON).
    const brandOf = (id: string) =>
      stationsByIdRef.current.get(id)?.brand ?? "Sin rótulo";
    const chargerTooltipOf = (key: string) => {
      const site = chargersByKeyRef.current.get(key);
      return site ? chargerTooltip(site) : "Punto de recarga";
    };
    let mapHoverId: string | null = null;
    function setMapHover(stationId: string | null) {
      if (stationId === mapHoverId) return;
      if (mapHoverId !== null) {
        map.setFeatureState(
          { source: "stations", id: mapHoverId },
          { hover: false },
        );
      }
      mapHoverId = stationId;
      if (stationId !== null) {
        map.setFeatureState(
          { source: "stations", id: stationId },
          { hover: true },
        );
      }
      onHoverChangeRef.current?.(stationId);
    }

    // Primera vista completa: el proveedor responde.
    map.once("load", () => {
      window.clearTimeout(timeout);
      setProviderError(false);
    });

    // Con el estilo basta para pintar gasolineras y cargadores: esperar a
    // `load` (todas las teselas, fuentes y etiquetas) dejaba la pantalla de
    // carga varios segundos más en un móvil. Las teselas entran debajo.
    map.once("style.load", () => {
      styleLoaded = true;
      emitBounds();
      onBaseMapStatusRef.current?.("ready");
      // El mapa de calor queda bajo las etiquetas del mapa base para no tapar
      // los nombres de lugares. No es clicable: es una estimación visual.
      const firstLabelLayer = map
        .getStyle()
        .layers.find((layer) => layer.type === "symbol")?.id;
      for (const region of HEATMAP_REGIONS) {
        const id = `price-heat-${region.id}`;
        map.addSource(id, {
          type: "image",
          url: heatImagesRef.current?.get(region.id) ?? EMPTY_IMAGE,
          coordinates: imageCoordinates(region),
        });
        map.addLayer(
          {
            id,
            type: "raster",
            source: id,
            paint: {
              // La interpolación lineal entre píxeles produce el degradado.
              "raster-resampling": "linear",
              "raster-fade-duration": 0,
              // Más transparente al acercarse para seguir leyendo calles.
              "raster-opacity": [
                "interpolate",
                ["linear"],
                ["zoom"],
                5,
                0.5,
                9,
                0.4,
                13,
                0.27,
              ],
            },
          },
          firstLabelLayer,
        );
      }
      map.addSource("stations", {
        type: "geojson",
        data: dataRef.current,
        cluster: true,
        clusterMaxZoom: CLUSTER_MAX_ZOOM,
        clusterRadius: CLUSTER_RADIUS,
        // Recuento de gasolineras y cargadores dentro de cada clúster.
        clusterProperties: CLUSTER_PROPERTIES,
        // Identificador de MITECO o clave de RIPREE («c:…»): permite resaltar
        // una instalación desde la lista con feature-state.
        promoteId: "id",
      });
      sentRef.current = new Map(
        dataRef.current.features.map((feature) => [
          String(feature.properties?.id),
          feature,
        ]),
      );
      // Grupos, gasolineras, cargadores, selección y precios (energy-layers.ts).
      addEnergyLayers(map, pointColorExpression(colorScaleRef.current));
      applySelection(map, selectedRef.current);
      // Una selección anterior a la carga (enlace compartido, favorito) se
      // encuadra sin animación al tener el mapa listo.
      const initialTarget = selectedRef.current
        ? selectedTarget(
            selectedRef.current,
            selectedLocationRef.current,
            stationsRef.current,
            chargersRef.current,
          )
        : null;
      if (initialTarget) {
        map.jumpTo({
          center: [initialTarget.longitude, initialTarget.latitude],
          zoom: Math.max(map.getZoom(), SELECTED_ZOOM),
        });
      }

      map.on("click", CLUSTER_LAYER_IDS, async (event: MapLayerMouseEvent) => {
        const feature = map.queryRenderedFeatures(event.point, {
          layers: CLUSTER_LAYER_IDS,
        })[0];
        const clusterId = feature?.properties?.cluster_id as number | undefined;
        const coordinates =
          feature?.geometry.type === "Point"
            ? feature.geometry.coordinates
            : null;
        if (clusterId === undefined || !coordinates) return;
        const source = map.getSource("stations") as GeoJSONSource;
        const zoom = await source.getClusterExpansionZoom(clusterId);
        tooltip.remove();
        // Ampliar un clúster es una navegación del usuario.
        map.easeTo(
          {
            center: coordinates as [number, number],
            zoom,
            duration: prefersReducedMotion() ? 0 : 400,
          },
          { userInitiated: true },
        );
      });
      // Instalaciones en el mismo punto (o casi): no se elige una al azar, se
      // ofrece la lista. Así ninguna queda inaccesible bajo otra.
      function selectAt(event: MapLayerMouseEvent) {
        const { x, y } = event.point;
        const keys = [
          ...new Set(
            map
              .queryRenderedFeatures(
                [
                  [x - OVERLAP_PX, y - OVERLAP_PX],
                  [x + OVERLAP_PX, y + OVERLAP_PX],
                ],
                { layers: ["station-points", "charging-points"] },
              )
              .map((feature) => String(feature.properties?.id ?? ""))
              .filter(Boolean),
          ),
        ];
        if (keys.length > 1 && onOverlapRef.current) {
          tooltip.remove();
          onOverlapRef.current(keys);
        } else if (keys[0]) {
          onSelectRef.current(keys[0]);
        }
      }
      // Un solo manejador por clic aunque el punto esté en las dos capas.
      map.on("click", (event) => {
        if (
          map.queryRenderedFeatures(event.point, {
            layers: ["station-points", "charging-points"],
          }).length === 0
        ) {
          return;
        }
        selectAt(event as MapLayerMouseEvent);
      });

      // Tooltips: «N estaciones · pulsa para ampliar» y «Marca · precio».
      map.on("mousemove", CLUSTER_LAYER_IDS, (event: MapLayerMouseEvent) => {
        const feature = event.features?.[0];
        if (!feature || feature.geometry.type !== "Point") return;
        const count = Number(feature.properties?.point_count ?? 0);
        map.getCanvas().style.cursor = "pointer";
        showTooltip(
          `cluster:${feature.properties?.cluster_id}:${count}`,
          feature.geometry.coordinates as [number, number],
          describeCluster(count, Number(feature.properties?.charging ?? 0)),
        );
      });
      map.on("mouseleave", CLUSTER_LAYER_IDS, () => {
        map.getCanvas().style.cursor = "";
        tooltip.remove();
      });
      map.on("mousemove", "station-points", (event: MapLayerMouseEvent) => {
        const feature = event.features?.[0];
        if (!feature || feature.geometry.type !== "Point") return;
        const stationId = String(feature.properties?.id ?? "");
        const price = Number(feature.properties?.price);
        map.getCanvas().style.cursor = "pointer";
        setMapHover(stationId || null);
        showTooltip(
          `station:${stationId}:${fuelRef.current}:${price}`,
          feature.geometry.coordinates as [number, number],
          Number.isFinite(price)
            ? `${brandOf(stationId)} · ${formatPrice(price)} ${priceUnit(fuelRef.current)}`
            : brandOf(stationId),
        );
      });
      map.on("mouseleave", "station-points", () => {
        map.getCanvas().style.cursor = "";
        setMapHover(null);
        tooltip.remove();
      });
      map.on("mousemove", "charging-points", (event: MapLayerMouseEvent) => {
        const feature = event.features?.[0];
        if (!feature || feature.geometry.type !== "Point") return;
        const key = String(feature.properties?.id ?? "");
        map.getCanvas().style.cursor = "pointer";
        setMapHover(key || null);
        showTooltip(
          `charging:${key}`,
          feature.geometry.coordinates as [number, number],
          chargerTooltipOf(key),
        );
      });
      map.on("mouseleave", "charging-points", () => {
        map.getCanvas().style.cursor = "";
        setMapHover(null);
        tooltip.remove();
      });
      addRefuelLayers(
        map,
        refuelRef.current ?? EMPTY_REFUEL,
        refuelFocusRef.current,
      );
      fittedKeyRef.current = boundsKey(refuelRef.current ?? EMPTY_REFUEL);
      map.on("click", "refuel-points", (event: MapLayerMouseEvent) => {
        const stationId = event.features?.[0]?.properties?.stationId as
          | string
          | undefined;
        if (stationId) onRefuelSelectRef.current?.(stationId);
      });
      map.on("mouseenter", "refuel-points", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "refuel-points", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("movestart", () => tooltip.remove());
      applyLayerVisibility(
        map,
        viewRef.current,
        (refuelRef.current?.features.length ?? 0) > 0,
      );
    });

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    return () => {
      window.clearTimeout(timeout);
      resizeObserver.disconnect();
      tooltip.remove();
      delete (window as { __fuelshiftMap?: MapLibreMap }).__fuelshiftMap;
      cancelCollapse();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Resaltado desde la lista: el punto crece mientras la fila está bajo el ratón.
  useEffect(() => {
    const map = mapRef.current;
    if (!hoveredId || !map?.getSource("stations")) return;
    map.setFeatureState({ source: "stations", id: hoveredId }, { hover: true });
    return () => {
      if (map.getSource("stations")) {
        map.setFeatureState(
          { source: "stations", id: hoveredId },
          { hover: false },
        );
      }
    };
  }, [hoveredId]);

  useEffect(() => {
    if (!userLocation || !mapRef.current) return;
    const element = document.createElement("div");
    element.className = "me-marker";
    const marker = new Marker({ element })
      .setLngLat([userLocation.longitude, userLocation.latitude])
      .setPopup(new Popup({ offset: 14 }).setText("Tu ubicación aproximada"))
      .addTo(mapRef.current);
    return () => {
      marker.remove();
    };
  }, [userLocation]);

  // Lugar elegido en el buscador: es una navegación del usuario, así que
  // actualiza la zona visible y el ranking.
  useEffect(() => {
    const map = mapRef.current;
    if (!flyTo || !map) return;
    const bounds = usableBounds(flyTo.bounds);
    if (bounds) {
      map.fitBounds(
        bounds,
        {
          padding: TERRITORY_PADDING,
          maxZoom: PLACE_BOUNDS_MAX_ZOOM,
          duration: prefersReducedMotion() ? 0 : FLY_DURATION_MS * 2,
        },
        USER_INITIATED,
      );
      return;
    }
    map.flyTo(
      {
        center: [flyTo.location.longitude, flyTo.location.latitude],
        zoom: PLACE_ZOOM,
        duration: prefersReducedMotion() ? 0 : FLY_DURATION_MS * 2,
      },
      USER_INITIATED,
    );
  }, [flyTo]);

  // La ubicación llega con la selección; se lee por referencia para que un
  // objeto nuevo en cada render no repita el vuelo.
  useEffect(() => {
    selectedLocationRef.current = selectedLocation;
  }, [selectedLocation]);

  // Selección: filtro de las capas superiores (sin reconstruir el GeoJSON) y
  // vuelo hacia ella solo cuando cambia, no cada vez que se filtran los
  // resultados.
  useEffect(() => {
    const map = mapRef.current;
    selectedRef.current = selectedId;
    if (!map?.getSource("stations")) return;
    applySelection(map, selectedId);
    if (!selectedId) return;
    const location = selectedTarget(
      selectedId,
      selectedLocationRef.current,
      stationsRef.current,
      chargersRef.current,
    );
    if (!location) return;
    const target = {
      center: [location.longitude, location.latitude] as [number, number],
      zoom: Math.max(map.getZoom(), SELECTED_ZOOM),
    };
    if (prefersReducedMotion()) map.jumpTo(target);
    else map.flyTo({ ...target, duration: FLY_DURATION_MS });
  }, [selectedId]);

  return (
    <div className="relative h-full overflow-hidden bg-[#c9d6e0]">
      {/* MapLibre fuerza position: relative sobre su contenedor, así que el
          posicionamiento absoluto va en un envoltorio propio. */}
      <div className="absolute inset-0">
        <div
          ref={containerRef}
          className="h-full w-full"
          role="region"
          aria-label={
            refuelActive
              ? "Mapa con la ruta y las gasolineras comparadas. El detalle del ahorro está en el panel."
              : view === "heat"
                ? "Mapa de calor de precios. La leyenda explica la escala; los precios de cada estación están en la lista accesible."
                : "Mapa interactivo de gasolineras. Los resultados también están disponibles como lista accesible."
          }
        />
      </div>
      <MapControls
        getMap={() => mapRef.current}
        getPadding={() => TERRITORY_PADDING}
        className="station-controls-position"
      />
      {providerError ? (
        <div
          className="glass absolute inset-x-3 top-16 z-10 p-4 text-sm leading-5 text-amber-950 md:right-auto md:left-4 md:max-w-sm"
          role="alert"
        >
          <strong className="block font-bold">
            El mapa base no está disponible.
          </strong>
          Puedes seguir consultando las estaciones y sus precios en la lista.
        </div>
      ) : null}
    </div>
  );
}
