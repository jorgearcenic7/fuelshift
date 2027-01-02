import type { Env, Fetcher } from "./types";

/**
 * Salida por la UE para MITECO y REVE (docs/salida-ue.md).
 *
 * El Worker se ejecuta cerca de quien lo llama (los runners de GitHub, en EE. UU.),
 * así que no hace la petición él mismo: la delega en un Durable Object creado en
 * la jurisdicción UE, que solo se ejecuta en centros de datos de la UE.
 * Solo se reenvían las rutas oficiales que usa el pipeline; no es un proxy abierto.
 */
export const OFFICIAL_ORIGIN = "https://energia.serviciosmin.gob.es";
/** API externa de REVE (Red Eléctrica, ADR 0009): solo lectura de recursos conocidos. */
export const REVE_API = "https://www.mapareve.es/api/external/v1";
const REVE_PREFIX = "/reve/";
const PROBE_PATH = "/sonda";
export const PROBE_TARGET = `${OFFICIAL_ORIGIN}/ServiciosRestCarburantes/PreciosCarburantes/help`;
const PROBE_TIMEOUT_MS = 20_000;
export const PROBE_CACHE_MS = 60_000;
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
const MIN_TOKEN_LENGTH = 32;
const INTERNAL_ORIGIN = "https://salida-ue.internal";
const OBJECT_NAME = "salida-ue";

interface AllowedRoute {
  method: "GET" | "POST";
  matches(path: string): boolean;
}

/** Carburantes (actual e histórico) y la exportación pública de RIPREE. */
const ALLOWED_ROUTES: readonly AllowedRoute[] = [
  {
    method: "GET",
    matches: (path) =>
      /^\/ServiciosRestCarburantes\/PreciosCarburantes\/[A-Za-z0-9/._-]*$/.test(
        path,
      ) && !path.includes(".."),
  },
  {
    method: "POST",
    matches: (path) => path === "/Ripree/ExportarInstalaciones/GenerarExcel",
  },
  {
    method: "GET",
    matches: (path) =>
      /^\/reve\/(locations|connectors\/tariffs|evses\/operational_status|cpos)$/.test(
        path,
      ),
  },
];

const FORWARDED_REQUEST_HEADERS = ["accept", "content-type", "user-agent"];
/** La clave de REVE solo viaja en las rutas de REVE, nunca hacia MITECO. */
const REVE_REQUEST_HEADERS = [...FORWARDED_REQUEST_HEADERS, "x-api-key"];

const isReve = (path: string) => path.startsWith(REVE_PREFIX);
const requestHeaders = (path: string) =>
  isReve(path) ? REVE_REQUEST_HEADERS : FORWARDED_REQUEST_HEADERS;
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "content-length",
  "last-modified",
  "retry-after",
];

export function isAllowed(method: string, path: string): boolean {
  return ALLOWED_ROUTES.some(
    (route) => route.method === method && route.matches(path),
  );
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Comparación sin salida anticipada para no filtrar el token por tiempos. */
export function sameToken(received: string, expected: string): boolean {
  const length = Math.max(received.length, expected.length);
  let difference = received.length ^ expected.length;
  for (let index = 0; index < length; index += 1) {
    difference |=
      (received.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  }
  return difference === 0;
}

function pickHeaders(source: Headers, names: readonly string[]): Headers {
  const headers = new Headers();
  for (const name of names) {
    const value = source.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

function stub(env: Env) {
  return env.SALIDA.jurisdiction("eu").getByName(OBJECT_NAME);
}

export async function handleRequest(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === PROBE_PATH) {
    if (request.method !== "GET")
      return json(405, { error: "Método no permitido" });
    return stub(env).fetch(new Request(`${INTERNAL_ORIGIN}${PROBE_PATH}`));
  }

  const expected = env.EGRESS_TOKEN ?? "";
  if (expected.length < MIN_TOKEN_LENGTH) {
    return json(503, { error: "Salida no configurada: falta EGRESS_TOKEN" });
  }
  const authorization = request.headers.get("authorization") ?? "";
  const received = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  if (!sameToken(received, expected))
    return json(401, { error: "No autorizado" });

  if (!isAllowed(request.method, url.pathname))
    return json(404, { error: "Ruta no permitida" });

  let body: ArrayBuffer | undefined;
  if (request.method === "POST") {
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_REQUEST_BODY_BYTES) {
      return json(413, { error: "Cuerpo demasiado grande" });
    }
  }

  return stub(env).fetch(
    new Request(`${INTERNAL_ORIGIN}${url.pathname}${url.search}`, {
      method: request.method,
      headers: pickHeaders(request.headers, requestHeaders(url.pathname)),
      body,
    }),
  );
}

interface ProbeResult {
  ok: boolean;
  status?: number;
  milliseconds: number;
  error?: string;
  checkedAt: string;
}

/**
 * Hace la petición real a MITECO. Se crea siempre con jurisdicción UE, así que
 * se ejecuta en un centro de datos de la UE y sale a Internet desde allí.
 */
export class SalidaUE {
  private lastProbe: { result: ProbeResult; at: number } | undefined;

  constructor(
    _state: unknown,
    _env: unknown,
    private readonly upstream: Fetcher = (input, init) => fetch(input, init),
    private readonly now: () => number = () => Date.now(),
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === PROBE_PATH) return this.probe();
    // Segunda comprobación: el objeto no confía en quien lo invoca.
    if (!isAllowed(request.method, url.pathname))
      return json(404, { error: "Ruta no permitida" });

    const reve = isReve(url.pathname);
    let upstream: Response;
    try {
      upstream = await this.upstream(
        reve
          ? `${REVE_API}/${url.pathname.slice(REVE_PREFIX.length)}${url.search}`
          : `${OFFICIAL_ORIGIN}${url.pathname}${url.search}`,
        {
          method: request.method,
          headers: pickHeaders(request.headers, requestHeaders(url.pathname)),
          body:
            request.method === "POST" ? await request.arrayBuffer() : undefined,
          // Con REVE no se sigue ninguna redirección: llevaría la clave a otro sitio.
          redirect: reve ? "manual" : "follow",
        },
      );
    } catch {
      return json(502, {
        error: `${reve ? "REVE" : "MITECO"} no respondió desde la UE.`,
      });
    }
    if (reve && upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      return json(502, { error: "REVE respondió con una redirección" });
    }

    const headers = pickHeaders(upstream.headers, FORWARDED_RESPONSE_HEADERS);
    headers.set("x-fuelshift-salida", "ue");
    headers.set("x-content-type-options", "nosniff");
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  /** Comprueba la conexión con MITECO sin descargar el conjunto completo. */
  private async probe(): Promise<Response> {
    const started = this.now();
    if (this.lastProbe && started - this.lastProbe.at < PROBE_CACHE_MS) {
      return json(this.lastProbe.result.ok ? 200 : 502, this.lastProbe.result);
    }
    let result: ProbeResult;
    try {
      const response = await this.upstream(PROBE_TARGET, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      await response.body?.cancel();
      result = {
        ok: response.status === 200,
        status: response.status,
        milliseconds: this.now() - started,
        checkedAt: new Date(started).toISOString(),
      };
    } catch {
      result = {
        ok: false,
        milliseconds: this.now() - started,
        error: "No se pudo comprobar la conexión con MITECO desde la UE.",
        checkedAt: new Date(started).toISOString(),
      };
    }
    this.lastProbe = { result, at: started };
    return json(result.ok ? 200 : 502, result);
  }
}
