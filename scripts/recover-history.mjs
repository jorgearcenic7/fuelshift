/**
 * Recupera un día sin observación del histórico diario (docs/price-history.md).
 *
 * Recibe el conjunto oficial de ese día ya publicado por
 * `python -m fuelshift_data.history_recovery descargar` y calcula sus estadísticas
 * con el mismo código TypeScript que usa la web en el build
 * (`src/data/statistics-snapshot.ts`), empaquetado al vuelo con esbuild.
 * Después reutiliza `createRecord` y `mergeRecord` de price-history.mjs, con todas
 * sus validaciones, incluida la caída de estaciones frente al día anterior.
 *
 * Nunca sustituye una observación existente: si el día ya está registrado, no
 * escribe nada.
 */
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createRecord, mergeRecord, readRecords } from "./price-history.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE =
  "Uso: node scripts/recover-history.mjs <conjunto-del-día> <carpeta-diario> <carpeta-entrega> <AAAA-MM-DD>";

/**
 * Empaqueta el lector del conjunto publicado y el cálculo de estadísticas de
 * la web. esbuild respeta los alias `@/` de tsconfig.json.
 */
export async function loadStatisticsBuilder() {
  const { build } = await import("esbuild");
  const result = await build({
    stdin: {
      contents: [
        'export { loadPublishedDataset } from "./src/data/published-dataset";',
        'export { buildStatisticsSnapshot } from "./src/data/statistics-snapshot";',
      ].join("\n"),
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    tsconfig: path.join(ROOT, "tsconfig.json"),
    write: false,
    logLevel: "silent",
  });
  const directory = await mkdtemp(path.join(os.tmpdir(), "fuelshift-stats-"));
  const file = path.join(directory, "statistics.mjs");
  try {
    await writeFile(file, result.outputFiles[0].contents);
    const statistics = await import(pathToFileURL(file).href);
    return async (datasetDirectory) => {
      const dataset = await statistics.loadPublishedDataset(datasetDirectory);
      if (!dataset) throw new Error(`No hay conjunto en ${datasetDirectory}.`);
      return statistics.buildStatisticsSnapshot(dataset);
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Registra el día recuperado en `historyDirectory` (para validar los días
 * siguientes contra él) y lo copia a `outputDirectory` para su guardado.
 * Devuelve `skipped` si el día ya tenía observación y `added` si se recuperó.
 */
export async function recoverDay({
  datasetDirectory,
  historyDirectory,
  outputDirectory,
  date,
  buildSnapshot,
}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
    throw new Error(`Fecha no válida: ${date}.`);
  }
  const { records } = await readRecords(historyDirectory);
  if (records.some((record) => record.date === date)) {
    return { status: "skipped", date };
  }

  const record = createRecord(await buildSnapshot(datasetDirectory));
  if (record.date !== date) {
    throw new Error(`El conjunto es del ${record.date}, no del ${date}.`);
  }
  // El histórico oficial describe los precios vigentes a las 0:00 del día.
  if (!/ 0?0:00:00$/.test(record.reported_at)) {
    throw new Error(
      `${record.reported_at} no es una fotografía oficial de las 0:00.`,
    );
  }

  await mkdir(historyDirectory, { recursive: true });
  const { status } = await mergeRecord(record, historyDirectory);
  if (status !== "added") {
    throw new Error(`Estado inesperado al recuperar ${date}: ${status}.`);
  }
  await mkdir(outputDirectory, { recursive: true });
  await copyFile(
    path.join(historyDirectory, `${date}.json`),
    path.join(outputDirectory, `${date}.json`),
  );
  return { status, date };
}

async function main() {
  const [datasetDirectory, historyDirectory, outputDirectory, date] =
    process.argv.slice(2);
  if (!datasetDirectory || !historyDirectory || !outputDirectory || !date) {
    throw new Error(USAGE);
  }
  const { status } = await recoverDay({
    datasetDirectory,
    historyDirectory,
    outputDirectory,
    date,
    buildSnapshot: await loadStatisticsBuilder(),
  });
  console.log(
    status === "added"
      ? `${date}: recuperado del histórico oficial de MITECO.`
      : `${date}: ya tenía observación; no se toca.`,
  );
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Error desconocido.",
    );
    process.exitCode = 1;
  }
}
