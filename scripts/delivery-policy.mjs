// Política comprobable sin GitHub ni credenciales. Los artefactos son datos,
// nunca código: solo se aceptan ejecuciones de los workflows revisados de main.
import { boundedGet, checkDate } from "./static-dataset.mjs";

export const ARTIFACT_BUDGET = 300_000_000;
const ARTIFACT_LIMITS = {
  "ripree-dataset": 64 * 1024 * 1024,
  "energy-snapshot": 96 * 1024 * 1024,
};
const WORKFLOWS = {
  "ripree-dataset": ".github/workflows/update-ripree.yml",
  "energy-snapshot": ".github/workflows/deploy-cloudflare.yml",
};

export function trustedRun(run, repository, workflow) {
  return (
    run?.repository?.full_name === repository &&
    run?.head_repository?.full_name === repository &&
    run.head_branch === "main" &&
    run.path === workflow &&
    ["schedule", "workflow_dispatch"].includes(run.event) &&
    run.status === "completed" &&
    run.conclusion === "success"
  );
}

export function trustedTrigger(event, repository) {
  if (!event.workflow_run) return true;
  const run = event.workflow_run;
  return (
    run.head_repository?.full_name === repository &&
    run.head_branch === "main" &&
    run.conclusion === "success" &&
    ["schedule", "workflow_dispatch"].includes(run.event) &&
    [
      ".github/workflows/update-ripree.yml",
      ".github/workflows/update-miteco-history.yml",
    ].includes(run.path)
  );
}

export function storageDecision(artifacts, name, size, now = new Date()) {
  if (
    !Object.hasOwn(ARTIFACT_LIMITS, name) ||
    size <= 0 ||
    size > ARTIFACT_LIMITS[name]
  )
    throw new Error("El artefacto excede su presupuesto.");
  if (
    artifacts.some(
      (a) =>
        !Number.isSafeInteger(a.size_in_bytes) ||
        a.size_in_bytes < 0 ||
        !Number.isFinite(Date.parse(a.expires_at)) ||
        !Number.isFinite(Date.parse(a.created_at)),
    )
  )
    throw new Error("Metadatos de almacenamiento inválidos.");
  const active = artifacts.filter(
    (a) => !a.expired && Date.parse(a.expires_at) > +now,
  );
  if (
    name === "energy-snapshot" &&
    active.some(
      (a) =>
        a.name === name &&
        a.created_at.slice(0, 10) === now.toISOString().slice(0, 10),
    )
  )
    return false;
  if (
    active.reduce((sum, a) => sum + a.size_in_bytes, 0) + size >
    ARTIFACT_BUDGET
  )
    throw new Error(
      "Almacenamiento del repositorio por encima del presupuesto de 300 MB.",
    );
  return true;
}

export async function listArtifacts({ repository, token, fetchImpl = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository))
    throw new Error("Repositorio inválido.");
  const artifacts = [];
  for (let page = 1; page <= 10; page++) {
    const bytes = await boundedGet(
      `https://api.github.com/repos/${repository}/actions/artifacts?per_page=100&page=${page}`,
      {
        fetchImpl: (url, options) =>
          fetchImpl(url, {
            ...options,
            headers: {
              ...options.headers,
              Authorization: `Bearer ${token}`,
              "X-GitHub-Api-Version": "2022-11-28",
            },
          }),
        maxBytes: 2 * 1024 * 1024,
      },
    );
    const data = JSON.parse(bytes);
    if (!Array.isArray(data.artifacts))
      throw new Error("Respuesta de artefactos inválida.");
    artifacts.push(...data.artifacts);
    if (data.artifacts.length < 100) return artifacts;
  }
  throw new Error(
    "Demasiados artefactos: no se puede comprobar el presupuesto completo.",
  );
}

export async function selectArtifact({
  artifacts,
  name,
  repository,
  token,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const candidates = artifacts
    .filter(
      (a) =>
        a.name === name &&
        a.expired === false &&
        Number.isSafeInteger(a.id) &&
        a.id > 0 &&
        /^sha256:[a-f0-9]{64}$/.test(a.digest) &&
        Number.isSafeInteger(a.size_in_bytes) &&
        a.size_in_bytes > 0 &&
        Date.parse(a.expires_at) > +now &&
        a.size_in_bytes <= ARTIFACT_LIMITS[name],
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const artifact of candidates) {
    try {
      checkDate(artifact.created_at, now, 72);
    } catch {
      continue;
    }
    const id = artifact.workflow_run?.id;
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const bytes = await boundedGet(
      `https://api.github.com/repos/${repository}/actions/runs/${id}`,
      {
        fetchImpl: (url, options) =>
          fetchImpl(url, {
            ...options,
            headers: {
              ...options.headers,
              Authorization: `Bearer ${token}`,
              "X-GitHub-Api-Version": "2022-11-28",
            },
          }),
        maxBytes: 1024 * 1024,
      },
    );
    const run = JSON.parse(bytes);
    const link = artifact.workflow_run;
    if (
      run.id !== id ||
      !Number.isSafeInteger(run.repository?.id) ||
      run.repository.id <= 0 ||
      run.repository.id !== run.head_repository?.id ||
      link.repository_id !== run.repository.id ||
      link.head_repository_id !== run.repository.id ||
      link.head_branch !== "main" ||
      !/^[a-f0-9]{40}$/.test(run.head_sha) ||
      link.head_sha !== run.head_sha
    )
      continue;
    const selected = {
      runId: id,
      artifactId: artifact.id,
      digest: artifact.digest,
    };
    // Un fallo de ingesta se comunica después de publicar. Su snapshot sigue
    // siendo utilizable si GitHub acredita despliegue, verificación y entrega.
    // Esto no relaja la confianza del productor RIPREE ni admite cancelaciones.
    const snapshotContext =
      name === "energy-snapshot" &&
      run.conclusion === "failure" &&
      trustedRun(
        {
          ...run,
          conclusion: "success",
          event: run.event === "workflow_run" ? "schedule" : run.event,
        },
        repository,
        WORKFLOWS[name],
      );
    if (snapshotContext) {
      const jobsBytes = await boundedGet(
        `https://api.github.com/repos/${repository}/actions/runs/${id}/jobs?per_page=100`,
        {
          fetchImpl: (url, options) =>
            fetchImpl(url, {
              ...options,
              headers: {
                ...options.headers,
                Authorization: `Bearer ${token}`,
                "X-GitHub-Api-Version": "2022-11-28",
              },
            }),
          maxBytes: 2 * 1024 * 1024,
        },
      );
      const jobs = JSON.parse(jobsBytes);
      const required = [
        "Validar el disparador y coste cero",
        "Desplegar en Cloudflare Pages",
        "Comprobar el recibo y todos los datos publicados",
        "Conservar el último conjunto comprobado",
      ];
      if (
        jobs.jobs?.some(
          (job) =>
            job.name === "validar-construir-desplegar" &&
            required.every((step) =>
              job.steps?.some(
                (s) => s.name === step && s.conclusion === "success",
              ),
            ),
        )
      )
        return selected;
    }
    // Los snapshots también proceden de workflow_run protegido por el publicador.
    const approvedSnapshot =
      name === "energy-snapshot" &&
      run.event === "workflow_run" &&
      trustedRun({ ...run, event: "schedule" }, repository, WORKFLOWS[name]);
    if (trustedRun(run, repository, WORKFLOWS[name]) || approvedSnapshot)
      return selected;
  }
  return null;
}
