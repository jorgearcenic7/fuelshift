import { useCallback, useMemo, useSyncExternalStore } from "react";

import {
  EMPTY_FAVORITES,
  favoritesStore,
  type FavoritesStore,
} from "@/data/favorites-store";

// En el render estático no hay almacenamiento: se parte sin favoritos y se
// leen al hidratar.
const getServerSnapshot = () => EMPTY_FAVORITES;

/** Favoritos de este navegador, sincronizados entre componentes y pestañas. */
export function useFavorites(store: FavoritesStore = favoritesStore) {
  const { keys, status } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    getServerSnapshot,
  );
  const set = useMemo(() => new Set(keys), [keys]);
  const has = useCallback((key: string) => set.has(key), [set]);
  return {
    keys,
    status,
    set,
    has,
    toggle: store.toggle,
    remove: store.remove,
  };
}
