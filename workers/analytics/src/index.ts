import { parseAnalyticsEvent } from "../../../src/domain/analytics";

import type { Env } from "./types";

export const MAX_EVENT_BYTES = 256;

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
  if (declared !== null && Number(declared) > MAX_EVENT_BYTES)
    throw new Error("oversized");
  if (!request.body) throw new Error("invalid");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_EVENT_BYTES);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_EVENT_BYTES) {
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

export async function handle(request: Request, env: Env): Promise<Response> {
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
  if (
    request.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase() !== "application/json"
  )
    return reply(400, cors);
  // Respeta también las señales de privacidad de un cliente que invoque la API directamente.
  if (
    request.headers.get("Sec-GPC") === "1" ||
    request.headers.get("DNT") === "1"
  )
    return reply(204, cors);
  let event;
  try {
    event = parseAnalyticsEvent(await readEvent(request));
  } catch (error) {
    return reply(
      error instanceof Error && error.message === "oversized" ? 413 : 400,
      cors,
    );
  }
  if (!event) return reply(400, cors);
  try {
    // Solo tres etiquetas enumeradas. Nunca se leen IP, UA, cookies ni Referer.
    // La API confirma la aceptación local; Analytics Engine persiste en segundo plano.
    env.ANALYTICS.writeDataPoint({
      blobs: [event.event, event.page, event.detail],
    });
  } catch {
    return reply(503, cors);
  }
  return reply(204, cors);
}

const analyticsWorker = { fetch: handle };

export default analyticsWorker;
