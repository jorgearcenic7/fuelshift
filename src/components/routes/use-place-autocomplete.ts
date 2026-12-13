import { useMemo, useState } from "react";

import { useAddressSearch } from "@/components/refuel/use-refuel-search";
import {
  createAddressLookup,
  type AddressLookup,
} from "@/data/road-routing/address-lookup";

/** Direcciones del planificador con caché, deduplicación y límites por visita. */
export interface PlaceAutocomplete extends Omit<AddressLookup, "stopped"> {
  /** Hay servicio de direcciones (si no, solo coincidencias locales). */
  enabled: boolean;
  /** Motivo por el que se detuvieron las consultas automáticas, si lo hay. */
  stopped: "limit" | "quota" | null;
}

const DISABLED: PlaceAutocomplete = {
  enabled: false,
  stopped: null,
  cached: () => undefined,
  automaticAllowed: () => false,
  search: () => Promise.reject(new Error("Servicio de direcciones apagado")),
};

export function usePlaceAutocomplete(): PlaceAutocomplete {
  const searchAddress = useAddressSearch({ exclusive: false });
  const [stopped, setStopped] = useState<PlaceAutocomplete["stopped"]>(null);
  const lookup = useMemo(
    () =>
      searchAddress
        ? createAddressLookup(searchAddress, { onStop: setStopped })
        : null,
    [searchAddress],
  );
  return useMemo(
    () =>
      lookup
        ? {
            enabled: true,
            stopped,
            cached: lookup.cached,
            automaticAllowed: lookup.automaticAllowed,
            search: lookup.search,
          }
        : DISABLED,
    [lookup, stopped],
  );
}
