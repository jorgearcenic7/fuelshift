import type { Dataset, Service, Source, System } from "../contract";
import { servicePreflight } from "../../../scripts/service-preflight";
import { workflowRuns, type ActionsPause, type Workflow } from "./actions";
import {
  available,
  boundedBytes,
  missing,
  readJson,
  record,
  source,
  SourceError,
  upstreamStatus,
} from "./http";
import type { Fetcher } from "./types";

const site = "https://fuelshift.pages.dev";
const repo = "jorgearcenic7/fuelshift";
const github = "https://github.com/" + repo;
const HOUR = 3600000;
const datasets = {
  miteco: { name: "Carburantes · MITECO", field: "station_count", hours: 14 },
  recarga: { name: "Recarga · RIPREE", field: "site_count", hours: 72 },
} as const;
type Key = keyof typeof datasets;
interface Stamp {
  retrieved_at: string;
  manifest_sha256: string;
  status: string;
}
interface Receipt {
  commit: string;
  publishedAt: string;
  sources: Record<Key, Stamp | null>;
}
function invalidData(): never {
  throw new SourceError(
    "El contenido publicado no cumple el contrato esperado.",
  );
}
function timestamp(v: unknown, now: number): string {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    Date.parse(v) > now + 900000
  )
    invalidData();
  return v;
}
async function request(network: Fetcher, url: string) {
  const res = await network(url, {
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: { "User-Agent": "FuelShift-Admin", Accept: "application/json" },
  });
  if (!res.ok) {
    await res.body?.cancel();
    upstreamStatus(res.status);
  }
  return res;
}
function receiptOf(value: unknown, now: number): Receipt {
  if (
    !record(value) ||
    value.version !== 1 ||
    typeof value.commit !== "string" ||
    !/^[a-f0-9]{40}$/.test(value.commit) ||
    !record(value.sources)
  )
    invalidData();
  const stamp = (s: unknown): Stamp => {
    if (
      !record(s) ||
      typeof s.manifest_sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(s.manifest_sha256) ||
      typeof s.status !== "string" ||
      !["updated", "retained", "fallback", "disabled"].includes(s.status)
    )
      invalidData();
    return {
      manifest_sha256: s.manifest_sha256,
      retrieved_at: timestamp(s.retrieved_at, now),
      status: s.status,
    };
  };
  return {
    commit: value.commit,
    publishedAt: timestamp(value.published_at, now),
    sources: {
      miteco: stamp(value.sources.miteco),
      recarga:
        value.sources.recarga == null ? null : stamp(value.sources.recarga),
    },
  };
}
async function dataset(
  key: Key,
  receipt: Source<Receipt>,
  now: number,
  network: Fetcher,
): Promise<Dataset> {
  const { name, field, hours } = datasets[key];
  const url = site + "/data/" + key + "/manifest.json";
  const base = { name, url, retrievedAt: null, publishedAt: null, count: null };
  try {
    const bytes = await boundedBytes(await request(network, url), 256 * 1024);
    const data: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (
      !record(data) ||
      typeof data.schema_version !== "string" ||
      !/^1\.\d+\.\d+$/.test(data.schema_version) ||
      !Number.isSafeInteger(data[field]) ||
      Number(data[field]) < 0 ||
      !Array.isArray(data.provinces) ||
      data.provinces.length !== data.province_count
    )
      invalidData();
    const retrievedAt = timestamp(data.retrieved_at, now);
    const observed = { ...base, retrievedAt, count: Number(data[field]) };
    if (!receipt.ok)
      return {
        ...observed,
        state: "desconocido",
        detail: "Manifiesto legible. " + receipt.reason,
      };
    const stamp = receipt.data.sources[key];
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (
      !stamp ||
      hash !== stamp.manifest_sha256 ||
      stamp.retrieved_at !== retrievedAt
    )
      return {
        ...base,
        state: "error",
        detail: "El manifiesto no coincide con el recibo público.",
      };
    const dated = { ...observed, publishedAt: receipt.data.publishedAt };
    if (now - Date.parse(retrievedAt) > hours * HOUR)
      return {
        ...dated,
        state: "degradado",
        detail: "Datos anteriores al umbral de " + hours + " horas.",
      };
    if (stamp.status === "fallback" || stamp.status === "disabled")
      return {
        ...dated,
        state: "degradado",
        detail:
          stamp.status === "fallback"
            ? "El publicador conservó la última descarga válida tras una incidencia."
            : "Actualización desactivada según el recibo.",
      };
    return {
      ...dated,
      state: "operativo",
      detail: "Manifiesto vigente y coincidente con el recibo publicado.",
    };
  } catch (error) {
    return {
      ...base,
      state:
        error instanceof SyntaxError ||
        (error instanceof SourceError && error.message.includes("contrato"))
          ? "error"
          : "desconocido",
      detail:
        error instanceof SourceError
          ? error.message
          : "No se ha podido validar el manifiesto.",
    };
  }
}
async function workflow(
  file: Workflow,
  name: string,
  maxHours: number,
  now: number,
  network: Fetcher,
  token: string | undefined,
  pause: ActionsPause,
): Promise<Service> {
  const url = github + "/actions/workflows/" + file;
  try {
    const result = await workflowRuns(file, now, network, token, pause);
    if (!record(result) || !Array.isArray(result.workflow_runs)) invalidData();
    const run: unknown = result.workflow_runs[0];
    if (result.workflow_runs.length === 0)
      return {
        name,
        url,
        state: "desconocido",
        detail: "Sin ejecución terminada verificable en main.",
      };
    if (
      !record(run) ||
      run.head_branch !== "main" ||
      run.status !== "completed" ||
      typeof run.conclusion !== "string"
    )
      invalidData();
    const at = new Date(timestamp(run.updated_at, now)).toISOString();
    const suffix = " Última ejecución terminada el " + at + ".";
    if (
      ["failure", "timed_out", "startup_failure", "action_required"].includes(
        run.conclusion,
      )
    )
      return {
        name,
        url,
        state: "error",
        detail: "GitHub registra un fallo." + suffix,
      };
    if (run.conclusion !== "success")
      return {
        name,
        url,
        state: "desconocido",
        detail: "La ejecución no acredita un resultado correcto." + suffix,
      };
    return now - Date.parse(at) > maxHours * HOUR
      ? {
          name,
          url,
          state: "degradado",
          detail: "La última evidencia de éxito está desactualizada." + suffix,
        }
      : {
          name,
          url,
          state: "operativo",
          detail: "GitHub registra una ejecución correcta." + suffix,
        };
  } catch (error) {
    return {
      name,
      url,
      state: "desconocido",
      detail:
        error instanceof SourceError
          ? error.message
          : "No se pudo consultar GitHub Actions.",
    };
  }
}
const endpoints = [
  [
    "Servicio de rutas",
    "https://fuelshift-rutas.jorgearcenic7.workers.dev/v1/route",
  ],
  [
    "Recepción de sugerencias",
    "https://fuelshift-sugerencias.jorgearcenic7.workers.dev/sugerencias",
  ],
  [
    "Colector de eventos",
    "https://fuelshift-analitica.jorgearcenic7.workers.dev/eventos",
  ],
] as const;

async function probe(
  name: string,
  endpoint: string,
  network: Fetcher,
): Promise<Service> {
  const url = github + "/blob/main/docs/monitoring.md";
  try {
    const result = await servicePreflight(
      network,
      new URL(endpoint),
      site,
      6000,
      "FuelShift-Admin",
    );
    if (result === "ok")
      return {
        name,
        url,
        state: "preflight",
        detail:
          "El Worker respondió HTTP 204 y admite el origen, POST y Content-Type. Funcionamiento sin verificar.",
      };
    return {
      name,
      url,
      state: "error",
      detail:
        result === "cors"
          ? "El Worker respondió, pero el preflight CORS no permite la solicitud."
          : "El preflight devolvió HTTP " + result + " en lugar de 204.",
    };
  } catch {
    return {
      name,
      url,
      state: "desconocido",
      detail: "Sin respuesta verificable del Worker.",
    };
  }
}

export async function system(
  now: number,
  network: Fetcher,
  token?: string,
  pause: ActionsPause = { until: 0, reason: "" },
): Promise<System> {
  const receipt = await source(async () =>
    receiptOf(
      await readJson(
        await request(network, site + "/data/publication.json"),
        4 * 1024 * 1024,
      ),
      now,
    ),
  );
  const release = async (): Promise<System["release"]> => {
    if (!receipt.ok) return missing(receipt.reason);
    const { commit, publishedAt } = receipt.data;
    const pkg = await source(async () => {
      const json = await readJson(
        await request(
          network,
          "https://raw.githubusercontent.com/" +
            repo +
            "/" +
            commit +
            "/package.json",
        ),
        32 * 1024,
      );
      if (
        !record(json) ||
        json.name !== "fuelshift" ||
        typeof json.version !== "string" ||
        !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(json.version)
      )
        invalidData();
      return json.version;
    });
    return available({
      commit,
      publishedAt,
      version: pkg.ok ? pkg.data : null,
    });
  };
  const workflows = async () => {
    const results: Service[] = [];
    // En serie para detener el lote si GitHub pide una pausa.
    for (const [file, name, hours] of [
      ["deploy-cloudflare.yml", "Ingesta y publicación", 14],
      ["update-ripree.yml", "Ingesta RIPREE", 72],
      ["vigilancia-produccion.yml", "Vigilancia de producción", 4],
    ] as const)
      results.push(
        await workflow(file, name, hours, now, network, token, pause),
      );
    return results;
  };
  const [fuels, charging, build, runs, probes] = await Promise.all([
    dataset("miteco", receipt, now, network),
    dataset("recarga", receipt, now, network),
    release(),
    workflows(),
    Promise.all(
      endpoints.map(([name, endpoint]) => probe(name, endpoint, network)),
    ),
  ]);
  return {
    checkedAt: new Date(now).toISOString(),
    fuels,
    charging,
    release: build,
    services: [...runs, ...probes],
  };
}
