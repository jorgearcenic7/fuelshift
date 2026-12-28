// Entradas pequeñas para Actions. No despliega ni activa fuentes. Las únicas
// descargas autenticadas son metadatos/artefactos del mismo repositorio.
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  replaceStaticDataset,
  assertPhysicalPath,
} from "./charging-dataset.mjs";
import {
  listArtifacts,
  selectArtifact,
  storageDecision,
  trustedTrigger,
} from "./delivery-policy.mjs";
import {
  chooseCandidate,
  readReceipt,
  recoverSource,
  validateSource,
} from "./static-dataset.mjs";
import {
  checkSnapshot,
  createReceipt,
  verifyPublication,
} from "./publication-receipt.mjs";
import {
  mergeRecord,
  publishHistory,
  readRecords,
  restoreFromSite,
} from "./price-history.mjs";

// Tras publicar código nuevo, Pages puede tardar más de 20 s en servirlo:
// se espera hasta 3 min antes de dar la publicación por fallida.
const VERIFY_ATTEMPTS = 13;
const VERIFY_WAIT_MS = 15_000;

export async function folderBytes(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink())
      throw new Error("Un artefacto no puede contener enlaces.");
    const file = path.join(directory, entry.name);
    bytes += entry.isDirectory()
      ? await folderBytes(file)
      : (await readFile(file)).length;
  }
  return bytes;
}

export function createDelivery({
  root = process.cwd(),
  env = process.env,
  execFile = execFileSync,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const resolve = (...parts) => path.resolve(root, ...parts);
  const backup = resolve(env.RUNNER_TEMP ?? "data/cache", "energy-backup");
  const site = () => env.CLOUDFLARE_PAGES_URL;
  const options = () => ({
    repository: env.GITHUB_REPOSITORY,
    token: env.GH_TOKEN,
  });
  async function output(name, value) {
    console.log(`${name}=${value}`);
    if (env.GITHUB_OUTPUT)
      await appendFile(env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
  async function available(file) {
    try {
      await readFile(file);
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }

  async function downloadArtifact(name, destination) {
    await assertPhysicalPath(
      path.dirname(destination),
      destination,
      "Artefacto",
    );
    await rm(destination, { recursive: true, force: true });
    let artifacts = await listArtifacts({ ...options(), fetchImpl });
    for (let attempt = 0; attempt < 5; attempt++) {
      const selected = await selectArtifact({
        ...options(),
        artifacts,
        name,
        fetchImpl,
      });
      if (!selected) return false;
      // La descarga por ID comprueba la huella antes de abrir el ZIP.
      try {
        await rm(destination, { recursive: true, force: true });
        await execFile(
          "python",
          [
            "-m",
            "fuelshift_data.github_artifacts",
            name,
            String(selected.artifactId),
            selected.digest,
            destination,
          ],
          { stdio: "pipe" },
        );
        if (name === "energy-snapshot")
          await checkSnapshot(destination, { maxAgeHours: 72 });
        else await validateSource("recarga", destination, { maxAgeHours: 48 });
        return true;
      } catch {
        await rm(destination, { recursive: true, force: true });
        artifacts = artifacts.filter((a) => a.id !== selected.artifactId);
      }
    }
    return false;
  }

  async function recover(sources) {
    await mkdir(path.dirname(backup), { recursive: true });
    let hasBackup = false;
    try {
      hasBackup = await downloadArtifact("energy-snapshot", backup);
    } catch {
      console.warn(
        "::warning::No se pudieron consultar los respaldos; se exige la copia pública completa.",
      );
    }
    for (const source of sources) {
      const destination = resolve("data/processed", source);
      const result = await recoverSource({
        source,
        fetchImpl,
        site: site(),
        workspace: root,
        destination,
        artifact: hasBackup ? backup : undefined,
      });
      console.log(
        `${source}: ${result.valid ? result.origin : "aún no publicado"}`,
      );
      if (result.origin === "artifact")
        console.warn(
          `::warning::${source}: recuperado del respaldo, sin alterar su fecha.`,
        );
    }
  }

  async function selectSources() {
    let changed = false;
    for (const source of ["miteco", "recarga"]) {
      const current = resolve("data/processed", source);
      const candidate =
        source === "recarga" && env.RIPREE_ENABLED !== "true"
          ? current
          : resolve("data/processed", `${source}-candidate`);
      let deliveryAvailable = true;
      if (source === "recarga" && env.RIPREE_ENABLED === "true") {
        try {
          deliveryAvailable = await downloadArtifact(
            "ripree-dataset",
            candidate,
          );
        } catch {
          deliveryAvailable = false;
          console.warn(
            "::warning::Entrega RIPREE no disponible; se conserva el último válido.",
          );
        }
      }
      const hasCurrent = await available(path.join(current, "manifest.json"));
      if (
        source === "recarga" &&
        env.RIPREE_ENABLED === "true" &&
        !deliveryAvailable
      ) {
        await output("recarga_status", "fallback");
        console.warn(
          "::warning::Entrega RIPREE omitida; se conserva el último válido si existe.",
        );
        if (!hasCurrent) continue;
      }
      if (
        source === "recarga" &&
        !hasCurrent &&
        !(await available(path.join(candidate, "manifest.json")))
      ) {
        await output(
          "recarga_status",
          env.RIPREE_ENABLED === "true" ? "fallback" : "disabled",
        );
        continue;
      }
      const selection = await chooseCandidate(
        source,
        current,
        candidate,
        source === "recarga" && env.RIPREE_ENABLED !== "true"
          ? { maxAgeHours: Infinity }
          : undefined,
      );
      if (selection.fallback)
        console.warn(
          `::warning::${source}: ${selection.reason} Se conserva la fecha original.`,
        );
      await replaceStaticDataset(
        root,
        resolve("public/data", source),
        selection.selected,
      );
      changed ||= selection.changed;
      const failed =
        selection.fallback ||
        !deliveryAvailable ||
        (source === "miteco" && env.MITECO_INGEST_OUTCOME === "failure");
      await output(
        `${source}_status`,
        source === "recarga" && env.RIPREE_ENABLED !== "true"
          ? "disabled"
          : failed
            ? "fallback"
            : selection.changed
              ? "updated"
              : "retained",
      );
      if (selection.changed) console.log(`${source}: nueva descarga validada.`);
    }
    const forced =
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.FORCE_DEPLOY_REQUESTED === "true";
    await output("should_deploy", changed || forced);
  }

  async function preserveHistory() {
    const directory = resolve(
      env.RUNNER_TEMP ?? "data/cache",
      "historico/diario",
    );
    await mkdir(directory, { recursive: true });
    const before = new Set(
      (await readRecords(directory)).records.map((r) => r.date),
    );
    try {
      const receipt = await readReceipt(site(), { fetchImpl });
      const restored = await restoreFromSite(site(), directory, { fetchImpl });
      const saved =
        restored.missing &&
        (await available(path.join(backup, "publication.json")))
          ? await checkSnapshot(backup, { maxAgeHours: 72 })
          : null;
      if (
        restored.skipped ||
        (restored.missing &&
          [receipt, saved].some((known) =>
            known?.files.some((file) => file.file.startsWith("historico/")),
          ))
      )
        throw new Error("Recuperación diaria incompleta.");
    } catch (error) {
      const receipt = await checkSnapshot(backup, { maxAgeHours: 72 });
      const recordFiles = receipt.files.filter((file) =>
        /^historico\/diario\//.test(file.file),
      );
      const records = await readRecords(path.join(backup, "historico/diario"));
      if (
        !recordFiles.length ||
        records.invalid.length ||
        records.records.length !== recordFiles.length
      )
        throw error;
      for (const record of records.records)
        await mergeRecord(record, directory);
      console.warn(
        "::warning::Histórico diario recuperado del snapshot validado.",
      );
    }
    const after = (await readRecords(directory)).records;
    await output("restored", after.filter((r) => !before.has(r.date)).length);
    // También cuando HISTORY_ENABLED está desactivado: apagar la actualización
    // no puede borrar observaciones ya publicadas.
    await publishHistory(directory, resolve("public/data/historico"));
  }

  async function restoreMonthly() {
    const receipt = await checkSnapshot(backup, { maxAgeHours: 72 });
    const source = path.join(backup, "historico-miteco");
    const manifest = JSON.parse(
      await readFile(path.join(source, "manifest.json")),
    );
    const baseline = JSON.parse(
      await readFile(resolve("public/data/historico-miteco/manifest.json")),
    );
    if (manifest.last_date < baseline.last_date)
      throw new Error(
        "El snapshot mensual retrocede frente a la base versionada.",
      );
    const prefix = "historico-miteco/";
    const published = await readReceipt(site(), { fetchImpl }).catch(
      (error) => {
        if (
          error instanceof SyntaxError ||
          error.message === "Recibo de publicación no válido."
        )
          throw error;
        console.warn(
          "::warning::Recibo público no disponible: solo se puede contrastar la base versionada.",
        );
        return null;
      },
    );
    if (!published)
      console.warn(
        "::warning::Sin recibo público: no se puede descartar una publicación posterior al snapshot.",
      );
    for (const known of published?.files.filter((f) =>
      f.file.startsWith(prefix),
    ) ?? []) {
      if (
        !receipt.files.some(
          (f) =>
            f.file === known.file &&
            f.sha256 === known.sha256 &&
            f.bytes === known.bytes,
        )
      )
        throw new Error(
          "El snapshot mensual retrocede o contradice el recibo publicado.",
        );
    }
    const files = await Promise.all(
      receipt.files
        .filter(
          (entry) =>
            entry.file.startsWith(prefix) &&
            entry.file !== `${prefix}manifest.json`,
        )
        .map(async (entry) => ({
          file: entry.file.slice(prefix.length),
          bytes: await readFile(path.join(backup, entry.file)),
        })),
    );
    await replaceStaticDataset(root, resolve("public/data/historico-miteco"), {
      manifestBytes: await readFile(path.join(source, "manifest.json")),
      files,
    });
    console.warn(
      "::warning::Se conserva el histórico mensual del último snapshot válido.",
    );
  }

  async function main(args = process.argv.slice(2)) {
    const [command, name, directory] = args;
    if (command === "guard") {
      if (
        env.GITHUB_REF !== "refs/heads/main" ||
        env.GITHUB_REPOSITORY_VISIBILITY !== "public"
      )
        throw new Error(
          "Solo main de un repositorio público puede publicar a coste cero.",
        );
      const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH));
      if (!trustedTrigger(event, env.GITHUB_REPOSITORY))
        throw new Error("workflow_run no confiable.");
    } else if (command === "recover")
      await recover(name === "recarga" ? [name] : ["miteco", "recarga"]);
    else if (command === "select") await selectSources();
    else if (command === "history") await preserveHistory();
    else if (command === "monthly-fallback") await restoreMonthly();
    else if (command === "validate-ripree")
      await validateSource("recarga", resolve(name), { maxAgeHours: 48 });
    else if (command === "validate-ripree-retained")
      await validateSource("recarga", resolve(name));
    else if (command === "storage") {
      const artifacts = await listArtifacts({ ...options(), fetchImpl });
      const size = await folderBytes(resolve(directory));
      const activeBytes = artifacts
        .filter((a) => !a.expired && Date.parse(a.expires_at) > Date.now())
        .reduce((sum, a) => sum + a.size_in_bytes, 0);
      if (activeBytes + size >= 240_000_000)
        console.warn(
          "::warning::Almacenamiento cercano al presupuesto de 300 MB (umbral: 240 MB).",
        );
      const upload = storageDecision(artifacts, name, size);
      if (!upload)
        console.warn(
          `::warning::Entrega ${name} omitida: ya existe una entrega del día UTC.`,
        );
      await output("upload", upload);
    } else if (command === "receipt")
      await createReceipt(resolve(name), {
        commit: env.GITHUB_SHA,
        runId: env.GITHUB_RUN_ID,
        statuses: {
          miteco: env.MITECO_STATUS,
          recarga: env.RECARGA_STATUS,
        },
      });
    else if (command === "verify") {
      const expected = JSON.parse(
        await readFile(resolve(name, "publication.json")),
      );
      for (let attempt = 0; ; attempt++) {
        try {
          await verifyPublication(site(), expected, root, { fetchImpl });
          break;
        } catch (error) {
          if (attempt === VERIFY_ATTEMPTS - 1) throw error;
          await sleep(VERIFY_WAIT_MS);
        }
      }
      console.log(
        "Publicación comprobada: recibo y todos los archivos coinciden.",
      );
    } else throw new Error("Comando de entrega desconocido.");
  }

  return main;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
)
  createDelivery()().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
