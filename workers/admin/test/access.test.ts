import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createAdmin } from "../src/index";
import { identity, providers, testEnv, testOrigin } from "./providers";
import { localDb } from "./db";
import type { Env, Fetcher } from "../src/types";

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
  it("habilita el rechazo de redirecciones en Workers con la fecha de compatibilidad del panel", async () => {
    const config = await readFile(
      new URL("../wrangler.toml", import.meta.url),
      "utf8",
    );
    const flags = config.match(/^compatibility_flags\s*=\s*\[([^\]]*)\]/m)?.[1];

    expect(flags).toBeDefined();
    expect(flags).toMatch(/"fetch_redirect_error"/);
    expect(flags).toMatch(/"global_fetch_strictly_public"/);
  });
  it("acepta la audiencia de Access en una lista y reutiliza las claves del equipo", async () => {
    const token = await sources.issuer.token({ aud: [testEnv.ACCESS_AUD!] });
    const network = vi.fn(sources.network);
    const worker = createAdmin(network);
    for (const path of ["/", "/index.html"]) {
      const res = await worker.fetch(req(path, token), {
        ...testEnv,
        ASSETS: { fetch: async () => new Response("ok") },
      });
      expect(res.status).toBe(200);
    }
    expect(network).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledWith(
      testEnv.ACCESS_TEAM_DOMAIN + "/cdn-cgi/access/certs",
      expect.objectContaining({ method: "GET", redirect: "error" }),
    );
    const headers = new Headers(network.mock.calls[0][1]?.headers);
    expect(headers.has("Cookie")).toBe(false);
    expect(headers.has("Cf-Access-Jwt-Assertion")).toBe(false);
  });
  it("deniega una redirección de JWKS sin exponer la sesión ni el error de red", async () => {
    const assets = { fetch: vi.fn() };
    const network = vi.fn(async () => {
      throw new TypeError("Redirección rechazada: " + valid);
    });
    const res = await createAdmin(network).fetch(
      req("/", valid, { headers: { Cookie: "CF_Authorization=synthetic" } }),
      { ...testEnv, ASSETS: assets },
    );
    expect(network).toHaveBeenCalledTimes(1);
    expect(assets.fetch).not.toHaveBeenCalled();
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ error: "Acceso denegado." });
  });
  it("deniega documentos, recursos y API, también navegaciones, previews y cabeceras de usuario sin aserción", async () => {
    const assets = { fetch: vi.fn() };
    const network = vi.fn(sources.network);
    const worker = createAdmin(network);
    for (const path of [
      "/",
      "/acceso",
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
  it("protege el acceso y la confirmación de sesión con el mismo guard que el panel", async () => {
    const worker = createAdmin(sources.network);
    const asset = vi.fn(
      async (r: Request) => new Response(new URL(r.url).pathname),
    );
    const env = { ...testEnv, ASSETS: { fetch: asset } };
    const invalid = [
      undefined,
      valid.slice(0, -8) + "AAAAAAAA",
      await sources.issuer.token({ email: "other@example.invalid" }),
      await sources.issuer.token({ exp: Math.floor(now / 1000) - 60 }),
    ];
    for (const token of invalid) {
      for (const method of ["GET", "HEAD"]) {
        const res = await worker.fetch(req("/acceso", token, { method }), env);
        expect(res.status).toBe(403);
        expect(res.headers.has("X-FuelShift-Session-Ttl")).toBe(false);
      }
      expect((await worker.fetch(req("/api/inbox", token), env)).status).toBe(
        403,
      );
    }
    expect(asset).not.toHaveBeenCalled();
    const check = (options: RequestInit = {}) =>
      worker.fetch(req("/acceso", valid, { method: "HEAD", ...options }), env);
    const confirmation = await check();
    expect(confirmation.status).toBe(204);
    expect(confirmation.headers.get("cache-control")).toContain("no-store");
    expect(confirmation.headers.has("access-control-allow-origin")).toBe(false);
    expect(
      Number(confirmation.headers.get("X-FuelShift-Session-Ttl")),
    ).toBeGreaterThan(0);
    expect(await confirmation.text()).toBe("");
    expect(asset).not.toHaveBeenCalled();
    expect(
      (await check({ headers: { "Sec-Fetch-Site": "cross-site" } })).status,
    ).toBe(403);
    expect((await check({ method: "OPTIONS" })).status).toBe(405);
    expect(
      (
        await worker.fetch(
          req("/acceso?next=https://other.invalid", valid),
          env,
        )
      ).status,
    ).toBe(400);
    const page = await worker.fetch(
      req("/acceso", valid, { headers: { Cookie: "synthetic=1" } }),
      env,
    );
    expect(await page.text()).toBe("/index.html");
    expect([...asset.mock.calls[0][0].headers]).toEqual([]);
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
  it("mantiene la pausa de Actions al caducar Sistema y separa la caché por configuración", async () => {
    let time = now;
    const secret = "github_pat_synthetic_actions";
    const env = { ...testEnv, GITHUB_ACTIONS_READ_TOKEN: secret };
    const network = vi.fn<Fetcher>(async (url, init) => {
      if (String(url).startsWith("https://api.github.com/"))
        return new Response(secret, {
          status: 429,
          headers: { "Retry-After": "1800" },
        });
      return sources.network(url, init);
    });
    const worker = createAdmin(network, () => time);
    const run = (config: Env = env) =>
      worker.fetch(req("/api/system", valid), config);
    const count = (prefix: string) =>
      network.mock.calls.filter(([url]) => String(url).startsWith(prefix))
        .length;
    const first = await run();
    expect(first.status).toBe(200);
    expect(await first.text()).not.toContain(secret);
    const calls = network.mock.calls.length;
    await run();
    expect(network.mock.calls).toHaveLength(calls);
    time += 600_001;
    await run();
    expect(count("https://api.github.com/")).toBe(1);
    expect(count("https://fuelshift.pages.dev/data/publication.json")).toBe(2);
    await run({ ...testEnv });
    expect(count("https://api.github.com/")).toBe(2);
    time = now + 1800_001;
    await run();
    expect(count("https://api.github.com/")).toBe(3);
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
