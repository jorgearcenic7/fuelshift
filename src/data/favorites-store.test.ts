import { describe, expect, it, vi } from "vitest";

import { FAVORITES_KEY, MAX_FAVORITES } from "@/domain/favorites";

import { createFavoritesStore, EMPTY_FAVORITES } from "./favorites-store";

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(FAVORITES_KEY, initial);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const saved = (storage: ReturnType<typeof memoryStorage>) =>
  JSON.parse(storage.data.get(FAVORITES_KEY) ?? "null");

describe("almacén de favoritos", () => {
  it("empieza vacío sin almacenamiento ni datos", () => {
    expect(createFavoritesStore({ storage: () => null }).getSnapshot()).toBe(
      EMPTY_FAVORITES,
    );
    const store = createFavoritesStore({ storage: () => memoryStorage() });
    expect(store.getSnapshot()).toEqual({ keys: [], status: "ready" });
  });

  it("guarda y quita con el último añadido primero", () => {
    const storage = memoryStorage();
    const store = createFavoritesStore({ storage: () => storage });
    expect(store.toggle("520")).toBe("added");
    expect(store.toggle("c:AB12")).toBe("added");
    expect(store.getSnapshot().keys).toEqual(["c:AB12", "520"]);
    expect(saved(storage)).toEqual({ v: 1, ids: ["c:AB12", "520"] });
    expect(store.has("520")).toBe(true);

    expect(store.toggle("520")).toBe("removed");
    expect(store.has("520")).toBe(false);
    expect(saved(storage)).toEqual({ v: 1, ids: ["c:AB12"] });

    expect(store.remove("c:AB12")).toBe(true);
    expect(store.remove("c:AB12")).toBe(false);
    expect(saved(storage)).toEqual({ v: 1, ids: [] });
  });

  it("persiste entre cargas de la página", () => {
    const storage = memoryStorage();
    createFavoritesStore({ storage: () => storage }).toggle("7");
    const reloaded = createFavoritesStore({ storage: () => storage });
    expect(reloaded.getSnapshot().keys).toEqual(["7"]);
  });

  it("solo guarda claves: ni coordenadas ni fechas ni otros campos", () => {
    const storage = memoryStorage();
    const store = createFavoritesStore({ storage: () => storage });
    store.toggle("520");
    expect(storage.data.get(FAVORITES_KEY)).toBe('{"v":1,"ids":["520"]}');
    expect([...storage.data.keys()]).toEqual([FAVORITES_KEY]);
  });

  it("rechaza claves inválidas sin tocar el almacenamiento", () => {
    const storage = memoryStorage();
    const store = createFavoritesStore({ storage: () => storage });
    expect(store.toggle("40.41,-3.70")).toBe("invalid");
    expect(storage.data.size).toBe(0);
  });

  it("tolera datos corruptos, otra versión y duplicados", () => {
    for (const raw of ["{roto", '{"v":9,"ids":["1"]}', '"x"']) {
      const store = createFavoritesStore({ storage: () => memoryStorage(raw) });
      expect(store.getSnapshot()).toEqual({ keys: [], status: "ready" });
    }
    const storage = memoryStorage('{"v":1,"ids":["1","1",2,"c:A","malo"]}');
    const store = createFavoritesStore({ storage: () => storage });
    expect(store.getSnapshot().keys).toEqual(["1", "c:A"]);
    // Al escribir se limpia lo inválido.
    store.toggle("3");
    expect(saved(storage)).toEqual({ v: 1, ids: ["3", "1", "c:A"] });
  });

  it("no añade por encima del límite", () => {
    const ids = Array.from({ length: MAX_FAVORITES }, (_, i) => `${i + 1}`);
    const storage = memoryStorage(JSON.stringify({ v: 1, ids }));
    const store = createFavoritesStore({ storage: () => storage });
    const before = store.getSnapshot();
    expect(store.toggle("999")).toBe("full");
    expect(store.has("999")).toBe(false);
    expect(store.getSnapshot()).toBe(before);
    // Quitar uno sigue siendo posible y deja hueco.
    expect(store.toggle("1")).toBe("removed");
    expect(store.toggle("999")).toBe("added");
    expect(store.getSnapshot().keys[0]).toBe("999");
  });

  it("con la lectura bloqueada funciona solo en memoria", () => {
    const setItem = vi.fn();
    const store = createFavoritesStore({
      storage: () => ({
        getItem: () => {
          throw new DOMException("bloqueado", "SecurityError");
        },
        setItem,
      }),
    });
    expect(store.getSnapshot()).toEqual({ keys: [], status: "blocked" });
    expect(store.toggle("520")).toBe("added");
    expect(store.getSnapshot()).toEqual({ keys: ["520"], status: "blocked" });
    expect(setItem).not.toHaveBeenCalled();
  });

  it("si acceder al almacenamiento lanza, también queda bloqueado", () => {
    const store = createFavoritesStore({
      storage: () => {
        throw new DOMException("bloqueado", "SecurityError");
      },
    });
    expect(store.getSnapshot().status).toBe("blocked");
    expect(store.toggle("c:AB")).toBe("added");
    expect(store.has("c:AB")).toBe(true);
  });

  it("con la escritura bloqueada conserva el cambio en la página", () => {
    const store = createFavoritesStore({
      storage: () => ({
        getItem: () => null,
        setItem: () => {
          throw new DOMException("lleno", "QuotaExceededError");
        },
      }),
    });
    expect(store.getSnapshot().status).toBe("ready");
    expect(store.toggle("520")).toBe("added");
    expect(store.getSnapshot()).toEqual({ keys: ["520"], status: "blocked" });
    expect(store.toggle("520")).toBe("removed");
    expect(store.getSnapshot()).toEqual({ keys: [], status: "blocked" });
  });

  it("sincroniza los cambios de otra pestaña con refresh", () => {
    const storage = memoryStorage();
    const store = createFavoritesStore({ storage: () => storage });
    const other = createFavoritesStore({ storage: () => storage });
    store.getSnapshot();
    const listener = vi.fn();
    store.subscribe(listener);

    other.toggle("520");
    store.refresh();
    expect(store.getSnapshot().keys).toEqual(["520"]);
    expect(listener).toHaveBeenCalledTimes(1);

    // Sin cambios no avisa ni cambia la referencia.
    const snapshot = store.getSnapshot();
    store.refresh();
    expect(store.getSnapshot()).toBe(snapshot);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("parte de lo guardado por otra pestaña aunque no llegara el evento", () => {
    const storage = memoryStorage();
    const store = createFavoritesStore({ storage: () => storage });
    const other = createFavoritesStore({ storage: () => storage });
    store.toggle("1");
    other.toggle("2");
    store.toggle("3");
    expect(saved(storage)).toEqual({ v: 1, ids: ["3", "2", "1"] });
  });

  it("ofrece un snapshot estable mientras no cambia", () => {
    const store = createFavoritesStore({
      storage: () => memoryStorage('{"v":1,"ids":["1"]}'),
    });
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    expect(store.has("1")).toBe(true);
    expect(store.getSnapshot()).toBe(first);
  });

  it("avisa a los suscriptores y permite darse de baja", () => {
    const store = createFavoritesStore({ storage: () => memoryStorage() });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const before = store.getSnapshot();
    store.toggle("1");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).not.toBe(before);
    unsubscribe();
    store.toggle("1");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("con el almacenamiento bloqueado refresh no pisa lo elegido en la página", () => {
    let blocked = false;
    const storage = memoryStorage();
    const store = createFavoritesStore({
      storage: () => {
        if (blocked) throw new DOMException("bloqueado", "SecurityError");
        return storage;
      },
    });
    store.toggle("1");
    blocked = true;
    store.refresh();
    expect(store.getSnapshot()).toEqual({ keys: ["1"], status: "blocked" });
    blocked = false;
    storage.data.clear();
    store.refresh();
    expect(store.getSnapshot()).toEqual({ keys: ["1"], status: "blocked" });
  });
});
