import type { Map as MapLibreMap } from "maplibre-gl";

/** Tiempo a la vista antes de plegarse en el botón «i», como pide OSM. */
const VISIBLE_MS = 5000;

/**
 * En pantallas estrechas los créditos tapaban la escala. Se muestran al abrir
 * y después se pliegan; el botón «i» los vuelve a enseñar.
 */
export function collapseAttribution(map: MapLibreMap): () => void {
  const timer = window.setTimeout(() => {
    if (!window.matchMedia("(max-width: 47.999rem)").matches) return;
    const box = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    box?.classList.remove("maplibregl-compact-show");
    box?.removeAttribute("open");
  }, VISIBLE_MS);
  return () => window.clearTimeout(timer);
}
