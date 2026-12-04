import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  ChargingDataUnavailableError,
  ChargingGenerationMismatchError,
  createChargingDetailStore,
  loadChargingIndex,
  parseChargingIndex,
  parseChargingProvince,
  type ChargingIndex,
} from "./charging";
import { DataContractError } from "./miteco";

const example = (file: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(`../../contracts/examples/recarga/${file}`, import.meta.url),
      ),
      "utf8",
    ),
  ) as Record<string, unknown>;

const indexExample = example("index.json");
const provinceExample = example("provinces/28.json");

describe("índice nacional de recarga", () => {
  it("convierte el ejemplo del contrato en resúmenes", () => {
    const index = parseChargingIndex(indexExample);
    expect(index.generation).toBe(indexExample.generation);
    expect(index.provinces.get("28")?.file).toBe("provinces/28.json");
    const [site] = index.sites;
    expect(site).toMatchObject({
      id: "2026000001",
      key: "c:2026000001",
      provinceId: "28",
      evseCount: 1,
      connectorCount: 2,
      maxPowerKw: 150,
    });
    expect(site!.groups.map((group) => group.powerType)).toContain("DC");
    expect(site!.searchText).toContain("madrid");
  });

  it.each([
    ["otra versión", { schema_version: "1.0.0" }],
    ["una generación inválida", { generation: "xyz" }],
    ["un recuento distinto", { site_count: 2 }],
    ["una corriente desconocida", { power_types: ["AC_1_PHASE", "PLASMA"] }],
  ])("rechaza %s", (_label, change) => {
    expect(() => parseChargingIndex({ ...indexExample, ...change })).toThrow(
      DataContractError,
    );
  });

  it("rechaza referencias fuera de los diccionarios", () => {
    const sites = structuredClone(indexExample.sites) as unknown[][];
    sites[0]![5] = 99;
    expect(() => parseChargingIndex({ ...indexExample, sites })).toThrow(
      DataContractError,
    );
  });

  it("lee la señal de potencia incoherente de cada grupo", () => {
    const sites = structuredClone(indexExample.sites) as unknown[][];
    (sites[0]![9] as number[][])[1]![4] = 1;
    const [site] = parseChargingIndex({ ...indexExample, sites }).sites;
    expect(site!.groups.map((group) => group.inconsistent)).toEqual([
      false,
      true,
    ]);
    // La máxima declarada (150 kW) solo la alcanza un conector incoherente.
    expect(site).toMatchObject({
      maxPowerKw: 150,
      coherentMaxPowerKw: 22,
      powerInconsistent: true,
    });
  });

  it.each([
    ["sin la señal de potencia", (group: number[]) => group.pop()],
    ["con una señal que no es 0 ni 1", (group: number[]) => (group[4] = 2)],
  ])("rechaza un grupo %s", (_label, change) => {
    const sites = structuredClone(indexExample.sites) as unknown[][];
    change((sites[0]![9] as number[][])[0]!);
    expect(() => parseChargingIndex({ ...indexExample, sites })).toThrow(
      DataContractError,
    );
  });

  it("avisa de que no hay datos publicados con un 404", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 404 }));
    await expect(
      loadChargingIndex(new AbortController().signal, { fetcher }),
    ).rejects.toBeInstanceOf(ChargingDataUnavailableError);
  });

  it("al recargar ignora la copia del navegador", async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify(indexExample)),
    );
    await loadChargingIndex(new AbortController().signal, {
      fetcher,
      reload: true,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "/data/recarga/index.json",
      expect.objectContaining({ cache: "reload" }),
    );
  });
});

describe("detalle provincial", () => {
  it("lee la ficha completa del ejemplo del contrato", () => {
    const details = parseChargingProvince(provinceExample);
    const site = details.sites.get("2026000001")!;
    expect(site.operator.name).toBeTruthy();
    expect(site.evses[0]!.connectors.length).toBeGreaterThan(0);
    expect(site.evses[0]!.connectors[0]!.maxPowerKw).toBeGreaterThan(0);
    expect(site.evses[0]!.connectors[0]!.powerInconsistent).toBe(false);
  });

  it("rechaza un conector sin la señal de potencia", () => {
    const body = structuredClone(provinceExample) as {
      sites: { evses: { connectors: Record<string, unknown>[] }[] }[];
    };
    delete body.sites[0]!.evses[0]!.connectors[0]!.power_inconsistent;
    expect(() => parseChargingProvince(body)).toThrow(DataContractError);
  });
});

/** Índice mínimo con varias provincias para probar la caché. */
function indexWith(provinceIds: string[], generation = "a".repeat(20)) {
  return {
    generation,
    provinces: new Map(
      provinceIds.map((id) => [
        id,
        { id, name: id, file: `provinces/${id}.json`, siteCount: 1 },
      ]),
    ),
  } satisfies Pick<ChargingIndex, "generation" | "provinces">;
}

function provinceBody(id: string, generation = "a".repeat(20)) {
  return JSON.stringify({
    ...provinceExample,
    generation,
    province: { id, name: id },
  });
}

describe("caché de detalles", () => {
  it("comparte una petición simultánea y no repite las ya guardadas", async () => {
    const fetcher = vi.fn(async (url: string) => {
      const id = /(\d{2})\.json$/.exec(url)![1]!;
      return new Response(provinceBody(id));
    });
    const store = createChargingDetailStore({ fetcher });
    const index = indexWith(["28"]);
    const [first, second] = await Promise.all([
      store.load(index, "28"),
      store.load(index, "28"),
    ]);
    expect(first).toBe(second);
    await store.load(index, "28");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("guarda como mucho las provincias indicadas, sacando la menos usada", async () => {
    const fetcher = vi.fn(async (url: string) => {
      const id = /(\d{2})\.json$/.exec(url)![1]!;
      return new Response(provinceBody(id));
    });
    const store = createChargingDetailStore({ fetcher, capacity: 2 });
    const index = indexWith(["01", "02", "03"]);
    await store.load(index, "01");
    await store.load(index, "02");
    await store.load(index, "01"); // la 01 pasa a ser la más reciente
    await store.load(index, "03");
    expect(store.cachedProvinces().map((key) => key.slice(-2))).toEqual([
      "01",
      "03",
    ]);
  });

  it("aborta la descarga cuando todos los interesados cancelan", async () => {
    let received: AbortSignal | undefined;
    const fetcher = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          received = init.signal ?? undefined;
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("abortado", "AbortError")),
          );
        }),
    );
    const store = createChargingDetailStore({ fetcher });
    const index = indexWith(["28"]);
    const a = new AbortController();
    const b = new AbortController();
    const first = store.load(index, "28", a.signal);
    const second = store.load(index, "28", b.signal);
    a.abort();
    expect(received?.aborted).toBe(false); // aún queda un interesado
    b.abort();
    expect(received?.aborted).toBe(true);
    await expect(first).rejects.toThrow();
    await expect(second).rejects.toThrow();
  });

  it("rechaza un detalle de otra generación y no lo guarda", async () => {
    const fetcher = vi.fn(
      async () => new Response(provinceBody("28", "b".repeat(20))),
    );
    const store = createChargingDetailStore({ fetcher });
    await expect(store.load(indexWith(["28"]), "28")).rejects.toBeInstanceOf(
      ChargingGenerationMismatchError,
    );
    expect(store.cachedProvinces()).toEqual([]);
  });

  it("no descarga provincias desconocidas", async () => {
    const fetcher = vi.fn();
    const store = createChargingDetailStore({ fetcher });
    await expect(store.load(indexWith(["28"]), "99")).rejects.toBeInstanceOf(
      DataContractError,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
