import { useCallback, useEffect, useMemo, useState } from "react";

import {
  ChargingDataUnavailableError,
  createChargingDetailStore,
  loadChargingIndex,
  type ChargingIndex,
} from "@/data/charging";

// Datos de recarga del mapa energético, independientes de los de carburantes:
// su carga, su error y su antigüedad no bloquean ni retrasan las gasolineras.

export type ChargingDataState =
  | { status: "loading" }
  | { status: "ready"; index: ChargingIndex }
  /** La web se publicó sin datos de recarga (todavía no hay workflow). */
  | { status: "unavailable" }
  | { status: "error"; message: string };

export function useChargingData() {
  const [state, setState] = useState<ChargingDataState>({ status: "loading" });
  // Una caché por página: como mucho cuatro provincias de detalle en memoria.
  const store = useMemo(() => createChargingDetailStore(), []);

  useEffect(() => {
    const controller = new AbortController();
    loadChargingIndex(controller.signal)
      .then((index) => {
        if (!controller.signal.aborted) setState({ status: "ready", index });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState(
          error instanceof ChargingDataUnavailableError
            ? { status: "unavailable" }
            : {
                status: "error",
                message:
                  error instanceof Error
                    ? error.message
                    : "No se pudieron cargar los puntos de recarga.",
              },
        );
      });
    return () => controller.abort();
  }, []);

  /**
   * Vuelve a pedir el índice sin la copia del navegador. Se usa cuando un
   * detalle provincial es de una publicación más nueva que el índice cargado.
   */
  const reload = useCallback(async () => {
    const index = await loadChargingIndex(new AbortController().signal, {
      reload: true,
    });
    store.clear();
    setState({ status: "ready", index });
    return index;
  }, [store]);

  return { state, store, reload };
}
