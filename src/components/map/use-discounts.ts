import { useSyncExternalStore } from "react";

import {
  discountsStore,
  EMPTY_DISCOUNTS,
  type DiscountsStore,
} from "@/data/discounts-store";

// En el render estático no hay almacenamiento: se parte sin descuentos.
const getServerSnapshot = () => EMPTY_DISCOUNTS;

/** Descuentos por marca de este navegador, sincronizados entre pestañas. */
export function useDiscounts(store: DiscountsStore = discountsStore) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    getServerSnapshot,
  );
  return { ...snapshot, save: store.save };
}
