/**
 * Margen del encuadre según lo que tapa el mapa (buscador, controles y panel
 * del viaje). El recorrido se encuadra en el hueco que queda libre, no en todo
 * el lienzo: así ninguna parte de la ruta queda debajo de un panel.
 */
export interface MapInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MapPaddingOptions {
  /** Separación mínima con cada borde o panel, en píxeles. */
  gap?: number;
  /** Lado mínimo del hueco libre; si no cabe, los márgenes se reducen en proporción. */
  minVisible?: number;
}

const DEFAULT_GAP = 24;
const DEFAULT_MIN_VISIBLE = 120;

function fitAxis(
  size: number,
  start: number,
  end: number,
  minVisible: number,
): [number, number] {
  const free = size - start - end;
  if (free >= minVisible) return [start, end];
  // Si el hueco no llega al mínimo, se reparte lo disponible en la misma
  // proporción; con un lienzo diminuto, MapLibre recibe márgenes nulos.
  const available = Math.max(0, size - minVisible);
  const total = start + end;
  if (total <= 0) return [0, 0];
  return [(start / total) * available, (end / total) * available];
}

export function computeMapPadding(
  size: { width: number; height: number },
  insets: MapInsets,
  options: MapPaddingOptions = {},
): MapInsets {
  const gap = options.gap ?? DEFAULT_GAP;
  const minVisible = options.minVisible ?? DEFAULT_MIN_VISIBLE;
  const clean = (value: number) =>
    Number.isFinite(value) ? Math.max(0, value) + gap : gap;
  const [left, right] = fitAxis(
    Math.max(0, size.width),
    clean(insets.left),
    clean(insets.right),
    minVisible,
  );
  const [top, bottom] = fitAxis(
    Math.max(0, size.height),
    clean(insets.top),
    clean(insets.bottom),
    minVisible,
  );
  return {
    top: Math.round(top),
    right: Math.round(right),
    bottom: Math.round(bottom),
    left: Math.round(left),
  };
}

export function samePadding(left: MapInsets, right: MapInsets): boolean {
  return (
    left.top === right.top &&
    left.right === right.right &&
    left.bottom === right.bottom &&
    left.left === right.left
  );
}
