import type { Analytics, Period, System } from "../contract";
import { accessGuard } from "./access";
import type { ActionsPause } from "./actions";
import { analytics, periodDays } from "./analytics";
import { HttpError, readJson } from "./http";
import {
  detail,
  image,
  inbox,
  remove,
  reveal,
  search,
  update,
} from "./suggestions";
import { system } from "./system";
import type { Env, Fetcher } from "./types";

const security = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000",
};
function protect(res: Response) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(security)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}
function bodyAllowed(req: Request, env: Env) {
  if (
    req.headers.get("Origin") !== env.ADMIN_ORIGIN ||
    req.headers.get("X-FuelShift-Admin") !== "1" ||
    (req.headers.has("Sec-Fetch-Site") &&
      req.headers.get("Sec-Fetch-Site") !== "same-origin")
  )
    throw new HttpError(403, "Origen no permitido.");
  if (
    req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new HttpError(415, "Se requiere JSON.");
}
function method(): never {
  throw new HttpError(405, "Método no permitido.");
}
function absent(): never {
  throw new HttpError(404, "Recurso no disponible.");
}
interface Cached<T> {
  value: T;
  until: number;
}
interface Aggregates {
  analytics: Partial<Record<Period, Cached<Analytics>>>;
  system?: Cached<System>;
  actions: ActionsPause;
}
export function createAdmin(
  network: Fetcher = fetch,
  clock: () => number = Date.now,
) {
  const authorize = accessGuard(network);
  // Solo valores resueltos, sin tokens, contactos ni bandejas. Una configuración nueva tiene otra caché.
  const scopes = new WeakMap<Env, Aggregates>();
  async function route(req: Request, env: Env) {
    const expires = await authorize(req, env);
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/api" || path.startsWith("/api/")) {
      if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) method();
      if (req.method !== "GET") bodyAllowed(req, env);
      if (req.headers.get("Sec-Fetch-Site") === "cross-site")
        throw new HttpError(403, "Origen no permitido.");
      const now = clock();
      if (path === "/api/analytics" || path === "/api/system") {
        if (req.method !== "GET") method();
        let cache = scopes.get(env);
        if (!cache) {
          cache = { analytics: {}, actions: { until: 0, reason: "" } };
          scopes.set(env, cache);
        }
        if (path === "/api/system") {
          if (url.search) throw new HttpError(400, "Parámetros no válidos.");
          if (!cache.system || cache.system.until <= now)
            cache.system = {
              value: await system(
                now,
                network,
                env.GITHUB_ACTIONS_READ_TOKEN,
                cache.actions,
              ),
              until: now + 600000,
            };
          return Response.json(cache.system.value);
        }
        const period = url.searchParams.get("period") ?? "7d";
        if (
          !Object.hasOwn(periodDays, period) ||
          [...url.searchParams.keys()].some((k) => k !== "period") ||
          url.searchParams.getAll("period").length > 1
        )
          throw new HttpError(400, "Periodo no válido.");
        const key = period as Period;
        let entry = cache.analytics[key];
        if (!entry || entry.until <= now) {
          entry = {
            value: await analytics(env, key, now, network),
            until: now + 300000,
          };
          cache.analytics[key] = entry;
        }
        return Response.json(entry.value);
      }
      if (url.search) throw new HttpError(400, "Parámetros no válidos.");
      const db = env.FEEDBACK_DB;
      if (!db)
        throw new HttpError(503, "La base de sugerencias no está configurada.");
      if (path === "/api/inbox") {
        if (req.method !== "GET") method();
        return Response.json(await inbox(db, now));
      }
      if (path === "/api/suggestions/search") {
        if (req.method !== "POST") method();
        return Response.json(await search(db, await readJson(req, 2048), now));
      }
      const picture =
        /^\/api\/suggestions\/([A-Za-z0-9_-]{1,80})\/images\/([01])$/.exec(
          path,
        );
      if (picture) {
        if (req.method !== "GET") method();
        return image(db, picture[1], Number(picture[2]), now);
      }
      const match =
        /^\/api\/suggestions\/([A-Za-z0-9_-]{1,80})(?:\/(email|context))?$/.exec(
          path,
        );
      if (!match) absent();
      const [, id, privateField] = match;
      if (privateField) {
        if (req.method !== "GET") method();
        return Response.json(
          await reveal(
            db,
            id,
            privateField === "email" ? "email" : "context",
            now,
          ),
        );
      }
      if (req.method === "GET") return Response.json(await detail(db, id, now));
      if (req.method === "PATCH")
        return Response.json(
          await update(db, id, await readJson(req, 32 * 1024), now),
        );
      if (req.method === "DELETE") {
        await remove(db, id, await readJson(req, 256), now);
        return new Response(null, { status: 204 });
      }
      method();
    }
    if (req.method !== "GET" && req.method !== "HEAD") method();
    if (path === "/acceso") {
      if (url.search) throw new HttpError(400, "Parámetros no válidos.");
      if (req.method === "HEAD") {
        if (req.headers.get("Sec-Fetch-Site") === "cross-site")
          throw new HttpError(403, "Origen no permitido.");
        const remaining = Math.floor(expires - Date.now() / 1000);
        if (remaining <= 0) throw new HttpError(403, "Acceso denegado.");
        return new Response(null, {
          status: 204,
          headers: { "X-FuelShift-Session-Ttl": String(remaining) },
        });
      }
    }
    if (
      path !== "/" &&
      path !== "/acceso" &&
      path !== "/index.html" &&
      !/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path)
    )
      absent();
    if (!env.ASSETS)
      throw new HttpError(503, "La interfaz no está disponible.");
    // El binding de archivos solo necesita el método y la ruta, nunca la aserción o la cookie.
    return env.ASSETS.fetch(
      new Request(
        url.origin +
          (path === "/" || path === "/acceso" ? "/index.html" : path),
        {
          method: req.method,
        },
      ),
    );
  }
  return {
    async fetch(req: Request, env: Env) {
      try {
        return protect(await route(req, env));
      } catch (error) {
        const known = error instanceof HttpError;
        return protect(
          Response.json(
            {
              error: known
                ? error.message
                : "No se pudo completar la operación. Verifica la disponibilidad de la fuente y el esquema.",
            },
            { status: known ? error.status : 503 },
          ),
        );
      }
    },
  };
}
export default createAdmin();
