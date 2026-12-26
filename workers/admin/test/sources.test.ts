import { beforeAll, describe, it, expect, vi } from "vitest";
import { analytics } from "../src/analytics";
import { system } from "../src/system";
import type { Fetcher } from "../src/types";
import { providers, testEnv } from "./providers";

const now = Date.now();
const token = "github_pat_synthetic_actions";
const github =
  "https://api.github.com/repos/jorgearcenic7/fuelshift/actions/workflows/";
let fixtures: Awaited<ReturnType<typeof providers>>;
beforeAll(async () => {
  fixtures = await providers(now);
});
describe("fuentes verificables del panel", () => {
  it.each([undefined, token])(
    "aísla la autorización de Actions en las tres consultas previstas",
    async (secret) => {
      const network = vi.fn(fixtures.network);
      const result = await system(now, network, secret);
      const calls = network.mock.calls.filter(([url]) =>
        String(url).startsWith(github),
      );
      expect(calls.map(([url]) => url)).toEqual(
        [
          "deploy-cloudflare.yml",
          "update-ripree.yml",
          "vigilancia-produccion.yml",
        ].map(
          (file) =>
            github + file + "/runs?branch=main&status=completed&per_page=1",
        ),
      );
      for (const [url, init] of network.mock.calls) {
        const headers = new Headers(init?.headers);
        expect(init?.redirect).toBe("error");
        expect(headers.get("Authorization")).toBe(
          secret && String(url).startsWith(github) ? "Bearer " + secret : null,
        );
        expect(headers.has("Cookie")).toBe(false);
      }
      expect(JSON.stringify(result)).not.toContain(token);
    },
  );
  it.each(["", "ghp_synthetic", "github_pat_synthetic\r\n"])(
    "rechaza un secreto incompatible sin recurrir al acceso anónimo",
    async (secret) => {
      const network = vi.fn(fixtures.network);
      const result = await system(now, network, secret);
      expect(
        network.mock.calls.some(([url]) => String(url).startsWith(github)),
      ).toBe(false);
      expect(result.services[0].detail).toContain("fine-grained");
    },
  );
  it.each([
    [401, "autenticación"],
    [403, "permisos"],
    [429, "límite"],
    [503, "disponible"],
    [302, "no válida"],
  ] as const)(
    "clasifica HTTP %i de GitHub y descarta el contenido del error",
    async (status, message) => {
      const network: Fetcher = async (url, init) =>
        String(url).startsWith(github)
          ? Response.json({ message: token }, { status })
          : fixtures.network(url, init);
      const result = await system(now, network, token);
      expect(result.services[0]).toMatchObject({
        state: "desconocido",
        detail: expect.stringContaining(message),
      });
      expect(JSON.stringify(result)).not.toContain(token);
      expect(result.fuels.state).toBe("operativo");
      expect(result.services[3].state).toBe("preflight");
    },
  );
  it("reconoce el límite secundario de un 403 sin cabeceras y detiene el lote", async () => {
    const network = vi.fn<Fetcher>(async (url, init) =>
      String(url).startsWith(github)
        ? Response.json(
            { message: "You have exceeded a secondary rate limit." },
            { status: 403 },
          )
        : fixtures.network(url, init),
    );
    const result = await system(now, network, token);
    expect(result.services[0].detail).toContain("límite");
    expect(
      network.mock.calls.filter(([url]) => String(url).startsWith(github)),
    ).toHaveLength(1);
  });
  it.each([
    { "Retry-After": "1800" },
    { "Retry-After": new Date(now + 1800_000).toUTCString() },
    {
      "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": String(Math.ceil(now / 1000) + 1800),
      "Retry-After": "90",
    },
  ])(
    "conserva la pausa de GitHub y permite una consulta posterior",
    async (headers) => {
      const pause = { until: 0, reason: "" };
      const network = vi.fn<Fetcher>(async (url, init) =>
        String(url).startsWith(github)
          ? new Response(null, {
              status: 403,
              headers: new Headers(headers as Record<string, string>),
            })
          : fixtures.network(url, init),
      );
      await system(now, network, token, pause);
      await system(now + 600_001, network, token, pause);
      expect(
        network.mock.calls.filter(([url]) => String(url).startsWith(github)),
      ).toHaveLength(1);
      await system(now + 1801_000, network, token, pause);
      expect(
        network.mock.calls.filter(([url]) => String(url).startsWith(github)),
      ).toHaveLength(2);
    },
  );
  it("conserva la última respuesta válida cuando se agota la cuota", async () => {
    const result = await system(now, async (url, init) => {
      const response = await fixtures.network(url, init);
      if (String(url).startsWith(github))
        response.headers.set("X-RateLimit-Remaining", "0");
      return response;
    });
    expect(result.services.slice(0, 3).map((s) => s.state)).toEqual([
      "operativo",
      "desconocido",
      "desconocido",
    ]);
  });
  it.each([
    "html",
    "{}",
    '{"workflow_runs":[null]}',
    '{"workflow_runs":[{"head_branch":"other"}]}',
    "x".repeat(128 * 1024 + 1),
  ])("descarta respuestas inválidas de Actions", async (body) => {
    const result = await system(now, async (url, init) =>
      String(url).startsWith(github)
        ? new Response(body)
        : fixtures.network(url, init),
    );
    expect(result.services[0].state).toBe("desconocido");
    expect(result.services[0].detail).toMatch(/válida|contrato/);
  });
  it("distingue el fallo CORS, la respuesta HTTP y la ausencia de respuesta sin transmitir credenciales", async () => {
    const network = vi.fn<Fetcher>(async (url, init) => {
      if (init?.method !== "OPTIONS") return fixtures.network(url, init);
      if (String(url).endsWith("/v1/route"))
        return new Response(null, { status: 204 });
      if (String(url).endsWith("/sugerencias"))
        return new Response(null, { status: 503 });
      throw new Error(token);
    });
    const result = await system(now, network, token);
    const probes = network.mock.calls.filter(
      ([, init]) => init?.method === "OPTIONS",
    );
    expect(probes.map(([url]) => String(url))).toEqual([
      "https://fuelshift-rutas.jorgearcenic7.workers.dev/v1/route",
      "https://fuelshift-sugerencias.jorgearcenic7.workers.dev/sugerencias",
      "https://fuelshift-analitica.jorgearcenic7.workers.dev/eventos",
    ]);
    for (const [, init] of probes) {
      expect(init?.body).toBeUndefined();
      expect(init?.headers).toMatchObject({
        Origin: "https://fuelshift.pages.dev",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type",
      });
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    }
    expect(result.services.slice(3)).toMatchObject([
      { state: "error", detail: expect.stringContaining("CORS") },
      { state: "error", detail: expect.stringContaining("503") },
      {
        state: "desconocido",
        detail: expect.stringContaining("Sin respuesta"),
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(token);
  });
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
    expect(data.visitCountries).toMatchObject({
      ok: true,
      data: [
        { label: "ES", value: 90 },
        { label: "XX", value: 3 },
      ],
    });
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
      "preflight",
      "preflight",
      "preflight",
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
    expect(offline.services.map((s) => s.state)).toEqual([
      "desconocido",
      "desconocido",
      "desconocido",
      "error",
      "error",
      "error",
    ]);
  });
});
