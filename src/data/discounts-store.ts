// Descuentos por marca en el almacenamiento local del navegador. Solo los crea
// la persona y nunca se envían a ningún servidor. Si el almacenamiento está
// bloqueado, valen para esta página y la interfaz lo explica.

import {
  DISCOUNTS_KEY,
  MAX_DISCOUNTS,
  parseDiscounts,
  type BrandDiscount,
} from "@/domain/brand-discounts";

export interface DiscountsSnapshot {
  discounts: readonly BrandDiscount[];
  status: "ready" | "blocked";
}

export const EMPTY_DISCOUNTS: DiscountsSnapshot = Object.freeze({
  discounts: Object.freeze([]) as readonly BrandDiscount[],
  status: "ready",
});

interface DiscountsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createDiscountsStore({
  storage,
}: {
  storage: () => DiscountsStorage | null;
}) {
  let snapshot: DiscountsSnapshot | null = null;
  const listeners = new Set<() => void>();

  const read = (): BrandDiscount[] | undefined => {
    try {
      return parseDiscounts(storage()?.getItem(DISCOUNTS_KEY) ?? null);
    } catch {
      return undefined;
    }
  };

  function getSnapshot(): DiscountsSnapshot {
    if (snapshot) return snapshot;
    const discounts = read();
    snapshot =
      discounts === undefined
        ? { discounts: EMPTY_DISCOUNTS.discounts, status: "blocked" }
        : discounts.length === 0
          ? EMPTY_DISCOUNTS
          : { discounts: Object.freeze(discounts), status: "ready" };
    return snapshot;
  }

  const publish = (next: DiscountsSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  /** Añade o sustituye el descuento de una marca; quita si `value` es null. */
  const save = (brand: string, discount: BrandDiscount | null): boolean => {
    const current = getSnapshot();
    const rest = current.discounts.filter((item) => item.brand !== brand);
    const next = discount ? [discount, ...rest] : rest;
    if (next.length > MAX_DISCOUNTS) return false;
    let status: DiscountsSnapshot["status"] = current.status;
    if (status === "ready") {
      try {
        storage()?.setItem(DISCOUNTS_KEY, JSON.stringify(next));
      } catch {
        status = "blocked";
      }
    }
    publish({ discounts: Object.freeze(next), status });
    return true;
  };

  /** Otra pestaña cambió los descuentos (evento `storage`). */
  const refresh = () => {
    if (getSnapshot().status === "blocked") return;
    const stored = read();
    publish(
      stored === undefined
        ? { discounts: getSnapshot().discounts, status: "blocked" }
        : { discounts: Object.freeze(stored), status: "ready" },
    );
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { getSnapshot, subscribe, save, refresh };
}

export type DiscountsStore = ReturnType<typeof createDiscountsStore>;

export const discountsStore = createDiscountsStore({
  storage: () => (typeof window === "undefined" ? null : window.localStorage),
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === DISCOUNTS_KEY || event.key === null)
      discountsStore.refresh();
  });
}
