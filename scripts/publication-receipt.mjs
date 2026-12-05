// Recibo del contenido efectivamente publicado, no un registro de descarga nueva.
// La verificación posterior no necesita secretos y detecta mezclas del CDN.
import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { assertPhysicalPath } from "./charging-dataset.mjs";
import {
  boundedGet,
  checkDate,
  readReceipt,
  sha,
  siteOrigin,
  validateSource,
} from "./static-dataset.mjs";

export const SNAPSHOT_LIMIT = 64 * 1024 * 1024;
const allowed = (file) =>
  (/^(?:miteco|recarga|historico|historico-miteco)\/[a-zA-Z0-9_./-]+\.json$/.test(
    file,
  ) &&
    !file.split("/").some((part) => part === ".." || part === ".")) ||
  file === "estadisticas.json";

async function walk(root, prefix = "") {
  const files = [];
  for (const entry of await readdir(path.join(root, prefix), {
    withFileTypes: true,
  })) {
    const file = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink())
      throw new Error("La publicación contiene enlaces.");
    if (entry.isDirectory()) files.push(...(await walk(root, file)));
    else if (file !== "publication.json") {
      if (!allowed(file))
        throw new Error(`Archivo fuera del conjunto publicable: ${file}.`);
      const bytes = await readFile(path.join(root, file));
      files.push({ file, bytes: bytes.length, sha256: sha(bytes) });
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

export function validateReceipt(receipt) {
  if (
    receipt.version !== 1 ||
    typeof receipt.id !== "string" ||
    !/^[\w-]{1,100}$/.test(receipt.id) ||
    !receipt.sources?.miteco ||
    !Array.isArray(receipt.files) ||
    !receipt.files.length ||
    receipt.files.length > 20000
  )
    throw new Error("Recibo inválido.");
  checkDate(receipt.published_at);
  const seen = new Set();
  let total = 0;
  for (const entry of receipt.files) {
    if (
      !allowed(entry.file) ||
      seen.has(entry.file) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    )
      throw new Error("Referencia inválida en el recibo.");
    seen.add(entry.file);
    total += entry.bytes;
  }
  if (total > SNAPSHOT_LIMIT) throw new Error("Snapshot por encima de 64 MiB.");
  return receipt;
}

export async function createReceipt(
  root,
  { commit, runId, now = new Date(), statuses = {} } = {},
) {
  const sources = {};
  for (const source of ["miteco", "recarga"]) {
    try {
      const result = await validateSource(source, path.join(root, source), {
        now,
      });
      sources[source] = {
        manifest_sha256: result.fingerprint,
        retrieved_at: result.manifest.retrieved_at,
        generation: result.manifest.generation ?? null,
        status: statuses[source] ?? "retained",
      };
    } catch (error) {
      if (source !== "recarga" || error.code !== "ENOENT") throw error;
      sources[source] = null;
    }
  }
  const statistics = JSON.parse(
    await readFile(path.join(root, "estadisticas.json")),
  );
  if (statistics.retrieved_at !== sources.miteco.retrieved_at)
    throw new Error(
      "Las estadísticas no corresponden a los carburantes elegidos.",
    );
  const receipt = validateReceipt({
    version: 1,
    id: randomUUID(),
    published_at: now.toISOString(),
    commit,
    run_id: String(runId),
    sources,
    files: await walk(root),
  });
  await writeFile(
    path.join(root, "publication.json"),
    `${JSON.stringify(receipt)}\n`,
  );
  return receipt;
}

export async function checkSnapshot(
  root,
  { now = new Date(), maxAgeHours = Infinity } = {},
) {
  const receipt = validateReceipt(
    JSON.parse(await readFile(path.join(root, "publication.json"))),
  );
  checkDate(receipt.published_at, now, maxAgeHours);
  for (const entry of receipt.files) {
    await assertPhysicalPath(root, path.resolve(root, entry.file), entry.file);
    if (!(await lstat(path.join(root, entry.file))).isFile())
      throw new Error("Archivo no regular.");
    const bytes = await readFile(path.join(root, entry.file));
    if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256)
      throw new Error(`Snapshot corrupto: ${entry.file}.`);
  }
  for (const source of ["miteco", "recarga"]) {
    if (!receipt.sources[source]) continue;
    const result = await validateSource(source, path.join(root, source), {
      now,
    });
    if (result.fingerprint !== receipt.sources[source].manifest_sha256)
      throw new Error("Snapshot y recibo no coinciden.");
    for (const file of result.all)
      if (
        !receipt.files.some(
          (entry) =>
            entry.file === `${source}/${file.file}` &&
            entry.sha256 === sha(file.bytes),
        )
      )
        throw new Error("El recibo omite parte de una fuente.");
  }
  const actual = await walk(root);
  if (JSON.stringify(actual) !== JSON.stringify(receipt.files))
    throw new Error("El snapshot incluye archivos ajenos al recibo.");
  const statistics = JSON.parse(
    await readFile(path.join(root, "estadisticas.json")),
  );
  if (statistics.retrieved_at !== receipt.sources.miteco.retrieved_at)
    throw new Error("Estadísticas incompatibles con el snapshot.");
  return receipt;
}

export async function verifyPublication(
  site,
  expected,
  workspace,
  { fetchImpl = fetch } = {},
) {
  validateReceipt(expected);
  const receipt = await readReceipt(site, { fetchImpl });
  if (!receipt || JSON.stringify(receipt) !== JSON.stringify(expected))
    throw new Error("Todavía no se sirve el recibo del despliegue esperado.");
  const temporary = await mkdtemp(path.join(workspace, ".publication-check-"));
  try {
    for (const entry of receipt.files) {
      const bytes = await boundedGet(`${siteOrigin(site)}/data/${entry.file}`, {
        fetchImpl,
        maxBytes: entry.bytes,
      });
      if (sha(bytes) !== entry.sha256 || bytes.length !== entry.bytes)
        throw new Error(`Publicación parcial: ${entry.file}.`);
      await mkdir(path.dirname(path.join(temporary, entry.file)), {
        recursive: true,
      });
      await writeFile(path.join(temporary, entry.file), bytes);
    }
    await writeFile(
      path.join(temporary, "publication.json"),
      JSON.stringify(receipt),
    );
    await checkSnapshot(temporary);
    const after = await readReceipt(site, { fetchImpl });
    if (JSON.stringify(after) !== JSON.stringify(expected))
      throw new Error("El despliegue cambió durante la comprobación.");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
