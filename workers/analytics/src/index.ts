import { parseAnalyticsBatch } from "../../../src/domain/analytics";

import type { Env } from "./types";

/** 30 combinaciones agrupadas ocupan unos 2,5 kB; el resto se rechaza. */
export const MAX_BATCH_BYTES = 4096;
/**
 * Tope aproximado de lotes por isolate y minuto, sin IP ni almacenamiento.
 * No evita que una avalancha consuma peticiones de la cuota diaria compartida
 * (cada invocación cuenta igual); acota escrituras en Analytics Engine y CPU.
 */
const MAX_BATCHES_PER_MINUTE = 120;

export interface IsolateBudget {
  take(): boolean;
}

export function createIsolateBudget(
  limit = MAX_BATCHES_PER_MINUTE,
  now: () => number = Date.now,
): IsolateBudget {
  let windowStart = 0;
  let used = 0;
  return {
    take() {
      const time = now();
      if (time - windowStart >= 60_000) {
        windowStart = time;
        used = 0;
      }
      if (used >= limit) return false;
      used += 1;
      return true;
    },
  };
}

const isolateBudget = createIsolateBudget();

function corsFor(origin: string | null, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "*");
  return origin && allowed.includes(origin)
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        // El cliente envía text/plain sin preflight; si un navegador lo hace,
        // se reutiliza durante dos horas en vez de duplicar cada petición.
        "Access-Control-Max-Age": "7200",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

function reply(status: number, cors: Record<string, string>): Response {
  return new Response(null, {
    status,
    headers: {
      ...cors,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function readEvent(request: Request): Promise<unknown> {
  const declared = request.headers.get("Content-Length");
  if (declared !== null && !/^\d+$/.test(declared)) throw new Error("invalid");
  if (declared !== null && Number(declared) > MAX_BATCH_BYTES)
    throw new Error("oversized");
  if (!request.body) throw new Error("invalid");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BATCH_BYTES);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_BATCH_BYTES) {
        await reader.cancel();
        throw new Error("oversized");
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)),
  );
}

export async function handle(
  request: Request,
  env: Env,
  budget: IsolateBudget = isolateBudget,
): Promise<Response> {
  const url = new URL(request.url);
  const cors = corsFor(request.headers.get("Origin"), env);
  if (url.pathname !== "/eventos") return reply(404, cors);
  if (request.method === "OPTIONS")
    return reply(cors["Access-Control-Allow-Origin"] ? 204 : 403, cors);
  if (request.method !== "POST") return reply(404, cors);
  // No se lee el cuerpo ni se crea un dataset mientras el servicio está apagado.
  if (env.ANALYTICS_ENABLED !== "true" || !env.ANALYTICS)
    return reply(503, cors);
  if (!cors["Access-Control-Allow-Origin"]) return reply(403, cors);
  if (url.search || url.hash) return reply(400, cors);
  const type = request.headers
    .get("Content-Type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (type !== "text/plain" && type !== "application/json")
    return reply(400, cors);
  // Respeta también las señales de privacidad de un cliente que invoque la API directamente.
  if (
    request.headers.get("Sec-GPC") === "1" ||
    request.headers.get("DNT") === "1"
  )
    return reply(204, cors);
  if (!budget.take()) return reply(429, cors);
  let events;
  try {
    events = parseAnalyticsBatch(await readEvent(request));
  } catch (error) {
    return reply(
      error instanceof Error && error.message === "oversized" ? 413 : 400,
      cors,
    );
  }
  if (!events) return reply(400, cors);
  try {
    // Tres etiquetas enumeradas y el recuento. Nunca se leen IP, UA, cookies ni
    // Referer. Máximo 31 puntos, por debajo de los 250 por invocación. La API
    // confirma la aceptación local; Analytics Engine persiste en segundo plano.
    for (const item of events)
      env.ANALYTICS.writeDataPoint({
        blobs: [item.event, item.page, item.detail],
        doubles: [item.count],
      });
    // El país lo deduce Cloudflare. Va en un punto aparte y solo una vez por
    // visita, sin página ni relación con el resto del lote.
    if (events.some(({ event }) => event === "visit_source")) {
      const { cf } = request as Request & { cf?: { country?: unknown } };
      const country = cf?.country;
      env.ANALYTICS.writeDataPoint({
        blobs: [
          "visit_country",
          "otra",
          typeof country === "string" && /^[A-Z]{2}$/.test(country)
            ? country
            : "XX",
        ],
        doubles: [1],
      });
    }
  } catch {
    return reply(503, cors);
  }
  return reply(204, cors);
}

// El runtime llama a fetch(request, env, ctx): sin este envoltorio, el
// ExecutionContext ocuparía el lugar del presupuesto del isolate.
const analyticsWorker = {
  fetch: (request: Request, env: Env): Promise<Response> =>
    handle(request, env),
};

export default analyticsWorker;
