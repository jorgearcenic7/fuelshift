import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadElectricCatalog } from "./electric-catalog";

const example = (file: string, version = "recarga-1.2") =>
  JSON.parse(
    readFileSync(
      new URL(`../../contracts/examples/${version}/${file}`, import.meta.url),
      "utf8",
    ),
  );

function mockCatalog(
  version = "recarga-1.2",
  alter?: (province: ReturnType<typeof example>) => void,
) {
  const index = example("index.json", version);
  const province = example("provinces/28.json", version);
  alter?.(province);
  const fetcher = vi.fn(async (url: string) =>
    Response.json(url.endsWith("index.json") ? index : province),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

describe("catálogo del planificador eléctrico", () => {
  it("solo descarga al solicitarlo y conserva identidades, potencia y procedencia", async () => {
    const fetcher = mockCatalog();
    expect(fetcher).not.toHaveBeenCalled();
    const catalog = await loadElectricCatalog();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(catalog.sites[0].connectors[0]).toMatchObject({
      siteId: "2026000001",
      evseId: "ES*FSX*E0001",
      connectorId: "1",
      operatorId: "ES*FSX",
      maxPowerKw: 150,
      schemaVersion: "1.2.0",
      powerConsistency: "consistent",
      provenance: {
        generation: catalog.generation,
        retrievedAt: catalog.retrievedAt,
        source: catalog.source,
      },
    });
    expect(catalog.labels["2026000001"].municipality).toBe("Madrid");
    expect(
      catalog.sites[0].connectors.find((c) => c.powerInconsistent)?.maxPowerKw,
    ).toBe(1000);
  });

  it("adapta 1.1 sin inventar coherencia", async () => {
    mockCatalog("recarga");
    expect(
      (await loadElectricCatalog()).sites[0].connectors.every(
        (c) => c.powerConsistency === "unverified",
      ),
    ).toBe(true);
  });

  it("excluye EVSE inaccesibles sin inventar conectores del resumen", async () => {
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].evses[0].accessible = false;
    });
    expect((await loadElectricCatalog()).sites[0].connectors).toEqual([]);
  });

  it("rechaza el lote si cambia la generación", async () => {
    mockCatalog("recarga-1.2", (province) => {
      province.generation = "aaaaaaaaaaaaaaaaaaaa";
    });
    await expect(loadElectricCatalog()).rejects.toThrow("actualizado");
  });

  it("rechaza una provincia incompleta o ajena al índice", async () => {
    mockCatalog("recarga-1.2", (province) => {
      province.sites = [];
    });
    await expect(loadElectricCatalog()).rejects.toThrow("recuento");
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].id = "otro";
    });
    await expect(loadElectricCatalog()).rejects.toThrow("no corresponde");
  });

  it("rechaza fecha, identidades y coordenadas inconsistentes", async () => {
    const index = example("index.json");
    index.retrieved_at = "sin fecha";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(index)),
    );
    await expect(loadElectricCatalog()).rejects.toThrow("Fecha");
    const duplicate = example("index.json");
    duplicate.sites.push(structuredClone(duplicate.sites[0]));
    duplicate.site_count = 2;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(duplicate)),
    );
    await expect(loadElectricCatalog()).rejects.toThrow("repetidas");
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].location.latitude += 0.1;
    });
    await expect(loadElectricCatalog()).rejects.toThrow("no corresponde");
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].location.longitude += 0.1;
    });
    await expect(loadElectricCatalog()).rejects.toThrow("no corresponde");
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].operator.code = "";
    });
    await expect(loadElectricCatalog()).rejects.toThrow("no corresponde");
  });

  it("utiliza el nombre del operador si falta el del emplazamiento", async () => {
    mockCatalog("recarga-1.2", (province) => {
      province.sites[0].name = null;
    });
    expect((await loadElectricCatalog()).labels["2026000001"].name).toBe(
      "Operador sintético de pruebas",
    );
  });

  it("no inicia descargas al cancelar y no conserva un lote parcial", async () => {
    const fetcher = mockCatalog();
    const controller = new AbortController();
    controller.abort();
    await expect(loadElectricCatalog(controller.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockImplementation(async () => new Response("", { status: 503 }));
    await expect(loadElectricCatalog()).rejects.toThrow("503");
    mockCatalog();
    expect((await loadElectricCatalog()).sites).toHaveLength(1);
  });

  it("cancela descargas provinciales en curso", async () => {
    const index = example("index.json");
    let started: (() => void) | undefined;
    const provinceStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith("index.json")) return Response.json(index);
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Cancelado", "AbortError")),
            { once: true },
          );
          started?.();
        });
      }),
    );
    const controller = new AbortController();
    const pending = loadElectricCatalog(controller.signal);
    await provinceStarted;
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it("limita a tres las descargas provinciales simultáneas", async () => {
    const index = example("index.json");
    const baseProvince = example("provinces/28.json");
    const summary = index.sites[0];
    const provinceIds = ["01", "02", "03", "04", "05"];
    index.provinces = provinceIds.map((id) => ({
      id,
      name: id,
      file: `provinces/${id}.json`,
      site_count: 1,
    }));
    index.site_count = 5;
    index.sites = provinceIds.map((id) => {
      const row = [...summary];
      row[0] = id;
      row[1] = id;
      return row;
    });
    let active = 0;
    let peak = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("index.json")) return Response.json(index);
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        const province = structuredClone(baseProvince);
        const id = url.match(/(\d{2})\.json$/)![1];
        province.province.id = id;
        province.sites[0].id = id;
        return Response.json(province);
      }),
    );
    expect((await loadElectricCatalog()).sites.map((site) => site.id)).toEqual(
      provinceIds,
    );
    expect(peak).toBe(3);
  });
});
