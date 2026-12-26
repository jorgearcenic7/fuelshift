import { compareSpanish, createRankCache } from "./collation";
import {
  cachedOpeningHours,
  openStateAt,
  stationTimeZone,
} from "./opening-hours";
import { matchesTokens, normalizeQuery, queryTokens } from "./search";

export const FUEL_LABELS = {
  adblue: "AdBlue",
  ammonia: "Amoniaco",
  biodiesel: "Biodiésel",
  bioethanol: "Bioetanol",
  compressed_natural_biogas: "Biogás natural comprimido",
  liquefied_natural_biogas: "Biogás natural licuado",
  renewable_diesel: "Diésel renovable",
  compressed_natural_gas: "Gas natural comprimido",
  liquefied_natural_gas: "Gas natural licuado",
  liquefied_petroleum_gas: "Gases licuados del petróleo",
  diesel_a: "Gasóleo A",
  diesel_b: "Gasóleo B",
  premium_diesel: "Gasóleo premium",
  gasoline_95_e10: "Gasolina 95 E10",
  gasoline_95_e25: "Gasolina 95 E25",
  gasoline_95_e5: "Gasolina 95 E5",
  premium_gasoline_95_e5: "Gasolina 95 E5 premium",
  gasoline_95_e85: "Gasolina 95 E85",
  gasoline_98_e10: "Gasolina 98 E10",
  gasoline_98_e5: "Gasolina 98 E5",
  renewable_gasoline: "Gasolina renovable",
  hydrogen: "Hidrógeno",
  methanol: "Metanol",
} as const;

export type FuelCode = keyof typeof FUEL_LABELS;

export const PRIMARY_FUELS = [
  "gasoline_95_e5",
  "gasoline_98_e5",
  "diesel_a",
] as const satisfies readonly FuelCode[];

export interface Station {
  id: string;
  municipality_id: string;
  municipality: string;
  locality: string | null;
  postal_code: string;
  address: string;
  brand: string | null;
  opening_hours: string | null;
  location: Coordinates;
  fuels: Partial<Record<FuelCode, string>>;
  provinceId: string;
  provinceName: string;
}

export interface StationFilters {
  fuel: FuelCode;
  search: string;
  brand: string;
  minPrice: number | null;
  maxPrice: number | null;
  /**
   * Solo las abiertas en ese instante según su horario publicado. Las de
   * horario no reconocido no pasan el filtro.
   */
  openAt?: Date | null;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export type StationSort = "price" | "distance";

export interface StationResult extends Station {
  distanceKm: number | null;
}

/** Minúsculas y sin tildes, para que «Cáceres» y «caceres» coincidan. */
export function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim();
}

/**
 * Precio de un combustible como número, o null si la estación no lo vende o
 * el valor no es un precio válido (vacío, no numérico, cero o negativo).
 */
export function getStationPrice(
  station: Station,
  fuel: FuelCode,
): number | null {
  const rawPrice = station.fuels[fuel];
  if (rawPrice === undefined || rawPrice.trim() === "") return null;

  const price = Number(rawPrice);
  return Number.isFinite(price) && price > 0 ? price : null;
}

// Texto de búsqueda de cada estación, normalizado una sola vez: escribir en el
// buscador no vuelve a normalizar 11 000 direcciones en cada pulsación.
const searchTextCache = new WeakMap<Station, string>();

/** Rótulo, dirección, localidad, municipio, provincia y código postal. */
function stationSearchText(station: Station): string {
  let text = searchTextCache.get(station);
  if (text === undefined) {
    text = normalizeQuery(
      [
        station.brand,
        station.address,
        station.locality,
        station.municipality,
        station.provinceName,
        station.postal_code,
      ]
        .filter(Boolean)
        .join(" "),
    );
    searchTextCache.set(station, text);
  }
  return text;
}

/** Prepara el texto de búsqueda de un tramo antes de que haga falta. */
export function warmSearchText(
  stations: readonly Station[],
  start: number,
  end: number,
): void {
  for (let index = start; index < end; index++)
    stationSearchText(stations[index]!);
}

// Sin ubicación, cada resultado es siempre el mismo objeto por estación: filtrar
// no copia 11 000 objetos ni obliga al mapa a rehacer sus entidades.
const noDistance = new WeakMap<Station, StationResult>();

function withoutDistance(station: Station): StationResult {
  let result = noDistance.get(station);
  if (!result) {
    result = { ...station, distanceKm: null };
    noDistance.set(station, result);
  }
  return result;
}

/** Distancia en línea recta (fórmula del haversine), suficiente para ordenar. */
export function distanceInKm(a: Coordinates, b: Coordinates): number {
  const earthRadiusKm = 6371;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(b.latitude - a.latitude);
  const longitudeDelta = toRadians(b.longitude - a.longitude);
  const originLatitude = toRadians(a.latitude);
  const targetLatitude = toRadians(b.latitude);

  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(originLatitude) *
      Math.cos(targetLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return (
    earthRadiusKm *
    2 *
    Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
  );
}

const municipalityRanks = createRankCache<Station>(
  (station) => station.municipality,
);

/**
 * Aplica búsqueda, marca y rango de precio, y ordena por precio o por distancia.
 * Las estaciones sin precio válido para el combustible elegido no aparecen. La
 * búsqueda exige todas sus palabras, en cualquier orden y campo.
 */
export function filterAndSortStations(
  stations: readonly Station[],
  filters: StationFilters,
  sort: StationSort,
  userLocation: Coordinates | null,
): StationResult[] {
  const tokens = queryTokens(filters.search);
  const townRank = municipalityRanks(stations);

  const filtered = stations.flatMap((station) => {
    const price = getStationPrice(station, filters.fuel);
    if (price === null) return [];
    if (filters.brand && station.brand !== filters.brand) return [];
    if (filters.minPrice !== null && price < filters.minPrice) return [];
    if (filters.maxPrice !== null && price > filters.maxPrice) return [];
    if (
      filters.openAt &&
      openStateAt(
        cachedOpeningHours(station.opening_hours),
        filters.openAt,
        stationTimeZone(station.provinceId),
      ) !== "open"
    )
      return [];

    if (tokens.length > 0 && !matchesTokens(stationSearchText(station), tokens))
      return [];

    return [
      {
        price,
        town: townRank(station),
        station: userLocation
          ? {
              ...station,
              distanceKm: distanceInKm(userLocation, station.location),
            }
          : withoutDistance(station),
      },
    ];
  });

  // Conserva el precio ya validado para no convertirlo en cada comparación.
  // Sin ubicación no hay distancia: se cae siempre al orden por precio.
  filtered.sort((left, right) => {
    if (sort === "distance" && userLocation) {
      return (
        (left.station.distanceKm ?? Infinity) -
        (right.station.distanceKm ?? Infinity)
      );
    }

    return left.price - right.price || left.town - right.town;
  });
  return filtered.map(({ station }) => station);
}

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

function isWithinBounds(location: Coordinates, bounds: MapBounds): boolean {
  return (
    location.latitude >= bounds.south &&
    location.latitude <= bounds.north &&
    location.longitude >= bounds.west &&
    location.longitude <= bounds.east
  );
}

export interface RankedStation<T extends Station = Station> {
  station: T;
  price: number;
  /** Puesto con empates: estaciones con el mismo precio comparten posición. */
  position: number;
}

export interface PriceRanking<T extends Station = Station> {
  entries: RankedStation<T>[];
  /** Estaciones con precio para el combustible dentro del ámbito. */
  total: number;
}

/**
 * Ordena por precio ascendente las estaciones recibidas (ya filtradas) y
 * devuelve las `limit` más baratas, opcionalmente limitadas a una zona. A
 * igualdad de precio va antes la más cercana si hay distancia (en línea recta)
 * y, si no, el municipio por orden alfabético.
 */
export function rankByPrice<T extends Station>(
  stations: readonly T[],
  fuel: FuelCode,
  limit: number,
  bounds: MapBounds | null = null,
): PriceRanking<T> {
  const distance = (station: T) =>
    "distanceKm" in station && typeof station.distanceKm === "number"
      ? station.distanceKm
      : Infinity;
  const compare = (
    left: { station: T; price: number },
    right: { station: T; price: number },
  ) =>
    left.price - right.price ||
    (distance(left.station) === distance(right.station)
      ? 0
      : distance(left.station) - distance(right.station)) ||
    compareSpanish(left.station.municipality, right.station.municipality);

  // Solo hacen falta las primeras: se mantienen ordenadas al recorrer la lista
  // en vez de ordenar miles de estaciones con cada movimiento del mapa.
  const best: { station: T; price: number }[] = [];
  let total = 0;
  for (const station of stations) {
    if (bounds && !isWithinBounds(station.location, bounds)) continue;
    const price = getStationPrice(station, fuel);
    if (price === null) continue;
    total += 1;
    const item = { station, price };
    if (best.length >= limit && !(limit > 0 && compare(item, best.at(-1)!) < 0))
      continue;
    // Tras las iguales: a igualdad completa se conserva el orden recibido.
    let index = best.length;
    while (index > 0 && compare(item, best[index - 1]!) < 0) index -= 1;
    best.splice(index, 0, item);
    if (best.length > limit) best.pop();
  }

  const entries: RankedStation<T>[] = [];
  for (const [index, item] of best.entries()) {
    const previous = entries[index - 1];
    entries.push({
      ...item,
      position:
        previous && previous.price === item.price
          ? previous.position
          : index + 1,
    });
  }
  return { entries, total };
}

/** Marcas que venden el combustible elegido, ordenadas para el desplegable. */
export function getBrands(
  stations: readonly Station[],
  fuel: FuelCode,
): string[] {
  return Array.from(
    new Set(
      stations
        .filter((station) => getStationPrice(station, fuel) !== null)
        .map((station) => station.brand)
        .filter((brand): brand is string => Boolean(brand)),
    ),
  ).sort(compareSpanish);
}

/** Provincias distintas de las estaciones dentro del ámbito (todas si no hay zona). */
export function provincesInScope(
  stations: readonly Station[],
  bounds: MapBounds | null,
): string[] {
  const names = new Set<string>();
  for (const station of stations) {
    if (bounds && !isWithinBounds(station.location, bounds)) continue;
    names.add(station.provinceName);
  }
  return Array.from(names).sort(compareSpanish);
}

/**
 * Ámbito geográfico legible a partir de nombres ya presentables: «Madrid»,
 * «Madrid y Toledo», «Ávila, Madrid y Toledo» o «7 provincias». Con todas las
 * provincias publicadas, «toda España».
 */
export function describeProvinces(
  names: readonly string[],
  publishedProvinces: number | null,
): string | null {
  if (names.length === 0) return null;
  if (publishedProvinces !== null && names.length >= publishedProvinces)
    return "toda España";
  if (names.length === 1) return names[0]!;
  if (names.length <= 3)
    return `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`;
  return `${names.length} provincias`;
}

/** Distancia en línea recta con coma decimal: «850 m», «3,2 km», «41 km». */
export function formatStraightDistance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toLocaleString("es-ES", {
    maximumFractionDigits: km < 10 ? 1 : 0,
    minimumFractionDigits: km < 10 ? 1 : 0,
  })} km`;
}
