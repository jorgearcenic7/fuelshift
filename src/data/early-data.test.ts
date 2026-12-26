import { afterEach, describe, expect, it, vi } from "vitest";

import { EARLY_DATA_SCRIPT, takeEarlyJson } from "./early-data";

const manifest = {
  provinces: [
    { file: "provinces/01.json" },
    { file: "provinces/28.json" },
    { file: "../secreto.json" },
  ],
};

/** Ejecuta el script en línea como lo haría el HTML. */
function run(script: string, fetchImpl: typeof fetch) {
  new Function("window", "fetch", script)(globalThis, fetchImpl);
}

const STORE = "__fuelshiftDatos";

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[STORE];
});

describe("descargas adelantadas", () => {
  it("pide el manifiesto, sus provincias y la recarga, y se recogen una vez", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      Response.json(url.endsWith("manifest.json") ? manifest : { url }),
    );
    run(EARLY_DATA_SCRIPT, fetchImpl as never);
    expect(await takeEarlyJson("/data/miteco/manifest.json")).toEqual(manifest);
    expect(await takeEarlyJson("/data/miteco/provinces/28.json")).toEqual({
      url: "/data/miteco/provinces/28.json",
    });
    expect(await takeEarlyJson("/data/recarga/index.json")).toBeTruthy();
    // Una ruta que no es provincial no se pide.
    expect(fetchImpl.mock.calls.map(([url]) => url).sort()).toEqual([
      "/data/miteco/manifest.json",
      "/data/miteco/provinces/01.json",
      "/data/miteco/provinces/28.json",
      "/data/recarga/index.json",
    ]);
    // Recogida: una segunda lectura (reintento) vuelve a la red.
    expect(takeEarlyJson("/data/miteco/manifest.json")).toBeNull();
  });

  it("un fallo rechaza la promesa sin dejarla sin capturar", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 503 }));
    run(EARLY_DATA_SCRIPT, fetchImpl as never);
    await expect(takeEarlyJson("/data/recarga/index.json")).rejects.toThrow("503");
  });

  it("sin script no hay nada que recoger, tampoco en un Worker sin window", () => {
    expect(typeof window).toBe("undefined");
    expect(takeEarlyJson("/data/miteco/manifest.json")).toBeNull();
  });
});
