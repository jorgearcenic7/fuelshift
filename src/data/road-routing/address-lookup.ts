import { RoutingError } from "@/domain/refuel/road-routing";
import {
  PLACE_SEARCH_POLICY,
  RecentCache,
  remoteQueryKey,
} from "@/domain/routes/place-search";

import type { AddressSuggestion } from "./worker-client";

/**
 * Consultas de direcciones del planificador, compartidas por salida y destino:
 * - caché en memoria por texto normalizado (repetir «Calle Mayor» no gasta);
 * - una sola consulta en curso por texto (se reutiliza su promesa);
 * - como mucho `maxAutomatic` consultas automáticas por visita;
 * - tras una cuota o un límite agotados, ninguna automática más en la visita.
 * Cancelar la consulta anterior es cosa de `search` (`useAddressSearch`).
 */
export interface AddressLookup {
  cached(text: string): AddressSuggestion[] | undefined;
  automaticAllowed(): boolean;
  /** Consulta (o reutiliza) las direcciones; lanza `RoutingError`. */
  search(text: string, automatic: boolean): Promise<AddressSuggestion[]>;
  /** Motivo por el que se detuvieron las consultas automáticas, si lo hay. */
  stopped(): "limit" | "quota" | null;
}

export function createAddressLookup(
  search: (text: string) => Promise<AddressSuggestion[]>,
  {
    maxAutomatic = PLACE_SEARCH_POLICY.maxAutomaticPerVisit,
    cacheEntries = PLACE_SEARCH_POLICY.cacheEntries,
    onStop,
  }: {
    maxAutomatic?: number;
    cacheEntries?: number;
    /** Avisa (una vez por motivo) de que se detienen las automáticas. */
    onStop?: (reason: "limit" | "quota") => void;
  } = {},
): AddressLookup {
  const cache = new RecentCache<AddressSuggestion[]>(cacheEntries);
  const inflight = new Map<string, Promise<AddressSuggestion[]>>();
  let automaticCount = 0;
  let stopped: "limit" | "quota" | null = null;
  const stop = (reason: "limit" | "quota") => {
    if (stopped === reason || stopped === "quota") return;
    stopped = reason;
    onStop?.(reason);
  };

  return {
    cached(text) {
      const key = remoteQueryKey(text);
      return key ? cache.get(key) : undefined;
    },
    automaticAllowed() {
      return stopped === null && automaticCount < maxAutomatic;
    },
    stopped: () => stopped,
    search(text, automatic) {
      const key = remoteQueryKey(text);
      if (!key) {
        return Promise.reject(
          new RoutingError(
            "invalid-request",
            "Escribe entre 3 y 80 caracteres de una dirección.",
            "geoapify",
          ),
        );
      }
      const known = cache.get(key);
      if (known) return Promise.resolve(known);
      const pending = inflight.get(key);
      if (pending) return pending;
      if (automatic) {
        if (!(stopped === null && automaticCount < maxAutomatic)) {
          return Promise.reject(
            new RoutingError(
              "rate-limited",
              "Pulsa Intro para buscar direcciones.",
              "geoapify",
            ),
          );
        }
        automaticCount += 1;
        if (automaticCount >= maxAutomatic) stop("limit");
      }
      const request = search(text)
        .then((results) => {
          cache.set(key, results);
          return results;
        })
        .catch((error: unknown) => {
          if (
            error instanceof RoutingError &&
            (error.kind === "quota-exceeded" || error.kind === "rate-limited")
          )
            stop("quota");
          throw error;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, request);
      return request;
    },
  };
}
