// Búsqueda local del mapa energético: normalización, coincidencia por palabras
// y sugerencias ordenadas por relevancia. Todo ocurre en el navegador sobre los
// datos ya cargados; nunca consulta el servicio externo de direcciones.

import { compareSpanish } from "./collation";

/** Algún carácter fuera del ASCII imprimible: puede llevar tildes. */
const NOT_PLAIN_ASCII = /[^ -~]/;

/**
 * Minúsculas, sin tildes, con la puntuación convertida en espacios y los
 * espacios repetidos reducidos a uno: «C/ Mayor,  3» y «c mayor 3» coinciden.
 */
export function normalizeQuery(value: string): string {
  // Casi todos los rótulos y direcciones son ASCII: sin tildes que separar, el
  // resultado es el mismo y se evitan Unicode NFD y las clases \p{…}.
  if (!NOT_PLAIN_ASCII.test(value))
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Palabras de la consulta ya normalizadas, sin vacíos ni repetidas. */
export function queryTokens(value: string): string[] {
  return Array.from(new Set(normalizeQuery(value).split(" ").filter(Boolean)));
}

/**
 * Todas las palabras deben aparecer en el texto (ya normalizado), en cualquier
 * orden: «repsol madrid» encuentra una Repsol de Madrid.
 */
export function matchesTokens(
  normalizedText: string,
  tokens: readonly string[],
): boolean {
  return tokens.every((token) => normalizedText.includes(token));
}

/**
 * Relevancia de una etiqueta para una consulta (menor es mejor): 0 si coincide
 * entera, 1 si empieza igual, 2 si alguna palabra empieza igual y 3 si solo la
 * contiene. `null` si no contiene todas las palabras.
 */
export function matchRank(label: string, query: string): number | null {
  const normalized = normalizeQuery(query);
  return rankNormalized(
    normalizeQuery(label),
    normalized,
    queryTokens(normalized),
  );
}

/** `matchRank` con etiqueta y consulta ya normalizadas (sin repetir trabajo). */
export function rankNormalized(
  text: string,
  normalized: string,
  tokens: readonly string[],
): number | null {
  if (tokens.length === 0 || !matchesTokens(text, tokens)) return null;
  if (text === normalized) return 0;
  if (text.startsWith(normalized)) return 1;
  const words = text.split(" ");
  if (tokens.every((token) => words.some((word) => word.startsWith(token))))
    return 2;
  return 3;
}

export type SuggestionKind = "municipality" | "province" | "brand" | "operator";

export interface SearchSuggestion {
  kind: SuggestionKind;
  /** Texto visible y valor que se aplica (marca, operador o lugar). */
  label: string;
  /** Contexto breve: la provincia de un municipio, por ejemplo. */
  detail: string | null;
  /** Instalaciones a las que corresponde (sin aplicar filtros). */
  count: number;
  /** Encuadre de sus instalaciones, para los lugares. */
  bounds: {
    west: number;
    south: number;
    east: number;
    north: number;
  } | null;
}

export interface SuggestionSource {
  kind: SuggestionKind;
  label: string;
  /** `label` normalizada una sola vez, al recopilar. */
  normalized: string;
  detail: string | null;
  count: number;
  bounds: SearchSuggestion["bounds"];
}

const KIND_ORDER: Record<SuggestionKind, number> = {
  municipality: 0,
  province: 1,
  brand: 2,
  operator: 3,
};

/**
 * Las `limit` mejores sugerencias: primero la relevancia, después el tipo
 * (lugares antes que marcas) y, a igualdad, las que más instalaciones tienen.
 * Exige al menos dos caracteres para no listar media España con una letra.
 */
export function suggest(
  sources: readonly SuggestionSource[],
  query: string,
  limit = 6,
): SearchSuggestion[] {
  const normalized = normalizeQuery(query);
  if (normalized.replace(/ /g, "").length < 2) return [];
  const tokens = queryTokens(normalized);
  return sources
    .flatMap((source) => {
      const rank = rankNormalized(source.normalized, normalized, tokens);
      return rank === null ? [] : [{ source, rank }];
    })
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        KIND_ORDER[left.source.kind] - KIND_ORDER[right.source.kind] ||
        right.source.count - left.source.count ||
        compareSpanish(left.source.label, right.source.label),
    )
    .slice(0, limit)
    .map(({ source: { kind, label, detail, count, bounds } }) => ({
      kind,
      label,
      detail,
      count,
      bounds: bounds ? { ...bounds } : null,
    }));
}

interface Located {
  location: { latitude: number; longitude: number };
}

/** Acumula recuento y encuadre de un lugar, marca u operador. */
export class SuggestionCollector {
  private readonly entries = new Map<string, SuggestionSource>();
  /** Miles de instalaciones repiten municipio, marca u operador. */
  private readonly normalizedLabels = new Map<string, string>();

  private normalize(label: string): string {
    let normalized = this.normalizedLabels.get(label);
    if (normalized === undefined) {
      normalized = normalizeQuery(label);
      this.normalizedLabels.set(label, normalized);
    }
    return normalized;
  }

  add(
    kind: SuggestionKind,
    label: string | null | undefined,
    detail: string | null,
    item: Located,
  ): void {
    if (!label || !label.trim()) return;
    const normalized = this.normalize(label);
    // Marcas y operadores se agrupan por su valor exacto, que es el que compara
    // el filtro; los lugares, por su forma normalizada.
    const place = kind === "municipality" || kind === "province";
    const key = `${kind}|${place ? normalized : label}|${detail ?? ""}`;
    const { latitude, longitude } = item.location;
    const entry = this.entries.get(key);
    if (!entry) {
      this.entries.set(key, {
        kind,
        label: place ? label.trim() : label,
        normalized,
        detail,
        count: 1,
        bounds: place
          ? {
              west: longitude,
              east: longitude,
              south: latitude,
              north: latitude,
            }
          : null,
      });
      return;
    }
    entry.count += 1;
    if (entry.bounds) {
      entry.bounds.west = Math.min(entry.bounds.west, longitude);
      entry.bounds.east = Math.max(entry.bounds.east, longitude);
      entry.bounds.south = Math.min(entry.bounds.south, latitude);
      entry.bounds.north = Math.max(entry.bounds.north, latitude);
    }
  }

  sources(): SuggestionSource[] {
    return Array.from(this.entries.values());
  }
}

// Se pide para cada estación, pero solo hay 52 provincias (y unos miles de
// municipios en Rutas): cada nombre se calcula una vez.
const provinceLabels = new Map<string, string>();

/** Nombre de provincia legible: «MADRID» → «Madrid», «PALMAS (LAS)» → «Las Palmas». */
export function provinceLabel(raw: string): string {
  let label = provinceLabels.get(raw);
  if (label === undefined) {
    label = computeProvinceLabel(raw);
    provinceLabels.set(raw, label);
  }
  return label;
}

function computeProvinceLabel(raw: string): string {
  const reordered = raw.replace(/^(.+?)\s*\(([^)]+)\)$/, "$2 $1");
  return reordered
    .toLocaleLowerCase("es")
    .replace(
      /(^|[\s/-])(\p{L})/gu,
      (_, separator: string, letter: string) =>
        `${separator}${letter.toLocaleUpperCase("es")}`,
    )
    .replace(/\b(De|Del|La|Las|Los|El|Y|I)\b(?!$)/g, (word, _w, offset) =>
      offset === 0 ? word : word.toLocaleLowerCase("es"),
    );
}
