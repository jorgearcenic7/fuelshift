import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl";

import type { ViewBounds } from "@/domain/map/territories";

// Cámara común de los mapas de Mapa y Rutas: mismos gestos, misma inercia y
// mismo encuadre de territorios, para que ambos se manejen igual.

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Norte siempre arriba: arrastrar y pellizcar solo desplazan y amplían. La
 * inercia se alarga un poco respecto a la de MapLibre para que un gesto rápido
 * deslice como en los mapas nativos, sin perder precisión al soltar despacio.
 */
export function configureCameraGestures(map: MapLibreMap) {
  map.dragRotate.disable();
  map.touchZoomRotate.disableRotation();
  map.touchPitch.disable();
  map.keyboard.disableRotation();
  map.dragPan.enable({ linearity: 0.28, maxSpeed: 1800, deceleration: 2000 });
}

/** Ceuta y Melilla son diminutas: sin tope, el encuadre llegaría al nivel de calle. */
const TERRITORY_MAX_ZOOM = 12.5;

/**
 * Marca un movimiento pedido con un botón propio como iniciado por el usuario,
 * igual que un gesto: así se actualiza la zona visible del mapa principal.
 */
export const USER_INITIATED = { userInitiated: true } as const;

export function fitView(
  map: MapLibreMap,
  bounds: ViewBounds,
  padding: PaddingOptions | number = 24,
) {
  map.fitBounds(
    bounds,
    {
      padding,
      maxZoom: TERRITORY_MAX_ZOOM,
      duration: prefersReducedMotion() ? 0 : 700,
    },
    USER_INITIATED,
  );
}
