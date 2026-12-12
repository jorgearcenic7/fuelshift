import { readFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import { handle, MAX_EVENT_BYTES } from "../src/index";
import type { Env } from "../src/types";

const ORIGIN = "https://fuelshift.example";
const ENDPOINT = "https://analytics.example/eventos";
const EVENT = { event: "page_view", page: "mapa", detail: "shown" };

function configured() {
  const writeDataPoint = vi.fn();
  const env: Env = {
    ANALYTICS_ENABLED: "true",
    ALLOWED_ORIGINS: ORIGIN,
    ANALYTICS: { writeDataPoint },
  };
  return { env, writeDataPoint };
}

function request(body: unknown = EVENT, headers: HeadersInit = {}): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("Worker de analítica desactivado y cerrado", () => {
  it("conserva el despliegue preparado en estado OFF y sin Logs", async () => {
    const config = await readFile(
      new URL("../wrangler.toml", import.meta.url),
      "utf8",
    );
    expect(config).toContain('ANALYTICS_ENABLED = "false"');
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
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT"])("no expone lectura con %s", async (method) => {
    const { env } = configured();
    expect((await handle(new Request(ENDPOINT, { method }), env)).status).toBe(
      404,
    );
  });
});

describe("Contrato y privacidad de eventos", () => {
  it("guarda exclusivamente las tres etiquetas del contrato y devuelve 204 sin cookies", async () => {
    const { env, writeDataPoint } = configured();
    const response = await handle(
      request(EVENT, {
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
    });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it.each([
    { ...EVENT, address: "una dirección" },
    { ...EVENT, coordinates: [40, -3] },
    { ...EVENT, timestamp: Date.now() },
    { ...EVENT, event: "arbitrario" },
    { ...EVENT, detail: "fuel" },
    { ...EVENT, page: "/?direccion=privada" },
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
    const input = request(EVENT, { [header]: "1" });
    expect((await handle(input, env)).status).toBe(204);
    expect(input.bodyUsed).toBe(false);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("rechaza parámetros de URL y tipos que no sean JSON", async () => {
    const { env, writeDataPoint } = configured();
    expect(
      (await handle(new Request(`${ENDPOINT}?address=privada`, request()), env))
        .status,
    ).toBe(400);
    expect(
      (await handle(request(EVENT, { "Content-Type": "text/plain" }), env))
        .status,
    ).toBe(400);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("rechaza un tamaño declarado excesivo sin consumir el cuerpo", async () => {
    const { env, writeDataPoint } = configured();
    const input = request(EVENT, {
      "Content-Length": String(MAX_EVENT_BYTES + 1),
    });
    expect((await handle(input, env)).status).toBe(413);
    expect(input.bodyUsed).toBe(false);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("limita los bytes reales incluso sin Content-Length y con Unicode", async () => {
    const { env, writeDataPoint } = configured();
    expect(
      (await handle(request({ ...EVENT, extra: "😀".repeat(100) }), env))
        .status,
    ).toBe(413);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("rechaza JSON mal formado", async () => {
    const { env, writeDataPoint } = configured();
    const input = new Request(ENDPOINT, {
      method: "POST",
      headers: { Origin: ORIGIN, "Content-Type": "application/json" },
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
