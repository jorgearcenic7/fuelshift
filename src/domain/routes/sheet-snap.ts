/**
 * Posiciones de la hoja inferior del planificador en móvil:
 * - `peek`: solo el resumen (duración, distancia y mejor parada);
 * - `half`: resumen y primeras gasolineras;
 * - `full`: itinerario completo y detalle.
 *
 * La lógica es pura para poder probar el gesto sin un navegador.
 */
export type SheetSnap = "peek" | "half" | "full";

export const SHEET_SNAPS: readonly SheetSnap[] = ["peek", "half", "full"];

/** Alturas visibles de cada posición, en píxeles y en orden creciente. */
export type SnapHeights = Record<SheetSnap, number>;

/** Velocidad (px/ms) a partir de la cual el gesto avanza una posición. */
export const FLICK_VELOCITY = 0.45;
/** Proyección del impulso: cuánto «vuela» la hoja tras soltarla. */
const MOMENTUM_MS = 180;

function step(snap: SheetSnap, direction: 1 | -1): SheetSnap {
  const index = SHEET_SNAPS.indexOf(snap) + direction;
  return SHEET_SNAPS[Math.min(SHEET_SNAPS.length - 1, Math.max(0, index))];
}

/**
 * Posición final tras soltar la hoja.
 * @param dragOffset desplazamiento del dedo en px (positivo hacia abajo).
 * @param velocity velocidad al soltar en px/ms (positiva hacia abajo).
 */
export function resolveSnap(
  current: SheetSnap,
  heights: SnapHeights,
  dragOffset: number,
  velocity: number,
): SheetSnap {
  if (Math.abs(velocity) >= FLICK_VELOCITY) {
    return step(current, velocity > 0 ? -1 : 1);
  }
  const projected = heights[current] - dragOffset - velocity * MOMENTUM_MS;
  return SHEET_SNAPS.reduce((best, snap) =>
    Math.abs(heights[snap] - projected) < Math.abs(heights[best] - projected)
      ? snap
      : best,
  );
}

/** Teclado sobre el asa: flechas suben y bajan; Inicio y Fin van a los extremos. */
export function snapForKey(current: SheetSnap, key: string): SheetSnap | null {
  switch (key) {
    case "ArrowUp":
      return step(current, 1);
    case "ArrowDown":
      return step(current, -1);
    case "Home":
      return "full";
    case "End":
      return "peek";
    default:
      return null;
  }
}

/** Pulsar el asa: abre un nivel más y, desde arriba, vuelve al resumen. */
export function cycleSnap(current: SheetSnap): SheetSnap {
  return current === "full" ? "peek" : step(current, 1);
}

export const SNAP_LABELS: Record<SheetSnap, string> = {
  peek: "resumen",
  half: "media altura",
  full: "pantalla completa",
};

/** Desplazamiento vertical de la hoja (altura total fija) para mostrar `visible` px. */
export function translateFor(sheetHeight: number, visible: number): number {
  return Math.max(0, sheetHeight - visible);
}
