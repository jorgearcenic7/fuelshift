import { describe, expect, it, vi } from "vitest";

import { DISCOUNTS_KEY } from "@/domain/brand-discounts";

import { createDiscountsStore } from "./discounts-store";

function memory(initial: string | null = null) {
  let value = initial;
  return {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key: string, next: string) => {
      value = next;
    }),
    read: () => value,
  };
}

describe("almacén de descuentos", () => {
  it("guarda, sustituye y quita el descuento de una marca", () => {
    const storage = memory();
    const store = createDiscountsStore({ storage: () => storage });
    const listener = vi.fn();
    store.subscribe(listener);

    store.save("REPSOL", { brand: "REPSOL", kind: "cents", value: 5 });
    store.save("REPSOL", { brand: "REPSOL", kind: "percent", value: 2 });
    store.save("GALP", { brand: "GALP", kind: "cents", value: 3 });
    expect(store.getSnapshot().discounts.map(({ brand }) => brand)).toEqual([
      "GALP",
      "REPSOL",
    ]);
    expect(JSON.parse(storage.read()!)).toHaveLength(2);
    expect(storage.setItem).toHaveBeenCalledWith(
      DISCOUNTS_KEY,
      expect.any(String),
    );

    store.save("GALP", null);
    expect(store.getSnapshot().discounts).toEqual([
      { brand: "REPSOL", kind: "percent", value: 2 },
    ]);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("con el almacenamiento bloqueado funciona en memoria y lo indica", () => {
    const store = createDiscountsStore({
      storage: () => ({
        getItem: () => {
          throw new Error("bloqueado");
        },
        setItem: () => {
          throw new Error("bloqueado");
        },
      }),
    });
    expect(store.getSnapshot().status).toBe("blocked");
    store.save("BP", { brand: "BP", kind: "cents", value: 2 });
    expect(store.getSnapshot()).toMatchObject({
      status: "blocked",
      discounts: [{ brand: "BP" }],
    });
  });
});
