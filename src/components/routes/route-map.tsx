import { useCallback, useEffect, useRef, useState } from "react";
import { collapseAttribution } from "@/components/map/collapse-attribution";
import {
  Map as MapLibreMap,
  type MapLayerMouseEvent,
  Marker,
  Popup,
  ScaleControl,
  setWorkerUrl,
} from "maplibre-gl";

import {
  configureCameraGestures,
  prefersReducedMotion,
} from "@/components/map/map-camera";
import { MapControlButton, MapControls } from "@/components/map/map-controls";
import { BASE_STYLE_URL, customizeBaseStyle } from "@/components/map/map-style";
import {
  MAP_ZOOM_LIMITS,
  SPAIN_INITIAL_BOUNDS,
} from "@/domain/map/territories";
import { featureBounds } from "@/domain/refuel/map-features";
import { samePadding, type MapInsets } from "@/domain/routes/map-padding";
import type { TripFeatureCollection } from "@/domain/routes/trip-view";
import type { Coordinates } from "@/domain/stations";

import {
  addTripLayers,
  setTripData,
  setTripFocus,
  TRIP_ALT_LAYER,
  TRIP_STOP_LAYER,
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

/** Lo que se pulsa en el mapa: una parada del itinerario o la de otra alternativa. */
export type RouteMapSelection =
  | { kind: "stop"; stationId: string }
  | { kind: "alternative"; stationId: string; alternativeKey: string };

const EMPTY: TripFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};
const MAX_FIT_ZOOM = 14;
/** Espera sin cambios del hueco libre antes de encuadrar el recorrido. */
const FIT_SETTLE_MS = 150;

export function RouteMap({
  collection,
  fitKey,
  padding,
  focusedId,
  onSelect,
  userLocation,
  holdInitialView = false,
  controlsClassName = "",
}: {
  collection: TripFeatureCollection | null;
  /** Cambia con cada resultado o recorrido nuevo: entonces se encuadra. */
  fitKey: string | null;
  /** Hueco libre de paneles, en píxeles. */
  padding: MapInsets;
  focusedId: string | null;
  onSelect: (selection: RouteMapSelection) => void;
  userLocation: Coordinates | null;
  /** Hay un cálculo o un resultado: España ya no se reencuadra sola. */
  holdInitialView?: boolean;
  controlsClassName?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [providerError, setProviderError] = useState(false);
  /** `true` mientras la cámara sigue el recorrido; un gesto del usuario lo desactiva. */
  const followRef = useRef(true);
  /**
   * `true` hasta el primer gesto o recorrido: mientras tanto, España se
   * vuelve a encuadrar en el hueco que dejan el buscador y los paneles.
   */
  const initialViewRef = useRef(true);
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
    initialViewRef.current = false;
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
      // España es el encuadre inicial, no un límite: sin `maxBounds`.
      bounds: SPAIN_INITIAL_BOUNDS,
      fitBoundsOptions: { padding: 24 },
      ...MAP_ZOOM_LIMITS,
      // El estilo es de un proveedor fijo y las capas propias tienen pruebas:
      // comprobarlos contra la especificación en cada visita no aporta nada.
      validateStyle: false,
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
    configureCameraGestures(map);
    const cancelCollapse = collapseAttribution(map);
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");

    // Un gesto del usuario (arrastrar, rueda, pellizco, teclado) deja de seguir
    // el recorrido hasta que pulse «Ver todo el recorrido».
    map.on("movestart", (event) => {
      if ((event as { originalEvent?: Event }).originalEvent) {
        followRef.current = false;
        initialViewRef.current = false;
      }
    });

    const timeout = window.setTimeout(() => {
      if (!map.loaded()) setProviderError(true);
    }, 12_000);

    map.once("load", () => {
      window.clearTimeout(timeout);
      setProviderError(false);
    });

    // Las capas del viaje no esperan a las teselas (véase station-map.tsx).
    map.once("style.load", () => {
      styleLoaded = true;
      addTripLayers(
        map,
        latest.current.collection ?? EMPTY,
        latest.current.focusedId,
      );
      map.on("click", TRIP_STOP_LAYER, (event: MapLayerMouseEvent) => {
        const id = event.features?.[0]?.properties?.stationId;
        if (typeof id === "string")
          latest.current.onSelect({ kind: "stop", stationId: id });
      });
      map.on("click", TRIP_ALT_LAYER, (event: MapLayerMouseEvent) => {
        // Una parada del itinerario encima tiene prioridad.
        if (
          map.queryRenderedFeatures(event.point, { layers: [TRIP_STOP_LAYER] })
            .length > 0
        )
          return;
        const properties = event.features?.[0]?.properties;
        if (
          typeof properties?.stationId === "string" &&
          typeof properties.alternativeKey === "string"
        ) {
          latest.current.onSelect({
            kind: "alternative",
            stationId: properties.stationId,
            alternativeKey: properties.alternativeKey,
          });
        }
      });
      for (const layer of [TRIP_STOP_LAYER, TRIP_ALT_LAYER]) {
        map.on("mouseenter", layer, () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", layer, () => {
          map.getCanvas().style.cursor = "";
        });
      }
      setReady(true);
    });

    return () => {
      window.clearTimeout(timeout);
      delete (window as { __fuelshiftRouteMap?: MapLibreMap })
        .__fuelshiftRouteMap;
      cancelCollapse();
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

  // Encuadre agrupado. Al llegar un resultado se abren el panel o la hoja, se
  // recoge el buscador y cambia varias veces el hueco libre; se encuadra una
  // sola vez, cuando lleva FIT_SETTLE_MS sin cambiar (sin doble salto).
  const fitTimerRef = useRef<number | undefined>(undefined);
  /** `true` si el encuadre pendiente es de un resultado nuevo. */
  const fitIsNewRef = useRef(false);
  const scheduleFit = useCallback(
    (isNew: boolean) => {
      window.clearTimeout(fitTimerRef.current);
      fitIsNewRef.current ||= isNew;
      fitTimerRef.current = window.setTimeout(() => {
        fitTimerRef.current = undefined;
        const fresh = fitIsNewRef.current;
        fitIsNewRef.current = false;
        // Un reajuste por cambio de hueco no se impone a un gesto reciente.
        if (fresh || followRef.current) fitTrip(fresh ? undefined : 300);
      }, FIT_SETTLE_MS);
    },
    [fitTrip],
  );
  useEffect(() => () => window.clearTimeout(fitTimerRef.current), []);

  useEffect(() => {
    if (!ready || !fitKey) return;
    scheduleFit(true);
  }, [fitKey, ready, scheduleFit]);

  // Al estar listo el mapa, España se encuadra en el hueco ya medido.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || latest.current.collection) return;
    if (initialViewRef.current) {
      map.fitBounds(SPAIN_INITIAL_BOUNDS, {
        padding: latest.current.padding,
        duration: 0,
      });
    }
  }, [ready]);

  // Si cambia el espacio libre (la hoja sube o baja) y la cámara sigue el
  // recorrido, se vuelve a encuadrar en el hueco nuevo.
  const paddingRef = useRef(padding);
  useEffect(() => {
    if (samePadding(paddingRef.current, padding)) return;
    paddingRef.current = padding;
    const map = mapRef.current;
    if (!ready || !map) return;
    if (fitKey && (followRef.current || fitTimerRef.current !== undefined)) {
      scheduleFit(false);
    } else if (!fitKey && !holdInitialView && initialViewRef.current) {
      // Antes de cualquier gesto, España queda a la vista y no bajo el buscador.
      map.fitBounds(SPAIN_INITIAL_BOUNDS, { padding, duration: 0 });
    }
  }, [padding, ready, fitKey, scheduleFit, holdInitialView]);

  // Gasolinera enfocada: se resalta y, si queda fuera del hueco libre, se centra.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setTripFocus(map, focusedId);
    const point = latest.current.collection?.features.find(
      (feature) =>
        feature.properties.kind === "stop" &&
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
      // Se centra en el hueco libre con `offset`: un `padding` aquí quedaría
      // guardado en el mapa y se sumaría al de cada encuadre posterior.
      const free = latest.current.padding;
      map.easeTo({
        center: [longitude, latitude],
        offset: [(free.left - free.right) / 2, (free.top - free.bottom) / 2],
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
              ? "Mapa con el recorrido y las paradas del itinerario, numeradas por orden. Los puntos blancos son paradas de otras estrategias. El detalle está en el panel del viaje."
              : "Mapa del planificador de rutas."
          }
        />
      </div>
      <MapControls
        getMap={() => mapRef.current}
        getPadding={() => latest.current.padding}
        onNavigate={() => {
          followRef.current = false;
          initialViewRef.current = false;
        }}
        className={controlsClassName}
      >
        {hasTrip ? (
          <MapControlButton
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
              <circle cx="6" cy="18" r="2.2" />
              <circle cx="18" cy="6" r="2.2" />
              <path d="M8 16.5c3-1 1.5-5 4.5-6.5S16 9 16.6 7.7" />
            </svg>
          </MapControlButton>
        ) : null}
      </MapControls>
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
