import { describe, expect, it, vi } from "vitest";

import { fetchNationalMeans, parseNationalMeans } from "./national-means";

const valid = {
  schema_version: "1.0.0",
  reported_at: { raw: "21/12/2026 23:12:19" },
  fuels: {
    gasoline_95_e5: { national: { mean: 1.4323584 } },
    diesel_a: { national: { mean: 1.60512 } },
  },
};

describe("parseNationalMeans", () => {
  it("redondea a los tres decimales de MITECO y conserva la fecha", () => {
    expect(parseNationalMeans(valid)).toEqual({
      gasoline: 1.432,
      diesel: 1.605,
      reportedAt: "21/12/2026 23:12:19",
    });
  });

  it("rechaza otra versión, medias imposibles o datos ausentes", () => {
    expect(() =>
      parseNationalMeans({ ...valid, schema_version: "2.0.0" }),
    ).toThrow();
    expect(() =>
      parseNationalMeans({
        ...valid,
        fuels: { ...valid.fuels, diesel_a: { national: { mean: 0 } } },
      }),
    ).toThrow();
    expect(() =>
      parseNationalMeans({ ...valid, fuels: { gasoline_95_e5: null } }),
    ).toThrow();
    expect(() => parseNationalMeans({ ...valid, reported_at: {} })).toThrow();
    expect(() => parseNationalMeans(null)).toThrow();
  });
});

describe("fetchNationalMeans", () => {
  it("lee el resumen publicado sin caché obsoleta", async () => {
    const fetchImpl = vi.fn(async () => Response.json(valid));
    await expect(
      fetchNationalMeans(fetchImpl as unknown as typeof fetch),
    ).resolves.toMatchObject({ gasoline: 1.432 });
    expect(fetchImpl).toHaveBeenCalledWith("/data/estadisticas.json", {
      cache: "no-cache",
    });
  });

  it("falla si el archivo no está publicado", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    await expect(
      fetchNationalMeans(fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow("HTTP 404");
  });
});
