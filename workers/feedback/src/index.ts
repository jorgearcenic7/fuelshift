// Worker de sugerencias de FuelShift (ADR 0013). Recibe el formulario de la
// web, lo valida con el contrato compartido, comprueba Turnstile y lo guarda en
// D1. Independiente del Worker de rutas: no comparte presupuesto ni
// almacenamiento. Sí comparte las cuotas diarias de la cuenta de Cloudflare
// (peticiones de Workers y filas de D1); véase la ADR.
//
// Orden deliberado: interruptor y origen → tamaño y JSON → trampa → contrato →
// Turnstile (llamada externa gratuita) → reserva atómica del límite → guardado.
// Todo lo que se rechaza antes de la reserva no lee ni escribe en D1: un
// intento sin token válido no gasta la cuota de la base. Si el guardado falla,
// la reserva se libera.

import {
  FEEDBACK_LIMITS,
  FEEDBACK_MAX_REQUEST_BYTES,
  validateFeedback,
  type FeedbackSubmission,
} from "@/domain/feedback";

// Misma seudonimización que el Worker de rutas (red /64 en IPv6 y hash con
// secreto); se reutiliza el módulo sin modificarlo.
import { visitorId, visitorNetwork } from "../../routing/src/visitor";

import { DAY, FEEDBACK_POLICY, HOUR, MINUTE } from "./policy";
import type { D1DatabaseLike, Deps, Env } from "./types";

const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_ACTION = "sugerencia";
// La documentación de siteverify pide no esperar indefinidamente; sus ejemplos
// usan unos 10 s.
const SITEVERIFY_TIMEOUT_MS = 10_000;

type ErrorCode =
  | "disabled"
  | "forbidden"
  | "invalid"
  | "verification-failed"
  | "rate-limited"
  | "unavailable"
  | "not-found";

const STATUS: Record<ErrorCode, number> = {
  disabled: 503,
  forbidden: 403,
  invalid: 400,
  "verification-failed": 403,
  "rate-limited": 429,
  unavailable: 502,
  "not-found": 404,
};

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsFor(origin: string | null, env: Env): Record<string, string> {
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(
  status: number,
  body: Record<string, unknown>,
  cors: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 429 ? { "Retry-After": "600" } : {}),
      ...cors,
    },
  });
}

const fail = (
  code: ErrorCode,
  cors: Record<string, string>,
  extra: Record<string, unknown> = {},
) => json(STATUS[code], { error: code, ...extra }, cors);

/** Lee el cuerpo cortando en cuanto supera el máximo, aunque no declare longitud. */
async function readJson(request: Request): Promise<unknown> {
  const max = FEEDBACK_MAX_REQUEST_BYTES;
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return undefined;
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > max) {
    return undefined;
  }
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Reserva un hueco del límite de envíos en una sola sentencia. D1 procesa las
 * consultas de cada base de una en una, así que dos envíos simultáneos no
 * pueden ver el mismo recuento: se inserta la reserva solo si, contándola, no se
 * supera ningún límite. Devuelve su identificador o `null` si no hay hueco.
 */
async function reserve(
  db: D1DatabaseLike,
  visitor: string,
  now: number,
  id: string,
): Promise<string | null> {
  const { visitor: limits, globalPerDay } = FEEDBACK_POLICY;
  const result = await db
    .prepare(
      `INSERT INTO submission_log (id, visitor, created_at)
       SELECT ?, ?, ?
       WHERE (SELECT COUNT(*) FROM submission_log WHERE visitor = ? AND created_at > ?) < ?
         AND (SELECT COUNT(*) FROM submission_log WHERE visitor = ? AND created_at > ?) < ?
         AND (SELECT COUNT(*) FROM submission_log WHERE created_at > ?) < ?`,
    )
    .bind(
      id,
      visitor,
      now,
      visitor,
      now - 10 * MINUTE,
      limits.perTenMinutes,
      visitor,
      now - DAY,
      limits.perDay,
      now - DAY,
      globalPerDay,
    )
    .run();
  return result.meta.changes === 1 ? id : null;
}

/** Libera una reserva: un envío no guardado no consume el límite. */
async function release(db: D1DatabaseLike, id: string): Promise<void> {
  try {
    await db.prepare("DELETE FROM submission_log WHERE id = ?").bind(id).run();
  } catch {
    // Si D1 falla aquí, la purga la borra al cumplir 24 h, como el resto.
  }
}

function allowedHostnames(env: Env): string[] {
  return allowedOrigins(env).flatMap((origin) => {
    try {
      return [new URL(origin).hostname];
    } catch {
      return [];
    }
  });
}

/** Verificación en el servidor (siteverify); el token es de un solo uso. */
async function verifyTurnstile(
  token: string,
  env: Env,
  deps: Deps,
): Promise<"ok" | "rejected" | "unavailable"> {
  let response: Response;
  try {
    response = await deps.fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Sin la IP del visitante: no es obligatoria y se minimiza el dato.
      body: JSON.stringify({
        secret: env.TURNSTILE_SECRET_KEY,
        response: token,
      }),
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
  } catch {
    return "unavailable";
  }
  if (!response.ok) return "unavailable";
  const result = (await response.json().catch(() => null)) as {
    success?: boolean;
    action?: string;
    hostname?: string;
  } | null;
  if (!result?.success) return "rejected";
  // El token debe venir del formulario de sugerencias de un origen permitido.
  const hostnames = allowedHostnames(env);
  if (
    result.action !== TURNSTILE_ACTION ||
    !result.hostname ||
    !hostnames.includes(result.hostname)
  ) {
    return "rejected";
  }
  return "ok";
}

async function store(
  db: D1DatabaseLike,
  submission: FeedbackSubmission,
  id: string,
  deps: Deps,
): Promise<boolean> {
  // La sugerencia no guarda el identificador seudónimo ni enlaza con la reserva.
  // El techo se comprueba dentro del INSERT: comprobarlo solo al reservar
  // permitiría que varios envíos simultáneos ocuparan el último hueco.
  const result = await db
    .prepare(
      `INSERT INTO suggestions (id, created_at, category, message, email, context)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM suggestions) < ?`,
    )
    .bind(
      id,
      deps.now(),
      submission.category,
      submission.message,
      submission.email,
      submission.context ? JSON.stringify(submission.context) : null,
      FEEDBACK_POLICY.maxStoredSuggestions,
    )
    .run();
  return result.meta.changes === 1;
}

/**
 * Guarda las imágenes de una sugerencia ya guardada y devuelve cuántas. Si no
 * hay sitio o D1 falla, el mensaje no se pierde: la web avisa de que las
 * imágenes no se han guardado.
 */
async function storeImages(
  db: D1DatabaseLike,
  id: string,
  images: readonly string[],
  now: number,
): Promise<number> {
  let saved = 0;
  try {
    for (const jpeg of images) {
      const result = await db
        .prepare(
          `INSERT INTO suggestion_images (suggestion_id, position, created_at, jpeg)
           SELECT ?, ?, ?, ?
           WHERE (SELECT COUNT(*) FROM suggestion_images) < ?`,
        )
        .bind(id, saved, now, jpeg, FEEDBACK_POLICY.maxStoredImages)
        .run();
      if (result.meta.changes !== 1) break;
      saved += 1;
    }
  } catch {
    // Se informa con el número de imágenes guardadas.
  }
  return saved;
}

export async function handle(
  request: Request,
  env: Env,
  deps: Deps,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const cors = corsFor(origin, env);

  if (url.pathname !== "/sugerencias") return fail("not-found", cors);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: cors["Access-Control-Allow-Origin"] ? 204 : 403,
      headers: cors,
    });
  }
  if (request.method !== "POST" && request.method !== "GET")
    return fail("not-found", cors);

  // Desactivado o sin configuración completa: nunca se guarda nada.
  const db = env.FEEDBACK_DB;
  if (
    env.FEEDBACK_ENABLED !== "true" ||
    !db ||
    !env.TURNSTILE_SECRET_KEY ||
    !env.VISITOR_SALT
  ) {
    return fail("disabled", cors);
  }
  if (!cors["Access-Control-Allow-Origin"]) return fail("forbidden", cors);

  // La web pregunta qué admite este despliegue antes de ofrecer imágenes.
  if (request.method === "GET")
    return json(200, { images: FEEDBACK_LIMITS.imagesMax }, cors);

  const raw = await readJson(request);
  if (raw === undefined) return fail("invalid", cors);

  // Trampa para robots: se responde como si se hubiera guardado.
  if (
    typeof raw === "object" &&
    raw !== null &&
    "website" in raw &&
    typeof raw.website === "string" &&
    raw.website.trim() !== ""
  ) {
    return json(201, { ok: true, images: 0 }, cors);
  }

  const result = validateFeedback(raw);
  if (!result.ok) {
    const { turnstileToken, ...fields } = result.errors;
    return turnstileToken && Object.keys(fields).length === 0
      ? fail("verification-failed", cors)
      : fail("invalid", cors, { fields });
  }

  // Turnstile antes que D1: es gratuito y filtra a los robots sin tocar la
  // base. El token se consume aunque después no haya hueco en el límite.
  const verification = await verifyTurnstile(
    result.value.turnstileToken,
    env,
    deps,
  );
  if (verification !== "ok") {
    return verification === "rejected"
      ? fail("verification-failed", cors)
      : fail("unavailable", cors);
  }

  const network = visitorNetwork(request.headers.get("CF-Connecting-IP"));
  const visitor = await visitorId(network ?? "desconocida", env.VISITOR_SALT);
  let reservation: string | null;
  try {
    reservation = await reserve(db, visitor, deps.now(), deps.randomId());
  } catch {
    return fail("unavailable", cors);
  }
  if (!reservation) return fail("rate-limited", cors);

  const id = deps.randomId();
  try {
    if (!(await store(db, result.value, id, deps))) {
      await release(db, reservation);
      return fail("disabled", cors);
    }
  } catch {
    await release(db, reservation);
    return fail("unavailable", cors);
  }
  const images = await storeImages(db, id, result.value.images, deps.now());
  return json(201, { ok: true, images }, cors);
}

/**
 * Purga horaria (Cron Trigger de `wrangler.toml`): aplica la política de
 * conservación aunque nadie envíe nada. Cada dato se borra, como mucho, una
 * hora después de cumplir su plazo (`FEEDBACK_POLICY.purgeEveryHours`).
 */
export async function purge(db: D1DatabaseLike, now: number): Promise<void> {
  const {
    retentionDays,
    emailRetentionDays,
    logRetentionHours,
    imageRetentionDays,
  } = FEEDBACK_POLICY;
  await db.batch([
    db
      .prepare("DELETE FROM suggestions WHERE created_at < ?")
      .bind(now - retentionDays * DAY),
    db
      .prepare(
        "UPDATE suggestions SET email = NULL WHERE email IS NOT NULL AND created_at < ?",
      )
      .bind(now - emailRetentionDays * DAY),
    db
      .prepare("DELETE FROM submission_log WHERE created_at < ?")
      .bind(now - logRetentionHours * HOUR),
  ]);
  // Aparte: sin la migración 0003, lo anterior se purga igual. Incluye las de
  // sugerencias borradas desde el panel.
  await db
    .prepare(
      "DELETE FROM suggestion_images WHERE created_at < ? OR suggestion_id NOT IN (SELECT id FROM suggestions)",
    )
    .bind(now - imageRetentionDays * DAY)
    .run();
}

const runtimeDeps = (): Deps => ({
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  randomId: () => crypto.randomUUID(),
});

const feedbackWorker = {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env, runtimeDeps());
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    if (env.FEEDBACK_DB) await purge(env.FEEDBACK_DB, Date.now());
  },
};

export default feedbackWorker;
