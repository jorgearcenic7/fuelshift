import { describe, expect, it, vi } from "vitest";

import { auditFeedback } from "../scripts/audit.mjs";
import { FEEDBACK_POLICY } from "../src/policy";

const env = {
  FEEDBACK_AUDIT_ENABLED: "true",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  FEEDBACK_DATABASE_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  CLOUDFLARE_FEEDBACK_AUDIT_TOKEN: "token-simulado-no-real",
};
const counters = {
  sugerencias_conservadas: 0,
  sugerencias_fuera_de_plazo: 0,
  correos_fuera_de_plazo: 0,
  reservas_fuera_de_plazo: 0,
};
const response = (result: unknown) => Response.json({ success: true, result });

function fetcher(size: number, row = counters) {
  return vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "POST"
      ? response([{ success: true, results: [row], meta: { rows_written: 0 } }])
      : response({ file_size: size }),
  );
}

describe("auditoría privada opcional", () => {
  it("OFF no consulta Cloudflare ni exige credenciales", async () => {
    const fetchImpl = vi.fn();
    expect(await auditFeedback({}, { fetchImpl })).toEqual({
      enabled: false,
      ok: true,
      checks: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("configuración inválida se comunica sin revelar valores ni hacer peticiones", async () => {
    const fetchImpl = vi.fn();
    const result = await auditFeedback(
      { ...env, FEEDBACK_DATABASE_ID: "dato-privado" },
      { fetchImpl },
    );
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("dato-privado");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("solo realiza SELECT agregado y lectura de metadatos con token en cabecera", async () => {
    const fetchImpl = fetcher(10_000);
    const result = await auditFeedback(env, { fetchImpl });
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(url).not.toContain(env.CLOUDFLARE_FEEDBACK_AUDIT_TOKEN);
    expect(options.redirect).toBe("error");
    const { sql } = JSON.parse(String(options.body));
    expect(sql).toContain("SELECT");
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);
    expect(JSON.stringify(result)).not.toContain(
      env.CLOUDFLARE_FEEDBACK_AUDIT_TOKEN,
    );
  });

  it("alerta si queda cualquier dato fuera del plazo y la gracia de una hora", async () => {
    const result = await auditFeedback(env, {
      fetchImpl: fetcher(100, { ...counters, correos_fuera_de_plazo: 1 }),
    });
    expect(result.ok).toBe(false);
    expect(result.checks[0]?.ok).toBe(false);
  });

  it.each([350_000_000, 425_000_000, 500_000_000])(
    "avisa con %d bytes sin cambiar la política",
    async (size) => {
      const result = await auditFeedback(env, { fetchImpl: fetcher(size) });
      expect(result.ok).toBe(false);
      expect(result.checks[1]?.ok).toBe(false);
    },
  );

  it("vigila el techo aprobado de sugerencias incluso con pocos bytes", async () => {
    const count = FEEDBACK_POLICY.maxStoredSuggestions;
    const available = await auditFeedback(env, {
      fetchImpl: fetcher(10_000, {
        ...counters,
        sugerencias_conservadas: count - 1,
      }),
    });
    expect(available.checks[1]?.ok).toBe(true);
    const full = await auditFeedback(env, {
      fetchImpl: fetcher(10_000, {
        ...counters,
        sugerencias_conservadas: count,
      }),
    });
    expect(full.checks[1]?.ok).toBe(false);
    expect(full.checks[1]?.detail).toContain("5000");
  });

  it("no acredita capacidad si falta el recuento conservado", async () => {
    const fetchImpl = fetcher(10_000);
    fetchImpl.mockImplementationOnce(async () =>
      response([
        {
          success: true,
          results: [
            {
              sugerencias_fuera_de_plazo: 0,
              correos_fuera_de_plazo: 0,
              reservas_fuera_de_plazo: 0,
            },
          ],
        },
      ]),
    );
    const result = await auditFeedback(env, { fetchImpl });
    expect(result.checks[1]?.ok).toBe(false);
  });

  it("descarta respuestas y errores que puedan contener datos personales", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("persona@ejemplo.es token-privado", { status: 403 }),
    );
    const result = await auditFeedback(env, { fetchImpl });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(
      /persona@ejemplo.es|token-privado/,
    );
  });

  it("un fallo de conservación no impide comprobar el tamaño", async () => {
    const fetchImpl = fetcher(10_000);
    fetchImpl.mockImplementationOnce(async () =>
      response([
        {
          success: true,
          results: [{ ...counters, reservas_fuera_de_plazo: -1 }],
        },
      ]),
    );
    const result = await auditFeedback(env, { fetchImpl });
    expect(result.checks.map((check: { ok: boolean }) => check.ok)).toEqual([
      false,
      true,
    ]);
  });
});
