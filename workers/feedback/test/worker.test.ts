import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  EMAIL_CONSENT_ERROR,
  feedbackBodyBytes,
  FEEDBACK_LIMITS,
  messageError,
  prepareFeedback,
} from "@/domain/feedback";

import worker, { handle, purge } from "../src/index";
import { DAY, FEEDBACK_POLICY, HOUR, MINUTE } from "../src/policy";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1Value,
  Deps,
  Env,
} from "../src/types";

const ORIGIN = "https://fuelshift.pages.dev";
const SCHEMA = ["0001_sugerencias", "0003_imagenes"]
  .map((name) =>
    readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8"),
  )
  .join("\n");
const WRANGLER = readFileSync(
  new URL("../wrangler.toml", import.meta.url),
  "utf8",
);

/** D1 sobre SQLite de Node: mismas sentencias y transacción en `batch`. */
function d1(db: DatabaseSync, failing = false): D1DatabaseLike {
  const statement = (
    query: string,
    values: D1Value[] = [],
  ): D1PreparedStatementLike & { exec: () => void } => ({
    bind: (...next) => statement(query, next),
    async first<T>() {
      if (failing) throw new Error("D1 caído");
      return (db.prepare(query).get(...values) ?? null) as T | null;
    },
    async run() {
      if (failing) throw new Error("D1 caído");
      const { changes } = db.prepare(query).run(...values);
      return { meta: { changes: Number(changes) } };
    },
    exec: () => {
      db.prepare(query).run(...values);
    },
  });
  return {
    prepare: (query) => statement(query),
    async batch(statements) {
      if (failing) throw new Error("D1 caído");
      db.exec("BEGIN");
      try {
        for (const item of statements) {
          (item as ReturnType<typeof statement>).exec();
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return [];
    },
  };
}

/** Cuenta las sentencias y lotes que llegan a D1. */
function counting(base: D1DatabaseLike) {
  const calls = { prepare: 0, batch: 0 };
  const database: D1DatabaseLike = {
    prepare: (query) => {
      calls.prepare += 1;
      return base.prepare(query);
    },
    batch: (statements) => {
      calls.batch += 1;
      return base.batch(statements);
    },
  };
  return { database, calls };
}

const body = {
  category: "data-error",
  message: "El precio del gasóleo está desactualizado.",
  email: "persona@ejemplo.es",
  emailConsent: true,
  context: { view: "/", filters: ["Combustible: Gasóleo A"], stationId: "77" },
  turnstileToken: "token-valido",
};

let db: DatabaseSync;
let env: Env;
let now: number;
let siteverify: ReturnType<typeof vi.fn>;
let deps: Deps;

function verdict(result: Record<string, unknown>, status = 200) {
  // Una respuesta nueva por llamada: el cuerpo solo puede leerse una vez.
  siteverify.mockImplementation(
    async () => new Response(JSON.stringify(result), { status }),
  );
}

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  now = Date.UTC(2026, 11, 10, 12);
  siteverify = vi.fn();
  verdict({
    success: true,
    action: "sugerencia",
    hostname: "fuelshift.pages.dev",
  });
  let id = 0;
  deps = {
    fetch: siteverify as unknown as typeof fetch,
    now: () => now,
    randomId: () => `s${(id += 1)}`,
  };
  env = {
    FEEDBACK_ENABLED: "true",
    ALLOWED_ORIGINS: ORIGIN,
    TURNSTILE_SECRET_KEY: "secreto",
    VISITOR_SALT: "sal",
    FEEDBACK_DB: d1(db),
  };
});

function post(
  payload: unknown = body,
  {
    origin = ORIGIN,
    ip = "203.0.113.7",
    contentType = "application/json",
  }: { origin?: string | null; ip?: string; contentType?: string } = {},
) {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "CF-Connecting-IP": ip,
  };
  if (origin) headers.Origin = origin;
  return new Request("https://sugerencias.example/sugerencias", {
    method: "POST",
    headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

const rows = () =>
  db.prepare("SELECT * FROM suggestions ORDER BY created_at").all();
const logRows = () => db.prepare("SELECT * FROM submission_log").all();

describe("envío de sugerencias", () => {
  it("guarda una sugerencia válida sin datos del visitante", async () => {
    const response = await handle(post(), env, deps);
    expect(response.status).toBe(201);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const [row] = rows();
    expect(row).toMatchObject({
      id: "s2",
      category: "data-error",
      message: body.message,
      email: "persona@ejemplo.es",
      status: "nueva",
    });
    expect(JSON.parse(String(row!.context))).toEqual(body.context);
    // Ni IP ni hash en la sugerencia; el registro del límite va aparte.
    expect(JSON.stringify(row)).not.toContain("203.0.113.7");
    const [log] = logRows();
    expect(String(log!.visitor)).toMatch(/^[0-9a-f]{32}$/);
    // La reserva tiene su propio identificador: no enlaza con la sugerencia.
    expect(log!.id).toBe("s1");
  });

  it("verifica el token en el servidor sin enviar la IP", async () => {
    await handle(post(), env, deps);
    expect(siteverify).toHaveBeenCalledTimes(1);
    const [url, init] = siteverify.mock.calls[0]!;
    expect(url).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    expect(JSON.parse(init.body)).toEqual({
      secret: "secreto",
      response: "token-valido",
    });
    // Con tiempo máximo: no se espera indefinidamente a siteverify.
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("responde a la comprobación previa solo para orígenes permitidos", async () => {
    const preflight = (origin: string) =>
      handle(
        new Request("https://sugerencias.example/sugerencias", {
          method: "OPTIONS",
          headers: { Origin: origin },
        }),
        env,
        deps,
      );
    const allowed = await preflight(ORIGIN);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Methods")).toBe(
      "POST, OPTIONS",
    );
    const denied = await preflight("https://otra.example");
    expect(denied.status).toBe(403);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it.each([
    ["sin interruptor", { FEEDBACK_ENABLED: "false" }],
    ["sin base de datos", { FEEDBACK_DB: undefined }],
    ["sin secreto de Turnstile", { TURNSTILE_SECRET_KEY: undefined }],
    ["sin sal", { VISITOR_SALT: undefined }],
  ])("desactivado %s: 503 y nada guardado", async (_, patch) => {
    const response = await handle(post(), { ...env, ...patch }, deps);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disabled" });
    expect(rows()).toHaveLength(0);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it("rechaza orígenes no permitidos", async () => {
    for (const origin of ["https://otra.example", null]) {
      const response = await handle(post(body, { origin }), env, deps);
      expect(response.status).toBe(403);
    }
    expect(rows()).toHaveLength(0);
  });

  it("un origen mal escrito en la configuración se ignora sin romper", async () => {
    const misconfigured = { ...env, ALLOWED_ORIGINS: `notaurl, ${ORIGIN}` };
    expect((await handle(post(), misconfigured, deps)).status).toBe(201);
    // El dominio del token se sigue exigiendo frente a los orígenes válidos.
    verdict({ success: true, action: "sugerencia", hostname: "notaurl" });
    expect((await handle(post(), misconfigured, deps)).status).toBe(403);
  });

  it("rechaza rutas y métodos desconocidos", async () => {
    const put = await handle(
      new Request("https://sugerencias.example/sugerencias", { method: "PUT" }),
      env,
      deps,
    );
    expect(put.status).toBe(404);
    const other = await handle(
      new Request("https://sugerencias.example/otra", { method: "POST" }),
      env,
      deps,
    );
    expect(other.status).toBe(404);
  });

  it.each([
    ["sin JSON", "texto", {}],
    ["JSON roto", "{", {}],
    ["tipo de contenido incorrecto", body, { contentType: "text/plain" }],
    ["cuerpo demasiado grande", { ...body, message: "x".repeat(9000) }, {}],
  ])("400 con %s", async (_, payload, options) => {
    const response = await handle(post(payload, options), env, deps);
    expect(response.status).toBe(400);
    expect(rows()).toHaveLength(0);
  });

  it("rechaza un Content-Length declarado demasiado grande", async () => {
    const request = new Request("https://sugerencias.example/sugerencias", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "Content-Length": "999999",
      },
      body: JSON.stringify(body),
    });
    expect((await handle(request, env, deps)).status).toBe(400);
  });

  it("devuelve los errores por campo del contrato", async () => {
    const response = await handle(
      post({ ...body, message: "corto", email: "no-es-correo" }),
      env,
      deps,
    );
    expect(response.status).toBe(400);
    const result = (await response.json()) as { fields: object };
    expect(Object.keys(result.fields).sort()).toEqual(["email", "message"]);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it("no guarda un correo sin su consentimiento específico", async () => {
    const withoutConsent: Record<string, unknown> = { ...body };
    delete withoutConsent.emailConsent;
    for (const payload of [withoutConsent, { ...body, emailConsent: false }]) {
      const response = await handle(post(payload), env, deps);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        fields: { email: EMAIL_CONSENT_ERROR },
      });
    }
    expect(siteverify).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it("sin token es un fallo de verificación", async () => {
    const response = await handle(
      post({ ...body, turnstileToken: "" }),
      env,
      deps,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "verification-failed" });
  });

  it("la trampa para robots finge éxito sin guardar ni verificar", async () => {
    const response = await handle(
      post({ ...body, website: "https://spam.example" }),
      env,
      deps,
    );
    expect(response.status).toBe(201);
    expect(rows()).toHaveLength(0);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it.each([
    ["rechazado", { success: false }],
    [
      "de otra acción",
      { success: true, action: "login", hostname: "fuelshift.pages.dev" },
    ],
    [
      "de otro dominio",
      { success: true, action: "sugerencia", hostname: "otra.example" },
    ],
    ["sin dominio", { success: true, action: "sugerencia" }],
  ])("token %s: 403 y nada guardado", async (_, result) => {
    verdict(result);
    const response = await handle(post(), env, deps);
    expect(response.status).toBe(403);
    expect(rows()).toHaveLength(0);
    expect(logRows()).toHaveLength(0);
  });

  it("si Turnstile no responde, 502 sin guardar", async () => {
    siteverify.mockRejectedValueOnce(new TypeError("red"));
    expect((await handle(post(), env, deps)).status).toBe(502);
    verdict({}, 500);
    expect((await handle(post(), env, deps)).status).toBe(502);
    siteverify.mockResolvedValueOnce(new Response("no json"));
    expect((await handle(post(), env, deps)).status).toBe(403);
    expect(rows()).toHaveLength(0);
    // Ninguno de esos intentos consume el límite.
    expect(logRows()).toHaveLength(0);
  });

  it("un fallo de D1 no guarda nada y responde 502", async () => {
    const broken = { ...env, FEEDBACK_DB: d1(db, true) };
    expect((await handle(post(), broken, deps)).status).toBe(502);
    expect(rows()).toHaveLength(0);
  });

  it("un fallo al guardar revierte también el registro del límite", async () => {
    db.exec("DROP TABLE suggestions");
    db.exec(
      "CREATE TABLE suggestions (id TEXT PRIMARY KEY, created_at INTEGER, category TEXT CHECK (category = 'nunca'), message TEXT, email TEXT, context TEXT)",
    );
    expect((await handle(post(), env, deps)).status).toBe(502);
    expect(logRows()).toHaveLength(0);
  });

  it("guarda sin correo ni contexto", async () => {
    await handle(post({ ...body, email: null, context: null }), env, deps);
    expect(rows()[0]).toMatchObject({ email: null, context: null });
  });
});

describe("límite de envíos", () => {
  it("permite 3 envíos cada 10 minutos por visitante", async () => {
    for (let i = 0; i < FEEDBACK_POLICY.visitor.perTenMinutes; i += 1) {
      expect((await handle(post(), env, deps)).status).toBe(201);
    }
    const limited = await handle(post(), env, deps);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("600");
    // Otro visitante no se ve afectado.
    expect(
      (await handle(post(body, { ip: "198.51.100.9" }), env, deps)).status,
    ).toBe(201);
    // Pasados 10 minutos, vuelve a poder enviar.
    now += 10 * MINUTE + 1;
    expect((await handle(post(), env, deps)).status).toBe(201);
  });

  it("limita a 10 envíos diarios por visitante", async () => {
    for (let i = 0; i < FEEDBACK_POLICY.visitor.perDay; i += 1) {
      expect((await handle(post(), env, deps)).status).toBe(201);
      now += 11 * MINUTE;
    }
    expect((await handle(post(), env, deps)).status).toBe(429);
  });

  it("limita el total diario del servicio", async () => {
    const insert = db.prepare(
      "INSERT INTO submission_log (id, visitor, created_at) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < FEEDBACK_POLICY.globalPerDay; i += 1) {
      insert.run(`r${i}`, `v${i}`, now - HOUR);
    }
    expect((await handle(post(), env, deps)).status).toBe(429);
    // Turnstile va antes que D1: el token se gasta aunque no haya hueco.
    expect(siteverify).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(0);
  });

  it("los envíos simultáneos de un visitante no superan el límite", async () => {
    // Turnstile tarda: las seis peticiones están en vuelo a la vez y todas
    // pasan la verificación. Con un recuento previo separado del guardado,
    // las seis pasarían el límite.
    let releaseVerdicts!: () => void;
    const gate = new Promise<void>((resolve) => (releaseVerdicts = resolve));
    siteverify.mockImplementation(async () => {
      await gate;
      return new Response(
        JSON.stringify({
          success: true,
          action: "sugerencia",
          hostname: "fuelshift.pages.dev",
        }),
      );
    });
    const pending = Array.from({ length: 6 }, () => handle(post(), env, deps));
    await vi.waitFor(() => expect(siteverify).toHaveBeenCalledTimes(6));
    releaseVerdicts();
    const statuses = (await Promise.all(pending)).map((r) => r.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(
      FEEDBACK_POLICY.visitor.perTenMinutes,
    );
    expect(statuses.filter((status) => status === 429)).toHaveLength(
      6 - FEEDBACK_POLICY.visitor.perTenMinutes,
    );
    expect(rows()).toHaveLength(FEEDBACK_POLICY.visitor.perTenMinutes);
  });

  it("el límite global se respeta con envíos simultáneos de varias redes", async () => {
    const insert = db.prepare(
      "INSERT INTO submission_log (id, visitor, created_at) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < FEEDBACK_POLICY.globalPerDay - 1; i += 1) {
      insert.run(`r${i}`, `v${i}`, now - HOUR);
    }
    const statuses = (
      await Promise.all(
        ["198.51.100.1", "198.51.100.2", "198.51.100.3"].map((ip) =>
          handle(post(body, { ip }), env, deps),
        ),
      )
    ).map((response) => response.status);
    expect(statuses.sort()).toEqual([201, 429, 429]);
  });

  it("un rechazo de Turnstile no consume el límite y deja enviar después", async () => {
    verdict({ success: false });
    for (let i = 0; i < FEEDBACK_POLICY.visitor.perTenMinutes; i += 1) {
      expect((await handle(post(), env, deps)).status).toBe(403);
    }
    verdict({
      success: true,
      action: "sugerencia",
      hostname: "fuelshift.pages.dev",
    });
    expect((await handle(post(), env, deps)).status).toBe(201);
  });

  it("si no se puede liberar la reserva, responde igual y caduca con la purga", async () => {
    // El guardado falla y la liberación también.
    db.exec("DROP TABLE suggestions");
    const base = d1(db);
    const flaky: D1DatabaseLike = {
      ...base,
      prepare: (query) =>
        query.startsWith("DELETE FROM submission_log WHERE id")
          ? {
              bind: () => flaky.prepare(query),
              first: async () => null,
              run: async () => {
                throw new Error("D1 caído");
              },
            }
          : base.prepare(query),
    };
    const response = await handle(post(), { ...env, FEEDBACK_DB: flaky }, deps);
    expect(response.status).toBe(502);
    expect(logRows()).toHaveLength(1);
    now += 25 * HOUR;
    db.exec(SCHEMA);
    await purge(env.FEEDBACK_DB!, now);
    expect(logRows()).toHaveLength(0);
  });

  it("los rechazos no consumen el límite", async () => {
    verdict({ success: false });
    for (let i = 0; i < 5; i += 1) await handle(post(), env, deps);
    expect(logRows()).toHaveLength(0);
  });
});

describe("capacidad conservada (ADR 0015)", () => {
  function fill(count: number = FEEDBACK_POLICY.maxStoredSuggestions) {
    db.prepare(
      `WITH RECURSIVE seq(n) AS (
         SELECT 0 UNION ALL SELECT n + 1 FROM seq WHERE n + 1 < ?
       )
       INSERT INTO suggestions (id, created_at, category, message, status)
       SELECT 'conservada-' || n, ?, 'idea', 'Conservar sin cambios',
              CASE WHEN n % 2 = 0 THEN 'nueva' ELSE 'revisada' END FROM seq`,
    ).run(count, now - 1);
  }

  it("acepta el último hueco exacto y rechaza el siguiente liberando su reserva", async () => {
    expect(FEEDBACK_POLICY.maxStoredSuggestions).toBe(5_000);
    fill(FEEDBACK_POLICY.maxStoredSuggestions - 1);
    expect((await handle(post(), env, deps)).status).toBe(201);
    const response = await handle(post(body, { ip: "203.0.113.8" }), env, deps);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "disabled" });
    expect(rows()).toHaveLength(5_000);
    expect(logRows()).toHaveLength(1);
  });

  it("lleno no borra ni modifica datos existentes, cualquiera que sea su estado", async () => {
    fill();
    const before = rows();
    const response = await handle(post(), env, deps);
    expect(response.status).toBe(503);
    expect(rows()).toEqual(before);
    expect(logRows()).toHaveLength(0);
  });

  it("el INSERT protege el último hueco frente a envíos simultáneos de varias redes", async () => {
    fill(FEEDBACK_POLICY.maxStoredSuggestions - 1);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        handle(post(body, { ip: `203.0.113.${index + 10}` }), env, deps),
      ),
    );
    expect(results.filter((result) => result.status === 201)).toHaveLength(1);
    expect(results.filter((result) => result.status === 503)).toHaveLength(5);
    expect(rows()).toHaveLength(5_000);
    expect(logRows()).toHaveLength(1);
    expect(
      rows().filter((row) => row.message === "Conservar sin cambios"),
    ).toHaveLength(4_999);
  });

  it("la purga ordinaria libera espacio, sin desalojar mensajes antes de su plazo", async () => {
    fill();
    db.prepare(
      "UPDATE suggestions SET created_at = ? WHERE id = 'conservada-0'",
    ).run(now - (FEEDBACK_POLICY.retentionDays + 1) * DAY);
    expect((await handle(post(), env, deps)).status).toBe(503);
    expect(rows()).toHaveLength(5_000);
    await purge(env.FEEDBACK_DB!, now);
    expect(rows()).toHaveLength(4_999);
    expect((await handle(post(), env, deps)).status).toBe(201);
    expect(rows()).toHaveLength(5_000);
    expect(logRows()).toHaveLength(1);
  });

  it("si una base anterior supera el techo, conserva los datos y rechaza nuevas altas", async () => {
    fill(FEEDBACK_POLICY.maxStoredSuggestions + 1);
    expect((await handle(post(), env, deps)).status).toBe(503);
    expect(rows()).toHaveLength(5_001);
    expect(logRows()).toHaveLength(0);
  });
});

describe("protección de las cuotas de D1", () => {
  it.each([
    [
      "origen no permitido",
      () => post(body, { origin: "https://otro.example" }),
    ],
    ["JSON no válido", () => post("{")],
    ["cuerpo demasiado grande", () => post("x".repeat(20_000))],
    ["campo trampa", () => post({ ...body, website: "spam" })],
    ["contrato no válido", () => post({ ...body, message: "corto" })],
    ["sin token", () => post({ ...body, turnstileToken: "" })],
  ])("%s: no lee ni escribe en D1", async (_, request) => {
    const { database, calls } = counting(d1(db));
    await handle(request(), { ...env, FEEDBACK_DB: database }, deps);
    expect(calls).toEqual({ prepare: 0, batch: 0 });
    expect(siteverify).not.toHaveBeenCalled();
  });

  it.each([
    ["rechazado", () => verdict({ success: false })],
    ["de otra acción", () => verdict({ success: true, action: "otra" })],
    ["sin respuesta", () => siteverify.mockRejectedValue(new TypeError("red"))],
  ])("token %s: no lee ni escribe en D1", async (_, setup) => {
    setup();
    const { database, calls } = counting(d1(db));
    for (let i = 0; i < 20; i += 1) {
      await handle(post(), { ...env, FEEDBACK_DB: database }, deps);
    }
    expect(calls).toEqual({ prepare: 0, batch: 0 });
  });

  it("un envío aceptado usa dos sentencias: reserva y guardado", async () => {
    const { database, calls } = counting(d1(db));
    const response = await handle(
      post(),
      { ...env, FEEDBACK_DB: database },
      deps,
    );
    expect(response.status).toBe(201);
    expect(calls).toEqual({ prepare: 2, batch: 0 });
  });
});

describe("límites compartidos con el formulario", () => {
  const send = (input: Parameters<typeof prepareFeedback>[0]) =>
    handle(post({ ...prepareFeedback(input), website: "" }), env, deps);
  const base = {
    category: "idea" as const,
    email: "",
    emailConsent: true,
    context: null,
    turnstileToken: "token-valido",
  };

  it("el peor envío que admite el formulario cabe en el cuerpo y se guarda", async () => {
    const local = "€".repeat(FEEDBACK_LIMITS.emailMax - 6);
    const submission = prepareFeedback({
      ...base,
      // 4 bytes por punto de código, el máximo en UTF-8.
      message: "😀".repeat(FEEDBACK_LIMITS.messageMax),
      email: `${local}@€.€€€`,
      context: {
        view: `/${"a".repeat(FEEDBACK_LIMITS.viewMax - 2)}/`,
        filters: Array.from({ length: FEEDBACK_LIMITS.filtersMax }, () =>
          "€".repeat(FEEDBACK_LIMITS.filterMax),
        ),
        stationId: "a".repeat(FEEDBACK_LIMITS.stationIdMax),
      },
      // Comillas: cada una ocupa 2 bytes escapada.
      turnstileToken: '"'.repeat(FEEDBACK_LIMITS.turnstileTokenMax),
    });
    expect(submission.email).toHaveLength(FEEDBACK_LIMITS.emailMax);
    const size = feedbackBodyBytes({ ...submission, website: "" });
    expect(size).toBeGreaterThan(14_000);
    expect(size).toBeLessThanOrEqual(FEEDBACK_LIMITS.maxBodyBytes);
    const response = await handle(
      post({ ...submission, website: "" }),
      env,
      deps,
    );
    expect(response.status).toBe(201);
  });

  it("2000 emojis valen; 2001 no, con el mismo mensaje en la web y el Worker", async () => {
    expect((await send({ ...base, message: "😀".repeat(2000) })).status).toBe(
      201,
    );
    expect(rows()[0]!.message).toBe("😀".repeat(2000));
    const tooLong = "😀".repeat(2001);
    const response = await send({ ...base, message: tooLong });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      fields: { message: messageError(tooLong) },
    });
  });

  it("guarda el texto normalizado: NFC, sin sustitutos sueltos ni controles", async () => {
    // «é» descompuesta (e + acento) cuenta y se guarda como un carácter.
    const message = "Cafe\u0301 cerrado\r\nsin\u0007 precio \ud800";
    expect((await send({ ...base, message })).status).toBe(201);
    expect(rows()[0]!.message).toBe("Café cerrado\nsin precio \ufffd");
  });

  it("muchos filtros simultáneos se recortan en la web y el Worker los acepta", async () => {
    const filters = Array.from(
      { length: 12 },
      (_, index) => `Filtro ${index}: ${"conector rápido 🔌 ".repeat(8)}`,
    );
    const context = { view: "/", filters, stationId: "ocm:123" };
    const prepared = prepareFeedback({
      ...base,
      message: "Faltan cargadores",
      context,
    });
    expect(prepared.context!.filters).toHaveLength(FEEDBACK_LIMITS.filtersMax);
    expect(prepared.context!.filters.at(-1)).toBe("+5 filtros más");
    for (const filter of prepared.context!.filters) {
      expect(filter.length).toBeLessThanOrEqual(FEEDBACK_LIMITS.filterMax);
    }
    expect(
      (await send({ ...base, message: "Faltan cargadores", context })).status,
    ).toBe(201);
    expect(JSON.parse(String(rows()[0]!.context))).toEqual(prepared.context);
  });
});

describe("conservación", () => {
  it("la purga horaria de wrangler.toml coincide con la política", () => {
    expect(FEEDBACK_POLICY.purgeEveryHours).toBe(1);
    expect(WRANGLER).toMatch(/^crons = \["17 \* \* \* \*"\]$/m);
  });

  it("con la purga horaria nada pasa más de una hora de su plazo", async () => {
    const start = now;
    await handle(post(), env, deps);
    const hourlyUntil = async (end: number) => {
      // Purgas a las :17 de cada hora, como el Cron Trigger.
      for (
        let t = start;
        t <= end;
        t += FEEDBACK_POLICY.purgeEveryHours * HOUR
      ) {
        await purge(env.FEEDBACK_DB!, t);
      }
    };
    const grace = FEEDBACK_POLICY.purgeEveryHours * HOUR;
    await hourlyUntil(start + FEEDBACK_POLICY.logRetentionHours * HOUR - 1);
    expect(logRows()).toHaveLength(1);
    await hourlyUntil(start + FEEDBACK_POLICY.logRetentionHours * HOUR + grace);
    expect(logRows()).toHaveLength(0);
    await hourlyUntil(start + FEEDBACK_POLICY.emailRetentionDays * DAY + grace);
    expect(rows()[0]).toMatchObject({ email: null });
    await hourlyUntil(start + FEEDBACK_POLICY.retentionDays * DAY + grace);
    expect(rows()).toHaveLength(0);
  });

  it("borra sugerencias, correos y registros según la política", async () => {
    const start = now;
    await handle(post(), env, deps);
    now = start + (FEEDBACK_POLICY.emailRetentionDays + 1) * DAY;
    await purge(env.FEEDBACK_DB!, now);
    expect(rows()[0]).toMatchObject({ email: null, message: body.message });
    expect(logRows()).toHaveLength(0);

    now = start + (FEEDBACK_POLICY.retentionDays + 1) * DAY;
    await purge(env.FEEDBACK_DB!, now);
    expect(rows()).toHaveLength(0);
  });

  it("conserva lo reciente", async () => {
    await handle(post(), env, deps);
    await purge(env.FEEDBACK_DB!, now + 12 * HOUR);
    expect(rows()[0]).toMatchObject({ email: "persona@ejemplo.es" });
    expect(logRows()).toHaveLength(1);
  });

  it("la tarea programada purga solo si hay base de datos", async () => {
    await expect(
      worker.scheduled({}, { ...env, FEEDBACK_DB: undefined }),
    ).resolves.toBeUndefined();
    await handle(post(), env, deps);
    db.prepare("UPDATE suggestions SET created_at = 0").run();
    await worker.scheduled({}, env);
    expect(rows()).toHaveLength(0);
  });

  it("mantiene la purga cuando se desactiva la recepción", async () => {
    await handle(post(), env, deps);
    db.prepare("UPDATE suggestions SET created_at = 0").run();
    await worker.scheduled({}, { ...env, FEEDBACK_ENABLED: "false" });
    expect(rows()).toHaveLength(0);
  });

  it("propaga el fallo de purga para que Cron Events lo registre", async () => {
    await expect(
      worker.scheduled({}, { ...env, FEEDBACK_DB: d1(db, true) }),
    ).rejects.toThrow("D1 caído");
  });

  it("la entrada fetch usa el reloj y el fetch del entorno", async () => {
    const response = await worker.fetch(post(), {
      ...env,
      FEEDBACK_ENABLED: "false",
    });
    expect(response.status).toBe(503);
  });
});

describe("imágenes", () => {
  /** Base64 de un JPEG ficticio: solo importan la cabecera y el tamaño. */
  const jpeg = (bytes = 300) => {
    const data = Buffer.alloc(bytes, 7);
    data.set([0xff, 0xd8, 0xff]);
    return data.toString("base64");
  };
  const imageRows = () =>
    db
      .prepare(
        "SELECT suggestion_id, position, created_at FROM suggestion_images ORDER BY suggestion_id, position",
      )
      .all();

  it("anuncia cuántas admite solo al origen permitido y sin tocar D1", async () => {
    const { database, calls } = counting(d1(db));
    env.FEEDBACK_DB = database;
    const get = (origin: string) =>
      handle(
        new Request("https://sugerencias.example/sugerencias", {
          headers: { Origin: origin },
        }),
        env,
        deps,
      );
    const allowed = await get(ORIGIN);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ images: FEEDBACK_LIMITS.imagesMax });
    expect((await get("https://otra.example")).status).toBe(403);
    env.FEEDBACK_ENABLED = "false";
    expect((await get(ORIGIN)).status).toBe(503);
    expect(calls).toEqual({ prepare: 0, batch: 0 });
  });

  it("guarda dos imágenes del tamaño máximo ligadas a su sugerencia", async () => {
    const image = jpeg(FEEDBACK_LIMITS.imageMaxBytes);
    const response = await handle(
      post({ ...body, images: [image, image] }),
      env,
      deps,
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true, images: 2 });
    const id = rows()[0]!.id;
    expect(imageRows()).toEqual([
      { suggestion_id: id, position: 0, created_at: now },
      { suggestion_id: id, position: 1, created_at: now },
    ]);
  });

  it("rechaza lo que no es un JPEG, pesa de más o supera el número", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]).toString("base64");
    for (const images of [
      [png],
      ["<svg onload=alert(1)>"],
      [jpeg(FEEDBACK_LIMITS.imageMaxBytes + 3)],
      [jpeg(), jpeg(), jpeg()],
      "texto",
      [7],
    ]) {
      const response = await handle(post({ ...body, images }), env, deps);
      expect(response.status).toBe(400);
    }
    expect(rows()).toHaveLength(0);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it("sin sitio o sin la tabla, el mensaje se guarda y se dice que faltan", async () => {
    const insert = db.prepare(
      "INSERT INTO suggestion_images VALUES (?, 0, ?, 'x')",
    );
    for (let k = 0; k < FEEDBACK_POLICY.maxStoredImages - 1; k += 1)
      insert.run(`otra-${k}`, now);
    const full = await handle(
      post({ ...body, images: [jpeg(), jpeg()] }),
      env,
      deps,
    );
    expect(await full.json()).toEqual({ ok: true, images: 1 });
    db.exec("DROP TABLE suggestion_images");
    const missing = await handle(
      post({ ...body, images: [jpeg()] }),
      env,
      deps,
    );
    expect(missing.status).toBe(201);
    expect(await missing.json()).toEqual({ ok: true, images: 0 });
    expect(rows()).toHaveLength(2);
  });

  it("purga las imágenes a los 90 días y las de sugerencias borradas", async () => {
    await handle(post({ ...body, images: [jpeg()] }), env, deps);
    now += MINUTE;
    await handle(post({ ...body, images: [jpeg()] }), env, deps);
    const [first] = rows();
    db.prepare("DELETE FROM suggestions WHERE id = ?").run(String(first!.id));
    await purge(d1(db), now);
    expect(imageRows()).toHaveLength(1);
    await purge(d1(db), now + FEEDBACK_POLICY.imageRetentionDays * DAY + 1);
    expect(imageRows()).toHaveLength(0);
    expect(rows()).toHaveLength(1);
  });
});
