import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  DEFAULTS,
  checkDataAge,
  checkHistoryLag,
  checkIngestionRuns,
  checkFeedbackAccess,
  checkAnalyticsAccess,
  checkFeedbackAudit,
  extractStaticAssets,
  renderReport,
  runChecks,
} from "./monitor-production.mjs";

const NOW = new Date("2026-11-15T12:00:00Z");
const SITE = "https://fuelshift.example";

// Sitio publicado de mentira: cada prueba estropea solo la pieza que le interesa.
function fakeSite(overrides = {}) {
  const province = Buffer.from(JSON.stringify({ stations: [] }));
  const manifest = {
    schema_version: "1.0.0",
    retrieved_at: "2026-11-15T08:00:00Z",
    station_count: 10,
    province_count: 1,
    provinces: [
      {
        id: "28",
        name: "MADRID",
        file: "provinces/28.json",
        bytes: province.byteLength,
        sha256: createHash("sha256").update(province).digest("hex"),
        station_count: 10,
      },
    ],
  };
  const html =
    '<title>FuelShift</title><script src="/_next/static/chunks/app.js"></script>' +
    '<link rel="stylesheet" href="/_next/static/css/app.css">';
  const routes = {
    "/": html,
    "/rutas/": "<title>FuelShift</title>",
    "/comparador/": "<title>FuelShift</title>",
    "/estadisticas/": "<title>FuelShift</title>",
    "/_next/static/chunks/app.js": "js",
    "/_next/static/css/app.css": "css",
    "/data/miteco/manifest.json": JSON.stringify(manifest),
    "/data/miteco/provinces/28.json": province,
    "/data/estadisticas.json": JSON.stringify({
      retrieved_at: manifest.retrieved_at,
    }),
    "/data/historico/nacional.json": JSON.stringify({
      entries: [{ date: "2026-11-14" }, { date: "2026-11-15" }],
    }),
    ...overrides,
  };

  return async (url) => {
    const body = routes[new URL(url).pathname];
    if (body === undefined) return new Response("no", { status: 404 });
    if (body instanceof Response) return body;
    return new Response(body, { status: 200 });
  };
}

const failures = (results) =>
  results.filter((result) => !result.ok).map((result) => result.name);

describe("runChecks", () => {
  it("da todo por bueno en un sitio sano", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite(),
    });
    expect(failures(results)).toEqual([]);
  });

  it("detecta la ausencia de Rutas aunque el resto del sitio responda", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite({
        "/rutas/": new Response("no", { status: 404 }),
      }),
    });
    expect(failures(results)).toEqual(["Página /rutas/"]);
  });

  it("detecta una página caída y un recurso JS perdido", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite({
        "/comparador/": new Response("caída", { status: 503 }),
        "/_next/static/chunks/app.js": undefined,
      }),
    });
    expect(failures(results)).toEqual([
      "Página /comparador/",
      "Recursos estáticos",
    ]);
  });

  it("detecta un archivo provincial que no coincide con el manifiesto", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite({ "/data/miteco/provinces/28.json": "{}" }),
    });
    expect(failures(results)).toEqual(["Archivos provinciales"]);
  });

  it("detecta un manifiesto inválido sin seguir con lo que depende de él", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite({ "/data/miteco/manifest.json": "<html>" }),
    });
    expect(failures(results)).toEqual(["Manifiesto MITECO"]);
    expect(results.map((result) => result.name)).not.toContain("Estadísticas");
  });

  it("detecta estadísticas de otra descarga (publicación incompleta)", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite({
        "/data/estadisticas.json": JSON.stringify({
          retrieved_at: "2026-11-14T08:00:00Z",
        }),
      }),
    });
    expect(failures(results)).toEqual(["Estadísticas"]);
  });

  it("añade un fallo cuando se pide un simulacro", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite(),
      simulate: true,
    });
    expect(failures(results)).toEqual(["Simulacro"]);
  });

  it("convierte un error de red en un fallo, no en una excepción", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: async () => {
        throw new Error("sin conexión");
      },
    });
    expect(
      results.every(
        (result) =>
          !result.ok ||
          result.name.startsWith("Ejecuciones") ||
          result.name === "Acceso a sugerencias" ||
          result.name === "Acceso a analítica",
      ),
    ).toBe(true);
  });
});

describe("checkFeedbackAccess", () => {
  const endpoint = "https://feedback.example/sugerencias";
  const cors = {
    "Access-Control-Allow-Origin": SITE,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };

  it("no consulta el Worker desactivado aunque haya URL", async () => {
    const result = await checkFeedbackAccess({
      siteUrl: SITE,
      endpoint,
      fetchImpl: () => {
        throw new Error("no debe consultar");
      },
    });
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("desactivada");
  });

  it.each([
    null,
    "http://feedback.example/sugerencias",
    `${endpoint}?token=x`,
    "https://feedback.example/",
    "https://user:password@feedback.example/sugerencias",
  ])(
    "rechaza una URL de vigilancia inválida %s sin consultarla",
    async (url) => {
      const result = await checkFeedbackAccess({
        siteUrl: SITE,
        endpoint: url,
        enabled: true,
        fetchImpl: () => {
          throw new Error("no debe consultar");
        },
      });
      expect(result.ok).toBe(false);
    },
  );

  it("comprueba preflight con el origen real sin cuerpo ni credenciales", async () => {
    let request;
    const result = await checkFeedbackAccess({
      siteUrl: SITE,
      endpoint,
      enabled: true,
      fetchImpl: async (url, options) => {
        request = { url: url.href, ...options };
        return new Response(null, { status: 204, headers: cors });
      },
    });
    expect(result.ok).toBe(true);
    expect(request.url).toBe(endpoint);
    expect(request.method).toBe("OPTIONS");
    expect(request.redirect).toBe("error");
    expect(request.headers.Origin).toBe(SITE);
    expect(request.body).toBeUndefined();
    expect(request.headers.Authorization).toBeUndefined();
    expect(result.detail).toContain("no comprueba D1");
  });

  it.each([503, 404, 403])("alerta con preflight HTTP %s", async (status) => {
    const result = await checkFeedbackAccess({
      siteUrl: SITE,
      endpoint,
      enabled: true,
      fetchImpl: async () => new Response(null, { status }),
    });
    expect(result.ok).toBe(false);
  });

  it.each([
    { ...cors, "Access-Control-Allow-Origin": "*" },
    { ...cors, "Access-Control-Allow-Methods": "GET" },
    { ...cors, "Access-Control-Allow-Headers": "Authorization" },
  ])("alerta con CORS que no admite el formulario", async (headers) => {
    const result = await checkFeedbackAccess({
      siteUrl: SITE,
      endpoint,
      enabled: true,
      fetchImpl: async () => new Response(null, { status: 204, headers }),
    });
    expect(result.ok).toBe(false);
  });

  it("integra una caída de red como alerta sin abortar la vigilancia", async () => {
    const fake = fakeSite();
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      feedbackEnabled: true,
      feedbackUrl: endpoint,
      fetchImpl: async (url, options) => {
        if (new URL(url).origin === "https://feedback.example")
          throw new Error("sin conexión");
        return fake(url, options);
      },
    });
    expect(failures(results)).toEqual(["Acceso a sugerencias"]);
  });
});

describe("servicios privados y analítica", () => {
  const checks = [
    {
      name: "Purga de sugerencias",
      ok: true,
      detail: "Sin filas fuera de plazo.",
    },
    { name: "Capacidad D1", ok: true, detail: "Tamaño por debajo del umbral." },
  ];

  it("reutiliza el preflight para analítica sin afirmar persistencia", async () => {
    const result = await checkAnalyticsAccess({
      siteUrl: SITE,
      endpoint: "https://analytics.example/eventos",
      enabled: true,
      fetchImpl: async (url, options) => {
        expect(new URL(url).pathname).toBe("/eventos");
        expect(options.method).toBe("OPTIONS");
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": SITE,
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        });
      },
    });
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("no comprueba la persistencia");
  });

  it("incorpora únicamente los agregados privados del auditor", () => {
    expect(checkFeedbackAudit({ enabled: true, ok: true, checks })).toEqual(
      checks,
    );
    const failed = [{ ...checks[0], ok: false }, checks[1]];
    expect(
      checkFeedbackAudit({ enabled: true, ok: false, checks: failed }),
    ).toEqual(failed);
  });

  it.each([
    null,
    {},
    { enabled: false, ok: true, checks: [] },
    { enabled: true, ok: true, checks: [checks[0], checks[0]] },
    {
      enabled: true,
      ok: true,
      checks: [{ ...checks[0], name: "error API privado" }, checks[1]],
    },
    { enabled: true, ok: false, checks },
  ])(
    "una auditoría ausente, inválida o inconsistente siempre alerta",
    (audit) => {
      const result = checkFeedbackAudit(audit);
      expect(result).toHaveLength(1);
      expect(result[0].ok).toBe(false);
      expect(result[0].detail).not.toContain("error API privado");
    },
  );

  it("no acepta el auditor como sano si el paso habilitado no produjo datos", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite(),
      feedbackAuditEnabled: true,
    });
    expect(failures(results)).toEqual(["Auditoría privada de sugerencias"]);
    expect(
      results.some((result) => result.name === "Antigüedad de los datos"),
    ).toBe(true);
  });

  it("conserva la alerta de ingesta aunque la auditoría privada sea correcta", async () => {
    const results = await runChecks({
      siteUrl: SITE,
      now: NOW,
      fetchImpl: fakeSite(),
      runs: [
        { status: "completed", conclusion: "failure" },
        { status: "completed", conclusion: "failure" },
      ],
      feedbackAuditEnabled: true,
      feedbackAudit: { enabled: true, ok: true, checks },
    });
    expect(failures(results)).toEqual(["Ejecuciones de la ingesta"]);
  });
});

describe("checkDataAge", () => {
  it.each([
    ["2026-11-15T08:00:00Z", true],
    ["2026-11-14T22:00:01Z", true],
    ["2026-11-14T21:59:00Z", false],
    ["2026-11-15T13:00:00Z", false],
    ["no es una fecha", false],
  ])("con retrieved_at %s → ok=%s", (retrievedAt, expected) => {
    expect(checkDataAge(retrievedAt, NOW, DEFAULTS.maxDataAgeHours).ok).toBe(
      expected,
    );
  });
});

describe("checkHistoryLag", () => {
  it("acepta el registro de ayer y rechaza uno de anteayer", () => {
    expect(checkHistoryLag([{ date: "2026-11-14" }], NOW, 1).ok).toBe(true);
    expect(checkHistoryLag([{ date: "2026-11-13" }], NOW, 1).ok).toBe(false);
  });

  it("usa el día de Madrid, no el de UTC", () => {
    // 23:30 UTC del 14 ya es día 15 en Madrid.
    const night = new Date("2026-11-14T23:30:00Z");
    expect(checkHistoryLag([{ date: "2026-11-13" }], night, 1).ok).toBe(false);
  });

  it("rechaza un histórico vacío o con fechas rotas", () => {
    expect(checkHistoryLag([], NOW, 1).ok).toBe(false);
    expect(checkHistoryLag([{ date: "ayer" }], NOW, 1).ok).toBe(false);
  });
});

describe("checkIngestionRuns", () => {
  const run = (conclusion, status = "completed") => ({
    conclusion,
    status,
    createdAt: "2026-11-15T10:00:00Z",
  });

  it("tolera un fallo aislado", () => {
    expect(checkIngestionRuns([run("failure"), run("success")], 2).ok).toBe(
      true,
    );
  });

  it("alerta con dos fallos seguidos e ignora la ejecución en curso", () => {
    const runs = [run(null, "in_progress"), run("failure"), run("timed_out")];
    expect(checkIngestionRuns(runs, 2).ok).toBe(false);
  });

  it("no alerta sin datos de ejecuciones", () => {
    expect(checkIngestionRuns(null, 2).ok).toBe(true);
    expect(checkIngestionRuns([], 2).ok).toBe(true);
  });

  it("no confunde ejecuciones omitidas o canceladas con una recuperación", () => {
    const result = checkIngestionRuns(
      [run("skipped"), run("failure"), run("cancelled"), run("timed_out")],
      2,
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("última: failure");
    expect(result.detail).toContain("fallos seguidos: 2");
    expect(
      checkIngestionRuns(
        [run("skipped"), run("success"), run("failure"), run("failure")],
        2,
      ).ok,
    ).toBe(true);
  });

  it("distingue la ausencia de intentos reales de una ingesta correcta", () => {
    expect(
      checkIngestionRuns([run("skipped"), run("cancelled")], 2).detail,
    ).toContain("sin intentos de ingesta");
  });
});

describe("extractStaticAssets y renderReport", () => {
  it("extrae JS y CSS sin repetir ni incluir otros recursos", () => {
    const html =
      '<script src="/_next/static/a.js"></script><script src="/_next/static/a.js"></script>' +
      '<link href="/_next/static/b.css?v=1"><img src="/_next/static/logo.svg">';
    expect(extractStaticAssets(html)).toEqual([
      "/_next/static/a.js",
      "/_next/static/b.css",
    ]);
  });

  it("escapa las barras verticales del detalle en la tabla", () => {
    const report = renderReport([{ name: "X", ok: false, detail: "a|b" }], {
      siteUrl: SITE,
      now: NOW,
    });
    expect(report).toContain("a\\|b");
    expect(report).toContain("1 comprobación(es)");
  });
});
