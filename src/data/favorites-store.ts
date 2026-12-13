// Almacén de favoritos en el almacenamiento local del navegador. Es un
// servicio que la persona pide expresamente al pulsar «Guardar en favoritos»;
// no envía nada a ningún servidor. Si el almacenamiento está bloqueado, los
// cambios valen solo para esta página y la interfaz lo explica.

import {
  FAVORITES_KEY,
  isInstallationKey,
  MAX_FAVORITES,
  parseFavorites,
  serializeFavorites,
} from "@/domain/favorites";

export interface FavoritesStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FavoritesSnapshot {
  /** Del último añadido al más antiguo. */
  keys: readonly string[];
  status: "ready" | "blocked";
}

export type ToggleResult = "added" | "removed" | "full" | "invalid";

/** Estado sin favoritos; también el del servidor durante el render estático. */
export const EMPTY_FAVORITES: FavoritesSnapshot = Object.freeze({
  keys: Object.freeze([]) as readonly string[],
  status: "ready",
});

export function createFavoritesStore({
  storage,
}: {
  /** `null` fuera del navegador. Puede lanzar si el almacenamiento está bloqueado. */
  storage: () => FavoritesStorage | null;
}) {
  let snapshot: FavoritesSnapshot | null = null;
  const listeners = new Set<() => void>();

  /** `undefined` si el almacenamiento no se puede leer. */
  const read = (): string[] | undefined => {
    try {
      return parseFavorites(storage()?.getItem(FAVORITES_KEY) ?? null);
    } catch {
      return undefined;
    }
  };

  const write = (keys: readonly string[]): boolean => {
    try {
      storage()?.setItem(FAVORITES_KEY, serializeFavorites(keys));
      return true;
    } catch {
      return false;
    }
  };

  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((key, index) => key === b[index]);

  /** Sustituye el estado solo si cambia, para que la referencia sea estable. */
  const set = (keys: readonly string[], status: FavoritesSnapshot["status"]) => {
    const current = getSnapshot();
    if (current.status === status && same(current.keys, keys)) return;
    snapshot = { keys: Object.freeze([...keys]), status };
    listeners.forEach((listener) => listener());
  };

  function getSnapshot(): FavoritesSnapshot {
    if (snapshot) return snapshot;
    const keys = read();
    snapshot =
      keys === undefined
        ? { keys: EMPTY_FAVORITES.keys, status: "blocked" }
        : keys.length === 0
          ? EMPTY_FAVORITES
          : { keys: Object.freeze(keys), status: "ready" };
    return snapshot;
  }

  /**
   * Parte de lo guardado (otra pestaña pudo cambiarlo sin que llegara aún el
   * evento) salvo con el almacenamiento bloqueado, donde manda la memoria.
   */
  const latest = (): { keys: readonly string[]; blocked: boolean } => {
    const current = getSnapshot();
    if (current.status === "blocked") return { keys: current.keys, blocked: true };
    const stored = read();
    return stored === undefined
      ? { keys: current.keys, blocked: true }
      : { keys: stored, blocked: false };
  };

  const commit = (keys: readonly string[], blocked: boolean) => {
    const saved = !blocked && write(keys);
    set(keys, saved ? "ready" : "blocked");
  };

  const has = (key: string): boolean => getSnapshot().keys.includes(key);

  const toggle = (key: string): ToggleResult => {
    if (!isInstallationKey(key)) return "invalid";
    const { keys, blocked } = latest();
    if (keys.includes(key)) {
      commit(
        keys.filter((item) => item !== key),
        blocked,
      );
      return "removed";
    }
    if (keys.length >= MAX_FAVORITES) {
      // Se refleja lo leído aunque no se añada nada.
      set(keys, blocked ? "blocked" : "ready");
      return "full";
    }
    commit([key, ...keys], blocked);
    return "added";
  };

  /** Quita una clave; `false` si no estaba. */
  const remove = (key: string): boolean => {
    const { keys, blocked } = latest();
    if (!keys.includes(key)) {
      set(keys, blocked ? "blocked" : "ready");
      return false;
    }
    commit(
      keys.filter((item) => item !== key),
      blocked,
    );
    return true;
  };

  /** Otra pestaña cambió los favoritos (evento `storage`). */
  const refresh = (): void => {
    if (getSnapshot().status === "blocked") return;
    const stored = read();
    if (stored === undefined) set(getSnapshot().keys, "blocked");
    else set(stored, "ready");
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { getSnapshot, subscribe, has, toggle, remove, refresh };
}

export type FavoritesStore = ReturnType<typeof createFavoritesStore>;

export const favoritesStore = createFavoritesStore({
  storage: () => (typeof window === "undefined" ? null : window.localStorage),
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === FAVORITES_KEY || event.key === null)
      favoritesStore.refresh();
  });
}
