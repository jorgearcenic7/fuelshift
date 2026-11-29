import { useEffect, useRef } from "react";

import {
  resolveSnap,
  translateFor,
  type SheetSnap,
  type SnapHeights,
} from "@/domain/routes/sheet-snap";

/** Movimiento mínimo antes de decidir si el gesto mueve la hoja o el contenido. */
const START_THRESHOLD = 6;

/**
 * Gesto de la hoja inferior del planificador (móvil). Mismo patrón táctil que
 * la hoja del mapa: escuchas nativas con `touchmove` no pasivo, para cancelar
 * el desplazamiento del documento solo mientras se arrastra la hoja.
 *
 * - Desde el asa o la cabecera, el gesto siempre mueve la hoja.
 * - En `peek` y `half` el contenido no se desplaza: cualquier gesto vertical
 *   mueve la hoja, como en las aplicaciones de navegación.
 * - En `full` el contenido se desplaza; solo se baja la hoja arrastrando hacia
 *   abajo con la lista ya arriba del todo.
 *
 * El hook mueve la hoja con `transform` durante el gesto y, al soltar,
 * devuelve la posición elegida; el estilo final lo pinta React.
 */
export function useSnapSheet({
  snap,
  heights,
  sheetHeight,
  onSnapChange,
  enabled,
}: {
  snap: SheetSnap;
  heights: SnapHeights;
  sheetHeight: number;
  onSnapChange: (snap: SheetSnap) => void;
  enabled: boolean;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  const latest = useRef({ snap, heights, sheetHeight, onSnapChange });

  useEffect(() => {
    latest.current = { snap, heights, sheetHeight, onSnapChange };
  });

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !enabled) return;

    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocity = 0;
    let fromHandle = false;
    let scrollAtTop = true;
    let state: "idle" | "pending" | "dragging" | "ignored" = "idle";

    const clear = () => {
      sheet.removeAttribute("data-dragging");
      sheet.style.removeProperty("transform");
      state = "idle";
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const target = event.target as HTMLElement;
      // Los campos conservan su propio gesto (selección de texto, cursor).
      if (target.closest("input, select, textarea, [role='slider']")) {
        state = "ignored";
        return;
      }
      fromHandle = target.closest("[data-sheet-handle]") !== null;
      const scroller = sheet.querySelector<HTMLElement>("[data-sheet-scroll]");
      scrollAtTop = !scroller || scroller.scrollTop <= 0;
      startY = lastY = event.touches[0].clientY;
      lastTime = event.timeStamp;
      velocity = 0;
      state = "pending";
    };

    const onMove = (event: TouchEvent) => {
      if (state === "idle" || state === "ignored") return;
      const y = event.touches[0].clientY;
      const dy = y - startY;
      const dt = event.timeStamp - lastTime;
      if (dt > 0) velocity = (y - lastY) / dt;
      lastY = y;
      lastTime = event.timeStamp;

      const {
        snap: current,
        heights: snaps,
        sheetHeight: height,
      } = latest.current;
      if (state === "pending") {
        if (Math.abs(dy) < START_THRESHOLD) return;
        const movesSheet =
          fromHandle || current !== "full" || (dy > 0 && scrollAtTop);
        if (!movesSheet) {
          state = "ignored";
          return;
        }
        state = "dragging";
        sheet.setAttribute("data-dragging", "true");
      }

      event.preventDefault();
      // La hoja sigue al dedo entre la posición más baja y la más alta.
      const visible = Math.min(
        snaps.full,
        Math.max(snaps.peek, snaps[current] - dy),
      );
      sheet.style.transform = `translateY(${translateFor(height, visible)}px)`;
    };

    const onEnd = () => {
      if (state !== "dragging") {
        state = "idle";
        return;
      }
      const {
        snap: current,
        heights: snaps,
        onSnapChange: change,
      } = latest.current;
      const next = resolveSnap(current, snaps, lastY - startY, velocity);
      // Se reactiva la transición antes de soltar la posición manual para que
      // la hoja termine el recorrido animada.
      sheet.removeAttribute("data-dragging");
      void sheet.offsetHeight;
      sheet.style.removeProperty("transform");
      state = "idle";
      // Tras un arrastre no debe contar el toque sobre el asa ni sobre una fila.
      const suppressClick = (click: Event) => {
        click.stopPropagation();
        click.preventDefault();
      };
      sheet.addEventListener("click", suppressClick, {
        capture: true,
        once: true,
      });
      window.setTimeout(
        () =>
          sheet.removeEventListener("click", suppressClick, { capture: true }),
        400,
      );
      if (next !== current) change(next);
    };

    sheet.addEventListener("touchstart", onStart, { passive: true });
    sheet.addEventListener("touchmove", onMove, { passive: false });
    sheet.addEventListener("touchend", onEnd);
    sheet.addEventListener("touchcancel", clear);
    return () => {
      sheet.removeEventListener("touchstart", onStart);
      sheet.removeEventListener("touchmove", onMove);
      sheet.removeEventListener("touchend", onEnd);
      sheet.removeEventListener("touchcancel", clear);
      clear();
    };
  }, [enabled]);

  return sheetRef;
}
