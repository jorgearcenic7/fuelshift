import { readFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import analyticsWorker, {
  createIsolateBudget,
  handle,
  MAX_BATCH_BYTES,
} from "../src/index";
import type { Env } from "../src/types";

const ORIGIN = "https://fuelshift.example";
const ENDPOINT = "https://analytics.example/eventos";
const EVENT = { event: "page_view", page: "mapa", detail: "shown" };
const BATCH = { events: [{ ...EVENT, count: 2 }] };
const batchOf = (event: unknown) => ({ events: [event] });

function configured() {
  const writeDataPoint = vi.fn();
  const env: Env = {
    ANALYTICS_ENABLED: "true",
    ALLOWED_ORIGINS: ORIGIN,
    ANALYTICS: { writeDataPoint },
  };
  return { env, writeDataPoint };
}

function request(body: unknown = BATCH, headers: HeadersInit = {}): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "text/plain", ...headers },
    body: JSON.stringify(body),
  });
}

describe("Worker de analítica desactivado y cerrado", () => {
  it("conserva una configuración explícita de activación y sin Logs", async () => {
    const config = await readFile(
      new URL("../wrangler.toml", import.meta.url),
      "utf8",
    );
    expect(config).toMatch(/^ANALYTICS_ENABLED = "(true|false)"$/m);
    expect(config).toContain("[observability]\nenabled = false");
    expect(config).not.toContain("[triggers]");
  });

  it.each([undefined, "false", "TRUE", "1"])(
    "OFF %s no lee el cuerpo",
    async (flag) => {
      const { env, writeDataPoint } = configured();
      const input = request();
      const response = await handle(input, {
        ...env,
        ANALYTICS_ENABLED: flag,
      });
      expect(response.status).toBe(503);
      expect(input.bodyUsed).toBe(false);
      expect(writeDataPoint).not.toHaveBeenCalled();
    },
  );

  it("sin binding no lee el cuerpo ni intenta persistir", async () => {
    const { env } = configured();
    const input = request();
    const response = await handle(input, { ...env, ANALYTICS: undefined });
    expect(response.status).toBe(503);
    expect(input.bodyUsed).toBe(false);
  });

  it.each([undefined, "https://ajeno.example"])(
    "rechaza origen %s antes del cuerpo",
    async (origin) => {
      const { env, writeDataPoint } = configured();
      const input = request();
      if (origin) input.headers.set("Origin", origin);
      else input.headers.delete("Origin");
      expect((await handle(input, env)).status).toBe(403);
      expect(input.bodyUsed).toBe(false);
      expect(writeDataPoint).not.toHaveBeenCalled();
    },
  );

  it("no admite wildcard en la lista de orígenes", async () => {
    const { env } = configured();
    expect(
      (await handle(request(), { ...env, ALLOWED_ORIGINS: "*" })).status,
    ).toBe(403);
  });

  it("solo ofrece preflight al origen aprobado, sin persistir", async () => {
    const { env, writeDataPoint } = configured();
    const response = await handle(
      new Request(ENDPOINT, {
        method: "OPTIONS",
        headers: { Origin: ORIGIN },
      }),
      env,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
      "Content-Type",
    );
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(response.headers.get("Access-Control-Max-Age")).toBe("7200");
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT"])("no expone lectura con %s", async (method) => {
    const { env } = configured();
    expect((await handle(new Request(ENDPOINT, { method }), env)).status).toBe(
      404,
    );
  });
});

describe("Punto de entrada del runtime", () => {
  it("ignora el ExecutionContext y usa el presupuesto propio del isolate", async () => {
    const { env, writeDataPoint } = configured();
    const ctx = {
      waitUntil: vi.fn(),
      passThroughOnException: vi.fn(),
      props: {},
    };
    // Misma firma que usa Cloudflare: request, env y contexto de ejecución.
    const fetch = analyticsWorker.fetch as (
      ...args: unknown[]
    ) => Promise<Response>;
    const response = await fetch(request(), env, ctx);
    expect(response.status).toBe(204);
    expect(writeDataPoint).toHaveBeenCalledOnce();
    expect(ctx.waitUntil).not.toHaveBeenCalled();
  });
});

describe("Contrato y privacidad de eventos", () => {
  it("guarda exclusivamente las tres etiquetas y el recuento, y devuelve 204 sin cookies", async () => {
    const { env, writeDataPoint } = configured();
    const response = await handle(
      request(BATCH, {
        "CF-Connecting-IP": "192.0.2.1",
        "User-Agent": "privado",
        Cookie: "identificador=privado",
        Referer: "https://fuelshift.example/?direccion=privada",
      }),
      env,
    );
    expect(response.status).toBe(204);
    expect(writeDataPoint).toHaveBeenCalledExactlyOnceWith({
      blobs: ["page_view", "mapa", "shown"],
      doubles: [2],
    });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it.each([
    ["ES", "ES"],
    ["Madrid", "XX"],
    [undefined, "XX"],
  ])(
    "anota el país %s aparte y solo en visitas nuevas",
    async (country, code) => {
      const { env, writeDataPoint } = configured();
      const visit = { event: "visit_source", page: "rutas", detail: "google" };
      const input = request(batchOf({ ...visit, count: 1 }));
      Object.defineProperty(input, "cf", {
        value: { country, city: "Privada" },
      });
      expect((await handle(input, env)).status).toBe(204);
      expect(writeDataPoint.mock.calls.map(([point]) => point.blobs)).toEqual([
        ["visit_source", "rutas", "google"],
        ["visit_country", "otra", code],
      ]);
    },
  );

  it.each([
    batchOf({ ...EVENT, count: 1, event: "visit_country", detail: "ES" }),
    batchOf({ ...EVENT, count: 1, address: "una dirección" }),
    batchOf({ ...EVENT, count: 1, coordinates: [40, -3] }),
    batchOf({ ...EVENT, count: 1, timestamp: Date.now() }),
    batchOf({ ...EVENT, count: 1, event: "arbitrario" }),
    batchOf({ ...EVENT, count: 1, detail: "fuel" }),
    batchOf({ ...EVENT, count: 1, page: "/?direccion=privada" }),
    batchOf({ ...EVENT, count: 1000 }),
    EVENT,
    null,
  ])(
    "rechaza campos libres y combinaciones ajenas al contrato",
    async (body) => {
      const { env, writeDataPoint } = configured();
      expect((await handle(request(body), env)).status).toBe(400);
      expect(writeDataPoint).not.toHaveBeenCalled();
    },
  );

  it.each(["DNT", "Sec-GPC"])("respeta %s sin persistir", async (header) => {
    const { env, writeDataPoint } = configured();
    const input = request(BATCH, { [header]: "1" });
    expect((await handle(input, env)).status).toBe(204);
    expect(input.bodyUsed).toBe(false);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("rechaza parámetros de URL y tipos ajenos a texto o JSON", async () => {
    const { env, writeDataPoint } = configured();
    expect(
      (await handle(new Request(`${ENDPOINT}?address=privada`, request()), env))
        .status,
    ).toBe(400);
    expect(
      (
        await handle(
          request(BATCH, {
            "Content-Type": "application/x-www-form-urlencoded",
          }),
          env,
        )
      ).status,
    ).toBe(400);
    expect(writeDataPoint).not.toHaveBeenCalled();
    expect(
      (
        await handle(
          request(BATCH, { "Content-Type": "application/json" }),
          env,
        )
      ).status,
    ).toBe(204);
  });

  it("agota el tope del isolate sin leer el cuerpo ni escribir", async () => {
    const { env, writeDataPoint } = configured();
    let time = 0;
    const budget = createIsolateBudget(2, () => time);
    expect((await handle(request(), env, budget)).status).toBe(204);
    expect((await handle(request(), env, budget)).status).toBe(204);
    const blocked = request();
    expect((await handle(blocked, env, budget)).status).toBe(429);
    expect(blocked.bodyUsed).toBe(false);
    expect(writeDataPoint).toHaveBeenCalledTimes(2);
    time += 60_000;
    expect((await handle(request(), env, budget)).status).toBe(204);
  });

  it("rechaza un tamaño declarado excesivo sin consumir el cuerpo", async () => {
    const { env, writeDataPoint } = configured();
    const input = request(BATCH, {
      "Content-Length": String(MAX_BATCH_BYTES + 1),
    });
    expect((await handle(input, env)).status).toBe(413);
    expect(input.bodyUsed).toBe(false);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("limita los bytes reales incluso sin Content-Length y con Unicode", async () => {
    const { env, writeDataPoint } = configured();
    expect(
      (await handle(request({ ...BATCH, extra: "😀".repeat(1100) }), env))
        .status,
    ).toBe(413);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("rechaza JSON mal formado", async () => {
    const { env, writeDataPoint } = configured();
    const input = new Request(ENDPOINT, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
      body: "{",
    });
    expect((await handle(input, env)).status).toBe(400);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("no filtra errores de Analytics Engine", async () => {
    const { env, writeDataPoint } = configured();
    writeDataPoint.mockImplementation(() => {
      throw new Error("detalle interno privado");
    });
    const response = await handle(request(), env);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });
});
