// Auditoría privada opcional. Solo metadatos y SELECT de recuentos: nunca mensajes,
// correos, contexto, redes ni respuestas de error de Cloudflare en la salida.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const MAX_RESPONSE_BYTES = 32 * 1024;
const DATABASE_LIMIT_BYTES = 500_000_000;
// Mismos valores que FEEDBACK_POLICY (ADR 0015); una prueba comprueba que coinciden.
export const MAX_STORED_SUGGESTIONS = 5_000;
// Aviso temprano: el informe es público, así que solo dice que se superó el
// umbral, nunca el recuento exacto. La cifra se consulta en privado (estado.sql).
export const WARN_STORED_SUGGESTIONS = 4_000;
const RETENTION_FIELDS = [
  "sugerencias_fuera_de_plazo",
  "correos_fuera_de_plazo",
  "reservas_fuera_de_plazo",
];

function safeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

async function api(url, token, fetchImpl, sql) {
  const response = await fetchImpl(url, {
    method: sql ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(sql ? { "Content-Type": "application/json" } : {}),
    },
    ...(sql ? { body: JSON.stringify({ sql }) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Cloudflare no disponible");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Respuesta ausente");
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error("Respuesta excesiva");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const body = JSON.parse(new TextDecoder().decode(bytes));
  if (body.success !== true || body.result == null)
    throw new Error("Respuesta inválida");
  return body.result;
}

export async function auditFeedback(
  env = process.env,
  { fetchImpl = fetch } = {},
) {
  if (env.FEEDBACK_AUDIT_ENABLED !== "true") {
    return { enabled: false, ok: true, checks: [] };
  }
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const database = env.FEEDBACK_DATABASE_ID;
  const token = env.CLOUDFLARE_FEEDBACK_AUDIT_TOKEN;
  if (
    !/^[a-f0-9]{32}$/i.test(account ?? "") ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database ?? "") ||
    typeof token !== "string" ||
    token.trim() === ""
  ) {
    return {
      enabled: true,
      ok: false,
      checks: [
        {
          name: "Auditoría privada de sugerencias",
          ok: false,
          detail: "Falta configuración válida de la auditoría privada.",
        },
      ],
    };
  }
  const base = `${API}/accounts/${account}/d1/database/${database}`;
  const checks = [];
  let storedSuggestions = null;
  try {
    const sql = await readFile(
      new URL("../queries/purga-pendiente.sql", import.meta.url),
      "utf8",
    );
    const result = await api(`${base}/query`, token, fetchImpl, sql);
    const statement =
      Array.isArray(result) && result.length === 1 ? result[0] : null;
    const row = statement?.results?.length === 1 ? statement.results[0] : null;
    if (safeInteger(row?.sugerencias_conservadas)) {
      storedSuggestions = row.sugerencias_conservadas;
    }
    if (
      statement?.success !== true ||
      !row ||
      !RETENTION_FIELDS.every((field) => safeInteger(row[field])) ||
      (statement.meta?.rows_written != null &&
        statement.meta.rows_written !== 0)
    )
      throw new Error("Recuentos inválidos");
    const ok = RETENTION_FIELDS.every((field) => row[field] === 0);
    checks.push({
      name: "Purga de sugerencias",
      ok,
      detail: ok
        ? "Sin registros fuera del plazo de conservación y su margen horario; revisar también Cron Events."
        : "Hay registros fuera del plazo de conservación y su margen horario. Revisar purga y D1.",
    });
  } catch {
    checks.push({
      name: "Purga de sugerencias",
      ok: false,
      detail: "No se pudo comprobar la conservación con la auditoría privada.",
    });
  }
  try {
    const result = await api(base, token, fetchImpl);
    if (!safeInteger(result.file_size)) throw new Error("Tamaño inválido");
    const ratio = result.file_size / DATABASE_LIMIT_BYTES;
    if (storedSuggestions === null)
      throw new Error("Recuento de capacidad inválido");
    const full = storedSuggestions >= MAX_STORED_SUGGESTIONS;
    const near = storedSuggestions >= WARN_STORED_SUGGESTIONS;
    checks.push({
      name: "Capacidad D1",
      ok: ratio < 0.7 && !near,
      detail: full
        ? "Se alcanzó el techo de 5000 sugerencias conservadas. La recepción requiere liberar capacidad conforme a la política."
        : near
          ? "Las sugerencias conservadas superan el aviso de 4000 (80 % del techo). Revisar la bandeja privada y liberar capacidad conforme a la política."
          : ratio >= 0.85
            ? "D1 alcanza al menos el 85 % del límite por base de Free. Requiere intervención."
            : ratio >= 0.7
              ? "D1 alcanza al menos el 70 % del límite por base de Free. Revisar crecimiento."
              : "D1 está por debajo del aviso del 70 % del límite por base de Free.",
    });
  } catch {
    checks.push({
      name: "Capacidad D1",
      ok: false,
      detail:
        "No se pudo comprobar la capacidad de D1 con la auditoría privada.",
    });
  }
  return { enabled: true, ok: checks.every((check) => check.ok), checks };
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  const report = await auditFeedback();
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}
