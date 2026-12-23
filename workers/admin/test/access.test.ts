import { beforeAll, describe, expect, it, vi } from "vitest";
import { createAdmin } from "../src/index";
import { identity, providers, testEnv, testOrigin } from "./providers";
import { localDb } from "./db";
import type { Env } from "../src/types";

const now = Date.now();
let sources: Awaited<ReturnType<typeof providers>>;
let valid: string;
beforeAll(async () => {
  sources = await providers(now);
  valid = await sources.issuer.token();
});
function req(path: string, token?: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (token) headers.set("cf-access-jwt-assertion", token);
  return new Request(new URL(path, testOrigin), { ...options, headers });
}
describe("frontera privada que precede a todas las rutas", () => {
  it("deniega documentos, recursos y API, también navegaciones, previews y cabeceras de usuario sin aserción", async () => {
    const assets = { fetch: vi.fn() };
    const network = vi.fn(sources.network);
    const worker = createAdmin(network);
    for (const path of [
      "/",
      "/index.html",
      "/assets/app.js",
      "/api/inbox",
      "/api/system",
      "/api/analytics",
      "/otro",
      "https://preview.e2e.test/assets/app.js",
    ]) {
      const res = await worker.fetch(
        req(path, undefined, {
          headers: {
            "Cf-Access-Authenticated-User-Email": "owner@example.invalid",
            "Sec-Fetch-Mode": "navigate",
          },
        }),
        { ...testEnv, ASSETS: assets },
      );
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toContain("no-store");
    }
    expect(assets.fetch).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });
  it("requiere configuración completa y destino canónico incluso con identidad válida", async () => {
    const worker = createAdmin(vi.fn());
    for (const key of [
      "ADMIN_ORIGIN",
      "OWNER_EMAIL",
      "ACCESS_AUD",
      "ACCESS_TEAM_DOMAIN",
    ])
      expect(
        (await worker.fetch(req("/", valid), { ...testEnv, [key]: "" })).status,
      ).toBe(403);
    expect(
      (await worker.fetch(req("https://alternate.e2e.test/", valid), testEnv))
        .status,
    ).toBe(403);
    expect(
      (
        await worker.fetch(req("/", valid), {
          ...testEnv,
          ACCESS_TEAM_DOMAIN: "https://other.invalid",
        })
      ).status,
    ).toBe(403);
  });
  it("verifica firma, emisor, audiencia, propietario, sujeto, tipo y tiempos", async () => {
    const worker = createAdmin(sources.network);
    const other = await identity();
    const tokens = [
      "invalid",
      await other.token(),
      ...(await Promise.all(
        [
          { iss: "https://elsewhere.invalid" },
          { aud: "otra" },
          { email: "other@example.invalid" },
          { sub: "" },
          { type: "service" },
          { exp: Math.floor(now / 1000) - 120 },
          { nbf: Math.floor(now / 1000) + 3600 },
          { iat: Math.floor(now / 1000) + 3600 },
          { exp: undefined },
        ].map((claims) => sources.issuer.token(claims)),
      )),
    ];
    for (const token of tokens)
      expect((await worker.fetch(req("/", token), testEnv)).status).toBe(403);
    expect(
      (
        await createAdmin(
          async () => new Response(null, { status: 503 }),
        ).fetch(req("/", valid), testEnv)
      ).status,
    ).toBe(403);
  });
  it("sirve recursos autenticados sin reenviar la sesión y respeta el cierre ante un fallo", async () => {
    const asset = vi.fn(
      async (r: Request) => new Response(new URL(r.url).pathname),
    );
    const env = { ...testEnv, ASSETS: { fetch: asset } };
    const worker = createAdmin(sources.network);
    expect(await (await worker.fetch(req("/", valid), env)).text()).toBe(
      "/index.html",
    );
    expect(
      await (await worker.fetch(req("/assets/app.js", valid), env)).text(),
    ).toBe("/assets/app.js");
    expect(asset.mock.calls[0][0].headers.has("cf-access-jwt-assertion")).toBe(
      false,
    );
    expect((await worker.fetch(req("/otro", valid), env)).status).toBe(404);
    expect(
      (await worker.fetch(req("/", valid, { method: "POST" }), env)).status,
    ).toBe(405);
    expect((await worker.fetch(req("/", valid), testEnv)).status).toBe(503);
    expect((await worker.fetch(req("/api/inbox", valid), testEnv)).status).toBe(
      503,
    );
  });
  it("comprueba origen, formato y tamaño antes de mutar y nunca expone errores de D1", async () => {
    const { db, migrate, sqlite } = localDb();
    migrate();
    sqlite
      .prepare(
        "INSERT INTO suggestions(id,created_at,category,message,email) VALUES ('row',?,'other','Muestra','test@example.invalid')",
      )
      .run(now);
    const env = { ...testEnv, FEEDBACK_DB: db };
    const worker = createAdmin(sources.network, () => now);
    const headers = {
      Origin: testOrigin,
      "Content-Type": "application/json",
      "X-FuelShift-Admin": "1",
    };
    const run = (
      path: string,
      method = "GET",
      body?: string,
      h: HeadersInit = headers,
    ) => worker.fetch(req(path, valid, { method, headers: h, body }), env);
    const edit = "/api/suggestions/row";
    for (const overrides of [
      { Origin: "https://other.invalid" },
      { "X-FuelShift-Admin": "" },
      { "Sec-Fetch-Site": "cross-site" },
    ])
      expect(
        (
          await run(edit, "DELETE", "{}", {
            ...headers,
            ...overrides,
          } as HeadersInit)
        ).status,
      ).toBe(403);
    expect(
      (
        await run(edit, "PATCH", "{}", {
          ...headers,
          "Content-Type": "text/plain",
        })
      ).status,
    ).toBe(415);
    expect((await run(edit, "PATCH", "x".repeat(33000))).status).toBe(413);
    expect((await run(edit, "PATCH", "{")).status).toBe(400);
    expect((await run("/api/inbox")).status).toBe(200);
    expect((await run("/api/inbox?user=1")).status).toBe(400);
    expect((await run("/api/suggestions/search", "POST", "{}")).status).toBe(
      200,
    );
    expect((await run(edit)).status).toBe(200);
    expect(await (await run(edit + "/email")).json()).toEqual({
      value: "test@example.invalid",
    });
    expect((await run(edit + "/context", "DELETE", "{}")).status).toBe(405);
    expect(
      (
        await run(
          edit,
          "PATCH",
          JSON.stringify({
            version: 0,
            status: "corregida",
            notes: "",
            draft: "",
            reason: "",
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await run(
          edit,
          "DELETE",
          JSON.stringify({ version: 1, confirm: "row" }),
        )
      ).status,
    ).toBe(204);
    expect((await run("/api/unknown")).status).toBe(404);
    sqlite.close();
    const fail = await run("/api/inbox");
    expect(fail.status).toBe(503);
    expect(await fail.text()).not.toContain("SQLite");
  });
  it("caduca agregados por periodo y vuelve a autorizar incluso en aciertos de caché", async () => {
    let time = now;
    const external = vi.fn(sources.network);
    const run = createAdmin(external, () => time);
    const env: Env = { ...testEnv };
    const fetchPath = (path: string, token = valid) =>
      run.fetch(req(path, token), env);
    await fetchPath("/api/analytics?period=7d");
    const calls = external.mock.calls.length;
    expect((await fetchPath("/api/analytics?period=7d")).status).toBe(200);
    expect(external.mock.calls.length).toBe(calls);
    expect(
      (await fetchPath("/api/analytics?period=7d", "invalid")).status,
    ).toBe(403);
    expect((await fetchPath("/api/analytics?period=other")).status).toBe(400);
    expect((await fetchPath("/api/analytics?sql=x")).status).toBe(400);
    time += 300001;
    await fetchPath("/api/analytics?period=7d");
    expect(external.mock.calls.length).toBeGreaterThan(calls);
    await fetchPath("/api/system");
    const sysCalls = external.mock.calls.length;
    await fetchPath("/api/system");
    expect(external.mock.calls.length).toBe(sysCalls);
  });
});
