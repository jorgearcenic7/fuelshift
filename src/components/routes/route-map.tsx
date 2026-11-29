import { useCallback, useEffect, useRef, useState } from "react";
import {
  Map as MapLibreMap,
  type MapLayerMouseEvent,
  Marker,
  Popup,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";

import { BASE_STYLE_URL, customizeBaseStyle } from "@/components/map/map-style";
import {
  featureBounds,
  type RefuelFeatureCollection,
} from "@/domain/refuel/map-features";
import { samePadding, type MapInsets } from "@/domain/routes/map-padding";
import type { Coordinates } from "@/domain/stations";

import {
  addTripLayers,
  setTripData,
  setTripFocus,
  TRIP_STATION_LAYER,
} from "./route-layers";

// Mapa del planificador de rutas. Es una instancia propia, no la del mapa de
// gasolineras: cada página de la exportación estática monta la suya. Dentro de
// la página no se recrea nunca; los cambios solo actualizan datos y cámara.

setWorkerUrl(
  new URL(
    "maplibre-gl/dist/maplibre-gl-worker.mjs",
    import.meta.url,
  ).toString(),
);

const SPAIN_BOUNDS: [[number, number], [number, number]] = [
  [-9.6, 35.9],
  [3.4, 43.9],
];
const EMPTY: RefuelFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};
const MAX_FIT_ZOOM = 14;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function ControlButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="route-map-control"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

export function RouteMap({
  collection,
  fitKey,
  padding,
  focusedId,
  onSelect,
  userLocation,
  controlsClassName = "",
}: {
  collection: RefuelFeatureCollection | null;
  /** Cambia con cada resultado o recorrido nuevo: entonces se encuadra. */
  fitKey: string | null;
  /** Hueco libre de paneles, en píxeles. */
  padding: MapInsets;
  focusedId: string | null;
  onSelect: (stationId: string) => void;
  userLocation: Coordinates | null;
  controlsClassName?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [providerError, setProviderError] = useState(false);
  /** `true` mientras la cámara sigue el recorrido; un gesto del usuario lo desactiva. */
  const followRef = useRef(true);
  const latest = useRef({ collection, padding, focusedId, onSelect });

  useEffect(() => {
    latest.current = { collection, padding, focusedId, onSelect };
  });

  // Solo lee referencias: es estable y puede usarse en efectos y botones.
  const fitTrip = useCallback((duration?: number) => {
    const map = mapRef.current;
    const data = latest.current.collection;
    const bounds = data ? featureBounds(data) : null;
    if (!map || !bounds) return;
    followRef.current = true;
    map.fitBounds(bounds, {
      padding: latest.current.padding,
      maxZoom: MAX_FIT_ZOOM,
      duration: prefersReducedMotion() ? 0 : (duration ?? 600),
    });
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new MapLibreMap({
      container: containerRef.current,
      bounds: SPAIN_BOUNDS,
      fitBoundsOptions: { padding: 24 },
      minZoom: 4,
      maxZoom: 18,
      maxBounds: [
        [-20.5, 25.5],
        [6, 45.5],
      ],
      attributionControl: { compact: true },
    });
    map.setStyle(BASE_STYLE_URL, { transformStyle: customizeBaseStyle });
    mapRef.current = map;
    // Solo en navegadores automatizados (pruebas E2E): permite pulsar un
    // marcador por sus coordenadas. En una visita normal no existe.
    if (navigator.webdriver) {
      (window as { __fuelshiftRouteMap?: MapLibreMap }).__fuelshiftRouteMap =
        map;
    }
    let styleLoaded = false;
    map.on("error", () => {
      if (!styleLoaded) setProviderError(true);
    });
    // Norte siempre arriba: arrastrar y pellizcar solo desplazan y amplían.
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.touchPitch.disable();
    map.keyboard.disableRotation();
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");

    // Un gesto del usuario (arrastrar, rueda, pellizco, teclado) deja de seguir
    // el recorrido hasta que pulse «Ver todo el recorrido».
    map.on("movestart", (event) => {
      if ((event as { originalEvent?: Event }).originalEvent) {
        followRef.current = false;
      }
    });

    const timeout = window.setTimeout(() => {
      if (!map.loaded()) setProviderError(true);
    }, 12_000);

    map.once("load", () => {
      styleLoaded = true;
      window.clearTimeout(timeout);
      setProviderError(false);
      addTripLayers(
        map,
        latest.current.collection ?? EMPTY,
        latest.current.focusedId,
      );
      map.on("click", TRIP_STATION_LAYER, (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties?.stationId;
        if (typeof id === "string") latest.current.onSelect(id);
      });
      map.on("mouseenter", TRIP_STATION_LAYER, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", TRIP_STATION_LAYER, () => {
        map.getCanvas().style.cursor = "";
      });
      setReady(true);
    });

    return () => {
      window.clearTimeout(timeout);
      delete (window as { __fuelshiftRouteMap?: MapLibreMap })
        .__fuelshiftRouteMap;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Datos: se sustituyen sin recrear capas.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setTripData(map, collection ?? EMPTY);
  }, [collection, ready]);

  // Encuadre de un resultado o recorrido nuevo.
  useEffect(() => {
    if (!ready || !fitKey) return;
    fitTrip();
  }, [fitKey, ready, fitTrip]);

  // Si cambia el espacio libre (la hoja sube o baja) y la cámara sigue el
  // recorrido, se vuelve a encuadrar en el hueco nuevo.
  const paddingRef = useRef(padding);
  useEffect(() => {
    if (samePadding(paddingRef.current, padding)) return;
    paddingRef.current = padding;
    if (ready && fitKey && followRef.current) fitTrip(300);
  }, [padding, ready, fitKey, fitTrip]);

  // Gasolinera enfocada: se resalta y, si queda fuera del hueco libre, se centra.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setTripFocus(map, focusedId);
    const point = latest.current.collection?.features.find(
      (feature) =>
        feature.properties.kind === "station" &&
        feature.properties.stationId === focusedId,
    );
    if (point?.geometry.type !== "Point") return;
    const [longitude, latitude] = point.geometry.coordinates;
    const screen = map.project([longitude, latitude]);
    const { width, height } = map.getContainer().getBoundingClientRect();
    // Visible si cae fuera de los paneles, sin exigir el margen de encuadre:
    // así no se mueve la cámara para una gasolinera que ya se ve.
    const inset = (value: number) => Math.max(0, value - 24);
    const top = inset(latest.current.padding.top);
    const right = inset(latest.current.padding.right);
    const bottom = inset(latest.current.padding.bottom);
    const left = inset(latest.current.padding.left);
    const visible =
      screen.x >= left &&
      screen.x <= width - right &&
      screen.y >= top &&
      screen.y <= height - bottom;
    if (!visible) {
      followRef.current = false;
      map.easeTo({
        center: [longitude, latitude],
        padding: latest.current.padding,
        duration: prefersReducedMotion() ? 0 : 400,
      });
    }
  }, [focusedId, ready]);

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

  const hasTrip = Boolean(collection && featureBounds(collection));

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#c9d6e0]">
      <div className="absolute inset-0">
        <div
          ref={containerRef}
          className="h-full w-full"
          data-map-ready={ready}
          role="region"
          aria-label={
            hasTrip
              ? "Mapa con el recorrido y las gasolineras comparadas, numeradas por ahorro neto. El detalle está en el panel del viaje."
              : "Mapa del planificador de rutas."
          }
        />
      </div>
      <div
        className={`route-map-controls absolute z-10 flex flex-col gap-2 ${controlsClassName}`}
      >
        <div className="route-map-control-group">
          <ControlButton
            label="Acercar el mapa"
            onClick={() => mapRef.current?.zoomIn()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
              <path
                d="M12 5v14M5 12h14"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </ControlButton>
          <ControlButton
            label="Alejar el mapa"
            onClick={() => mapRef.current?.zoomOut()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
              <path
                d="M5 12h14"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </ControlButton>
        </div>
        {hasTrip ? (
          <div className="route-map-control-group">
            <ControlButton
              label="Ver todo el recorrido"
              onClick={() => fitTrip()}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
                <circle cx="12" cy="12" r="2.5" />
              </svg>
            </ControlButton>
          </div>
        ) : null}
      </div>
      {providerError ? (
        <div
          className="glass absolute inset-x-3 top-24 z-10 p-4 text-sm leading-5 text-amber-950 md:right-auto md:left-[24rem] md:max-w-sm"
          role="alert"
        >
          <strong className="block font-bold">
            El mapa base no está disponible.
          </strong>
          El cálculo y el detalle del viaje siguen en el panel.
        </div>
      ) : null}
    </div>
  );
}
