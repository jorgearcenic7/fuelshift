"use client";

// Planificador de rutas: mapa a pantalla completa, buscador flotante y panel
// del viaje (flotante y plegable en escritorio; hoja de tres posiciones en
// móvil). En esta versión reutiliza el motor de una parada de «Durante un
// viaje»; el optimizador de varias paradas llegará después.

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { AlertIcon } from "@/components/map/icons";
import {
  loadMitecoManifest,
  loadMitecoStations,
  type MitecoManifest,
} from "@/data/miteco";
import { refuelResultToGeoJSON } from "@/domain/refuel/map-features";
import {
  describeRefuelOutcome,
  rerankWithReference,
  SERVICE_DISABLED_NOTICE,
  type RefuelNotice,
} from "@/domain/refuel/outcome";
import { coarsenCoordinates } from "@/domain/refuel/road-routing";
import {
  computeMapPadding,
  samePadding,
  type MapInsets,
} from "@/domain/routes/map-padding";
import { samePlace, type TripPlace } from "@/domain/routes/places";
import {
  cycleSnap,
  snapForKey,
  SNAP_LABELS,
  translateFor,
  type SheetSnap,
  type SnapHeights,
} from "@/domain/routes/sheet-snap";
import { parseHandoff, TRIP_HANDOFF_KEY } from "@/domain/routes/trip-handoff";
import { summarizeTrip } from "@/domain/routes/trip-summary";
import type { Coordinates, Station } from "@/domain/stations";
import { formatCount, formatSignedEuros } from "@/lib/format";

import {
  useAddressSearch,
  useRefuelSearch,
  useSelectedRefuelRoute,
} from "@/components/refuel/use-refuel-search";
import { RouteMap } from "./route-map";
import { RouteSearchCard } from "./route-search-card";
import {
  TripDetails,
  TripHeadline,
  TripLoadingList,
  TripNotice,
} from "./trip-panel";
import { useRouteVehicle } from "./use-route-vehicle";
import { useSnapSheet } from "./use-snap-sheet";
import { VehicleDialog } from "./vehicle-dialog";

const MOBILE_QUERY = "(max-width: 47.999rem)";
const ZERO_INSETS: MapInsets = { top: 0, right: 0, bottom: 0, left: 0 };

function subscribeMedia(callback: () => void) {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

/** Móvil según el ancho; el HTML estático se genera como escritorio. */
function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribeMedia,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}

/** Lee y borra el contexto que deja el panel del mapa; solo una vez. */
function takeHandoff() {
  try {
    const raw = window.sessionStorage.getItem(TRIP_HANDOFF_KEY);
    window.sessionStorage.removeItem(TRIP_HANDOFF_KEY);
    return parseHandoff(raw, Date.now());
  } catch {
    return null;
  }
}

export function RoutePlannerApp() {
  // --- Datos oficiales ---
  const [manifest, setManifest] = useState<MitecoManifest | null>(null);
  const [stations, setStations] = useState<Station[]>([]);
  const [loadedProvinces, setLoadedProvinces] = useState(0);
  const [dataLoading, setDataLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const nextManifest = await loadMitecoManifest(controller.signal);
        if (controller.signal.aborted) return;
        setManifest(nextManifest);
        await loadMitecoStations({
          manifest: nextManifest,
          signal: controller.signal,
          onProvince: (province, completed) => {
            setStations((current) => [...current, ...province.stations]);
            setLoadedProvinces(completed);
          },
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "No se pudieron cargar los precios oficiales.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setDataLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  // --- Viaje y vehículo ---
  const [vehicle, saveVehicle, applyVehicleForVisit] = useRouteVehicle();
  const [vehicleDialog, setVehicleDialog] = useState({ open: false, key: 0 });
  const [origin, setOrigin] = useState<TripPlace | null>(null);
  const [destination, setDestination] = useState<TripPlace | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<Coordinates | null>(null);

  // Contexto traído desde «Durante un viaje» del mapa.
  useEffect(() => {
    const handoff = takeHandoff();
    if (!handoff) return;
    // Sincronización única con sessionStorage al montar.
    // Corre después de la lectura del vehículo guardado (useRouteVehicle se
    // declara antes) y lo sustituye solo durante esta visita.
    /* eslint-disable react-hooks/set-state-in-effect */
    applyVehicleForVisit(handoff.vehicle);
    if (handoff.origin) setOrigin(handoff.origin);
    if (handoff.destination) setDestination(handoff.destination);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [applyVehicleForVisit]);

  const pricesRetrievedAt = manifest?.retrieved_at ?? null;
  const { enabled, provider, state, run, reset } = useRefuelSearch(
    stations,
    pricesRetrievedAt,
  );
  const searchAddress = useAddressSearch();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);

  // Un cálculo pertenece a una salida y un destino concretos. Si cambian, se
  // cancela el que esté en curso (no llega a pedir las matrices, ni a gastar
  // sus créditos) o se retira el resultado, para no mostrar un viaje distinto
  // del que indica el buscador.
  useEffect(() => {
    if (state.phase === "idle") return;
    const { request } = state;
    const matches = (point: Coordinates | null, place: TripPlace | null) =>
      point !== null &&
      place !== null &&
      point.latitude === place.location.latitude &&
      point.longitude === place.location.longitude;
    if (
      !matches(request.origin, origin) ||
      !matches(request.destination, destination)
    ) {
      reset();
    }
  }, [origin, destination, state, reset]);

  const dataReady = !dataLoading && !loadError && stations.length > 0;
  const loading = state.phase === "loading";
  const done = state.phase === "done" ? state : null;
  const missing = !origin
    ? "Elige la salida o usa tu ubicación."
    : !destination
      ? "Elige el destino."
      : samePlace(origin, destination)
        ? "La salida y el destino coinciden."
        : null;
  const canSubmit = enabled && dataReady && missing === null && !loading;

  // Cantidad y consumo se recalculan sin nuevas consultas; un combustible
  // distinto del de la búsqueda exige volver a calcular.
  const fuelChanged =
    done !== null && done.request.assumptions.fuel !== vehicle.fuel;
  const okResult =
    done && done.result.status === "ok" && !fuelChanged ? done.result : null;
  const ranking = useMemo(
    () =>
      okResult && done
        ? rerankWithReference(
            okResult.ranking,
            { ...done.request.assumptions, ...vehicle },
            referenceId,
          )
        : null,
    [okResult, done, vehicle, referenceId],
  );
  const summary = useMemo(
    () =>
      ranking && okResult?.route
        ? summarizeTrip(okResult.route.leg, ranking, focusedId)
        : null,
    [ranking, okResult, focusedId],
  );
  const focusedOption =
    ranking?.options.find((option) => option.station.id === focusedId) ?? null;
  const selectedRoute = useSelectedRefuelRoute(provider, done, focusedOption);

  const hasDetails = loading || Boolean(ranking && okResult && summary);
  const notice: RefuelNotice | null = !enabled
    ? SERVICE_DISABLED_NOTICE
    : done && !fuelChanged
      ? describeRefuelOutcome(
          done.result,
          done.request.assumptions.fuel,
          "detour",
        )
      : null;

  const collection = useMemo(
    () =>
      ranking && okResult && done
        ? refuelResultToGeoJSON({
            ranking,
            route: selectedRoute.route ?? okResult.route,
            origin: done.request.origin,
            destination: done.request.destination,
          })
        : null,
    [ranking, okResult, done, selectedRoute.route],
  );
  // El encuadre cambia con un resultado o un recorrido nuevos, no al cambiar
  // la referencia ni al enfocar otra gasolinera.
  const fitKey = useMemo(() => {
    if (!okResult || !done) return null;
    const geometry = selectedRoute.route ?? okResult.route;
    return geometry
      ? [
          selectedRoute.route ? "parada" : "directa",
          geometry.computedAt,
          geometry.leg.distanceMeters,
          geometry.geometry.length,
        ].join("|")
      : null;
  }, [okResult, done, selectedRoute.route]);

  // --- Diseño: escritorio o móvil ---
  const isMobile = useIsMobile();
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [dockExpanded, setDockExpanded] = useState(false);
  // Sin detalle (un aviso, por ejemplo) la hoja solo muestra su cabecera.
  const sheetSnap: SheetSnap = hasDetails ? snap : "peek";
  const panelVisible = state.phase !== "idle" || !enabled;

  function submit() {
    if (!canSubmit || !origin || !destination) return;
    setReferenceId(null);
    setFocusedId(null);
    void run({
      movement: "detour",
      origin: origin.location,
      destination: destination.location,
      assumptions: vehicle,
    });
    if (isMobile) {
      setSnap("peek");
      // Al calcular se cierra el teclado del móvil.
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }

  // Un aviso (error, sin ruta…) se muestra entero; un resultado, solo el resumen.
  // Con cada resultado nuevo: en escritorio se abre el detalle; en móvil el
  // buscador se reduce a una línea para dejar el mapa a la vista. Mientras se
  // calcula sigue entero, con su botón «Cancelar».
  useEffect(() => {
    if (!done) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setDockExpanded(true);
    setSearchCollapsed(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // Si el buscador se recoge con el foco perdido, pasa al botón «Editar».
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.getElementById("route-edit-trip")?.focus();
      }
    });
  }, [done]);

  // Cada petición de ubicación lleva un número: si entretanto se elige otra
  // salida, la respuesta tardía se descarta.
  const locationRequest = useRef(0);
  function changeOrigin(place: TripPlace | null) {
    locationRequest.current += 1;
    setLocating(false);
    setOrigin(place);
  }

  function requestLocation() {
    if (!("geolocation" in navigator)) {
      setLocationStatus("Este navegador no ofrece geolocalización.");
      return;
    }
    setLocating(true);
    setLocationStatus("Solicitando permiso de ubicación…");
    locationRequest.current += 1;
    const request = locationRequest.current;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (request !== locationRequest.current) return;
        // Se redondea a unos 11 m: lo mismo que viaja al servicio de rutas.
        const location = coarsenCoordinates({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setUserLocation(location);
        setOrigin({ kind: "current-location", location });
        setLocating(false);
        setLocationStatus("Ubicación disponible solo durante esta visita.");
      },
      () => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        setLocationStatus(
          "No se pudo obtener la ubicación. Escribe la dirección de salida.",
        );
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  // Safari no enfoca un botón al pulsarlo con el ratón: el foco se devuelve
  // explícitamente al botón del vehículo para que sea igual en todos.
  function closeVehicleDialog() {
    setVehicleDialog((current) => ({ ...current, open: false }));
    requestAnimationFrame(() => vehicleButtonRef.current?.focus());
  }

  function swapPlaces() {
    changeOrigin(destination);
    setDestination(origin);
  }

  function focusStation(stationId: string) {
    setFocusedId(stationId);
    // En móvil, la fila elegida en el mapa se ve en el resumen asomado.
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-refuel-row="${CSS.escape(stationId)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  const hint = !enabled
    ? "Disponible cuando se active el servicio de rutas."
    : loadError
      ? "Sin precios oficiales no se puede calcular."
      : !dataReady
        ? `Cargando precios oficiales: ${formatCount(loadedProvinces)}${manifest ? ` de ${manifest.province_count}` : ""} provincias…`
        : (locating || !origin) && locationStatus
          ? locationStatus
          : (missing ?? (loading ? "Calculando…" : "Listo para calcular."));

  // --- Medidas para el encuadre ---
  const workspaceRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLFormElement>(null);
  const vehicleButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 0, height: 0 });
  const [cardBox, setCardBox] = useState({ right: 0, bottom: 0 });
  const [dockHeight, setDockHeight] = useState(0);
  const [peekHeight, setPeekHeight] = useState(132);

  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const measure = () => {
      const base = workspace.getBoundingClientRect();
      setWorkspaceSize((current) =>
        current.width === base.width && current.height === base.height
          ? current
          : { width: base.width, height: base.height },
      );
      const card = cardRef.current?.getBoundingClientRect();
      const nextCard = card
        ? { right: card.right - base.left, bottom: card.bottom - base.top }
        : { right: 0, bottom: 0 };
      setCardBox((current) =>
        current.right === nextCard.right && current.bottom === nextCard.bottom
          ? current
          : nextCard,
      );
      const panel = panelRef.current;
      setDockHeight(
        panel ? base.bottom - panel.getBoundingClientRect().top : 0,
      );
      const header = headerRef.current;
      if (header) setPeekHeight(Math.ceil(header.offsetHeight) + 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(workspace);
    if (cardRef.current) observer.observe(cardRef.current);
    if (panelRef.current) observer.observe(panelRef.current);
    if (headerRef.current) observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, [isMobile, panelVisible, searchCollapsed, dockExpanded, state.phase]);

  // Con el teclado abierto, la zona visible es menor que el diseño: el
  // buscador se limita a ella y se desplaza por dentro.
  useEffect(() => {
    const viewport = window.visualViewport;
    const workspace = workspaceRef.current;
    if (!viewport || !workspace) return;
    const update = () => {
      const top = workspace.getBoundingClientRect().top;
      const free = viewport.height + viewport.offsetTop - top;
      workspace.style.setProperty(
        "--keyboard-free",
        `${Math.max(160, free)}px`,
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  // Alturas de la hoja móvil a partir del espacio libre bajo el buscador.
  const sheetHeight = Math.max(
    peekHeight,
    workspaceSize.height - cardBox.bottom - 12,
  );
  const heights: SnapHeights = useMemo(() => {
    const half = Math.min(
      sheetHeight,
      Math.max(peekHeight + 140, Math.round(workspaceSize.height * 0.52)),
    );
    return { peek: Math.min(peekHeight, sheetHeight), half, full: sheetHeight };
  }, [sheetHeight, peekHeight, workspaceSize.height]);

  const sheetRef = useSnapSheet({
    snap,
    heights,
    sheetHeight,
    onSnapChange: setSnap,
    enabled: isMobile && panelVisible && hasDetails,
  });
  const setPanelNode = useCallback(
    (node: HTMLElement | null) => {
      panelRef.current = node;
      sheetRef.current = node;
    },
    [sheetRef],
  );

  const [padding, setPadding] = useState<MapInsets>(ZERO_INSETS);
  useEffect(() => {
    const controls = 64;
    const insets: MapInsets = isMobile
      ? {
          top: cardBox.bottom,
          right: controls,
          bottom: panelVisible ? heights[sheetSnap] : 0,
          left: 0,
        }
      : {
          top: 0,
          right: controls,
          bottom: panelVisible ? dockHeight : 0,
          left: cardBox.right,
        };
    const next = computeMapPadding(workspaceSize, insets, {
      gap: isMobile ? 24 : 32,
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPadding((current) => (samePadding(current, next) ? current : next));
  }, [
    isMobile,
    cardBox,
    heights,
    sheetSnap,
    panelVisible,
    dockHeight,
    workspaceSize,
  ]);

  // Anuncio del resultado para lectores de pantalla.
  // Solo se anuncia un resultado nuevo, con su mejor parada tal como llegó:
  // elegir otra gasolinera o cambiar cantidades no repite el anuncio. Los
  // avisos se anuncian por su propio rol y «Calculando…», por la pista.
  const best = okResult?.ranking.options[0];
  const announcement =
    okResult && best
      ? `Ruta calculada. ${formatCount(okResult.ranking.options.length)} gasolineras comparadas. ${best.profitability === "reference" ? "La mejor parada es la de referencia." : `Mejor parada con ahorro neto de ${formatSignedEuros(best.versusReference.netSaving)}.`}`
      : "";

  // Cabecera del panel: siempre lo esencial. Un aviso se muestra entero aquí;
  // el detalle (y los controles para verlo) solo existe si hay algo que ver.
  const headline = loading ? (
    <TripHeadline phase="loading" summary={null} />
  ) : summary ? (
    <TripHeadline phase="done" summary={summary} />
  ) : notice ? (
    <TripNotice notice={notice} />
  ) : fuelChanged ? (
    <p
      className="text-ink-2 bg-mist rounded-xl px-3.5 py-3 text-[0.875rem]"
      role="status"
    >
      Has cambiado de combustible. Vuelve a calcular para comparar sus precios.
    </p>
  ) : null;

  const details = loading ? (
    <TripLoadingList />
  ) : (
    <div className="flex flex-col gap-4">
      {ranking && okResult && summary ? (
        <TripDetails
          fuel={vehicle.fuel}
          result={okResult}
          ranking={ranking}
          summary={summary}
          focusedId={focusedId}
          onFocus={focusStation}
          onReferenceChange={(id) => {
            setReferenceId(id);
            if (id) setFocusedId(id);
          }}
          selectedRoute={{
            available: focusedOption !== null,
            loading: selectedRoute.loading,
            shown: selectedRoute.route !== null,
            message: selectedRoute.message,
            show: () => void selectedRoute.show(),
          }}
        />
      ) : null}
    </div>
  );

  // Lo que tapan los paneles, para que escala y atribución del mapa sigan a
  // la vista: la hoja en móvil y el panel cuando ocupa todo el ancho (tableta).
  const panelClearance = !panelVisible
    ? 0
    : isMobile
      ? heights[sheetSnap]
      : workspaceSize.width < 1180
        ? dockHeight
        : 0;

  return (
    <main
      id="contenido"
      ref={workspaceRef}
      className="route-workspace"
      data-mobile={isMobile}
      style={
        {
          "--route-card-bottom": `${Math.round(cardBox.bottom)}px`,
          "--route-panel-clearance": `${Math.round(panelClearance)}px`,
        } as CSSProperties
      }
    >
      <h1 className="sr-only">Planificar una ruta con repostaje</h1>
      <RouteMap
        collection={collection}
        fitKey={fitKey}
        padding={padding}
        focusedId={focusedId}
        onSelect={focusStation}
        userLocation={userLocation}
        controlsClassName="route-controls-position"
      />

      <div className="route-search-position">
        <RouteSearchCard
          cardRef={cardRef}
          vehicleButtonRef={vehicleButtonRef}
          collapsed={isMobile && searchCollapsed && state.phase !== "idle"}
          onExpand={() => {
            setSearchCollapsed(false);
            setSnap("peek");
          }}
          origin={origin}
          destination={destination}
          onOriginChange={changeOrigin}
          onDestinationChange={setDestination}
          onSwap={swapPlaces}
          onRequestLocation={requestLocation}
          locating={locating}
          searchAddress={searchAddress}
          serviceEnabled={enabled}
          vehicle={vehicle}
          onEditVehicle={() =>
            setVehicleDialog((current) => ({
              open: true,
              key: current.key + 1,
            }))
          }
          canSubmit={canSubmit}
          loading={loading}
          hint={hint}
          onSubmit={submit}
          onCancel={() => {
            reset();
            requestAnimationFrame(() =>
              document.getElementById("route-submit")?.focus(),
            );
          }}
        />
      </div>

      {loadError ? (
        <div
          className="glass route-data-error absolute z-20 max-w-sm p-4 text-[0.875rem]"
          role="alert"
        >
          <span className="flex items-center gap-2 font-extrabold text-rose-900">
            <AlertIcon className="size-4" /> Sin precios oficiales
          </span>
          <span className="text-muted mt-1 block leading-5">{loadError}</span>
        </div>
      ) : null}

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {panelVisible ? (
        isMobile ? (
          <section
            ref={setPanelNode}
            aria-label="Viaje"
            className="route-sheet"
            data-snap={sheetSnap}
            style={{
              height: sheetHeight,
              transform: `translateY(${translateFor(sheetHeight, heights[sheetSnap])}px)`,
            }}
            onFocusCapture={(event) => {
              // Con teclado o lector de pantalla, entrar en el detalle lo muestra entero.
              // Un toque (sin :focus-visible) no cambia la hoja.
              if (
                !event.target.closest("[data-sheet-handle]") &&
                event.target.matches(":focus-visible") &&
                snap !== "full"
              ) {
                setSnap("full");
              }
            }}
          >
            <div
              ref={headerRef}
              className="route-sheet-header"
              data-sheet-handle
            >
              {hasDetails ? (
                <button
                  type="button"
                  className="route-sheet-handle"
                  onClick={() => setSnap(cycleSnap(snap))}
                  onKeyDown={(event) => {
                    const next = snapForKey(snap, event.key);
                    if (next) {
                      event.preventDefault();
                      setSnap(next);
                    }
                  }}
                  aria-label={`Panel del viaje en ${SNAP_LABELS[snap]}. Pulsa para cambiar de tamaño; también con las flechas.`}
                >
                  <span aria-hidden="true" />
                </button>
              ) : (
                <span aria-hidden="true" className="route-sheet-handle" />
              )}
              {headline}
            </div>
            {hasDetails ? (
              <div
                className="route-sheet-scroll"
                data-sheet-scroll
                data-scrollable={snap === "full"}
              >
                {details}
              </div>
            ) : null}
          </section>
        ) : (
          <section
            ref={setPanelNode}
            aria-label="Viaje"
            className="route-dock glass"
            data-expanded={dockExpanded}
          >
            <div ref={headerRef} className="route-dock-header">
              <div className="min-w-0 flex-1">{headline}</div>
              {hasDetails ? (
                <button
                  type="button"
                  className="route-dock-toggle press"
                  onClick={() => setDockExpanded((open) => !open)}
                  aria-expanded={dockExpanded}
                  aria-controls="route-dock-details"
                >
                  <span className="optical">
                    {dockExpanded ? "Ocultar detalle" : "Ver detalle"}
                  </span>
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="route-dock-chevron size-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m6 15 6-6 6 6" />
                  </svg>
                </button>
              ) : null}
            </div>
            <div
              id="route-dock-details"
              className="route-dock-details"
              hidden={!dockExpanded || !hasDetails}
            >
              {details}
            </div>
          </section>
        )
      ) : null}

      <VehicleDialog
        key={vehicleDialog.key}
        open={vehicleDialog.open}
        vehicle={vehicle}
        onSave={(next) => {
          saveVehicle(next);
          closeVehicleDialog();
        }}
        onClose={closeVehicleDialog}
      />
    </main>
  );
}
