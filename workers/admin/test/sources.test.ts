import { beforeAll, describe, it, expect, vi } from "vitest";
import { analytics } from "../src/analytics";
import { system } from "../src/system";
import type { Fetcher } from "../src/types";
import { providers, testEnv } from "./providers";

const now = Date.now();
let fixtures: Awaited<ReturnType<typeof providers>>;
beforeAll(async () => {
  fixtures = await providers(now);
});
describe("fuentes verificables del panel", () => {
  it.each([
    ["24h", 1],
    ["7d", 7],
    ["30d", 30],
  ] as const)(
    "consulta %s con filtros de cuenta, sitio, host y tiempo, catálogo y ponderación",
    async (period, days) => {
      const network = vi.fn(fixtures.network);
      const data = await analytics(testEnv, period, now, network);
      expect(data.traffic).toMatchObject({
        ok: true,
        data: { views: 520, visits: 318 },
      });
      expect(data.vitals).toEqual({
        ok: true,
        data: { lcpMs: 1380, inpMs: 88, cls: 0.03 },
      });
      expect(data.pages).toMatchObject({
        ok: true,
        data: [
          { label: "/", value: 160 },
          { label: "/rutas/", value: 80 },
          { label: "/comparador/", value: 160 / 3 },
        ],
      });
      expect(data.events).toMatchObject({
        ok: true,
        data: expect.arrayContaining([
          { event: "functional_error", page: "mapa", detail: "data", count: 2 },
        ]),
      });
      for (const [url, init] of network.mock.calls) {
        expect(init?.redirect).toBe("error");
        if (String(url).endsWith("graphql")) {
          const input = JSON.parse(String(init?.body));
          expect(input.variables.filter).toMatchObject({
            requestHost: "fuelshift.pages.dev",
            siteTag: testEnv.RUM_SITE_TAG,
            datetime_geq: new Date(now - days * 86400000).toISOString(),
          });
          expect(input.query).toContain("limit: ");
          expect(input.query).toContain("$account: string!");
        } else {
          expect(String(init?.body)).toContain(
            "SUM(_sample_interval * double1)",
          );
          expect(String(init?.body)).toContain("INTERVAL '" + days + "' DAY");
        }
      }
    },
  );
  it("degrada solo el desglose fallido y conserva los datos autorizados", async () => {
    const network: Fetcher = async (url, init) =>
      String(init?.body).includes("userAgentBrowser")
        ? Response.json({ errors: [{ message: "ejemplo interno" }] })
        : fixtures.network(url, init);
    const data = await analytics(testEnv, "7d", now, network);
    expect(data.browsers.ok).toBe(false);
    expect(data.events.ok).toBe(true);
    expect(data.traffic.ok).toBe(true);
    expect(JSON.stringify(data)).not.toContain("ejemplo interno");
  });
  it("distingue cero observaciones, ausencia de permisos y catálogo desconocido", async () => {
    const none = vi.fn();
    const unconfigured = await analytics({}, "24h", now, none);
    expect(unconfigured.traffic.ok).toBe(false);
    expect(unconfigured.events.ok).toBe(false);
    expect(none).not.toHaveBeenCalled();
    const empty = await analytics(testEnv, "30d", now, async (url) =>
      String(url).endsWith("graphql")
        ? Response.json({ data: { viewer: { accounts: [{ rows: [] }] } } })
        : Response.json({ data: [] }),
    );
    expect(empty.traffic).toEqual({
      ok: true,
      data: { visits: 0, views: 0, trend: [] },
    });
    expect(empty.vitals).toMatchObject({ ok: true, data: { lcpMs: null } });
    const malformed = await analytics(testEnv, "7d", now, async (url) =>
      String(url).endsWith("graphql")
        ? new Response(null, { status: 403 })
        : Response.json({
            data: [
              { event: "unknown", page: "mapa", detail: "bad", count: 23 },
            ],
          }),
    );
    expect(malformed.traffic).toMatchObject({
      ok: false,
      reason: expect.stringContaining("permisos"),
    });
    expect(malformed.events.ok).toBe(false);
    const quota = await analytics(
      testEnv,
      "7d",
      now,
      async () => new Response(null, { status: 429 }),
    );
    expect(quota.events).toMatchObject({
      ok: false,
      reason: expect.stringContaining("límite"),
    });
  });
  it("lee sello y versión del SHA del recibo, cuenta instalaciones y evalúa cada workflow por su resultado", async () => {
    const result = await system(now, fixtures.network);
    expect(result.fuels).toMatchObject({
      state: "operativo",
      count: 120,
      publishedAt: fixtures.receipt.published_at,
    });
    expect(result.charging).toMatchObject({ state: "operativo", count: 48 });
    expect(result.release).toMatchObject({
      ok: true,
      data: { version: "1.2.0", commit: "d".repeat(40) },
    });
    expect(result.services.map((s) => s.state)).toEqual([
      "operativo",
      "operativo",
      "operativo",
      "desconocido",
      "desconocido",
      "desconocido",
    ]);
  });
  it("detecta contenido incoherente aun con HTTP correcto y conserva las otras fuentes", async () => {
    const network: Fetcher = async (url, init) => {
      const s = String(url);
      if (s.includes("/data/recarga/manifest")) {
        const json = await (await fixtures.network(url)).json();
        return Response.json({ ...json, site_count: 99 });
      }
      if (s.includes("vigilancia-produccion.yml"))
        return Response.json({
          workflow_runs: [
            {
              head_branch: "main",
              status: "completed",
              conclusion: "failure",
              updated_at: new Date(now).toISOString(),
            },
          ],
        });
      if (s.includes("raw.githubusercontent"))
        return new Response(null, { status: 404 });
      return fixtures.network(url, init);
    };
    const result = await system(now, network);
    expect(result.charging).toMatchObject({
      state: "error",
      count: null,
      publishedAt: null,
    });
    expect(result.fuels.state).toBe("operativo");
    expect(result.services[2].state).toBe("error");
    expect(result.release).toMatchObject({ ok: true, data: { version: null } });
    const stale = await system(now + 80 * 3600000, fixtures.network);
    expect(stale.charging.state).toBe("degradado");
    expect(stale.fuels.state).toBe("degradado");
    expect(stale.services[0].state).toBe("degradado");
  });
  it("distingue un conjunto conservado, un recibo ilegible y un servicio sin evidencia", async () => {
    const network: Fetcher = async (url, init) =>
      String(url).includes("publication.json")
        ? Response.json({
            ...fixtures.receipt,
            sources: {
              ...fixtures.receipt.sources,
              miteco: {
                ...fixtures.receipt.sources.miteco,
                status: "fallback",
              },
            },
          })
        : fixtures.network(url, init);
    expect((await system(now, network)).fuels.state).toBe("degradado");
    const noReceipt = await system(now, async (url, init) =>
      String(url).includes("publication.json")
        ? new Response("html")
        : fixtures.network(url, init),
    );
    expect(noReceipt.fuels).toMatchObject({
      state: "desconocido",
      count: 120,
      publishedAt: null,
    });
    expect(noReceipt.release.ok).toBe(false);
    const offline = await system(
      now,
      async () => new Response(null, { status: 503 }),
    );
    expect(offline.services.every((s) => s.state === "desconocido")).toBe(true);
  });
});
