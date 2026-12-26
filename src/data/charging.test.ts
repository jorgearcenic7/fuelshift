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

const example = (file: string, folder = "recarga") =>
  JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(`../../contracts/examples/${folder}/${file}`, import.meta.url),
      ),
      "utf8",
    ),
  ) as Record<string, unknown>;

const indexExample = example("index.json");
const provinceExample = example("provinces/28.json");
// Ejemplo sintético 1.2.0 con los cuatro casos: DC coherente, AC sin
// verificar, DC incoherente y DC sin tensión ni intensidad.
const indexExample12 = example("index.json", "recarga-1.2");
const provinceExample12 = example("provinces/28.json", "recarga-1.2");

describe("índice nacional de recarga", () => {
  it("convierte el ejemplo del contrato en resúmenes", () => {
    const index = parseChargingIndex(indexExample);
    expect(index.schemaVersion).toBe("1.1.0");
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
    expect(site!.searchText.toLowerCase()).toContain("madrid");
  });

  it.each([
    ["otra versión", { schema_version: "1.0.0" }],
    ["una versión futura", { schema_version: "1.3.0" }],
    ["una versión sin texto", { schema_version: 1.2 }],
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

  it("1.1.0: adapta en memoria la marca a inconsistent o unverified", () => {
    const sites = structuredClone(indexExample.sites) as unknown[][];
    (sites[0]![9] as number[][])[1]![4] = 1;
    const [site] = parseChargingIndex({ ...indexExample, sites }).sites;
    // false nunca se convierte en consistent, ni siquiera en DC.
    expect(site!.groups.map((group) => group.consistency)).toEqual([
      "unverified",
      "inconsistent",
    ]);
    // El documento original no se toca.
    expect((indexExample.sites as unknown[][])[0]![9]).toEqual([
      [0, 0, 22, 1, 0],
      [1, 1, 150, 1, 0],
    ]);
  });

  it.each([
    ["sin la señal de potencia", (group: unknown[]) => group.pop()],
    ["con una señal que no es 0 ni 1", (group: unknown[]) => (group[4] = 2)],
    ["con forma 1.2.0 (seis elementos)", (group: unknown[]) => group.push("unverified")],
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

describe("índice 1.2.0", () => {
  it("lee los tres estados y mantiene la marca y el resumen del mapa", () => {
    const index = parseChargingIndex(indexExample12);
    expect(index.schemaVersion).toBe("1.2.0");
    const [site] = index.sites;
    expect(
      site!.groups.map(({ standard, powerKw, inconsistent, consistency }) => [
        standard,
        powerKw,
        inconsistent,
        consistency,
      ]),
    ).toEqual([
      ["CHADEMO", 50, false, "unverified"],
      ["IEC_62196_T2", 22, false, "unverified"],
      ["IEC_62196_T2_COMBO", 150, false, "consistent"],
      ["IEC_62196_T2_COMBO", 1000, true, "inconsistent"],
    ]);
    // Semántica heredada del mapa: igual que si fuera 1.1.0.
    expect(site).toMatchObject({
      connectorCount: 4,
      maxPowerKw: 1000,
      coherentMaxPowerKw: 150,
      powerInconsistent: true,
    });
  });

  const group12 = (change: (group: unknown[]) => void) => {
    const sites = structuredClone(indexExample12.sites) as unknown[][];
    change((sites[0]![9] as unknown[][])[2]!);
    return { ...indexExample12, sites };
  };

  it.each([
    ["con forma 1.1.0 (cinco elementos)", (group: unknown[]) => group.pop()],
    ["con un estado desconocido", (group: unknown[]) => (group[5] = "coherent")],
    ["con estado incoherente y marca 0", (group: unknown[]) => (group[5] = "inconsistent")],
    ["con marca 1 y estado coherente", (group: unknown[]) => (group[4] = 1)],
    ["con un séptimo elemento", (group: unknown[]) => group.push(0)],
  ])("rechaza un grupo %s", (_label, change) => {
    expect(() => parseChargingIndex(group12(change))).toThrow(DataContractError);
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
    // 1.1.0: false → unverified, también en el conector DC con V y A.
    expect(
      site.evses[0]!.connectors.map((connector) => connector.powerConsistency),
    ).toEqual(["unverified", "unverified"]);
    expect(details.schemaVersion).toBe("1.1.0");
  });

  it("conserva tarifas y condiciones REVE de una provincia, sin inferir un precio final", () => {
    const site = parseChargingProvince(provinceExample).sites.get("2026000001")!;
    const reve = site.evses[0]!.reve!;
    expect(reve.tariffStatus).toBe("reported");
    expect(reve.tariffs).toHaveLength(2);
    expect(reve.tariffs[0]!.ripreeConnectorId).toBe("1");
    expect(reve.tariffs[0]!.tariffs[0]!.elements[0]!.priceComponents).toEqual([
      { type: "ENERGY", priceExcludingVat: "0.45", vatPercent: "21", stepSize: 1 },
      { type: "FLAT", priceExcludingVat: "0.5", vatPercent: null, stepSize: 1 },
    ]);
    expect(reve.tariffs[0]!.tariffs[0]!.elements[1]!.restrictions).toEqual({
      day_of_week: ["MONDAY", "FRIDAY"],
      min_duration: 2700,
    });
  });

  it("distingue una publicación sin REVE de tarifas no comunicadas", () => {
    const body = structuredClone(provinceExample) as {
      sites: { evses: { reve?: unknown }[] }[];
    };
    delete body.sites[0]!.evses[0]!.reve;
    expect(parseChargingProvince(body).sites.get("2026000001")!.evses[0]!.reve).toBeNull();
    body.sites[0]!.evses[0]!.reve = { operational: null, tariff_status: "none_reported", tariffs: [] };
    expect(parseChargingProvince(body).sites.get("2026000001")!.evses[0]!.reve?.tariffStatus).toBe("none_reported");
  });

  it("rechaza datos de precio REVE con dimensiones desconocidas", () => {
    const body = structuredClone(provinceExample) as {
      sites: { evses: { reve: { tariffs: { tariffs: { elements: { price_components: { type: string }[] }[] }[] }[] } }[] }[];
    };
    body.sites[0]!.evses[0]!.reve.tariffs[0]!.tariffs[0]!.elements[0]!.price_components[0]!.type = "UNKNOWN";
    expect(() => parseChargingProvince(body)).toThrow(DataContractError);
  });

  it("1.1.0: un conector marcado se adapta a inconsistent", () => {
    const body = structuredClone(provinceExample) as {
      sites: { evses: { connectors: Record<string, unknown>[] }[] }[];
    };
    body.sites[0]!.evses[0]!.connectors[0]!.power_inconsistent = true;
    const connector = parseChargingProvince(body).sites.get("2026000001")!
      .evses[0]!.connectors[0]!;
    expect(connector.powerConsistency).toBe("inconsistent");
  });

  it("1.2.0: lee los cuatro conectores con su estado", () => {
    const details = parseChargingProvince(provinceExample12);
    expect(details.schemaVersion).toBe("1.2.0");
    const connectors = details.sites.get("2026000001")!.evses[0]!.connectors;
    expect(
      connectors.map(({ id, powerConsistency, powerInconsistent }) => [
        id,
        powerConsistency,
        powerInconsistent,
      ]),
    ).toEqual([
      ["1", "consistent", false],
      ["2", "unverified", false],
      ["3", "inconsistent", true],
      ["4", "unverified", false],
    ]);
  });

  const connector12 = (change: (connector: Record<string, unknown>) => void) => {
    const body = structuredClone(provinceExample12) as {
      sites: { evses: { connectors: Record<string, unknown>[] }[] }[];
    };
    change(body.sites[0]!.evses[0]!.connectors[0]!);
    return body;
  };

  it.each([
    ["sin power_consistency", (c: Record<string, unknown>) => delete c.power_consistency],
    ["con un estado desconocido", (c: Record<string, unknown>) => (c.power_consistency = "ok")],
    [
      "con estado y booleano contradictorios",
      (c: Record<string, unknown>) => (c.power_inconsistent = true),
    ],
    [
      "incoherente sin el booleano",
      (c: Record<string, unknown>) => (c.power_consistency = "inconsistent"),
    ],
  ])("1.2.0: rechaza un conector %s", (_label, change) => {
    expect(() => parseChargingProvince(connector12(change))).toThrow(
      DataContractError,
    );
  });

  it("rechaza una provincia de versión desconocida", () => {
    expect(() =>
      parseChargingProvince({ ...provinceExample12, schema_version: "2.0.0" }),
    ).toThrow(DataContractError);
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
function indexWith(
  provinceIds: string[],
  generation = "a".repeat(20),
  schemaVersion: ChargingIndex["schemaVersion"] = "1.1.0",
) {
  return {
    schemaVersion,
    generation,
    provinces: new Map(
      provinceIds.map((id) => [
        id,
        { id, name: id, file: `provinces/${id}.json`, siteCount: 1 },
      ]),
    ),
  } satisfies Pick<ChargingIndex, "schemaVersion" | "generation" | "provinces">;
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

  it("no mezcla un detalle de otra versión aunque comparta generación", async () => {
    const fetcher = vi.fn(async () => new Response(provinceBody("28")));
    const store = createChargingDetailStore({ fetcher });
    await expect(
      store.load(indexWith(["28"], "a".repeat(20), "1.2.0"), "28"),
    ).rejects.toBeInstanceOf(DataContractError);
    expect(store.cachedProvinces()).toEqual([]);
  });

  it("carga un detalle 1.2.0 con un índice 1.2.0", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ...provinceExample12, generation: "a".repeat(20) }),
        ),
    );
    const store = createChargingDetailStore({ fetcher });
    const details = await store.load(
      indexWith(["28"], "a".repeat(20), "1.2.0"),
      "28",
    );
    expect(details.schemaVersion).toBe("1.2.0");
  });

  // Misma generación en 1.1.0 y 1.2.0: posible durante la migración dual
  // (ADR 0011). La versión forma parte de la identidad del detalle.
  const sameGeneration = "a".repeat(20);
  const body11 = () => provinceBody("28", sameGeneration);
  const body12 = () =>
    JSON.stringify({ ...provinceExample12, generation: sameGeneration });

  it("no devuelve desde la caché caliente un detalle de otra versión con la misma generación", async () => {
    const bodies = [body11(), body12()];
    const fetcher = vi.fn(async () => new Response(bodies.shift()!));
    const store = createChargingDetailStore({ fetcher });
    const index11 = indexWith(["28"], sameGeneration, "1.1.0");
    const index12 = indexWith(["28"], sameGeneration, "1.2.0");

    const legacy = await store.load(index11, "28");
    const current = await store.load(index12, "28");
    expect(legacy.schemaVersion).toBe("1.1.0");
    expect(current.schemaVersion).toBe("1.2.0");
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Ambas quedan guardadas por separado y se sirven sin repetir descargas.
    expect(await store.load(index11, "28")).toBe(legacy);
    expect(await store.load(index12, "28")).toBe(current);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(store.cachedProvinces()).toHaveLength(2);
  });

  it("no comparte una petición pendiente entre versiones con la misma generación", async () => {
    const bodies = [body11(), body12()];
    const fetcher = vi.fn(async () => new Response(bodies.shift()!));
    const store = createChargingDetailStore({ fetcher });
    const index11 = indexWith(["28"], sameGeneration, "1.1.0");
    const index12 = indexWith(["28"], sameGeneration, "1.2.0");

    const [legacy, current, legacyAgain] = await Promise.all([
      store.load(index11, "28"),
      store.load(index12, "28"),
      store.load(index11, "28"),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(legacy.schemaVersion).toBe("1.1.0");
    expect(current.schemaVersion).toBe("1.2.0");
    // La misma versión sí comparte la petición.
    expect(legacyAgain).toBe(legacy);
  });

  it("rechaza, sin guardarla, una respuesta compartida de otra versión", async () => {
    // El archivo publicado es 1.2.0 pero lo piden un índice 1.1.0 y otro
    // 1.2.0 a la vez: cada uno recibe solo lo compatible con su índice.
    const fetcher = vi.fn(async () => new Response(body12()));
    const store = createChargingDetailStore({ fetcher });
    const [legacy, current] = await Promise.allSettled([
      store.load(indexWith(["28"], sameGeneration, "1.1.0"), "28"),
      store.load(indexWith(["28"], sameGeneration, "1.2.0"), "28"),
    ]);
    expect(legacy.status).toBe("rejected");
    expect((legacy as PromiseRejectedResult).reason).toBeInstanceOf(
      DataContractError,
    );
    expect(current.status).toBe("fulfilled");
    expect(store.cachedProvinces()).toEqual([`1.2.0:${sameGeneration}:28`]);
  });

  it("con una señal ya cancelada aborta la descarga sin rechazos sin tratar", async () => {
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
    const controller = new AbortController();
    controller.abort();
    await expect(
      store.load(indexWith(["28"]), "28", controller.signal),
    ).rejects.toThrow("Cancelado");
    expect(received?.aborted).toBe(true);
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
