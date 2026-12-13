import { describe, expect, it, vi } from "vitest";

import { RoutingError } from "@/domain/refuel/road-routing";

import { createAddressLookup } from "./address-lookup";
import type { AddressSuggestion } from "./worker-client";

const OVIEDO: AddressSuggestion = {
  label: "Calle Uría 10, Oviedo",
  location: { latitude: 43.36, longitude: -5.85 },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("createAddressLookup", () => {
  it("guarda en caché por texto normalizado y no repite la consulta", async () => {
    const search = vi.fn().mockResolvedValue([OVIEDO]);
    const lookup = createAddressLookup(search);
    await expect(lookup.search("Calle Uría 10", false)).resolves.toEqual([
      OVIEDO,
    ]);
    expect(lookup.cached("  calle   URIA 10")).toEqual([OVIEDO]);
    await lookup.search("calle uria 10", true);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("reutiliza la consulta en curso del mismo texto", async () => {
    const pending = deferred<AddressSuggestion[]>();
    const search = vi.fn().mockReturnValue(pending.promise);
    const lookup = createAddressLookup(search);
    const first = lookup.search("Calle Mayor", true);
    const second = lookup.search("calle mayor", false);
    expect(search).toHaveBeenCalledTimes(1);
    pending.resolve([OVIEDO]);
    await expect(Promise.all([first, second])).resolves.toEqual([
      [OVIEDO],
      [OVIEDO],
    ]);
  });

  it("limita las consultas automáticas por visita, no las pedidas", async () => {
    const search = vi.fn().mockResolvedValue([]);
    const onStop = vi.fn();
    const lookup = createAddressLookup(search, { maxAutomatic: 2, onStop });
    await lookup.search("calle uno", true);
    expect(lookup.automaticAllowed()).toBe(true);
    await lookup.search("calle dos", true);
    expect(lookup.automaticAllowed()).toBe(false);
    expect(lookup.stopped()).toBe("limit");
    expect(onStop).toHaveBeenCalledWith("limit");
    await expect(lookup.search("calle tres", true)).rejects.toBeInstanceOf(
      RoutingError,
    );
    // Intro o el botón de buscar siguen funcionando.
    await lookup.search("calle tres", false);
    expect(search).toHaveBeenCalledTimes(3);
  });

  it("detiene las automáticas tras una cuota agotada", async () => {
    const search = vi
      .fn()
      .mockRejectedValue(new RoutingError("quota-exceeded", "cuota"));
    const onStop = vi.fn();
    const lookup = createAddressLookup(search, { onStop });
    await expect(lookup.search("calle mayor", true)).rejects.toMatchObject({
      kind: "quota-exceeded",
    });
    expect(lookup.automaticAllowed()).toBe(false);
    expect(lookup.stopped()).toBe("quota");
    expect(onStop).toHaveBeenCalledWith("quota");
    // Un fallo no se guarda en caché: pedirlo de nuevo vuelve a consultar.
    expect(lookup.cached("calle mayor")).toBeUndefined();
  });

  it("no consulta textos inválidos", async () => {
    const search = vi.fn();
    const lookup = createAddressLookup(search);
    await expect(lookup.search("ab", false)).rejects.toMatchObject({
      kind: "invalid-request",
    });
    expect(search).not.toHaveBeenCalled();
  });
});
