import { useEffect, useRef, useState } from "react";

import {
  loadMitecoManifest,
  loadMitecoStations,
  type MitecoManifest,
} from "@/data/miteco";
import type { Station } from "@/domain/stations";

// Carga de los carburantes, común al mapa y a Rutas. Las provincias llegan en
// decenas de respuestas casi seguidas; actualizar el estado con cada una
// repetía 52 veces filtros, orden, ranking y envío al mapa. Se agrupan: el
// avance se publica como mucho cada 250 ms y las estaciones al terminar, o cada
// segundo y medio si la red es lenta, para que el mapa se siga llenando.

const PROGRESS_MS = 250;
const STATIONS_MS = 1_500;

interface FuelData {
  manifest: MitecoManifest | null;
  stations: Station[];
  loadedProvinces: number;
  failedProvinces: string[];
  loadError: string | null;
  loading: boolean;
}

const INITIAL: FuelData = {
  manifest: null,
  stations: [],
  loadedProvinces: 0,
  failedProvinces: [],
  loadError: null,
  loading: true,
};

/** Se carga una vez al montar; al desmontar se cancela todo. */
export function useFuelData({
  errorMessage,
  onError,
}: {
  /** Texto si falla sin un mensaje propio. */
  errorMessage: string;
  onError?: () => void;
}): FuelData {
  const [data, setData] = useState(INITIAL);
  const onErrorRef = useRef(onError);
  const errorMessageRef = useRef(errorMessage);
  useEffect(() => {
    onErrorRef.current = onError;
    errorMessageRef.current = errorMessage;
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const received: Station[] = [];
    let completed = 0;
    let progressTimer: number | undefined;
    let stationsTimer: number | undefined;
    const patch = (next: Partial<FuelData>) =>
      setData((current) => ({ ...current, ...next }));
    const clearTimers = () => {
      window.clearTimeout(progressTimer);
      window.clearTimeout(stationsTimer);
    };

    async function load() {
      let result: Partial<FuelData> = {};
      try {
        const manifest = await loadMitecoManifest(signal);
        if (signal.aborted) return;
        patch({ manifest });
        const { failed } = await loadMitecoStations({
          manifest,
          signal,
          onProvince: (province, count) => {
            for (const station of province.stations) received.push(station);
            completed = count;
            progressTimer ??= window.setTimeout(() => {
              progressTimer = undefined;
              patch({ loadedProvinces: completed });
            }, PROGRESS_MS);
            stationsTimer ??= window.setTimeout(() => {
              stationsTimer = undefined;
              patch({ stations: received.slice(), loadedProvinces: completed });
            }, STATIONS_MS);
          },
        });
        result = { failedProvinces: failed };
      } catch (error) {
        if (signal.aborted) return;
        onErrorRef.current?.();
        result = {
          loadError:
            error instanceof Error ? error.message : errorMessageRef.current,
        };
      }
      if (signal.aborted) return;
      clearTimers();
      patch({
        ...result,
        stations: received.slice(),
        loadedProvinces: completed,
        loading: false,
      });
    }

    void load();
    return () => {
      controller.abort();
      clearTimers();
    };
  }, []);

  return data;
}
