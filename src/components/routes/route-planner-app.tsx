"use client";
import { trackAnalytics } from "@/data/analytics-client";

// Planificador de rutas: mapa a pantalla completa, buscador flotante y panel
// del viaje (flotante y plegable en escritorio; hoja de tres posiciones en
// móvil). Integra el optimizador de varias paradas (`src/domain/trip-plan/`):
// tres estrategias sobre la misma ruta, recálculo local de preferencias y
// confirmación bajo demanda con la ruta real.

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
import { MapCredits } from "@/components/map/map-credits";
import { useFuelData } from "@/components/map/use-fuel-data";
import { SERVICE_DISABLED_NOTICE } from "@/domain/refuel/outcome";
import { coarsenCoordinates } from "@/domain/refuel/road-routing";
import { energyVocabulary } from "@/domain/routes/energy";
import {
  describeElectricFailure,
  describeElectricValidation,
  electricPlanToGeoJSON,
} from "@/domain/routes/electric-view";
import {
  computeMapPadding,
  samePadding,
  type MapInsets,
} from "@/domain/routes/map-padding";
import {
  samePlace,
  shortPlaceLabel,
  type TripPlace,
} from "@/domain/routes/places";
import { buildLocalPlaces } from "@/domain/routes/place-search";
import {
  cycleSnap,
  snapForKey,
  SNAP_LABELS,
  translateFor,
  type SheetSnap,
  type SnapHeights,
} from "@/domain/routes/sheet-snap";
import {
  alternativeForStrategy,
  DEFAULT_SELECTION,
  describeInfeasibility,
  describeCoverage,
  describeNewPlanNeeded,
  displayStatus,
  noticeFromRoutingError,
  resolveSelection,
  smallStopAdvice,
  STATUS_COPY,
  STRATEGY_ORDER,
  tripPlanToGeoJSON,
  type TripNotice,
  type TripSelection,
} from "@/domain/routes/trip-view";
import { vehicleMinPurchase } from "@/domain/routes/vehicle";
import { FUEL_LABELS, type Coordinates } from "@/domain/stations";
import { DEFAULT_BALANCED_EXTRA_SECONDS } from "@/domain/trip-plan/vehicle";
import {
  departureLevel,
  departureLevelRange,
  profileSummary,
} from "@/domain/routes/vehicle-profiles";
import { formatCount, formatDuration } from "@/lib/format";

import { RouteMap, type RouteMapSelection } from "./route-map";
import { RouteSearchCard } from "./route-search-card";
import {
  TripLoadingHeadline,
  TripLoadingList,
  TripNoticeBox,
  TripPlanDetails,
  TripPlanHeadline,
  ElectricTripHeadline,
  ElectricTripDetails,
  ElectricPlanCoverage,
} from "./trip-plan-panel";
import { useVehicleProfiles } from "./use-vehicle-profiles";
import { useElectricPlan } from "./use-electric-plan";
import { useSnapSheet } from "./use-snap-sheet";
import { useTripPlan } from "./use-trip-plan";
import { usePlaceAutocomplete } from "./use-place-autocomplete";
import { PlannerVehicleDialog } from "./planner-vehicle-dialog";

const MOBILE_QUERY = "(max-width: 47.999rem)";
const ZERO_INSETS: MapInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const STALE_TRIP_MESSAGE =
  "Has cambiado los datos del viaje: pulsa «Calcular» para obtener un itinerario nuevo.";
const PAST_DEPARTURE_MESSAGE =
  "La hora de salida ya ha pasado. Pon otra o elige «Ahora».";
const RETURN_TRIP_MESSAGE =
  "Vuelta preparada como viaje independiente: revisa el nivel al salir (no se supone el de llegada) y pulsa «Calcular».";

/** Debe coincidir con la consulta de `.route-dock` en globals.css (64rem). */
const SIDE_COLUMN_MIN_WIDTH = 1024;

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

/** Salida al minuto: la elegida o, si está vacía, la de ahora. `null` si ya pasó. */
function departureTimestamp(value: string): number | null {
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  if (!value) return now;
  const chosen = new Date(value).getTime();
  return chosen >= now ? chosen : null;
}

export function RoutePlannerApp() {
  // --- Datos oficiales ---
  const {
    manifest,
    stations,
    loadedProvinces,
    failedProvinces,
    loadError,
    loading: dataLoading,
  } = useFuelData({
    errorMessage: "No se pudieron cargar los precios oficiales.",
  });

  // --- Viaje y vehículo ---
  const vehicles = useVehicleProfiles();
  const { preferences } = vehicles;
  const summary = profileSummary(vehicles.selected);
  const vehicleSummary = {
    title: summary.title,
    figures: `${summary.energy} · ${summary.figures}`,
  };
  const vehicle = preferences.combustion;
  const isElectric = preferences.kind === "electric";
  const [vehicleDialog, setVehicleDialog] = useState({ open: false, key: 0 });
  const [origin, setOrigin] = useState<TripPlace | null>(null);
  // Vacío es «Ahora»; si no, el valor local de `datetime-local`.
  const [departTime, setDepartTime] = useState("");
  const [destination, setDestination] = useState<TripPlace | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<Coordinates | null>(null);
  const [extraMinutes, setExtraMinutes] = useState(
    DEFAULT_BALANCED_EXTRA_SECONDS / 60,
  );
  const [selection, setSelection] = useState<TripSelection>(DEFAULT_SELECTION);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [planMessage, setPlanMessage] = useState("");
  const [electricStrategy, setElectricStrategy] = useState<
    "fastest" | "balanced" | "economic"
  >("fastest");
  const electricInputKey = JSON.stringify([
    preferences,
    origin?.location,
    destination?.location,
  ]);
  const electric = useElectricPlan(electricInputKey);
  const electricResult = isElectric ? electric.state.result : null;
  const electricPlan =
    electricResult && "plan" in electricResult ? electricResult.plan : null;
  const resolvedElectricStrategy = electricPlan?.strategies[electricStrategy]
    ? electricStrategy
    : "fastest";
  const electricSelected = electricPlan
    ? electricPlan.strategies[resolvedElectricStrategy]
    : null;
  const activePhase = isElectric ? electric.state.phase : undefined;

  const pricesRetrievedAt = manifest?.retrieved_at ?? null;
  const trip = useTripPlan({
    stations,
    pricesRetrievedAt,
    vehicle,
    extraSeconds: extraMinutes * 60,
  });
  const { state, reset } = trip;
  const autocomplete = usePlaceAutocomplete();
  // Municipios con gasolineras para sugerir salida y destino sin consultas.
  // Con provincias fallidas faltan las suyas: el servicio externo las cubre.
  const localPlaces = useMemo(
    () => (dataLoading ? null : buildLocalPlaces(stations)),
    [dataLoading, stations],
  );

  // Texto del próximo aviso de itinerario retirado: el general, o el de la
  // vuelta si la ha preparado «Planificar la vuelta».
  const staleMessage = useRef(STALE_TRIP_MESSAGE);
  const takeStaleMessage = () => {
    const message = staleMessage.current;
    staleMessage.current = STALE_TRIP_MESSAGE;
    return message;
  };

  // Un cálculo pertenece a una salida y un destino concretos. Si cambian, se
  // cancela el que esté en curso (no llega a pedir las matrices, ni a gastar
  // sus créditos) o se retira el resultado, para no mostrar un viaje distinto
  // del que indica el buscador.
  useEffect(() => {
    if (state.phase === "idle") return;
    const { request } = state;
    const matches = (point: Coordinates, place: TripPlace | null) =>
      place !== null &&
      point.latitude === place.location.latitude &&
      point.longitude === place.location.longitude;
    if (
      !matches(request.origin, origin) ||
      !matches(request.destination, destination)
    ) {
      reset();
      // El itinerario retirado no se sustituye solo: se dice qué falta.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlanMessage(takeStaleMessage());
    }
  }, [origin, destination, state, reset]);

  // Igual en eléctrico: `useElectricPlan` retira el resultado cuando cambian
  // sus entradas (vehículo, nivel al salir, salida o destino); aquí se avisa
  // de que hace falta volver a calcular en lugar de dejar el panel vacío.
  const shownElectricKey = useRef<string | null>(null);
  useEffect(() => {
    if (electric.state.phase === "done")
      shownElectricKey.current = electricInputKey;
  }, [electric.state.phase, electricInputKey]);
  useEffect(() => {
    if (
      shownElectricKey.current !== null &&
      shownElectricKey.current !== electricInputKey
    ) {
      shownElectricKey.current = null;
      setPlanMessage(takeStaleMessage());
    }
  }, [electricInputKey]);

  const dataReady = isElectric
    ? preferences.electric !== null
    : !dataLoading && !loadError && stations.length > 0;
  const loading = isElectric
    ? activePhase === "loading"
    : state.phase === "loading";
  const missing = !origin
    ? "Elige la salida o usa tu ubicación."
    : !destination
      ? "Elige el destino."
      : samePlace(origin, destination)
        ? "La salida y el destino coinciden."
        : null;
  const canSubmit = trip.enabled && dataReady && missing === null && !loading;

  // --- Plan mostrado ---
  const view = isElectric ? null : trip.view;
  const plan = view?.status === "ok" ? view.plan : null;
  const selected = plan ? resolveSelection(plan, selection) : null;
  const attempt = selected
    ? (trip.attempts[selected.itinerary.key] ?? null)
    : null;
  const status = selected ? displayStatus(selected, attempt) : null;
  const vocabulary = energyVocabulary(vehicle.fuel);
  const advice =
    plan && selected
      ? smallStopAdvice(plan, selected, vehicleMinPurchase(vehicle))
      : null;
  const smallPositions = advice?.positions;

  const collection = useMemo(
    () =>
      electricPlan && electricSelected
        ? electricPlanToGeoJSON(electricPlan, electricSelected)
        : plan
          ? tripPlanToGeoJSON(plan, selected, smallPositions)
          : null,
    [electricPlan, electricSelected, plan, selected, smallPositions],
  );
  // Se encuadra con un plan nuevo o al mostrar el trazado confirmado de otra
  // alternativa; no al cambiar de estrategia sobre la misma ruta.
  const fitKey = electricPlan
    ? `${electricPlan.session.planId}|${electricSelected?.geometry ? electricSelected.key : "directa"}`
    : plan
      ? [
          plan.session.planId,
          selected?.geometry && selected.itinerary.stops.length > 0
            ? selected.itinerary.key
            : "directa",
        ].join("|")
      : null;

  // Otra hora de salida cambia qué gasolineras estarán abiertas: se retira el
  // resultado, como al cambiar de destino.
  function changeDepartTime(value: string) {
    setDepartTime(value);
    setPlanMessage("");
    if (state.phase === "idle") return;
    reset();
    setPlanMessage(STALE_TRIP_MESSAGE);
  }

  function submit() {
    if (!canSubmit || !origin || !destination) return;
    const departAt = departureTimestamp(departTime);
    if (!isElectric && departAt === null) {
      setPlanMessage(PAST_DEPARTURE_MESSAGE);
      return;
    }
    setPlanMessage("");
    setSelection(DEFAULT_SELECTION);
    setFocusedId(null);
    if (isElectric && preferences.electric) {
      setElectricStrategy("fastest");
      electric.run(origin.location, destination.location, preferences.electric);
    } else if (departAt !== null)
      void trip.run({
        origin: origin.location,
        destination: destination.location,
        vehicle,
        departAt,
      });
    if (isMobile) {
      setSnap("peek");
      // Al calcular se cierra el teclado del móvil.
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }

  const notice: TripNotice | null = !trip.enabled
    ? {
        tone: "info",
        title: SERVICE_DISABLED_NOTICE.title,
        message: SERVICE_DISABLED_NOTICE.message,
      }
    : !view
      ? null
      : view.status === "ok"
        ? selected
          ? null
          : {
              tone: "warning",
              title: "Viaje no viable",
              message:
                "Ningún itinerario cumple la reserva mínima y la capacidad del depósito.",
            }
        : view.status === "infeasible"
          ? view.reasons.length === 1 &&
            view.reasons[0] === "no-candidates" &&
            view.closedStations === 0
            ? {
                tone: "warning",
                title: "Sin gasolineras candidatas",
                message: `No hay gasolineras con precio de ${FUEL_LABELS[vehicle.fuel]} cerca del recorrido y el combustible no basta para llegar.`,
              }
            : describeInfeasibility(view.reasons, view.closedStations)
          : view.status === "error"
            ? noticeFromRoutingError(view.error)
            : view.status === "requires-new-plan"
              ? describeNewPlanNeeded(view.reason)
              : {
                  tone: "error",
                  title: "Revisa los datos del vehículo",
                  message:
                    "Algún dato del vehículo está fuera de rango o no es coherente.",
                };
  const needsNewPlan = view?.status === "requires-new-plan";

  const hasDetails =
    loading || Boolean(plan && selected) || Boolean(electricPlan);
  const coverageNotice = describeCoverage(failedProvinces);

  // --- Diseño: escritorio o móvil ---
  const isMobile = useIsMobile();
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [searchOpened, setSearchOpened] = useState(false);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [dockExpanded, setDockExpanded] = useState(false);
  // Sin detalle (un aviso, por ejemplo) la hoja solo muestra su cabecera.
  const sheetSnap: SheetSnap = hasDetails ? snap : "peek";
  const phase = isElectric ? electric.state.phase : state.phase;
  const panelVisible = phase !== "idle" || !trip.enabled;

  // Con cada resultado nuevo: en escritorio se abre el detalle; en móvil el
  // buscador se reduce a una línea para dejar el mapa a la vista. Mientras se
  // calcula sigue entero, con su botón «Cancelar».
  const done = state.phase === "done" ? state : null;
  useEffect(() => {
    if (!done && !(isElectric && electric.state.phase === "done")) return;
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
    // Solo con un cálculo nuevo, no al confirmar una alternativa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done?.request, isElectric, electric.state.phase]);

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

  // La vuelta es otro viaje: se intercambian salida y destino y se pide
  // calcular de nuevo. No se repite la ida ni se suman sus costes, y el nivel
  // al salir es el del perfil, no el estimado al llegar.
  function planReturnTrip() {
    staleMessage.current = RETURN_TRIP_MESSAGE;
    swapPlaces();
    setSearchCollapsed(false);
    setSnap("peek");
    requestAnimationFrame(() => {
      // En móvil la barra está plegada: el foco va al primer nivel del depósito.
      const level = document.getElementById("route-departure-level");
      const target = level?.offsetParent
        ? level
        : (cardRef.current?.querySelector<HTMLElement>(
            ".route-gauge-stops button",
          ) ?? document.getElementById("route-submit"));
      target?.focus();
    });
  }

  /** Parada enfocada desde el mapa o la lista: se resalta en ambos. */
  function focusStop(stationId: string) {
    setFocusedId(stationId);
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-trip-stop="${CSS.escape(stationId)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  function selectOnMap(target: RouteMapSelection) {
    if (target.kind === "stop") {
      focusStop(target.stationId);
      return;
    }
    if (electricPlan) {
      const strategy = (["fastest", "balanced", "economic"] as const).find(
        (id) => electricPlan.strategies[id]?.key === target.alternativeKey,
      );
      if (strategy) setElectricStrategy(strategy);
      focusStop(target.stationId);
      return;
    }
    // Una parada de otra estrategia elige esa estrategia (o, si no es la de
    // ninguna, esa alternativa concreta).
    const strategy = plan
      ? STRATEGY_ORDER.find(
          (id) =>
            alternativeForStrategy(plan, id)?.itinerary.key ===
            target.alternativeKey,
        )
      : undefined;
    setSelection(
      strategy
        ? { kind: "strategy", strategy }
        : { kind: "alternative", key: target.alternativeKey },
    );
    focusStop(target.stationId);
  }

  const hint = !trip.enabled
    ? "Disponible cuando se active el servicio de rutas."
    : isElectric
      ? !preferences.electric
        ? "Configura tu vehículo eléctrico para calcular."
        : loading
          ? electric.state.message
          : (missing ??
            (planMessage ||
              "Listo para calcular con el catálogo oficial de recarga."))
      : loadError
        ? "Sin precios oficiales no se puede calcular."
        : !dataReady
          ? `Cargando precios oficiales: ${formatCount(loadedProvinces)}${manifest ? ` de ${manifest.province_count}` : ""} provincias…`
          : (locating || !origin) && locationStatus
            ? locationStatus
            : (missing ??
              (planMessage ||
                (loading
                  ? "Calculando…"
                  : failedProvinces.length > 0
                    ? `Listo para calcular, sin datos de ${formatCount(failedProvinces.length)} ${failedProvinces.length === 1 ? "provincia" : "provincias"}.`
                    : "Listo para calcular.")));

  // --- Medidas para el encuadre ---
  const workspaceRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLFormElement>(null);
  const vehicleButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [workspaceSize, setWorkspaceSize] = useState({ width: 0, height: 0 });
  const [cardBox, setCardBox] = useState({ right: 0, bottom: 0 });
  const [dockHeight, setDockHeight] = useState(0);
  const [dockRight, setDockRight] = useState(0);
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
      const panel = panelRef.current?.getBoundingClientRect();
      setDockHeight(panel ? base.bottom - panel.top : 0);
      setDockRight(panel ? panel.right - base.left : 0);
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
  }, [
    isMobile,
    panelVisible,
    searchCollapsed,
    searchOpened,
    dockExpanded,
    state.phase,
  ]);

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

  // Desde 1024 px el panel del viaje va bajo el buscador, en la misma columna;
  // por debajo ocupa el ancho inferior (tableta) o es la hoja móvil.
  const sideColumn = !isMobile && workspaceSize.width >= SIDE_COLUMN_MIN_WIDTH;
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
      : sideColumn
        ? // Panel en la columna del buscador: el mapa libre queda a su derecha.
          {
            top: 0,
            right: controls,
            bottom: 0,
            left: Math.max(cardBox.right, panelVisible ? dockRight : 0),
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
    sideColumn,
    cardBox,
    heights,
    sheetSnap,
    panelVisible,
    dockHeight,
    dockRight,
    workspaceSize,
  ]);

  // Anuncio para lectores de pantalla: solo un plan nuevo o una confirmación
  // (cambia el plan base), no cada movimiento del deslizador. Describe la
  // alternativa que se está mostrando en ese momento.
  const basePlan =
    done && done.result.status === "ok" ? done.result.plan : null;
  const shownText =
    selected && status
      ? `Viaje calculado: ${formatDuration(selected.itinerary.totalSeconds)}, ${selected.itinerary.stops.length === 0 ? "sin repostajes" : `${formatCount(selected.itinerary.stops.length)} ${selected.itinerary.stops.length === 1 ? "repostaje" : "repostajes"}`}. ${STATUS_COPY[status].label}.`
      : "";
  const shownRef = useRef("");
  // Va antes que el efecto del anuncio: así este lee el texto ya actualizado.
  useEffect(() => {
    shownRef.current = shownText;
  });
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    setAnnouncement(basePlan ? shownRef.current : "");
  }, [basePlan]);

  const headline = loading ? (
    <TripLoadingHeadline electric={isElectric} />
  ) : electricSelected ? (
    <ElectricTripHeadline alternative={electricSelected} />
  ) : isElectric && electric.state.phase === "done" ? (
    <TripNoticeBox
      notice={
        electricResult?.status === "not-found"
          ? {
              tone: "warning",
              title: "Sin itinerario entre las estaciones evaluadas",
              message:
                electric.state.message || electricResult.plan.coverage.message,
            }
          : {
              tone: "warning",
              // Cuota diaria, límite temporal y presupuesto del cálculo
              // tienen título propio; el resto conserva su mensaje.
              ...describeElectricFailure(
                electricResult?.status === "error"
                  ? electric.state.errorKind
                  : undefined,
                electric.state.message ||
                  (electricResult?.status === "invalid-input"
                    ? electricResult.message
                    : electricResult?.status === "error"
                      ? electricResult.error.message
                      : "Revisa los datos o vuelve a intentarlo."),
              ),
            }
      }
    />
  ) : plan && selected && status ? (
    <TripPlanHeadline
      alternative={selected}
      status={status}
      vocabulary={vocabulary}
    />
  ) : notice ? (
    <TripNoticeBox
      notice={notice}
      action={
        needsNewPlan ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={submit}
            disabled={!canSubmit}
          >
            <span className="optical">Volver a calcular</span>
          </button>
        ) : null
      }
    />
  ) : null;

  const details = loading ? (
    <TripLoadingList />
  ) : electricPlan && electricSelected ? (
    <ElectricTripDetails
      plan={electricPlan}
      selected={electricSelected}
      strategy={resolvedElectricStrategy}
      labels={electric.state.labels}
      focusedId={focusedId}
      validating={electric.state.validating}
      message={electric.state.message}
      attempt={electric.state.attempt}
      onStrategy={(strategy) => {
        trackAnalytics({
          event: "strategy_selected",
          page: "rutas",
          detail: strategy === "economic" ? "cheapest" : strategy,
        });
        setElectricStrategy(strategy);
      }}
      onValidate={() =>
        electric.validate(electricSelected.key, resolvedElectricStrategy)
      }
      onFocusStop={focusStop}
      originName={origin ? shortPlaceLabel(origin) : undefined}
      destinationName={destination ? shortPlaceLabel(destination) : undefined}
    />
  ) : electricPlan ? (
    <ElectricPlanCoverage plan={electricPlan} />
  ) : plan && selected && status ? (
    <TripPlanDetails
      plan={plan}
      selection={selection}
      selected={selected}
      status={status}
      attempt={attempt}
      validating={trip.validating}
      validationNotice={trip.validationNotice}
      vocabulary={vocabulary}
      tankCapacity={vehicle.tankCapacity}
      extraMinutes={extraMinutes}
      advice={advice}
      fillTank={vehicle.fillTank}
      minPurchase={vehicleMinPurchase(vehicle)}
      onFillTankChange={vehicles.setFillTank}
      originName={origin ? shortPlaceLabel(origin) : "Salida"}
      destinationName={destination ? shortPlaceLabel(destination) : "Destino"}
      focusedStationId={focusedId}
      onSelectStrategy={(strategy) => {
        trackAnalytics({
          event: "strategy_selected",
          page: "rutas",
          detail: strategy,
        });
        setSelection({ kind: "strategy", strategy });
        trip.dismissValidationNotice();
      }}
      onSelectAlternative={(key) => {
        setSelection({ kind: "alternative", key });
        trip.dismissValidationNotice();
      }}
      onExtraMinutesChange={(minutes) => {
        setExtraMinutes(minutes);
        setSelection({ kind: "strategy", strategy: "balanced" });
      }}
      onValidate={() =>
        void trip.validate(
          selected.itinerary.key,
          selection.kind === "strategy" ? selection.strategy : null,
        )
      }
      onFocusStop={focusStop}
      coverageNotice={coverageNotice}
    />
  ) : null;

  // La vuelta, como viaje aparte: solo con un itinerario a la vista.
  const returnTrip =
    !loading && origin && destination && (plan || electricPlan) ? (
      <div className="route-return">
        <button
          type="button"
          className="btn btn-soft w-full"
          onClick={planReturnTrip}
        >
          <span className="optical">Planificar la vuelta</span>
        </button>
        <p className="text-muted text-[0.75rem] leading-4">
          De {shortPlaceLabel(destination)} a {shortPlaceLabel(origin)}, como
          viaje independiente: se calcula aparte, sin sumar costes ni suponer el
          nivel de llegada.
        </p>
      </div>
    ) : null;

  // Lo que tapan los paneles, para que escala y atribución del mapa sigan a
  // la vista: la hoja en móvil y el panel cuando ocupa todo el ancho (tableta).
  const panelClearance = !panelVisible
    ? 0
    : isMobile
      ? heights[sheetSnap]
      : sideColumn
        ? 0
        : dockHeight;

  // Deja espacio para los controles de 44 px y para la atribución. Cuando una
  // hoja abierta ocupa ese hueco, no deja controles tapados en el orden de Tab.
  const mapControlsSpace =
    workspaceSize.height - cardBox.bottom - panelClearance;
  const mapControlsLayout =
    !isMobile || workspaceSize.height === 0 || mapControlsSpace >= 248
      ? "column"
      : mapControlsSpace >= 60
        ? "row"
        : "covered";

  return (
    <main
      id="contenido"
      ref={workspaceRef}
      className="route-workspace"
      data-mobile={isMobile}
      data-sheet-open={isMobile && panelVisible}
      data-map-controls={mapControlsLayout}
      // Tocar fuera del buscador vacío devuelve el mapa. Con `click`, y no al
      // pulsar, los controles no se mueven bajo el dedo.
      onClick={(event) => {
        if (
          searchOpened &&
          !origin &&
          !destination &&
          !cardRef.current?.contains(event.target as Node)
        )
          setSearchOpened(false);
      }}
      data-electric-elapsed-ms={
        isElectric ? electric.state.elapsedMs : undefined
      }
      style={
        {
          "--route-card-bottom": `${Math.round(cardBox.bottom)}px`,
          "--route-panel-clearance": `${Math.round(panelClearance)}px`,
        } as CSSProperties
      }
    >
      <h1 className="sr-only">Planificar una ruta con repostaje o recarga</h1>
      <RouteMap
        collection={collection}
        fitKey={fitKey}
        padding={padding}
        focusedId={focusedId}
        onSelect={selectOnMap}
        userLocation={userLocation}
        holdInitialView={phase !== "idle"}
        controlsClassName="route-controls-position"
      />

      <div className="route-search-position">
        <RouteSearchCard
          cardRef={cardRef}
          vehicleButtonRef={vehicleButtonRef}
          collapsed={searchCollapsed && phase !== "idle"}
          onExpand={() => {
            setSearchCollapsed(false);
            setSnap("peek");
          }}
          compact={isMobile}
          opened={searchOpened}
          onOpen={() => {
            setSearchOpened(true);
            requestAnimationFrame(() =>
              cardRef.current
                ?.querySelector<HTMLInputElement>('input[role="combobox"]')
                ?.focus(),
            );
          }}
          origin={origin}
          destination={destination}
          onOriginChange={changeOrigin}
          onDestinationChange={setDestination}
          departTime={isElectric ? null : departTime}
          onDepartTimeChange={changeDepartTime}
          onSwap={swapPlaces}
          onRequestLocation={requestLocation}
          locating={locating}
          places={localPlaces}
          autocomplete={autocomplete}
          serviceEnabled={trip.enabled}
          vehicleSummary={vehicleSummary}
          departure={{
            label: isElectric ? "Batería al salir" : "Combustible al salir",
            percent: Math.round(departureLevel(vehicles.selected)),
            ...departureLevelRange(vehicles.selected),
            disabled: loading,
            onChange: vehicles.setDepartureLevel,
            gauge:
              vehicles.selected.kind === "combustion"
                ? {
                    capacity: vehicles.selected.combustion.tankCapacity,
                    consumptionPer100Km:
                      vehicles.selected.combustion.consumptionPer100Km,
                    unit: energyVocabulary(vehicles.selected.combustion.fuel)
                      .unit,
                    fillTank: vehicles.selected.combustion.fillTank,
                    onFillTankChange: vehicles.setFillTank,
                  }
                : null,
          }}
          onEditVehicle={() =>
            setVehicleDialog((current) => ({
              open: true,
              key: current.key + 1,
            }))
          }
          canSubmit={canSubmit}
          loading={loading}
          hint={hint}
          hintIsError={planMessage === PAST_DEPARTURE_MESSAGE}
          onSubmit={submit}
          onCancel={() => {
            reset();
            electric.reset();
            setPlanMessage(
              "Cálculo cancelado. No se mostrarán respuestas anteriores.",
            );
            requestAnimationFrame(() =>
              document.getElementById("route-submit")?.focus(),
            );
          }}
        />
      </div>

      {loadError && !isElectric ? (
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
        {isElectric
          ? electric.state.message ||
            (electricSelected
              ? (describeElectricValidation(
                  electric.state.attempt,
                  electricSelected,
                  resolvedElectricStrategy,
                ) ??
                `Viaje eléctrico calculado, ${electricSelected.stops.length === 0 ? "sin recargas" : `${formatCount(electricSelected.stops.length)} ${electricSelected.stops.length === 1 ? "recarga" : "recargas"}`}. ${electricSelected.validation === "validated" ? "Ruta confirmada" : "Ruta estimada"}; batería estimada.`)
              : "")
          : announcement}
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
              <MapCredits className="mt-2" />
            </div>
            {hasDetails ? (
              <div
                className="route-sheet-scroll"
                data-sheet-scroll
                data-scrollable={snap === "full"}
              >
                {details}
                {returnTrip}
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
                  aria-label="Detalle del viaje"
                  title={dockExpanded ? "Ocultar detalle" : "Ver detalle"}
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="route-dock-chevron size-5"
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
              {returnTrip}
            </div>
          </section>
        )
      ) : null}

      {/* Al leer las preferencias guardadas se monta de nuevo: un diálogo
          abierto durante la hidratación no puede guardar los perfiles
          predeterminados encima de los del usuario. */}
      <PlannerVehicleDialog
        key={`${vehicleDialog.key}-${vehicles.loaded}`}
        open={vehicleDialog.open}
        vehicles={vehicles}
        onApplied={(previous, next) => {
          // Entre perfiles de combustión, `useTripPlan` recalcula en local sin
          // consultas (o pide calcular si cambia el combustible) y solo
          // conserva una confirmación si sus tramos siguen siendo los mismos.
          // Con un eléctrico de por medio hay que preseleccionar de nuevo: se
          // retira el resultado y, si lo había, se avisa.
          if (previous.kind !== "electric" && next.kind !== "electric") {
            setPlanMessage("");
            return;
          }
          const hadResult = phase !== "idle";
          reset();
          electric.reset();
          setPlanMessage(
            hadResult
              ? "Vehículo actualizado. Vuelve a calcular para obtener una estimación nueva."
              : "",
          );
        }}
        onClose={closeVehicleDialog}
      />
    </main>
  );
}
