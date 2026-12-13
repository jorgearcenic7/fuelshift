// Favoritos locales: solo las claves de instalaciones públicas del mapa
// (gasolinera MITECO o emplazamiento RIPREE). Nunca coordenadas, búsquedas,
// fechas ni identificadores de la persona. Sin cuentas ni servidor.

import { CHARGING_KEY_PREFIX } from "./charging";

export const FAVORITES_KEY = "fuelshift.favoritos";
export const FAVORITES_VERSION = 1;
export const MAX_FAVORITES = 100;

/** Identificador de gasolinera de MITECO: solo dígitos. */
export const FUEL_ID_PATTERN = /^\d{1,10}$/;
/**
 * Identificador RIPREE tal como lo admite el contrato `officialId` (hoy son 10
 * o 20 alfanuméricos, pero la fuente puede no seguir eMI3): 1 a 64 caracteres
 * sin controles. Solo se usa como clave de búsqueda, nunca como HTML.
 */
export const CHARGING_ID_PATTERN = /^[^\u0000-\u001f\u007f]{1,64}$/;

/** Clave del mapa válida: id de gasolinera o `c:` + id de cargador. */
export function isInstallationKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.startsWith(CHARGING_KEY_PREFIX))
    return CHARGING_ID_PATTERN.test(value.slice(CHARGING_KEY_PREFIX.length));
  return FUEL_ID_PATTERN.test(value);
}

/**
 * Lee el valor guardado. Nunca lanza: JSON roto, otra versión o un formato
 * inesperado equivalen a no tener favoritos; las claves inválidas, repetidas
 * o por encima del límite se descartan conservando el orden guardado.
 */
export function parseFavorites(raw: string | null): string[] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof value !== "object" || value === null) return [];
  const { v, ids } = value as { v?: unknown; ids?: unknown };
  if (v !== FAVORITES_VERSION || !Array.isArray(ids)) return [];
  const keys = new Set<string>();
  for (const id of ids) {
    if (keys.size >= MAX_FAVORITES) break;
    if (isInstallationKey(id)) keys.add(id);
  }
  return [...keys];
}

/** Formato guardado: `{"v":1,"ids":[...]}`, solo con claves válidas. */
export function serializeFavorites(keys: readonly string[]): string {
  const ids = [...new Set(keys.filter(isInstallationKey))].slice(
    0,
    MAX_FAVORITES,
  );
  return JSON.stringify({ v: FAVORITES_VERSION, ids });
}
