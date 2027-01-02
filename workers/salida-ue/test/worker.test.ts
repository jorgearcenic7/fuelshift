import { describe, expect, it, vi } from "vitest";

import worker from "../src/index";
import {
  REVE_API,
  isAllowed,
  MAX_REQUEST_BODY_BYTES,
  OFFICIAL_ORIGIN,
  PROBE_CACHE_MS,
  PROBE_TARGET,
  SalidaUE,
  sameToken,
} from "../src/salida";
import type { Env, Fetcher } from "../src/types";

const TOKEN = "t".repeat(40);
const BASE = "https://fuelshift-salida-ue.example.workers.dev";
const STATIONS =
  "/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestres/";
const RIPREE = "/Ripree/ExportarInstalaciones/GenerarExcel";

function setup(upstream: Fetcher, token: string = TOKEN) {
  let clock = 1_000_000;
  const object = new SalidaUE(undefined, undefined, upstream, () => clock);
  const jurisdictions: string[] = [];
  const names: string[] = [];
  const env: Env = {
    EGRESS_TOKEN: token,
    SALIDA: {
      jurisdiction(name) {
        jurisdictions.push(name);
        return {
          getByName(objectName) {
            names.push(objectName);
            return { fetch: (request) => object.fetch(request) };
          },
        };
      },
    },
  };
  return {
    env,
    jurisdictions,
    names,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const authorized = (path: string, init: RequestInit = {}) =>
  new Request(`${BASE}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) },
  });

describe("salida UE: reenvío", () => {
  it("descarga las estaciones de MITECO desde el objeto en la jurisdicción UE", async () => {
    const upstream = vi.fn<Fetcher>(
      async () =>
        new Response('{"ListaEESSPrecio":[]}', {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "set-cookie": "no=reenviar",
          },
        }),
    );
    const { env, jurisdictions, names } = setup(upstream);

    const response = await worker.fetch(
      authorized(STATIONS, {
        headers: {
          accept: "application/json",
          "user-agent": "FuelShift/0.1",
          cookie: "x=y",
        },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"ListaEESSPrecio":[]}');
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers.get("x-fuelshift-salida")).toBe("ue");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(jurisdictions).toEqual(["eu"]);
    expect(names).toEqual(["salida-ue"]);

    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe(`${OFFICIAL_ORIGIN}${STATIONS}`);
    const headers = new Headers(init?.headers);
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("user-agent")).toBe("FuelShift/0.1");
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("cookie")).toBeNull();
    expect(init?.method).toBe("GET");
  });

  it("reenvía REVE con su clave, sin token ni redirecciones, y la clave nunca va a MITECO", async () => {
    const upstream = vi.fn<Fetcher>(
      async () =>
        new Response("[]", { headers: { "content-type": "application/json" } }),
    );
    const { env } = setup(upstream);
    const response = await worker.fetch(
      authorized("/reve/connectors/tariffs?limit=100&page=1", {
        headers: { "x-api-key": "clave-reve" },
      }),
      env,
    );
    expect(response.status).toBe(200);
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe(`${REVE_API}/connectors/tariffs?limit=100&page=1`);
    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("clave-reve");
    expect(headers.get("authorization")).toBeNull();
    expect(init?.redirect).toBe("manual");

    await worker.fetch(
      authorized(STATIONS, { headers: { "x-api-key": "clave-reve" } }),
      env,
    );
    expect(
      new Headers(upstream.mock.calls[1][1]?.headers).get("x-api-key"),
    ).toBeNull();
  });

  it("no sigue redirecciones de REVE y solo admite sus recursos conocidos", async () => {
    const upstream = vi.fn<Fetcher>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://otro.example/" },
        }),
    );
    const { env } = setup(upstream);
    expect(
      (await worker.fetch(authorized("/reve/locations"), env)).status,
    ).toBe(502);
    expect(
      (await worker.fetch(authorized("/reve/otra-cosa"), env)).status,
    ).toBe(404);
    expect(
      (
        await worker.fetch(
          authorized("/reve/locations", { method: "POST" }),
          env,
        )
      ).status,
    ).toBe(404);
  });

  it("conserva la fecha del histórico mensual en la ruta", async () => {
    const upstream = vi.fn<Fetcher>(async () => new Response("{}"));
    const { env } = setup(upstream);
    const path =
      "/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestresHist/01-12-2026";

    await worker.fetch(authorized(path), env);

    expect(upstream.mock.calls[0][0]).toBe(`${OFFICIAL_ORIGIN}${path}`);
  });

  it("reenvía la exportación POST de RIPREE con su cuerpo y su adjunto", async () => {
    const upstream = vi.fn<Fetcher>(
      async () =>
        new Response("a;b\n1;2\n", {
          headers: {
            "content-type": "text/csv",
            "content-disposition": 'attachment; filename="ripree.csv"',
          },
        }),
    );
    const { env } = setup(upstream);

    const response = await worker.fetch(
      authorized(RIPREE, {
        method: "POST",
        body: '{"filtro":""}',
        headers: { "content-type": "application/json", accept: "text/csv" },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="ripree.csv"',
    );
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe(`${OFFICIAL_ORIGIN}${RIPREE}`);
    expect(init?.method).toBe("POST");
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(
      '{"filtro":""}',
    );
  });

  it("devuelve el estado de MITECO tal cual para que el pipeline decida", async () => {
    const { env } = setup(async () => new Response("caído", { status: 503 }));
    const response = await worker.fetch(authorized(STATIONS), env);
    expect(response.status).toBe(503);
  });

  it.each([
    [STATIONS, "GET", "MITECO"],
    [RIPREE, "POST", "MITECO"],
    ["/reve/locations", "GET", "REVE"],
  ])(
    "responde 502 sin filtrar la excepción de %s",
    async (path, method, provider) => {
      const { env } = setup(async () => {
        throw new Error(
          "https://internal.invalid/?key=synthetic-secret Bearer synthetic-token",
        );
      });
      const response = await worker.fetch(authorized(path, { method }), env);
      expect(response.status).toBe(502);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.json()).toEqual({
        error: `${provider} no respondió desde la UE.`,
      });
    },
  );
});

describe("salida UE: accesos rechazados", () => {
  const never = vi.fn<Fetcher>(async () => new Response("no"));

  it("exige el token configurado", async () => {
    const { env } = setup(never);
    const missing = await worker.fetch(new Request(`${BASE}${STATIONS}`), env);
    const wrong = await worker.fetch(
      new Request(`${BASE}${STATIONS}`, {
        headers: { authorization: `Bearer ${"x".repeat(40)}` },
      }),
      env,
    );
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(never).not.toHaveBeenCalled();
  });

  it("no funciona sin un token largo configurado en el Worker", async () => {
    for (const token of ["", "corto"]) {
      const { env } = setup(never, token);
      const response = await worker.fetch(authorized(STATIONS), env);
      expect(response.status).toBe(503);
    }
    expect(never).not.toHaveBeenCalled();
  });

  it("solo reenvía las rutas y métodos del pipeline", async () => {
    const { env } = setup(never);
    const rejected = [
      authorized("/"),
      authorized("/Ripree/ExportarInstalaciones/Export"),
      authorized(RIPREE),
      authorized(STATIONS, { method: "POST", body: "x" }),
      authorized("/ServiciosRestCarburantes/PreciosCarburantes/%2e%2e/secreto"),
    ];
    for (const request of rejected) {
      expect((await worker.fetch(request, env)).status).toBe(404);
    }
    expect(never).not.toHaveBeenCalled();
  });

  it("rechaza cuerpos grandes", async () => {
    const { env } = setup(never);
    const response = await worker.fetch(
      authorized(RIPREE, {
        method: "POST",
        body: "x".repeat(MAX_REQUEST_BODY_BYTES + 1),
      }),
      env,
    );
    expect(response.status).toBe(413);
    expect(never).not.toHaveBeenCalled();
  });

  it("el objeto vuelve a comprobar la ruta aunque lo invoque otro código", async () => {
    const object = new SalidaUE(undefined, undefined, never);
    const response = await object.fetch(
      new Request("https://salida-ue.internal/otra"),
    );
    expect(response.status).toBe(404);
  });

  it("valida rutas y compara tokens", () => {
    expect(isAllowed("GET", STATIONS)).toBe(true);
    expect(
      isAllowed("GET", "/ServiciosRestCarburantes/PreciosCarburantes/a/../b"),
    ).toBe(false);
    expect(isAllowed("DELETE", RIPREE)).toBe(false);
    expect(sameToken(TOKEN, TOKEN)).toBe(true);
    expect(sameToken(`${TOKEN}x`, TOKEN)).toBe(false);
    expect(sameToken("", TOKEN)).toBe(false);
  });
});

describe("salida UE: sonda", () => {
  it("es pública, comprueba MITECO desde la UE y guarda el resultado un minuto", async () => {
    const upstream = vi.fn<Fetcher>(
      async () => new Response("<html>ayuda</html>"),
    );
    const { env, advance, jurisdictions } = setup(upstream, "");

    const first = await worker.fetch(new Request(`${BASE}/sonda`), env);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, status: 200 });
    expect(upstream.mock.calls[0][0]).toBe(PROBE_TARGET);
    expect(jurisdictions).toEqual(["eu"]);

    advance(PROBE_CACHE_MS - 1);
    await worker.fetch(new Request(`${BASE}/sonda`), env);
    expect(upstream).toHaveBeenCalledTimes(1);

    advance(1);
    await worker.fetch(new Request(`${BASE}/sonda`), env);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("informa del fallo de conexión y de estados distintos de 200", async () => {
    const upstream = vi.fn<Fetcher>(async () => {
      throw new Error("x-api-key: synthetic-secret\n at internal.invalid");
    });
    const failing = setup(upstream);
    const failed = await worker.fetch(
      new Request(`${BASE}/sonda`),
      failing.env,
    );
    expect(failed.status).toBe(502);
    const result = await failed.json();
    expect(result).toEqual({
      ok: false,
      milliseconds: 0,
      checkedAt: new Date(1_000_000).toISOString(),
      error: "No se pudo comprobar la conexión con MITECO desde la UE.",
    });
    const cached = await worker.fetch(
      new Request(`${BASE}/sonda`),
      failing.env,
    );
    expect(cached.status).toBe(502);
    expect(await cached.json()).toEqual(result);
    expect(upstream).toHaveBeenCalledTimes(1);

    const forbidden = setup(async () => new Response(null, { status: 403 }));
    const response = await worker.fetch(
      new Request(`${BASE}/sonda`),
      forbidden.env,
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, status: 403 });
  });

  it("en producción usa el fetch y el reloj del runtime", async () => {
    const runtimeFetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", runtimeFetch);
    try {
      const object = new SalidaUE(undefined, undefined);
      const response = await object.fetch(
        new Request("https://salida-ue.internal/sonda"),
      );
      expect(response.status).toBe(200);
      expect(runtimeFetch).toHaveBeenCalledTimes(1);
      expect(runtimeFetch.mock.calls[0]).toEqual([
        PROBE_TARGET,
        expect.any(Object),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("solo admite GET", async () => {
    const { env } = setup(vi.fn<Fetcher>());
    const response = await worker.fetch(
      new Request(`${BASE}/sonda`, { method: "POST" }),
      env,
    );
    expect(response.status).toBe(405);
  });
});
