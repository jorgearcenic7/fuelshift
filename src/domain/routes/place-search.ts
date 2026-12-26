// Autocompletado de salida y destino. Primero los datos locales (municipios
// con gasolineras del conjunto oficial ya cargado, sin peticiones); las
// direcciones del servicio externo solo cuando lo local no basta y con límites
// conservadores, porque cada consulta gasta del presupuesto diario compartido
// (ADR 0007: 300 consultas de autocompletado cada 24 h para todo el sitio).

import { compareSpanish } from "@/domain/collation";
import { parseAutocompleteText } from "@/domain/refuel/routing-api";
import type { Coordinates, Station } from "@/domain/stations";
import {
  matchRank,
  normalizeQuery,
  provinceLabel,
  queryTokens,
  rankNormalized,
} from "@/domain/search";

export interface LocalPlace {
  /** «Gijón». */
  name: string;
  /** «Asturias». */
  province: string;
  /** «Gijón, Asturias»: la etiqueta que se muestra y se guarda. */
  label: string;
  /** Gasolineras del municipio en los datos cargados. */
  count: number;
  /**
   * Punto del viaje: una gasolinera del municipio, la más próxima a la media
   * de las coordenadas de sus gasolineras (no al centro oficial del
   * municipio). Es una ubicación real junto a una carretera, no un punto
   * calculado en el campo.
   */
  location: Coordinates;
  /** Texto normalizado del nombre y de «nombre provincia», para buscar. */
  normalizedName: string;
  normalizedFull: string;
}

/** Ajustes del autocompletado. Revisar ADR 0007 antes de relajarlos. */
export const PLACE_SEARCH_POLICY = {
  /** Las coincidencias locales aparecen desde dos letras («Gi»). */
  localMinLength: 2,
  localResults: 5,
  /** Pausa sin escribir antes de una consulta automática al servicio externo. */
  remoteDebounceMs: 700,
  /**
   * Consultas automáticas por visita (recarga de la página). Agotadas, el
   * servicio externo solo se consulta con Intro o el botón de buscar.
   */
  maxAutomaticPerVisit: 8,
  /** Respuestas guardadas en memoria durante la visita. */
  cacheEntries: 40,
} as const;

/** Municipios con gasolineras, agrupados por nombre y provincia. */
export function buildLocalPlaces(stations: readonly Station[]): LocalPlace[] {
  const groups = new Map<
    string,
    { name: string; province: string; members: Coordinates[] }
  >();
  // Cada municipio se repite en todas sus gasolineras: se normaliza una vez.
  const keys = new Map<string, string>();
  for (const station of stations) {
    const name = station.municipality?.trim();
    if (!name || !station.location) continue;
    const province = provinceLabel(station.provinceName);
    const raw = `${name}|${province}`;
    let key = keys.get(raw);
    if (key === undefined) {
      key = `${normalizeQuery(name)}|${normalizeQuery(province)}`;
      keys.set(raw, key);
    }
    const group = groups.get(key);
    if (group) group.members.push(station.location);
    else groups.set(key, { name, province, members: [station.location] });
  }
  return Array.from(groups.values(), ({ name, province, members }) => {
    const center = {
      latitude:
        members.reduce((sum, point) => sum + point.latitude, 0) /
        members.length,
      longitude:
        members.reduce((sum, point) => sum + point.longitude, 0) /
        members.length,
    };
    let location = members[0];
    let best = Infinity;
    for (const point of members) {
      const distance =
        (point.latitude - center.latitude) ** 2 +
        (point.longitude - center.longitude) ** 2;
      if (distance < best) {
        best = distance;
        location = point;
      }
    }
    const label = `${displayName(name)}, ${province}`;
    return {
      name: displayName(name),
      province,
      label,
      count: members.length,
      location,
      normalizedName: normalizeQuery(name),
      normalizedFull: normalizeQuery(`${name} ${province}`),
    };
  });
}

/**
 * MITECO publica los municipios en mayúsculas o en formas como «Palmas de Gran
 * Canaria (Las)»: se presentan con mayúscula inicial y el artículo delante.
 */
function displayName(raw: string): string {
  return raw === raw.toLocaleUpperCase("es") || /\(.+\)$/.test(raw)
    ? provinceLabel(raw)
    : raw;
}

/**
 * Coincidencias locales: primero las que empiezan igual que la consulta y, a
 * igualdad, los municipios con más gasolineras (suelen ser los más buscados).
 * «gijon asturias» también encuentra Gijón.
 */
export function searchLocalPlaces(
  places: readonly LocalPlace[],
  query: string,
  limit: number = PLACE_SEARCH_POLICY.localResults,
): LocalPlace[] {
  const normalized = normalizeQuery(query);
  if (normalized.replace(/ /g, "").length < PLACE_SEARCH_POLICY.localMinLength)
    return [];
  const tokens = queryTokens(normalized);
  return places
    .flatMap((place) => {
      const rank =
        rankNormalized(place.normalizedName, normalized, tokens) ??
        // Coincide con nombre y provincia juntos, pero no solo con el nombre.
        (rankNormalized(place.normalizedFull, normalized, tokens) === null
          ? null
          : 4);
      return rank === null ? [] : [{ place, rank }];
    })
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        right.place.count - left.place.count ||
        compareSpanish(left.place.label, right.place.label),
    )
    .slice(0, limit)
    .map(({ place }) => place);
}

/** Clave de caché y de deduplicación de una consulta remota. */
export function remoteQueryKey(text: string): string | null {
  const valid = parseAutocompleteText(text);
  return valid ? normalizeQuery(valid) : null;
}

/**
 * ¿Merece una consulta automática al servicio externo? Solo si el texto es
 * válido para el Worker y ninguna coincidencia local lo resuelve ya (un
 * municipio que empieza igual que lo escrito): así «Gijón» no gasta cuota y
 * «Calle Uría 10, Oviedo» sí consulta.
 */
export function wantsAutomaticRemote(
  text: string,
  local: readonly LocalPlace[],
): boolean {
  if (remoteQueryKey(text) === null) return false;
  const normalized = normalizeQuery(text);
  // También cuenta «municipio, provincia» (la propia etiqueta de la opción).
  const resolves = (target: string) => {
    const rank = matchRank(target, normalized);
    return rank !== null && rank <= 1;
  };
  return !local.some(
    (place) => resolves(place.normalizedName) || resolves(place.normalizedFull),
  );
}

/**
 * Municipio que Intro elige sin consultar fuera: el primero que responde a lo
 * escrito, buscado con el texto actual. La lista visible puede ir un render
 * por detrás (`useDeferredValue`) al escribir deprisa; decidir con ella
 * elegiría un municipio de un texto anterior o pediría una dirección de más.
 */
export function localMatchOnEnter(
  places: readonly LocalPlace[] | null,
  text: string,
): LocalPlace | null {
  if (!places) return null;
  const local = searchLocalPlaces(places, text);
  return local.length > 0 && !wantsAutomaticRemote(text, local)
    ? local[0]
    : null;
}

/** Caché pequeña en memoria (la más antigua sale primero). */
export class RecentCache<T> {
  private readonly entries = new Map<string, T>();
  constructor(private readonly limit: number) {}

  get(key: string): T | undefined {
    return this.entries.get(key);
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
