"use client";
import {
  discountedPrice,
  discountFor,
  type BrandDiscount,
} from "@/domain/brand-discounts";
import { trackAnalytics } from "@/data/analytics-client";

// Pantalla principal: mapa energético con gasolineras (MITECO) y puntos de
// recarga (RIPREE) en una sola instancia de MapLibre. Coordina buscador común,
// filtros por tipo, listas, ranking y mapa de calor de carburantes, y las
// fichas. Cada fuente carga, falla y caduca por separado.

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";

import { useFeedbackFilters } from "@/components/feedback/feedback-provider";
import { FeedbackLink } from "@/components/feedback/feedback-triggers";
import { PriceUnitLabel } from "@/components/price-unit";
import { RefuelMapLegend } from "@/components/refuel/refuel-results";
import { RefuelPanel } from "@/components/refuel/refuel-panel";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import { useAddressSearch } from "@/components/refuel/use-refuel-search";
import { Segmented } from "@/components/segmented";
import type { AddressSuggestion } from "@/data/road-routing/worker-client";
import { getBrandIdentity } from "@/domain/brands";
import {
  activeChargingFilterCount,
  DEFAULT_CHARGING_FILTERS,
  formatKw,
  isChargingKey,
  matchChargingSites,
  sortChargingResults,
  standardLabel,
  warmChargingText,
  type ChargingFilters,
  type ChargingResult,
  type ChargingSiteSummary,
} from "@/domain/charging";
import { isStale } from "@/domain/freshness";
import {
  provinceLabel,
  suggest,
  SuggestionCollector,
  type SearchSuggestion,
} from "@/domain/search";
import {
  parseShareTarget,
  resolveSharedInstallation,
  type ShareTarget,
} from "@/domain/share-link";
import { summarizePrices } from "@/domain/fuel-statistics";
import { PRICE_UNIT_NAMES, priceUnit } from "@/domain/fuel-units";
import type { RefuelFeatureCollection } from "@/domain/refuel/map-features";
import {
  buildFilteredHeatmap,
  buildPriceHeatmap,
} from "@/domain/price-heatmap";
import {
  FUEL_LABELS,
  PRIMARY_FUELS,
  describeProvinces,
  filterAndSortStations,
  formatStraightDistance,
  getBrands,
  getStationPrice,
  normalizeSearch,
  provincesInScope,
  rankByPrice,
  type Coordinates,
  type FuelCode,
  type MapBounds,
  type PriceRanking,
  type Station,
  type StationResult,
  type StationSort,
  warmSearchText,
} from "@/domain/stations";
import { formatPrice, formatRetrievedAt } from "@/lib/format";
import { whenIdle } from "@/lib/when-idle";
import type {
  BootStatus,
  BootStepStatus,
} from "@/components/splash/splash-controller";

import { ActiveFilters, type ActiveFilter } from "./active-filters";
import { BrandSelect } from "./brand-select";
import { DiscountsEditor } from "./discounts-editor";
import { useDiscounts } from "./use-discounts";
import { BrandMark } from "./brand-mark";
import {
  describeChargingStatus,
  describeFuelStatus,
  type DataStatusTone,
} from "./data-status";
import { ChargingDetail } from "./charging-detail";
import { FavoritesList, type FavoritesSourceState } from "./favorites-list";
import {
  ChargingFilterFields,
  ChargingResultsList,
  InstallationToggles,
} from "./charging-controls";
import {
  AlertIcon,
  ClockIcon,
  LocateIcon,
  RouteIcon,
  PinIcon,
  SearchIcon,
  SlidersIcon,
} from "./icons";
import { MapAttribution } from "./map-attribution";
import { MobileMapLegend } from "./mobile-map-legend";
import type { MapView } from "./price-heatmap-layer";
import { AnalyticsInvite } from "@/components/analytics/analytics-invite";
import { PriceHeatmapLegend } from "./price-heatmap-legend";
import { StationColorLegend } from "./station-color-legend";
import { StationDetail } from "./station-detail";
import { OverlapChooser, type OverlapItem } from "./overlap-chooser";
import { RecentSearches, useRecentSearches } from "./recent-searches";
import { SearchSuggestions } from "./search-suggestions";
import { StationMap } from "./station-map";
import { useChargingData } from "./use-charging-data";
import { useFavorites } from "./use-favorites";
import { useFuelData } from "./use-fuel-data";
import { useSheetDrag } from "./use-sheet-drag";

/** Estaciones de la lista por tanda; «Mostrar más estaciones» añade otra. */
const RESULT_LIMIT = 50;
const RANKING_SIZE = 5;

type RankingScope = "visible" | "all";
const RANKING_SCOPES: readonly [RankingScope, string][] = [
  ["visible", "Zona visible"],
  ["all", "Todos los filtrados"],
];
const RANKING_SCOPE_CONTEXT: Record<RankingScope, string> = {
  visible: "en la zona visible",
  all: "en los resultados filtrados",
};
type ResultsTab = "fuel" | "charging" | "favorites";
const MAP_VIEWS: readonly [MapView, string][] = [
  ["stations", "Puntos"],
  ["heat", "Mapa de calor"],
];
const FUEL_OPTIONS: readonly [FuelCode, string][] = PRIMARY_FUELS.map(
  (code) => [code, FUEL_LABELS[code]],
);

const fieldLabel = "mb-1.5 block text-[0.75rem] font-bold text-muted";
const NO_STATIONS: readonly StationResult[] = [];
const NO_CHARGERS: readonly ChargingResult[] = [];
const noticeClass =
  "flex gap-2.5 rounded-xl bg-amber-50 px-3.5 pt-3 pb-2.5 text-[0.875rem] leading-5 text-amber-950";
const STATUS_STYLES = {
  error: { tone: "bg-rose-50 text-rose-800", dot: "bg-rose-500" },
  loading: {
    tone: "bg-amber-50 text-amber-900",
    dot: "animate-pulse bg-amber-500",
  },
  ready: {
    tone: "bg-positive-soft text-positive-strong",
    dot: "bg-positive",
  },
} as const;

/** Municipio y, si es distinta, la localidad comunicada por MITECO. */
// «Municipio · Localidad» solo cuando la localidad aporta algo distinto.
function placeLabel(station: Station): string {
  return station.locality &&
    normalizeSearch(station.locality) !== normalizeSearch(station.municipality)
    ? `${station.municipality} · ${station.locality}`
    : station.municipality;
}

/** Clases de cada tono de estado (punto y fondo de la etiqueta). */
function statusStyle(tone: DataStatusTone): { tone: string; dot: string } {
  switch (tone) {
    case "idle":
      return { tone: "bg-mist text-ink-2", dot: "bg-[var(--muted)]" };
    case "partial":
      return { tone: "bg-amber-50 text-amber-900", dot: "bg-amber-500" };
    default:
      return STATUS_STYLES[tone];
  }
}

function describeRanking({
  waitingForData,
  ranking,
  rankingScope,
  fuel,
  filtersActive,
  area,
}: {
  waitingForData: boolean;
  ranking: PriceRanking | null;
  rankingScope: RankingScope;
  fuel: FuelCode;
  filtersActive: boolean;
  /** Provincias del ámbito ya descritas («Madrid y Toledo»), si se conocen. */
  area: string | null;
}): string {
  if (waitingForData) return "Cargando datos oficiales…";
  if (ranking === null) {
    return "La zona visible estará disponible cuando cargue el mapa.";
  }
  if (ranking.total === 0) {
    return rankingScope === "visible"
      ? `No hay estaciones con precio de ${FUEL_LABELS[fuel]} en la zona visible. Mueve o aleja el mapa.`
      : `No hay estaciones con precio de ${FUEL_LABELS[fuel]} para estos filtros.`;
  }
  const where =
    rankingScope === "visible"
      ? `en la zona visible del mapa${area ? ` (${area})` : ""}`
      : !filtersActive
        ? area === "toda España"
          ? "en toda España"
          : `en las provincias cargadas${area ? ` (${area})` : ""}`
        : `en los resultados filtrados${area ? ` (${area})` : ""}`;
  const suffix = `${where}${filtersActive ? ", con los filtros activos" : ""}.`;
  if (ranking.total === 1) return `Una sola estación con precio ${suffix}`;
  const shown =
    ranking.entries.length === ranking.total
      ? `Las ${ranking.total.toLocaleString("es-ES")} estaciones`
      : `Las ${ranking.entries.length} más baratas de ${ranking.total.toLocaleString("es-ES")} estaciones`;
  return `${shown} ${suffix}`;
}

function RankBadge({
  position,
  context,
}: {
  position: number;
  context?: string;
}) {
  return (
    <span
      className={`num inline-flex h-[1.375rem] min-w-[1.875rem] shrink-0 items-center justify-center rounded-[0.4375rem] px-1.5 pt-0.5 text-[0.75rem] font-extrabold ${position === 1 ? "bg-positive text-white" : "bg-accent-soft text-accent-strong"}`}
    >
      <span className="sr-only">Puesto </span>
      <span aria-hidden="true">#</span>
      {position}
      {context ? <span className="sr-only"> del ranking {context}</span> : null}
    </span>
  );
}

/** Solo el ratón resalta: en táctil, el «hover» quedaría pegado tras tocar. */
function mouseOnly(handler: () => void) {
  return (event: PointerEvent) => {
    if (event.pointerType === "mouse") handler();
  };
}

const ChevronRight = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    className="row-go text-muted size-3.5 shrink-0"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m9 6 6 6-6 6" />
  </svg>
);

export function FuelMapApp({
  onBootStatus,
}: {
  /** Estado de la base mínima de la primera vista (pantalla de carga). */
  onBootStatus?: (status: BootStatus) => void;
} = {}) {
  const {
    manifest,
    stations,
    loadedProvinces,
    failedProvinces,
    loadError,
    loading,
  } = useFuelData({
    errorMessage: "No se pudieron cargar los datos.",
    onError: () =>
      trackAnalytics({
        event: "functional_error",
        page: "mapa",
        detail: "data",
      }),
  });
  const [fuel, setFuel] = useState<FuelCode>("gasoline_95_e5");
  // El botón pulsado responde al momento; lista, ranking y mapa cambian juntos
  // en una transición, sin bloquear la pulsación.
  const [fuelChoice, setFuelChoice] = useState<FuelCode>(fuel);
  const recent = useRecentSearches();
  const [search, setSearch] = useState("");
  // Escribir no espera al filtrado: resultados, mapa y ranking siguen al texto
  // en un render diferido que cada nueva letra sustituye.
  const deferredSearch = useDeferredValue(search);
  const [brand, setBrand] = useState("");
  const [minPrice, setMinPrice] = useState("");
  // «Abiertas ahora»: la hora se renueva cada minuto mientras está activo.
  const [openNow, setOpenNow] = useState(false);
  const [openClock, setOpenClock] = useState<Date | null>(null);
  useEffect(() => {
    if (!openNow) return;
    const timer = window.setInterval(() => setOpenClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [openNow]);
  const [maxPrice, setMaxPrice] = useState("");
  const [sort, setSort] = useState<StationSort>("price");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Última ficha abierta: se sigue pintando mientras sale, para que la ficha
  // vuelva por el mismo camino por el que entró.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Adónde llevar el foco tras el próximo cambio de vista del panel.
  const focusRequest = useRef<
    | { to: "detail" }
    | { to: "overlap" }
    | { to: "refuel" }
    | { to: "entry" }
    | { to: "row"; stationId: string }
    | null
  >(null);
  // Cálculo de repostaje: panel propio, resultado en el mapa y gasolinera
  // resaltada. El panel conserva su estado al cerrarlo.
  const [refuelOpen, setRefuelOpen] = useState(false);
  const [refuelMap, setRefuelMap] = useState<RefuelFeatureCollection | null>(
    null,
  );
  const [refuelFocusId, setRefuelFocusId] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<Coordinates | null>(null);
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const [rankingScope, setRankingScope] = useState<RankingScope>("visible");
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const [mapView, setMapView] = useState<MapView>("stations");
  // Solo afecta a móvil: en escritorio los filtros siempre se ven.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Hoja inferior de móvil: asomada (el mapa a la vista) o abierta.
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const sheetRef = useSheetDrag(sheetExpanded, setSheetExpanded);
  // Desde tableta el panel flota sobre el mapa (ADR 0017): la cámara descuenta
  // lo que tapa para centrar, encuadrar y calcular la zona visible.
  const [leftInset, setLeftInset] = useState(0);
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || typeof ResizeObserver === "undefined") return;
    const wide = window.matchMedia("(min-width: 48rem)");
    const update = () => {
      const workspace = sheet.parentElement?.getBoundingClientRect();
      setLeftInset(
        wide.matches && workspace
          ? Math.round(sheet.getBoundingClientRect().right - workspace.left)
          : 0,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(sheet);
    wide.addEventListener("change", update);
    return () => {
      observer.disconnect();
      wide.removeEventListener("change", update);
    };
  }, [sheetRef]);
  // Tamaño de la lista. Vuelve a la primera tanda al cambiar la búsqueda, los
  // filtros, el combustible o el orden.
  const [listSize, setListSize] = useState({ key: "", count: RESULT_LIMIT });
  // Mapa energético: los dos tipos visibles por defecto. Los filtros de un
  // tipo nunca ocultan el otro.
  const [showFuel, setShowFuel] = useState(true);
  const [showCharging, setShowCharging] = useState(true);
  const [chargingFilters, setChargingFilters] = useState<ChargingFilters>(
    DEFAULT_CHARGING_FILTERS,
  );
  const [resultsTab, setResultsTab] = useState<ResultsTab>("fuel");
  const [chargingListSize, setChargingListSize] = useState({
    key: "",
    count: RESULT_LIMIT,
  });
  const [overlapKeys, setOverlapKeys] = useState<string[] | null>(null);
  // Geocodificación solo con Intro o «Buscar»: una consulta al Worker de rutas.
  const searchAddress = useAddressSearch();
  const [places, setPlaces] = useState<AddressSuggestion[] | null>(null);
  const [placeStatus, setPlaceStatus] = useState<string | null>(null);
  // Número de la última búsqueda de direcciones. Editar el texto o limpiar los
  // filtros lo incrementa: una respuesta que llegue después se descarta.
  const placeRequest = useRef(0);
  const invalidatePlaces = () => {
    placeRequest.current += 1;
    setPlaces(null);
    setPlaceStatus(null);
  };
  const [flyTo, setFlyTo] = useState<{
    location: Coordinates;
    nonce: number;
    bounds?: MapBounds | null;
  } | null>(null);
  const charging = useChargingData();
  const [baseMapStatus, setBaseMapStatus] = useState<BootStepStatus>("loading");
  const chargingIndex =
    charging.state.status === "ready" ? charging.state.index : null;
  const favorites = useFavorites();
  // Enlace compartido (?gasolinera= o ?cargador=): se lee una vez y se aplica
  // en cuanto hay datos para localizar la instalación. No afecta al primer
  // pintado, así que leerlo al hidratar no provoca diferencias con el HTML.
  const [shareTarget, setShareTarget] = useState<ShareTarget>(() =>
    typeof window === "undefined"
      ? { kind: "none" }
      : parseShareTarget(window.location.search),
  );
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  // Base mínima de la primera vista para la pantalla de carga. Sin ninguna
  // provincia cargada no hay precios que mostrar: cuenta como fallo crítico.
  // Recarga sin publicar cuenta como sin cargadores que mostrar.
  const fuelBoot: BootStepStatus =
    loadError !== null || (!loading && loadedProvinces === 0)
      ? "failed"
      : loading
        ? "loading"
        : "ready";
  const fuelBootError =
    fuelBoot !== "failed"
      ? null
      : (loadError ?? "No se pudo cargar ninguna provincia.");
  const chargingBoot: BootStepStatus =
    charging.state.status === "loading"
      ? "loading"
      : charging.state.status === "ready"
        ? "ready"
        : "failed";
  const provinceTotal = manifest?.province_count ?? null;
  const onBootStatusRef = useRef(onBootStatus);
  useEffect(() => {
    onBootStatusRef.current = onBootStatus;
  }, [onBootStatus]);
  useEffect(() => {
    onBootStatusRef.current?.({
      fuel: fuelBoot,
      fuelError: fuelBootError,
      fuelProvinces: {
        loaded: loadedProvinces,
        failed: failedProvinces.length,
        total: provinceTotal,
      },
      charging: chargingBoot,
      map: baseMapStatus,
    });
  }, [
    fuelBoot,
    fuelBootError,
    loadedProvinces,
    failedProvinces.length,
    provinceTotal,
    chargingBoot,
    baseMapStatus,
  ]);

  const unit = priceUnit(fuel);
  const brands = useMemo(() => getBrands(stations, fuel), [stations, fuel]);
  const { discounts } = useDiscounts();
  // Índice por identificador del conjunto completo: la selección, los
  // favoritos y los enlaces compartidos no dependen de los filtros.
  const stationsById = useMemo(
    () => new Map(stations.map((station) => [station.id, station])),
    [stations],
  );
  // Total del combustible elegido (precio válido), para «N de total».
  const fuelTotal = useMemo(
    () =>
      stations.reduce(
        (count, station) =>
          getStationPrice(station, fuel) === null ? count : count + 1,
        0,
      ),
    [stations, fuel],
  );
  const results = useMemo(
    () =>
      filterAndSortStations(
        stations,
        {
          fuel,
          search: deferredSearch,
          brand,
          minPrice: minPrice === "" ? null : Number(minPrice),
          maxPrice: maxPrice === "" ? null : Number(maxPrice),
          openAt: openNow ? openClock : null,
        },
        sort,
        userLocation,
      ),
    [
      stations,
      fuel,
      deferredSearch,
      brand,
      minPrice,
      maxPrice,
      openNow,
      openClock,
      sort,
      userLocation,
    ],
  );
  // Cargadores filtrados: la búsqueda es común; operador y conector, propios.
  // Se calculan aunque el tipo esté oculto, como las gasolineras, para que su
  // botón muestre cuántos hay; el mapa y la lista solo reciben los visibles.
  const chargingResults = useMemo(
    () =>
      chargingIndex
        ? matchChargingSites(
            chargingIndex.sites,
            { ...chargingFilters, search: deferredSearch },
            userLocation,
          )
        : NO_CHARGERS,
    [chargingIndex, chargingFilters, deferredSearch, userLocation],
  );
  const visibleChargers = showCharging ? chargingResults : NO_CHARGERS;
  useEffect(() => {
    if (baseMapStatus === "failed")
      trackAnalytics({
        event: "functional_error",
        page: "mapa",
        detail: "map",
      });
  }, [baseMapStatus]);
  useEffect(() => {
    if (!search.trim() || loading) return;
    // Espera a que termine la escritura; solo sale el tipo de búsqueda, nunca su texto.
    const timer = setTimeout(() => {
      if (showFuel && stations.length > 0 && results.length === 0)
        trackAnalytics({
          event: "search_empty",
          page: "mapa",
          detail: "stations",
        });
      if (showCharging && chargingIndex && chargingResults.length === 0)
        trackAnalytics({
          event: "search_empty",
          page: "mapa",
          detail: "charging",
        });
    }, 800);
    return () => clearTimeout(timer);
  }, [
    search,
    loading,
    showFuel,
    showCharging,
    stations.length,
    results.length,
    chargingIndex,
    chargingResults.length,
  ]);
  // Búsqueda por clave en el índice completo: la ficha sigue abierta aunque un
  // filtro deje de mostrar el cargador en el mapa.
  const chargingByKey = useMemo(
    () =>
      new Map<string, ChargingSiteSummary>(
        chargingIndex?.sites.map((site) => [site.key, site]) ?? [],
      ),
    [chargingIndex],
  );
  const selectedStation =
    selectedId && !isChargingKey(selectedId)
      ? (stationsById.get(selectedId) ?? null)
      : null;
  const selectedCharger = isChargingKey(selectedId)
    ? (chargingByKey.get(selectedId) ?? null)
    : null;
  const detailStation =
    detailId && !isChargingKey(detailId)
      ? (stationsById.get(detailId) ?? null)
      : null;
  const detailCharger = isChargingKey(detailId)
    ? (chargingByKey.get(detailId) ?? null)
    : null;
  // El ranking parte de los resultados ya filtrados. "Zona visible" espera a
  // que el mapa comunique sus límites en lugar de sustituirlos por España.
  const ranking = useMemo(
    () =>
      rankingScope === "visible" && mapBounds === null
        ? null
        : rankByPrice(
            results,
            fuel,
            RANKING_SIZE,
            rankingScope === "visible" ? mapBounds : null,
          ),
    [results, fuel, rankingScope, mapBounds],
  );
  // Ámbito geográfico del ranking: provincias de los resultados en la zona
  // visible o en todos los filtrados.
  const rankingArea = useMemo(() => {
    if (ranking === null || ranking.total === 0) return null;
    const names = provincesInScope(
      results,
      rankingScope === "visible" ? mapBounds : null,
    ).map(provinceLabel);
    return describeProvinces(names, manifest?.province_count ?? null);
  }, [ranking, results, rankingScope, mapBounds, manifest]);
  const rankPositions = useMemo(
    () =>
      new Map(
        ranking?.entries.map(({ station, position }) => [
          station.id,
          position,
        ]) ?? [],
      ),
    [ranking],
  );
  // Filtros del panel plegable; el número se muestra en su botón para que no
  // queden ocultos al cerrarlo.
  const fuelFilterCount = [brand, minPrice, maxPrice].filter(
    (value) => value !== "",
  ).length;
  const advancedFilterCount =
    (showFuel ? fuelFilterCount : 0) +
    (showCharging ? activeChargingFilterCount(chargingFilters) : 0);
  // Solo filtros de carburantes: ranking y mapa de calor no dependen de los
  // de recarga.
  const filtersActive = search.trim() !== "" || fuelFilterCount > 0 || openNow;
  // Contexto de las sugerencias: filtros por nombre, nunca el texto buscado ni
  // la ubicación (podrían identificar un lugar concreto).
  useFeedbackFilters(
    [
      `Combustible: ${FUEL_LABELS[fuel]}`,
      brand ? `Marca: ${brand}` : null,
      minPrice || maxPrice
        ? `Precio: ${minPrice || "…"}–${maxPrice || "…"}`
        : null,
      search.trim() ? "Búsqueda activa" : null,
      openNow ? "Solo abiertas ahora" : null,
      showFuel ? null : "Gasolineras ocultas",
      showCharging ? null : "Cargadores ocultos",
      chargingFilters.operator ? `Operador: ${chargingFilters.operator}` : null,
      chargingFilters.standard ? `Conector: ${chargingFilters.standard}` : null,
      chargingFilters.current !== "any"
        ? `Corriente: ${chargingFilters.current}`
        : null,
      chargingFilters.minPowerKw !== null
        ? `Potencia mínima: ${chargingFilters.minPowerKw} kW`
        : null,
      mapView === "heat" ? "Vista: mapa de calor" : null,
    ].filter((item): item is string => item !== null),
  );

  // Trabajo previo al primer uso del buscador: normalizar los textos y reunir
  // las sugerencias. Se hace con el navegador ocioso, por tramos, para no
  // retrasar el mapa ni la primera letra.
  const [suggestionsReady, setSuggestionsReady] = useState(false);
  useEffect(() => {
    if (loading) return;
    const sites = chargingIndex?.sites ?? [];
    return whenIdle(
      stations.length + sites.length,
      (start, end) => {
        const split = stations.length;
        if (start < split)
          warmSearchText(stations, start, Math.min(end, split));
        if (end > split)
          warmChargingText(sites, Math.max(0, start - split), end - split);
      },
      () => startTransition(() => setSuggestionsReady(true)),
    );
  }, [loading, stations, chargingIndex]);

  // Sugerencias locales: municipios, provincias, marcas y operadores de los
  // datos cargados. Se preparan una vez con la carga completa y se filtran con
  // el texto diferido para no frenar la escritura.
  const suggestionSources = useMemo(() => {
    if (!suggestionsReady) return [];
    const collector = new SuggestionCollector();
    for (const station of stations) {
      const province = provinceLabel(station.provinceName);
      collector.add("municipality", station.municipality, province, station);
      collector.add("province", province, null, station);
      // Solo marcas que venden el combustible elegido: son las que ofrece el
      // selector de marca y las que el filtro puede mostrar.
      if (station.brand && getStationPrice(station, fuel) !== null)
        collector.add("brand", station.brand, null, station);
    }
    for (const site of chargingIndex?.sites ?? []) {
      const province = chargingIndex?.provinces.get(site.provinceId)?.name;
      const label = province ? provinceLabel(province) : null;
      collector.add("municipality", site.municipality, label, site);
      if (label) collector.add("province", label, null, site);
      collector.add("operator", site.operator, null, site);
    }
    return collector.sources();
  }, [suggestionsReady, stations, chargingIndex, fuel]);
  const suggestions = useMemo(
    () => suggest(suggestionSources, deferredSearch, 5),
    [suggestionSources, deferredSearch],
  );

  function clearAllFilters() {
    trackAnalytics({ event: "filter_used", page: "mapa", detail: "reset" });
    setSearch("");
    setBrand("");
    setMinPrice("");
    setMaxPrice("");
    setOpenNow(false);
    setChargingFilters(DEFAULT_CHARGING_FILTERS);
    invalidatePlaces();
  }

  // Filtros activos a la vista: los de un tipo oculto no cuentan, igual que
  // en el recuento del botón «Filtros».
  const activeFilters: ActiveFilter[] = [
    search.trim() ? { id: "search", label: `Texto: «${search.trim()}»` } : null,
    showFuel && brand ? { id: "brand", label: `Marca: ${brand}` } : null,
    showFuel && openNow ? { id: "open", label: "Abiertas ahora" } : null,
    showFuel && (minPrice || maxPrice)
      ? {
          id: "price",
          label: `Precio: ${minPrice || "…"}–${maxPrice || "…"} ${unit}`,
        }
      : null,
    showCharging && chargingFilters.operator
      ? { id: "operator", label: `Operador: ${chargingFilters.operator}` }
      : null,
    showCharging && chargingFilters.standard
      ? {
          id: "standard",
          label: `Conector: ${standardLabel(chargingFilters.standard)}`,
        }
      : null,
    showCharging && chargingFilters.current !== "any"
      ? { id: "current", label: `Corriente: ${chargingFilters.current}` }
      : null,
    showCharging && chargingFilters.minPowerKw !== null
      ? { id: "power", label: `Desde ${formatKw(chargingFilters.minPowerKw)}` }
      : null,
  ].filter((item): item is ActiveFilter => item !== null);

  function clearFilter(id: string) {
    if (id === "search") {
      setSearch("");
      invalidatePlaces();
    } else if (id === "brand") {
      setBrand("");
      setPlaceStatus(null);
    } else if (id === "open") {
      setOpenNow(false);
    } else if (id === "price") {
      setMinPrice("");
      setMaxPrice("");
    } else if (id === "operator") {
      setChargingFilters((current) => ({ ...current, operator: "" }));
      setPlaceStatus(null);
    } else if (id === "standard")
      setChargingFilters((current) => ({ ...current, standard: "" }));
    else if (id === "current")
      setChargingFilters((current) => ({ ...current, current: "any" }));
    else if (id === "power")
      setChargingFilters((current) => ({ ...current, minPowerKw: null }));
  }

  // Elegir una sugerencia local: los lugares mueven el mapa (y el ranking de
  // la zona visible lo sigue); marcas y operadores pasan a ser un filtro. En
  // ambos casos el texto se retira para que no siga filtrando por palabras.
  function chooseSuggestion(suggestion: SearchSuggestion) {
    invalidatePlaces();
    setSearch("");
    if (suggestion.kind === "brand") {
      trackAnalytics({ event: "filter_used", page: "mapa", detail: "brand" });
      setShowFuel(true);
      setBrand(suggestion.label);
      setPlaceStatus(`Filtro aplicado: marca ${suggestion.label}.`);
      return;
    }
    if (suggestion.kind === "operator") {
      trackAnalytics({
        event: "filter_used",
        page: "mapa",
        detail: "charging",
      });
      setShowCharging(true);
      setChargingFilters((current) => ({
        ...current,
        operator: suggestion.label,
      }));
      setPlaceStatus(`Filtro aplicado: operador ${suggestion.label}.`);
      return;
    }
    recent.remember(suggestion.label);
    const bounds = suggestion.bounds!;
    setFlyTo((previous) => ({
      location: {
        latitude: (bounds.south + bounds.north) / 2,
        longitude: (bounds.west + bounds.east) / 2,
      },
      bounds,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
    setRankingScope("visible");
    setPlaceStatus(
      `Mapa centrado en ${suggestion.label}${suggestion.kind === "province" ? " (provincia)" : ""}.`,
    );
  }

  // Aplica el enlace compartido cuando la fuente de esa instalación está
  // lista. Si la gasolinera no vende el combustible elegido, se cambia a uno
  // principal que sí venda para que aparezca en el mapa. Después se retira el
  // parámetro de la dirección: recargar no vuelve a abrir la ficha.
  const chargingSettled = charging.state.status !== "loading";
  useEffect(() => {
    if (shareTarget.kind === "none") return;
    const forget = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("gasolinera");
      url.searchParams.delete("cargador");
      window.history.replaceState(window.history.state, "", url);
    };
    /* eslint-disable react-hooks/set-state-in-effect -- aplica un dato externo (la dirección) cuando llegan los datos asíncronos */
    if (shareTarget.kind === "invalid") {
      forget();
      setShareTarget({ kind: "none" });
      setShareNotice(
        "El enlace compartido no es válido. Puedes buscar la instalación por su nombre, dirección o municipio.",
      );
      return;
    }
    const { key, type } = shareTarget;
    if (type === "fuel" ? loading : !chargingSettled) return;
    const station = type === "fuel" ? stationsById.get(key) : undefined;
    const site = type === "charging" ? chargingByKey.get(key) : undefined;
    if (type === "charging" && !site && chargingIndex?.discovery) {
      setShareNotice(
        "No se pudo verificar el cargador del enlace con los datos de respaldo. Se conserva el enlace para volver a intentarlo cuando regrese RIPREE.",
      );
      return;
    }
    setShareTarget({ kind: "none" });
    const resolution = resolveSharedInstallation(type, {
      found: Boolean(station ?? site),
      sourceFailed: type === "fuel" ? Boolean(loadError) : !chargingIndex,
      partial: failedProvinces.length > 0,
    });
    // Con datos incompletos el enlace se queda en la URL: recargar reintenta.
    if (resolution.kind !== "retry") forget();
    if (resolution.kind !== "open") {
      setShareNotice(resolution.message);
      return;
    }
    if (station) {
      setShowFuel(true);
      if (getStationPrice(station, fuel) === null) {
        const sold = PRIMARY_FUELS.find(
          (code) => getStationPrice(station, code) !== null,
        );
        if (sold) {
          setFuel(sold);
          setFuelChoice(sold);
        }
      }
    } else {
      setShowCharging(true);
    }
    setShareNotice(null);
    setSheetExpanded(true);
    focusRequest.current = { to: "detail" };
    setOverlapKeys(null);
    setSelectedId(key);
    setDetailId(key);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [
    shareTarget,
    loading,
    loadError,
    failedProvinces,
    chargingSettled,
    chargingIndex,
    stationsById,
    chargingByKey,
    fuel,
  ]);

  // Escala del mapa de calor: P5–P95 de la superficie nacional del combustible.
  // Solo depende de las estaciones cargadas y del combustible, así que no
  // cambia al filtrar ni al mover el mapa. Espera a la carga completa para que
  // no varíe mientras llegan provincias.
  // Se calcula tras la carga, una vez por combustible: la usan el mapa de
  // calor, el color de cada estación y la ficha. Fuera de la vista de calor va
  // en un render diferido, para no retrasar el primer pintado ni el cambio de
  // combustible; en la vista de calor es inmediata, como siempre.
  const dataReady = !loading && !loadError;
  const deferredFuel = useDeferredValue(fuel);
  const deferredReady = useDeferredValue(dataReady);
  const scaleFuel = mapView === "heat" ? fuel : deferredFuel;
  const scaleReady = mapView === "heat" ? dataReady : deferredReady;
  const computedHeatmap = useMemo(
    () =>
      scaleReady && dataReady ? buildPriceHeatmap(stations, scaleFuel) : null,
    [scaleReady, dataReady, stations, scaleFuel],
  );
  // Mientras se recalcula tras cambiar de combustible no se usa la anterior.
  const nationalHeatmap =
    computedHeatmap?.fuel === fuel ? computedHeatmap : null;
  // Media nacional del combustible, solo con la carga completa: con
  // provincias caídas no sería la media de España.
  const nationalMean = useMemo(() => {
    if (loading || loadError || failedProvinces.length > 0) return null;
    const prices = stations.flatMap((station) => {
      const price = getStationPrice(station, fuel);
      return price !== null && price > 0 ? [price] : [];
    });
    return summarizePrices(prices)?.mean ?? null;
  }, [loading, loadError, failedProvinces, stations, fuel]);
  // Las estaciones representadas son las de la lista (combustible y filtros).
  // El valor diferido evita que escribir en la búsqueda espere al recálculo.
  const deferredResults = useDeferredValue(results);
  const heatmap = useMemo(
    () =>
      nationalHeatmap && mapView === "heat"
        ? buildFilteredHeatmap(nationalHeatmap, deferredResults, filtersActive)
        : null,
    [nationalHeatmap, mapView, deferredResults, filtersActive],
  );
  const listKey = [fuel, search, brand, minPrice, maxPrice, openNow, sort].join(
    "|",
  );
  const visibleCount = listSize.key === listKey ? listSize.count : RESULT_LIMIT;
  const rankingContext = describeRanking({
    waitingForData: loading && stations.length === 0,
    ranking,
    rankingScope,
    fuel,
    filtersActive,
    area: rankingArea,
  });
  const stale = manifest !== null && isStale(manifest.retrieved_at);

  function changeFuel(nextFuel: FuelCode) {
    trackAnalytics({ event: "filter_used", page: "mapa", detail: "fuel" });
    setFuelChoice(nextFuel);
    startTransition(() => {
      setFuel(nextFuel);
      setBrand("");
      setSelectedId(null);
    });
  }

  // Abre la ficha desde la lista, el ranking o el mapa. El foco acompaña a la
  // vista: sin esto, el siguiente Tab volvería a la lista y un lector de
  // pantalla no anunciaría la ficha.
  function selectStation(stationId: string) {
    if (stationId === selectedId) {
      document.getElementById("station-detail-title")?.focus({
        preventScroll: true,
      });
      return;
    }
    focusRequest.current = { to: "detail" };
    setOverlapKeys(null);
    setSelectedId(stationId);
    setDetailId(stationId);
  }

  // Varias instalaciones en un punto: se elige en el panel, sin fusionarlas.
  function chooseAmong(keys: string[]) {
    focusRequest.current = { to: "overlap" };
    setSelectedId(null);
    setOverlapKeys(keys);
    setSheetExpanded(true);
  }

  function closeOverlap() {
    setOverlapKeys(null);
    focusRequest.current = { to: "entry" };
  }

  async function searchPlaces() {
    const text = search.trim();
    if (!searchAddress) {
      setPlaceStatus(
        "La búsqueda de direcciones no está disponible; la búsqueda local sí.",
      );
      return;
    }
    if (text.length < 3) {
      setPlaceStatus("Escribe al menos 3 letras para buscar una dirección.");
      return;
    }
    const request = ++placeRequest.current;
    setPlaces(null);
    setPlaceStatus("Buscando direcciones…");
    try {
      const found = await searchAddress(text);
      if (request !== placeRequest.current) return;
      setPlaces(found);
      setPlaceStatus(
        found.length === 0 ? "No se encontró ninguna dirección." : null,
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (request !== placeRequest.current) return;
      setPlaces(null);
      setPlaceStatus(
        "No se pudo buscar la dirección. La búsqueda local sigue disponible.",
      );
    }
  }

  function goToPlace(place: AddressSuggestion) {
    recent.remember(search);
    setFlyTo((previous) => ({
      location: place.location,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
    setPlaces(null);
    setPlaceStatus(`Mapa centrado en ${place.label}.`);
    // El texto era una dirección: si se quedara, la búsqueda local ocultaría
    // las instalaciones de alrededor.
    setSearch("");
  }

  // Vuelve a la vista anterior (lista o repostaje) y le devuelve el foco.
  function closeDetail() {
    if (!selectedId) return;
    focusRequest.current = refuelOpen
      ? { to: "refuel" }
      : { to: "row", stationId: selectedId };
    setSelectedId(null);
  }

  function openRefuel() {
    setRefuelOpen(true);
    setSheetExpanded(true);
    focusRequest.current = { to: "refuel" };
  }

  function closeRefuel() {
    setRefuelOpen(false);
    setRefuelFocusId(null);
    focusRequest.current = { to: "entry" };
  }

  // El foco se mueve justo después de pintar la vista nueva, sin esperar a un
  // fotograma: la ficha al abrirla y la fila de origen al volver.
  useEffect(() => {
    const request = focusRequest.current;
    if (request === null) return;
    focusRequest.current = null;
    if (request.to === "detail") {
      document
        .getElementById("station-detail-title")
        ?.focus({ preventScroll: true });
    } else if (request.to === "overlap") {
      document.getElementById("overlap-title")?.focus({ preventScroll: true });
    } else if (request.to === "refuel") {
      document.getElementById("refuel-title")?.focus({ preventScroll: true });
    } else if (request.to === "entry") {
      document.getElementById("refuel-entry")?.focus({ preventScroll: true });
    } else {
      document
        .querySelector<HTMLElement>(
          `[data-station-row="${CSS.escape(request.stationId)}"], [data-charging-row="${CSS.escape(request.stationId)}"]`,
        )
        ?.focus();
    }
  }, [selectedId, refuelOpen, overlapKeys]);

  /** `cheapest`: además centra el mapa y muestra las más baratas de esa zona. */
  function requestLocation(cheapest = false) {
    if (!("geolocation" in navigator)) {
      setLocationStatus("Este navegador no ofrece geolocalización.");
      return;
    }
    setLocationStatus("Solicitando permiso de ubicación…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        if (!cheapest) {
          setSort("distance");
          setLocationStatus("Ubicación disponible solo durante esta visita.");
          return;
        }
        setSort("price");
        setRankingScope("visible");
        setLocationStatus("Las más baratas de la zona que ves en el mapa.");
        const { latitude, longitude } = position.coords;
        // Unos 5 km a cada lado: más cerca apenas habría qué comparar.
        const reach = 0.045;
        setFlyTo((previous) => ({
          location: { latitude, longitude },
          bounds: {
            south: latitude - reach,
            north: latitude + reach,
            west: longitude - reach * 1.35,
            east: longitude + reach * 1.35,
          },
          nonce: (previous?.nonce ?? 0) + 1,
        }));
        setSheetExpanded(true);
        document
          .getElementById("ranking-title")
          ?.scrollIntoView({ block: "start" });
      },
      () =>
        setLocationStatus(
          "No se pudo obtener la ubicación. Puedes seguir ordenando por precio.",
        ),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  const fuelStatus = describeFuelStatus({
    loading,
    loadError,
    loadedProvinces,
    provinceCount: manifest?.province_count ?? null,
    failedProvinces: failedProvinces.length,
    stationCount: stations.length,
  });
  const dataStatus = fuelStatus.text;
  const fuelStatusStyle = statusStyle(fuelStatus.tone);
  const chargingStatusText = describeChargingStatus(
    charging.state.status === "ready"
      ? { status: "ready", siteCount: charging.state.index.sites.length }
      : { status: charging.state.status },
  );
  const chargingStatus = {
    text: chargingStatusText.text,
    ...statusStyle(chargingStatusText.tone),
  };
  // La carga ya se anuncia sobre el mapa: en móvil solo se ven los problemas.
  const statusOk = ![fuelStatus.tone, chargingStatusText.tone].some(
    (tone) => tone === "error" || tone === "partial",
  );
  const showDetail = selectedStation !== null || selectedCharger !== null;
  const showOverlap = overlapKeys !== null && !showDetail;
  const overlapItems: OverlapItem[] = (overlapKeys ?? []).flatMap(
    (key): OverlapItem[] => {
      if (isChargingKey(key)) {
        const site = chargingByKey.get(key);
        return site
          ? [
              {
                key,
                kind: "charging",
                title: site.name ?? site.operator,
                subtitle: [
                  site.operator,
                  site.groups.length
                    ? `hasta ${formatKw(site.maxPowerKw)}`
                    : "potencia no confirmada",
                ]
                  .filter(Boolean)
                  .join(", "),
              },
            ]
          : [];
      }
      const station = stationsById.get(key);
      const price = station ? getStationPrice(station, fuel) : null;
      return station
        ? [
            {
              key,
              kind: "fuel",
              title: station.brand ?? "Sin rótulo",
              subtitle: `${station.address}${price !== null ? `, ${formatPrice(price)} ${unit}` : ""}`,
            },
          ]
        : [];
    },
  );
  // Pestañas de la lista: un tipo oculto no tiene pestaña; «Favoritos»
  // siempre está disponible. Con un solo tipo activo, la lista es la suya.
  const typeTabs: [ResultsTab, string][] = [
    ...(showFuel ? [["fuel", "Gasolineras"] as [ResultsTab, string]] : []),
    ...(showCharging && chargingIndex
      ? [["charging", "Cargadores"] as [ResultsTab, string]]
      : []),
  ];
  const resultsTabs: [ResultsTab, string][] = [
    ...typeTabs,
    [
      "favorites",
      favorites.keys.length > 0
        ? `Favoritos (${favorites.keys.length})`
        : "Favoritos",
    ],
  ];
  const activeTab: ResultsTab =
    resultsTab === "favorites" || typeTabs.some(([tab]) => tab === resultsTab)
      ? resultsTab
      : (typeTabs[0]?.[0] ?? "favorites");
  const chargingList = useMemo(
    () =>
      activeTab === "charging"
        ? sortChargingResults(visibleChargers, userLocation)
        : NO_CHARGERS,
    [activeTab, visibleChargers, userLocation],
  );
  const resultsCount =
    activeTab === "favorites"
      ? null
      : activeTab === "fuel"
        ? {
            shown: results.length,
            total: loading ? null : fuelTotal,
            noun: "gasolineras",
          }
        : {
            shown: visibleChargers.length,
            total: chargingIndex?.sites.length ?? null,
            noun: "cargadores",
          };
  const favoritesFuelState: FavoritesSourceState = loadError
    ? "failed"
    : loading
      ? "loading"
      : failedProvinces.length > 0
        ? "partial"
        : "ready";
  const favoritesChargingState: FavoritesSourceState =
    charging.state.status === "loading"
      ? "loading"
      : chargingIndex
        ? chargingIndex.discovery
          ? "discovery"
          : "ready"
        : "failed";
  const chargingListKey = [
    search,
    chargingFilters.operator,
    chargingFilters.standard,
    chargingFilters.current,
    chargingFilters.minPowerKw,
    userLocation !== null,
  ].join("|");
  const chargingVisibleCount =
    chargingListSize.key === chargingListKey
      ? chargingListSize.count
      : RESULT_LIMIT;
  const showRefuel = refuelOpen && !showDetail;
  const refuelOnMap = refuelOpen ? refuelMap : null;

  return (
    <main
      id="contenido"
      data-sheet-expanded={sheetExpanded}
      className="map-workspace relative h-[calc(100dvh-var(--header-h)-var(--tabbar-h)-env(safe-area-inset-bottom))] overflow-hidden md:h-[calc(100dvh-var(--header-h))]"
    >
      {/* Panel: en escritorio, columna fija junto al mapa; en móvil, hoja
          inferior sobre el mapa. Primero en el documento: el orden de lectura
          es buscar → resultados → ficha; el mapa es una región aparte. */}
      <aside
        ref={sheetRef}
        aria-label="Buscar y filtrar instalaciones"
        data-expanded={sheetExpanded}
        onFocusCapture={(event) => {
          // El contenido de la hoja asomada puede quedar recortado. Al entrar
          // en él con teclado (o al tocar la búsqueda), se muestra completo.
          if (
            window.matchMedia("(max-width: 47.999rem)").matches &&
            !event.target.closest("[data-sheet-toggle]")
          ) {
            setSheetExpanded(true);
          }
        }}
        className="map-sheet border-line bg-side absolute inset-x-0 bottom-0 z-20 flex h-[calc(100%-3.5rem)] flex-col overflow-hidden rounded-t-[1.375rem] shadow-[0_-12px_30px_-16px_rgb(15_29_46/40%)] md:top-3 md:right-auto md:bottom-3 md:left-3 md:h-auto md:w-[var(--panel-w)] md:rounded-[1.25rem] md:shadow-[0_0_0_1px_rgb(15_29_46/7%),0_12px_32px_rgb(15_29_46/14%)]"
      >
        <span data-peek-probe aria-hidden="true" className="sheet-peek-probe" />
        {/* Asa de la hoja (solo móvil): se toca o se arrastra. */}
        <button
          type="button"
          onClick={() => setSheetExpanded((open) => !open)}
          aria-expanded={sheetExpanded}
          data-sheet-toggle
          className="group relative z-10 -mb-4 flex h-11 w-full shrink-0 items-start justify-center pt-2 md:hidden"
        >
          <span
            aria-hidden="true"
            className="h-1 w-10 rounded-full bg-[rgb(15_29_46/20%)] transition-colors group-active:bg-[rgb(15_29_46/35%)]"
          />
          <span className="sr-only">
            {sheetExpanded
              ? "Reducir el panel para ver el mapa"
              : "Ampliar el panel de resultados"}
          </span>
        </button>

        {/* Recorta las vistas ocultas, desplazadas 2 rem a los lados. `clip` y
            no `hidden`: un contenedor oculto aún se desplaza al enfocar o al
            llevar un elemento a la vista, y movía el panel en horizontal. */}
        <div className="relative min-h-0 flex-1 overflow-clip">
          {/* Vista 1: lista. Sale hacia la izquierda al abrir una ficha. */}
          <section
            aria-labelledby="map-title"
            className="panel-view"
            data-state={
              showDetail || refuelOpen || showOverlap ? "hidden-left" : "shown"
            }
            inert={showDetail || refuelOpen || showOverlap}
          >
            <div className="panel-scroll">
              {/* Presentación y estado de los datos */}
              <div className="map-intro flex flex-col gap-2.5 px-5 md:pt-5 md:pb-4">
                {/* En móvil, el primer pantallazo es para buscar: el título queda
                    para lectores de pantalla. */}
                <div className="max-md:sr-only">
                  <h1
                    id="map-title"
                    className="text-ink text-[1.375rem] leading-[1.1] font-extrabold tracking-[-0.025em] md:text-[1.5rem]"
                  >
                    Gasolineras y cargadores
                  </h1>
                  <p className="text-muted mt-1 text-[0.875rem]">
                    Precios oficiales de carburantes y puntos de recarga
                  </p>
                </div>
                <div
                  className={`flex flex-wrap gap-1.5 ${statusOk ? "max-md:sr-only" : ""}`}
                  aria-live="polite"
                >
                  <span
                    className={`num optical inline-flex items-center gap-2 self-start rounded-full px-2.5 py-1 text-[0.8125rem] font-extrabold ${fuelStatusStyle.tone}`}
                    data-fuel-status={fuelStatus.tone}
                  >
                    <span
                      className={`-mt-0.5 size-1.5 rounded-full ${fuelStatusStyle.dot}`}
                      aria-hidden="true"
                    />
                    {dataStatus}
                  </span>
                  <span
                    className={`num optical inline-flex items-center gap-2 self-start rounded-full px-2.5 py-1 text-[0.8125rem] font-extrabold ${chargingStatus.tone}`}
                    data-charging-status={charging.state.status}
                  >
                    <span
                      className={`-mt-0.5 size-1.5 rounded-full ${chargingStatus.dot}`}
                      aria-hidden="true"
                    />
                    {chargingStatus.text}
                  </span>
                </div>

                {chargingIndex?.discovery ? (
                  <div
                    className={noticeClass}
                    role="status"
                    data-charging-discovery
                  >
                    <AlertIcon
                      className="mt-px size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p>
                      <strong>Recarga en modo reducido (DGT).</strong> Datos del{" "}
                      <time dateTime={chargingIndex.discovery.reportedAt}>
                        {formatRetrievedAt(chargingIndex.discovery.reportedAt)}
                      </time>
                      . Las fichas son resumidas y el planificador eléctrico no
                      está disponible. Conservamos tus favoritos y preferencias.
                    </p>
                  </div>
                ) : null}
                {stale ? (
                  <div className={noticeClass} role="status">
                    <AlertIcon className="mt-px size-4 shrink-0 text-amber-600" />
                    <p>
                      Estos datos se descargaron hace más de 48 horas. Comprueba
                      su antigüedad antes de tomar una decisión.
                    </p>
                  </div>
                ) : null}
                {failedProvinces.length > 0 ? (
                  <div className={noticeClass} role="alert">
                    <AlertIcon className="mt-px size-4 shrink-0 text-amber-600" />
                    <p>
                      No se pudieron cargar {failedProvinces.length} provincias.
                      Los resultados visibles están incompletos.
                    </p>
                  </div>
                ) : null}
                {shareNotice ? (
                  <div className={noticeClass} role="status">
                    <AlertIcon className="mt-px size-4 shrink-0 text-amber-600" />
                    <p className="min-w-0 flex-1">{shareNotice}</p>
                    <button
                      type="button"
                      className="link-action press -my-2 min-h-11 shrink-0 px-1"
                      onClick={() => setShareNotice(null)}
                    >
                      Cerrar
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Buscar y filtrar */}
              <section
                aria-labelledby="filters-title"
                className="map-filters flex flex-col gap-3 px-5 pt-2 pb-5 shadow-[inset_0_1px_0_var(--line-soft)]"
              >
                <form
                  role="search"
                  className="relative"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void searchPlaces();
                  }}
                >
                  <label htmlFor="station-search" className="sr-only">
                    Estación, operador, dirección o municipio
                  </label>
                  <SearchIcon className="text-muted pointer-events-none absolute top-1/2 left-3.5 size-[1.125rem] -translate-y-1/2" />
                  <input
                    id="station-search"
                    type="search"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      invalidatePlaces();
                    }}
                    className="control pr-[5.75rem] pl-10"
                    placeholder="Ciudad o gasolinera"
                    autoComplete="off"
                    aria-describedby="station-search-hint"
                  />
                  <button
                    type="submit"
                    className="search-submit press"
                    aria-label="Buscar una dirección o un lugar"
                  >
                    Buscar
                  </button>
                </form>
                <p
                  id="station-search-hint"
                  className="text-muted -mt-1.5 text-[0.75rem] leading-4 empty:hidden"
                  role="status"
                  aria-live="polite"
                >
                  {placeStatus ??
                    (search.trim()
                      ? "«Buscar» consulta además direcciones en un servicio externo."
                      : null)}
                </p>
                {!search.trim() && (
                  <RecentSearches
                    recent={recent}
                    onRepeat={(value) => {
                      invalidatePlaces();
                      setSearch(value);
                    }}
                  />
                )}
                <SearchSuggestions
                  suggestions={
                    search.trim().length >= 2 && deferredSearch === search
                      ? suggestions
                      : []
                  }
                  onChoose={chooseSuggestion}
                />
                {places && places.length > 0 ? (
                  <div className="-mt-1 flex flex-col gap-1">
                    <h3
                      id="address-results-title"
                      className="text-muted text-[0.75rem] font-bold"
                    >
                      Direcciones del servicio externo
                    </h3>
                    <ul
                      aria-labelledby="address-results-title"
                      className="-mx-2.5 flex flex-col"
                    >
                      {places.map((place) => (
                        <li key={`${place.label}-${place.location.latitude}`}>
                          <button
                            type="button"
                            onClick={() => goToPlace(place)}
                            className="station-row flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[0.875rem]"
                          >
                            <PinIcon className="text-muted size-4 shrink-0" />
                            <span className="min-w-0 truncate">
                              {place.label}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <GeoapifyAttribution className="text-muted text-[0.6875rem]" />
                  </div>
                ) : null}

                {showFuel ? (
                  <>
                    <Segmented
                      name="fuel"
                      legend="Combustible"
                      options={FUEL_OPTIONS}
                      value={fuelChoice}
                      onChange={changeFuel}
                    />
                    <div>
                      <button
                        type="button"
                        onClick={() => requestLocation(true)}
                        className="btn btn-primary min-h-12 w-full"
                      >
                        <LocateIcon className="size-4" />
                        <span className="optical">
                          Las más baratas cerca de mí
                        </span>
                      </button>
                      {locationStatus ? (
                        <p
                          className="text-ink-2 mt-1.5 text-[0.75rem] leading-4"
                          role="status"
                        >
                          {locationStatus}
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <h2
                    id="filters-title"
                    className="text-ink optical text-[0.9375rem] font-extrabold tracking-[-0.01em] whitespace-nowrap max-[359px]:sr-only"
                  >
                    Afinar la búsqueda
                  </h2>
                  <div className="flex items-center gap-3">
                    {/* Móvil: el resto de filtros se pliega para que el mapa
                        quede a la vista. En escritorio no hace falta. El
                        área táctil se amplía hasta 44 px de alto. */}
                    <button
                      type="button"
                      aria-expanded={filtersOpen}
                      aria-controls="advanced-filters"
                      onClick={() => setFiltersOpen((open) => !open)}
                      className={`filter-toggle press relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-extrabold transition-colors duration-150 ${filtersOpen ? "border-ink bg-ink text-white" : "text-ink-2 border-[rgb(15_29_46/14%)] bg-white"}`}
                    >
                      <SlidersIcon className="size-3.5" />
                      <span className="optical">Filtros</span>
                      {advancedFilterCount > 0 ? (
                        <>
                          <span className="sr-only">
                            , {advancedFilterCount} activos
                          </span>
                          <span
                            aria-hidden="true"
                            className="bg-accent num inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full px-1.5 pt-px text-[0.6875rem] font-extrabold text-white"
                          >
                            {advancedFilterCount}
                          </span>
                        </>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className="link-action press disabled:text-muted disabled:no-underline"
                      onClick={clearAllFilters}
                      disabled={activeFilters.length === 0}
                    >
                      Limpiar filtros
                    </button>
                  </div>
                </div>

                <ActiveFilters filters={activeFilters} onClear={clearFilter} />

                <InstallationToggles
                  showFuel={showFuel}
                  showCharging={showCharging}
                  chargingAvailable={chargingIndex !== null}
                  fuelCount={loading ? null : results.length}
                  fuelTotal={loading ? null : fuelTotal}
                  chargingCount={chargingIndex ? chargingResults.length : null}
                  chargingTotal={
                    chargingIndex ? chargingIndex.sites.length : null
                  }
                  onToggleFuel={() => {
                    trackAnalytics({
                      event: "filter_used",
                      page: "mapa",
                      detail: "layers",
                    });
                    setShowFuel((value) => !value);
                  }}
                  onToggleCharging={() => {
                    trackAnalytics({
                      event: "filter_used",
                      page: "mapa",
                      detail: "layers",
                    });
                    setShowCharging((value) => !value);
                  }}
                />
                {!showFuel && !(showCharging && chargingIndex) ? (
                  <p className="text-muted text-[0.8125rem]" role="status">
                    Activa al menos un tipo de instalación para verlas en el
                    mapa.
                  </p>
                ) : null}

                {showFuel ? (
                  <>
                    <button
                      type="button"
                      aria-pressed={openNow}
                      aria-describedby="open-now-hint"
                      className="open-now-toggle press"
                      onClick={() => {
                        // Sin evento de analítica: el catálogo cerrado (ADR
                        // 0014) no lo incluye y ampliarlo exige otra ADR.
                        setOpenClock(new Date());
                        setOpenNow((value) => !value);
                      }}
                    >
                      <ClockIcon className="size-4" />
                      <span className="optical">Abiertas ahora</span>
                    </button>
                    <p id="open-now-hint" className="sr-only">
                      Según el horario que cada gasolinera comunica a MITECO,
                      con su hora local y sin festivos. Las de horario no
                      reconocido no aparecen.
                    </p>
                  </>
                ) : null}

                {/* Cerrado solo se oculta: los valores se conservan. */}
                <div
                  id="advanced-filters"
                  className={`grid grid-cols-2 gap-x-3 gap-y-4 ${filtersOpen ? "" : "hidden"}`}
                >
                  {showFuel ? (
                    <>
                      <div>
                        <label htmlFor="brand" className={fieldLabel}>
                          Marca
                        </label>
                        <BrandSelect
                          id="brand"
                          open={filtersOpen}
                          brands={brands}
                          value={brand}
                          onChange={(next) => {
                            trackAnalytics({
                              event: "filter_used",
                              page: "mapa",
                              detail: "brand",
                            });
                            setBrand(next);
                            setPlaceStatus(null);
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="sort" className={fieldLabel}>
                          Ordenar por
                        </label>
                        <select
                          id="sort"
                          value={sort}
                          onChange={(event) => {
                            trackAnalytics({
                              event: "filter_used",
                              page: "mapa",
                              detail: "sort",
                            });
                            setSort(event.target.value as StationSort);
                          }}
                          className="control"
                        >
                          <option value="price">Precio más bajo</option>
                          <option value="distance" disabled={!userLocation}>
                            Distancia
                          </option>
                        </select>
                      </div>

                      <fieldset className="col-span-2">
                        <legend className={fieldLabel}>
                          Rango de precio
                          <span aria-hidden="true" className="font-medium">
                            {" "}
                            ({unit})
                          </span>
                          <span className="sr-only">
                            {" "}
                            en {PRICE_UNIT_NAMES[unit]}
                          </span>
                        </legend>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label htmlFor="min-price" className="sr-only">
                              Precio mínimo
                            </label>
                            <input
                              id="min-price"
                              type="number"
                              min="0"
                              step="0.001"
                              inputMode="decimal"
                              value={minPrice}
                              onChange={(event) => {
                                trackAnalytics({
                                  event: "filter_used",
                                  page: "mapa",
                                  detail: "price",
                                });
                                setMinPrice(event.target.value);
                              }}
                              className="control num"
                              placeholder="Mínimo"
                            />
                          </div>
                          <div>
                            <label htmlFor="max-price" className="sr-only">
                              Precio máximo
                            </label>
                            <input
                              id="max-price"
                              type="number"
                              min="0"
                              step="0.001"
                              inputMode="decimal"
                              value={maxPrice}
                              onChange={(event) => {
                                trackAnalytics({
                                  event: "filter_used",
                                  page: "mapa",
                                  detail: "price",
                                });
                                setMaxPrice(event.target.value);
                              }}
                              className="control num"
                              placeholder="Máximo"
                            />
                          </div>
                        </div>
                      </fieldset>
                    </>
                  ) : null}

                  {showCharging && chargingIndex ? (
                    <ChargingFilterFields
                      sites={chargingIndex.sites}
                      filters={chargingFilters}
                      onChange={(filters) => {
                        trackAnalytics({
                          event: "filter_used",
                          page: "mapa",
                          detail: "charging",
                        });
                        setChargingFilters(filters);
                      }}
                    />
                  ) : null}

                  <div className="col-span-2">
                    <button
                      type="button"
                      onClick={() => requestLocation()}
                      aria-pressed={userLocation !== null}
                      className={`btn w-full ${userLocation ? "bg-positive-soft text-positive-strong" : "btn-soft"}`}
                    >
                      <LocateIcon className="size-4" />
                      <span className="optical">
                        {userLocation
                          ? "Ubicación activada"
                          : "Usar mi ubicación"}
                      </span>
                    </button>
                    <p
                      className={`mt-1.5 min-h-4 text-[0.75rem] leading-4 ${userLocation ? "text-positive-strong font-bold" : "text-muted"}`}
                      role="status"
                      aria-live="polite"
                    >
                      {locationStatus ??
                        "Solo se solicitará permiso al pulsar el botón."}
                    </p>
                  </div>
                </div>

                {showFuel ? <DiscountsEditor brands={brands} /> : null}
                <details className="dataset-details basis-full">
                  <summary>Origen y antigüedad del dato</summary>
                  {manifest ? (
                    <p className="num text-muted text-[0.8125rem] leading-[1.15rem]">
                      Carburantes, descarga{" "}
                      {formatRetrievedAt(manifest.retrieved_at)}. MITECO:{" "}
                      {manifest.source.reported_at.raw} (zona no indicada).
                    </p>
                  ) : null}
                  {chargingIndex ? (
                    <p className="num text-muted mt-1 text-[0.8125rem] leading-[1.15rem]">
                      {chargingIndex.discovery ? (
                        <>
                          Recarga, DGT (DATEX II). Publicación{" "}
                          <time dateTime={chargingIndex.discovery.reportedAt}>
                            {formatRetrievedAt(
                              chargingIndex.discovery.reportedAt,
                            )}
                          </time>
                          .
                        </>
                      ) : (
                        <>
                          Recarga, descarga{" "}
                          {formatRetrievedAt(chargingIndex.retrievedAt)} del
                          registro RIPREE (CC BY 4.0). Sin precios ni
                          disponibilidad.
                        </>
                      )}
                    </p>
                  ) : null}
                </details>
              </section>

              <AnalyticsInvite className="mx-5 mt-1 mb-4" />

              {/* Ranking por precio (solo carburantes). Va justo después de
                  los filtros para no obligar a desplazarse. */}
              {showFuel ? (
                <section
                  aria-labelledby="ranking-title"
                  className="map-ranking flex flex-col gap-3 px-5 pt-4 pb-5 shadow-[inset_0_1px_0_var(--line-soft)]"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <h2
                      id="ranking-title"
                      className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
                    >
                      Ranking por precio
                    </h2>
                    <span className="text-muted text-[0.75rem]">
                      Top {RANKING_SIZE} · {FUEL_LABELS[fuel]} · {unit}
                    </span>
                  </div>
                  <Segmented
                    name="ranking-scope"
                    legend="Ámbito del ranking"
                    options={RANKING_SCOPES}
                    value={rankingScope}
                    onChange={setRankingScope}
                    className="seg-sm"
                  />
                  <p
                    className="num text-muted text-[0.8125rem] leading-[1.15rem]"
                    aria-live="polite"
                  >
                    {rankingContext}
                  </p>
                  {manifest ? (
                    <p
                      className={`num text-[0.75rem] leading-4 ${stale ? "font-bold text-amber-800" : "text-muted"}`}
                    >
                      {stale
                        ? `Precios comunicados a MITECO hasta el ${manifest.source.reported_at.raw}: no son los actuales.`
                        : `Precios comunicados a MITECO hasta el ${manifest.source.reported_at.raw}.`}
                      {userLocation
                        ? " Distancias en línea recta, no por carretera."
                        : null}
                    </p>
                  ) : null}
                  {ranking && ranking.entries.length > 0 ? (
                    <ol className="-mx-2.5" aria-label="Estaciones más baratas">
                      {ranking.entries.map(({ station, price, position }) => {
                        const selected = selectedId === station.id;
                        return (
                          <li key={`${station.provinceId}-${station.id}`}>
                            <button
                              type="button"
                              onClick={() => selectStation(station.id)}
                              onPointerEnter={mouseOnly(() =>
                                setHoveredId(station.id),
                              )}
                              onPointerLeave={mouseOnly(() =>
                                setHoveredId(null),
                              )}
                              aria-pressed={selected}
                              data-hot={hoveredId === station.id}
                              className={`station-row grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${selected ? "bg-accent-soft" : ""}`}
                            >
                              <RankBadge position={position} />
                              <BrandMark
                                identity={getBrandIdentity(station.brand)}
                              />
                              <span className="min-w-0">
                                <span className="text-ink optical block truncate text-[0.9375rem] leading-tight font-bold">
                                  {station.brand ?? "Sin rótulo"}
                                </span>
                                <span className="text-muted mt-0.5 block truncate text-[0.8125rem]">
                                  {placeLabel(station)}
                                  {station.distanceKm !== null ? (
                                    <span className="num text-accent-strong font-bold">
                                      {`, ${formatStraightDistance(station.distanceKm)}`}
                                      <span className="sr-only">
                                        {" "}
                                        en línea recta
                                      </span>
                                    </span>
                                  ) : null}
                                </span>
                              </span>
                              <span className="num text-positive optical text-right text-[1.25rem] leading-none font-extrabold tracking-[-0.025em]">
                                {formatPrice(price)}
                                <PriceUnitLabel unit={unit} visuallyHidden />
                                <DiscountedLine
                                  price={price}
                                  discount={discountFor(
                                    discounts,
                                    station.brand,
                                  )}
                                />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : null}
                </section>
              ) : null}

              {/* Acceso al cálculo de repostaje con ahorro neto */}
              <section
                aria-labelledby="refuel-entry-title"
                className="flex flex-col gap-2.5 px-5 pt-4 pb-5 shadow-[inset_0_1px_0_var(--line-soft)]"
              >
                <div>
                  <h2
                    id="refuel-entry-title"
                    className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
                  >
                    ¿Compensa desplazarse?
                  </h2>
                  <p className="text-muted mt-0.5 text-[0.8125rem] leading-[1.15rem]">
                    Ahorro neto cerca de ti, o dónde y cuánto repostar en un
                    viaje.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    id="refuel-entry"
                    type="button"
                    className="btn btn-soft"
                    onClick={openRefuel}
                  >
                    <LocateIcon className="size-4" />
                    <span className="optical">Cerca de mí</span>
                  </button>
                  {/* Repostar durante un viaje se planifica en Rutas, con
                      varias paradas; aquí solo queda el acceso. */}
                  <a href="/rutas/" className="btn btn-soft">
                    <RouteIcon className="size-4" />
                    <span className="optical">Planificar un viaje</span>
                  </a>
                </div>
              </section>

              {/* Lista de resultados */}
              <section
                aria-labelledby="results-title"
                className="flex flex-col gap-2 pt-4 pb-3 shadow-[inset_0_1px_0_var(--line-soft)]"
              >
                <div className="flex items-baseline justify-between gap-3 px-5">
                  <h2
                    id="results-title"
                    className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
                  >
                    {activeTab === "favorites" ? "Favoritos" : "Resultados"}
                    {activeTab === "fuel" ? (
                      <small className="text-muted ml-1.5 text-[0.75rem] font-medium tracking-normal">
                        · precios en {unit}
                      </small>
                    ) : null}
                  </h2>
                  {resultsCount ? (
                    <span className="num text-muted shrink-0 text-right text-[0.75rem] font-bold">
                      {resultsCount.shown.toLocaleString("es-ES")}
                      {resultsCount.total !== null &&
                      resultsCount.total !== resultsCount.shown ? (
                        <span className="font-medium">
                          {" "}
                          de {resultsCount.total.toLocaleString("es-ES")}
                        </span>
                      ) : null}
                      <span className="sr-only"> {resultsCount.noun}</span>
                    </span>
                  ) : null}
                </div>
                {resultsTabs.length > 1 ? (
                  <div className="px-5">
                    <Segmented
                      name="results-tab"
                      legend="Lista de resultados"
                      options={resultsTabs}
                      value={activeTab}
                      onChange={setResultsTab}
                      className="seg-sm"
                    />
                  </div>
                ) : null}
                <p className="text-muted px-5 text-[0.8125rem] leading-[1.15rem]">
                  {activeTab === "favorites" ? (
                    "Guardados en este navegador. Se muestran aunque los filtros los oculten del mapa."
                  ) : (
                    <>
                      <strong className="text-ink-2 font-bold">
                        Selecciona una instalación.
                      </strong>{" "}
                      {activeTab === "fuel"
                        ? "Pulsa un marcador o un resultado para consultar su dirección, horario y todos los precios comunicados."
                        : chargingIndex?.discovery
                          ? "Pulsa un marcador para ver la ubicación y las características acreditadas."
                          : "Pulsa un marcador o un resultado para ver operador, horario, potencia y conectores."}
                    </>
                  )}
                </p>
                {activeTab === "favorites" ? (
                  <div className="px-2.5">
                    <FavoritesList
                      keys={favorites.keys}
                      blocked={favorites.status === "blocked"}
                      stationsById={stationsById}
                      chargingByKey={chargingByKey}
                      fuel={fuel}
                      unit={unit}
                      fuelState={favoritesFuelState}
                      chargingState={favoritesChargingState}
                      selectedId={selectedId}
                      onSelect={selectStation}
                      onRemove={favorites.remove}
                    />
                  </div>
                ) : null}
                {activeTab === "charging" ? (
                  <ChargingResultsList
                    results={chargingList}
                    visibleCount={chargingVisibleCount}
                    selectedKey={selectedId}
                    hoveredKey={hoveredId}
                    onSelect={selectStation}
                    onHover={setHoveredId}
                    pageSize={RESULT_LIMIT}
                    onShowMore={() =>
                      setChargingListSize({
                        key: chargingListKey,
                        count: chargingVisibleCount + RESULT_LIMIT,
                      })
                    }
                  />
                ) : null}
                <div className="px-2.5" hidden={activeTab !== "fuel"}>
                  {loading && results.length === 0
                    ? Array.from({ length: 5 }, (_, index) => (
                        <div
                          key={index}
                          className="flex animate-pulse items-center gap-3 rounded-xl px-2.5 py-3"
                          aria-hidden="true"
                        >
                          <div className="bg-mist size-9 rounded-[0.625rem]" />
                          <div className="flex-1 space-y-2">
                            <div className="bg-mist h-3 w-2/5 rounded" />
                            <div className="bg-mist h-2.5 w-3/5 rounded" />
                          </div>
                          <div className="bg-mist h-4 w-12 rounded" />
                        </div>
                      ))
                    : null}
                  <ul aria-label="Lista de estaciones">
                    {results.slice(0, visibleCount).map((station) => {
                      const selected = selectedId === station.id;
                      return (
                        <li key={`${station.provinceId}-${station.id}`}>
                          <button
                            type="button"
                            data-station-row={station.id}
                            onClick={() => selectStation(station.id)}
                            onPointerEnter={mouseOnly(() =>
                              setHoveredId(station.id),
                            )}
                            onPointerLeave={mouseOnly(() => setHoveredId(null))}
                            aria-pressed={selected}
                            data-hot={hoveredId === station.id}
                            className={`station-row grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${selected ? "bg-accent-soft" : ""}`}
                          >
                            <BrandMark
                              identity={getBrandIdentity(station.brand)}
                            />
                            <span className="min-w-0">
                              <span className="text-ink optical block truncate text-[0.9375rem] leading-tight font-bold">
                                {station.brand ?? "Sin rótulo"}
                              </span>
                              <span className="text-muted mt-0.5 block truncate text-[0.8125rem]">
                                {station.municipality}
                                {station.distanceKm !== null ? (
                                  <span className="num text-accent-strong font-bold">
                                    {`, ${formatStraightDistance(station.distanceKm)}`}
                                    <span className="sr-only">
                                      {" "}
                                      en línea recta
                                    </span>
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            {rankPositions.has(station.id) ? (
                              <RankBadge
                                position={rankPositions.get(station.id)!}
                                context={RANKING_SCOPE_CONTEXT[rankingScope]}
                              />
                            ) : (
                              <span aria-hidden="true" />
                            )}
                            <span
                              className={`num optical text-[1.25rem] leading-none font-extrabold tracking-[-0.025em] ${selected ? "text-accent-strong" : "text-ink"}`}
                            >
                              {formatPrice(getStationPrice(station, fuel) ?? 0)}
                              <PriceUnitLabel unit={unit} visuallyHidden />
                            </span>
                            <ChevronRight />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {!loading && results.length === 0 ? (
                    <div className="px-3 py-8 text-center">
                      <SearchIcon className="text-muted mx-auto size-5" />
                      <p className="text-ink mt-2 text-[0.9375rem] font-bold">
                        No hay estaciones que cumplan estos filtros.
                      </p>
                      <p className="text-muted mt-1 text-[0.8125rem]">
                        Prueba otro combustible o amplía el rango de precio.
                      </p>
                    </div>
                  ) : null}
                  {results.length > visibleCount ? (
                    <div className="flex flex-col items-center gap-2 px-2.5 pt-3 pb-1">
                      <p className="num text-muted self-stretch text-[0.8125rem] leading-[1.15rem]">
                        Se muestran las primeras{" "}
                        {visibleCount.toLocaleString("es-ES")}; afina la
                        búsqueda para reducir la lista.
                      </p>
                      <button
                        type="button"
                        className="btn btn-soft"
                        onClick={() =>
                          setListSize({
                            key: listKey,
                            count: visibleCount + RESULT_LIMIT,
                          })
                        }
                      >
                        <span className="optical">Mostrar más estaciones</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              </section>

              <MapAttribution manifest={manifest} />
              {/* Pie del panel: acceso discreto a las sugerencias. */}
              <div className="flex justify-center px-5 pb-4">
                <FeedbackLink>¿Ideas o fallos? Cuéntanoslo</FeedbackLink>
              </div>
            </div>
          </section>

          {/* Vista 3: repostaje. Entra desde la derecha; si se abre una
              ficha encima, sale por la izquierda y vuelve al cerrarla. */}
          <section
            aria-label="Repostar con ahorro"
            className="panel-view"
            data-state={
              showRefuel
                ? "shown"
                : showDetail && refuelOpen
                  ? "hidden-left"
                  : "hidden-right"
            }
            inert={!showRefuel}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeRefuel();
            }}
          >
            <div className="panel-scroll">
              <RefuelPanel
                stations={stations}
                fuel={fuel}
                pricesRetrievedAt={manifest?.retrieved_at ?? null}
                dataReady={dataReady && stations.length > 0}
                userLocation={userLocation}
                locationStatus={locationStatus}
                onRequestLocation={() => requestLocation()}
                focusedId={refuelFocusId}
                onFocusStation={setRefuelFocusId}
                onMapChange={setRefuelMap}
                onClose={closeRefuel}
              />
              <MapAttribution manifest={manifest} />
            </div>
          </section>

          {/* Vista 4: varias instalaciones en el mismo punto del mapa. */}
          <section
            aria-label="Instalaciones en este punto"
            className="panel-view"
            data-state={showOverlap ? "shown" : "hidden-right"}
            inert={!showOverlap}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeOverlap();
            }}
          >
            <div className="panel-scroll">
              {overlapItems.length > 0 ? (
                <OverlapChooser
                  items={overlapItems}
                  onSelect={selectStation}
                  onClose={closeOverlap}
                />
              ) : null}
            </div>
          </section>

          {/* Vista 2: ficha. Entra desde la derecha y sale por el mismo lado. */}
          <section
            aria-label={
              detailCharger
                ? "Ficha del punto de recarga"
                : "Ficha de la estación"
            }
            className="panel-view"
            data-state={showDetail ? "shown" : "hidden-right"}
            inert={!showDetail}
            onKeyDown={(event) => {
              if (event.key === "Escape") closeDetail();
            }}
          >
            <div className="panel-scroll">
              {detailCharger && chargingIndex ? (
                <ChargingDetail
                  key={detailCharger.key}
                  site={detailCharger}
                  index={chargingIndex}
                  store={charging.store}
                  onReloadIndex={charging.reload}
                  userLocation={userLocation}
                  onClose={closeDetail}
                />
              ) : detailStation ? (
                <StationDetail
                  station={detailStation}
                  manifest={manifest}
                  fuel={fuel}
                  userLocation={userLocation}
                  rankPosition={rankPositions.get(detailStation.id) ?? null}
                  rankingContext={RANKING_SCOPE_CONTEXT[rankingScope]}
                  nationalMean={nationalMean}
                  nationalScale={nationalHeatmap?.scale ?? null}
                  discount={discountFor(discounts, detailStation.brand)}
                  onClose={closeDetail}
                />
              ) : null}
              <MapAttribution manifest={manifest} />
            </div>
          </section>
        </div>
      </aside>

      {/* Mapa. En móvil queda por encima de la hoja asomada. */}
      <div className="map-viewport absolute inset-x-0 top-0 md:inset-0">
        <StationMap
          stations={showFuel ? results : NO_STATIONS}
          chargers={visibleChargers}
          onOverlap={chooseAmong}
          flyTo={flyTo}
          fuel={fuel}
          selectedId={selectedId}
          selectedLocation={
            selectedStation?.location ?? selectedCharger?.location ?? null
          }
          hoveredId={hoveredId}
          userLocation={userLocation}
          onSelect={selectStation}
          onHoverChange={setHoveredId}
          onBoundsChange={setMapBounds}
          onBaseMapStatus={setBaseMapStatus}
          view={mapView}
          heatmap={heatmap}
          colorScale={nationalHeatmap?.scale ?? null}
          refuel={refuelOnMap}
          refuelFocusId={refuelFocusId}
          onRefuelSelect={setRefuelFocusId}
          leftInset={leftInset}
        />
        <div className="map-view-toggle glass map-overlay-left absolute top-3 z-10 w-[14.5rem] p-[3px]">
          <Segmented
            name="map-view"
            legend="Vista del mapa"
            options={MAP_VIEWS}
            value={mapView}
            onChange={setMapView}
            className="seg-sm seg-dark bg-transparent"
          />
        </div>
        {refuelOnMap ? (
          <div className="map-legend-position absolute z-10">
            <RefuelMapLegend />
          </div>
        ) : null}
        {!refuelOnMap &&
        mapView === "stations" &&
        nationalHeatmap?.scale &&
        nationalHeatmap.scale.high - nationalHeatmap.scale.low > 1e-9 ? (
          <div className="map-legend-position absolute z-10">
            <MobileMapLegend
              key="stations"
              fuel={fuel}
              sheetExpanded={sheetExpanded}
            >
              {(expanded, onExpandedChange) => (
                <StationColorLegend
                  scale={nationalHeatmap.scale!}
                  fuel={fuel}
                  expanded={expanded}
                  onExpandedChange={onExpandedChange}
                />
              )}
            </MobileMapLegend>
          </div>
        ) : null}
        {mapView === "heat" && !loadError ? (
          <div className="map-legend-position absolute z-10">
            <MobileMapLegend
              key="heat"
              fuel={fuel}
              sheetExpanded={sheetExpanded}
            >
              {(expanded, onExpandedChange) => (
                <PriceHeatmapLegend
                  heatmap={heatmap}
                  fuel={fuel}
                  loading={loading}
                  loadingStatus={dataStatus}
                  failedProvinces={failedProvinces.length}
                  stale={stale}
                  filtersActive={filtersActive}
                  expanded={expanded}
                  onExpandedChange={onExpandedChange}
                />
              )}
            </MobileMapLegend>
          </div>
        ) : null}
        {loading && !loadError ? (
          <div
            className="glass map-overlay-left text-ink num pointer-events-none absolute top-[4.25rem] z-10 inline-flex max-w-[calc(100%-4.5rem)] items-center gap-2 rounded-full px-3.5 pt-2 pb-1.5 text-[0.8125rem] font-bold"
            aria-hidden="true"
          >
            <span className="border-accent -mt-0.5 size-3 animate-spin rounded-full border-2 border-t-transparent" />
            {dataStatus}
          </div>
        ) : null}
        {loadError && chargingIndex ? (
          // Con los cargadores disponibles, el fallo de carburantes es un
          // aviso que no tapa el mapa (cada fuente falla por separado).
          <div
            className="glass map-overlay-left text-ink pointer-events-none absolute top-[4.25rem] z-10 flex max-w-[calc(100%-4.5rem)] items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[0.8125rem] leading-5"
            role="alert"
          >
            <AlertIcon className="mt-0.5 size-4 shrink-0 text-rose-600" />
            <span>
              <strong className="font-extrabold">
                Precios de carburantes no disponibles.
              </strong>{" "}
              {loadError}
            </span>
          </div>
        ) : loadError ? (
          <div className="absolute inset-0 z-20 grid place-items-center bg-white/40 p-4 backdrop-blur-[2px]">
            <div className="glass max-w-sm p-5 text-[0.9375rem]" role="alert">
              <span className="grid size-9 place-items-center rounded-xl bg-rose-50 text-rose-600">
                <AlertIcon className="size-5" />
              </span>
              <strong className="text-ink mt-3 block text-[1.0625rem] font-extrabold">
                No hay datos oficiales disponibles
              </strong>
              <span className="text-muted mt-1 block leading-6">
                {loadError} Prepara una copia local validada para explorar el
                mapa.
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

/** Precio estimado con el descuento de la persona, bajo el oficial. */
function DiscountedLine({
  price,
  discount,
}: {
  price: number;
  discount: BrandDiscount | null;
}) {
  if (!discount) return null;
  return (
    <span className="text-ink-2 mt-1 block text-[0.75rem] font-bold tracking-normal">
      {formatPrice(discountedPrice(price, discount))} con tu descuento
    </span>
  );
}
