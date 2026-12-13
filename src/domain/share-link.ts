// Enlaces para compartir una instalación. Solo llevan su identificador
// público: nada de ubicación, búsqueda, filtros ni historial de la persona.

import { chargingKey, isChargingKey, siteIdFromKey } from "./charging";
import {
  CHARGING_ID_PATTERN,
  FUEL_ID_PATTERN,
  isInstallationKey,
} from "./favorites";

export const SHARE_FUEL_PARAM = "gasolinera";
export const SHARE_CHARGING_PARAM = "cargador";

export type ShareTarget =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "installation"; key: string; type: "fuel" | "charging" };

/** Consulta de la clave del mapa (`?gasolinera=520`); `null` si no es válida. */
export function shareQuery(key: string): string | null {
  if (!isInstallationKey(key)) return null;
  // Los ids de gasolinera son dígitos; los de RIPREE pueden llevar espacios,
  // `*` u otros signos, así que se codifican (URLSearchParams los decodifica).
  return isChargingKey(key)
    ? `?${SHARE_CHARGING_PARAM}=${encodeURIComponent(siteIdFromKey(key))}`
    : `?${SHARE_FUEL_PARAM}=${key}`;
}

/** Enlace a la raíz del sitio con la instalación; `null` si algo no es válido. */
export function buildShareUrl(origin: string, key: string): string | null {
  const query = shareQuery(key);
  if (!query) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return null;
  // Solo el origen: se descartan ruta, consulta y fragmento recibidos.
  return `${base.origin}/${query}`;
}

/**
 * Interpreta la consulta de la página. Se ignoran parámetros ajenos; es
 * inválida si vienen los dos parámetros, alguno repetido o con mal formato.
 */
export function parseShareTarget(search: string): ShareTarget {
  const params = new URLSearchParams(search);
  const fuel = params.getAll(SHARE_FUEL_PARAM);
  const charging = params.getAll(SHARE_CHARGING_PARAM);
  if (fuel.length === 0 && charging.length === 0) return { kind: "none" };
  if (fuel.length + charging.length > 1) return { kind: "invalid" };
  if (fuel.length === 1) {
    const id = fuel[0];
    return FUEL_ID_PATTERN.test(id)
      ? { kind: "installation", key: id, type: "fuel" }
      : { kind: "invalid" };
  }
  const id = charging[0];
  return CHARGING_ID_PATTERN.test(id)
    ? { kind: "installation", key: chargingKey(id), type: "charging" }
    : { kind: "invalid" };
}

/** Qué hacer con un enlace válido una vez cargados (o fallidos) los datos. */
export type ShareResolution =
  | { kind: "open" }
  /** Datos completos y no aparece: se avisa y se retira de la URL. */
  | { kind: "missing"; message: string }
  /** Datos incompletos: se avisa y la URL se conserva para reintentar al recargar. */
  | { kind: "retry"; message: string };

/**
 * Decide si se abre la instalación del enlace. Un fallo de carga, total o de
 * alguna provincia, no demuestra que haya desaparecido: el enlace original se
 * conserva para que recargar vuelva a intentarlo.
 */
export function resolveSharedInstallation(
  type: "fuel" | "charging",
  {
    found,
    sourceFailed,
    partial,
  }: {
    found: boolean;
    /** No cargó la fuente entera (precios o índice de recarga). */
    sourceFailed: boolean;
    /** Faltan provincias de carburantes. */
    partial: boolean;
  },
): ShareResolution {
  if (found) return { kind: "open" };
  const retry = "Recarga la página para intentarlo de nuevo.";
  if (sourceFailed)
    return {
      kind: "retry",
      message:
        type === "charging"
          ? `No se pudo abrir el cargador del enlace: los datos de recarga no han cargado. ${retry}`
          : `No se pudo abrir la gasolinera del enlace: los precios no han cargado. ${retry}`,
    };
  if (type === "fuel" && partial)
    return {
      kind: "retry",
      message: `No se encuentra la gasolinera del enlace: puede estar en una provincia que no se pudo cargar. ${retry}`,
    };
  return {
    kind: "missing",
    message: `${type === "fuel" ? "La gasolinera" : "El cargador"} del enlace ya no aparece en los datos publicados.`,
  };
}
