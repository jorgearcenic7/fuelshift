// Textos de estado de las dos fuentes del mapa energético. Cada fuente tiene su
// propio estado: «cargando», «completo», «parcial» (alguna provincia falló) o
// «error». Las cifras salen siempre del dato cargado, nunca de un valor fijo.

export type DataStatusTone = "loading" | "ready" | "partial" | "error" | "idle";

export interface DataStatus {
  text: string;
  tone: DataStatusTone;
}

const count = (value: number) => value.toLocaleString("es-ES");

/**
 * Gasolineras de MITECO. Durante la carga muestra el avance por provincias;
 * al terminar, el total nacional solo si llegaron todas. Con provincias
 * fallidas el total no es el de España y se rotula como parcial.
 */
export function describeFuelStatus({
  loading,
  loadError,
  loadedProvinces,
  provinceCount,
  failedProvinces,
  stationCount,
}: {
  loading: boolean;
  loadError: string | null;
  loadedProvinces: number;
  /** Total del manifiesto; null mientras no ha llegado. */
  provinceCount: number | null;
  failedProvinces: number;
  stationCount: number;
}): DataStatus {
  if (loadError) return { text: loadError, tone: "error" };
  if (loading) {
    return {
      text:
        provinceCount === null
          ? "Gasolineras: cargando provincias…"
          : `Gasolineras: ${count(loadedProvinces)} de ${count(provinceCount)} provincias`,
      tone: "loading",
    };
  }
  if (failedProvinces > 0 && provinceCount !== null) {
    return {
      text: `${count(stationCount)} gasolineras, datos parciales: ${count(loadedProvinces)} de ${count(provinceCount)} provincias`,
      tone: "partial",
    };
  }
  return {
    text: `${count(stationCount)} gasolineras en España`,
    tone: "ready",
  };
}

export type ChargingStatusInput =
  | { status: "loading" }
  | { status: "ready"; siteCount: number }
  | { status: "unavailable" }
  | { status: "error" };

/** Emplazamientos del índice nacional RIPREE (un único archivo: sin parciales). */
export function describeChargingStatus(input: ChargingStatusInput): DataStatus {
  switch (input.status) {
    case "loading":
      return { text: "Cargando emplazamientos de recarga…", tone: "loading" };
    case "ready":
      return {
        text: `${count(input.siteCount)} ${input.siteCount === 1 ? "emplazamiento" : "emplazamientos"} de recarga en España`,
        tone: "ready",
      };
    case "unavailable":
      return {
        text: "Emplazamientos de recarga: datos aún no publicados",
        tone: "idle",
      };
    case "error":
      return {
        text: "Emplazamientos de recarga no disponibles",
        tone: "error",
      };
  }
}
