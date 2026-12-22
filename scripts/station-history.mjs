// Histórico de 90 días por gasolinera (ADR 0019).
//
// - record:  crea estaciones/AAAA-MM-DD.json con el precio de cada estación a
//            partir de out/data (MITECO + estadisticas.json). Un precio por
//            día: el primero que se observa (de madrugada, en el primer
//            despliegue), para que la rama crezca un archivo al día. Conserva
//            solo los 90 últimos días.
// - publish: agrupa los días por provincia en out/data/historico/estaciones/NN.json.
// - restore: si la rama no está disponible, rehace los días que falten desde
//            la copia publicada en producción.
// - export:  copia el registro del día para entregarlo al job que guarda.
// - persist: guarda los registros entregados en la rama data/historico, con
//            push normal y reintentos, y retira los de más de 90 días.

import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const SCHEMA_VERSION = "1.0.0";
export const FUELS = ["gasoline_95_e5", "diesel_a", "gasoline_98_e5"];
export const WINDOW_DAYS = 90;
const RECORD_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const MAX_RECORD_BYTES = 2_000_000;
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

function fail(message) {
  throw new Error(message);
}

const isDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** Precio de MITECO («1.459») en milésimas de euro; `null` si no hay. */
export function toMilli(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 10) return null;
  return Math.round(number * 1000);
}

export function validateStationRecord(record) {
  if (!record || typeof record !== "object") fail("Registro no válido.");
  if (record.schema_version !== SCHEMA_VERSION) fail("Versión no admitida.");
  if (!isDate(record.date)) fail("Fecha no válida.");
  if (Number.isNaN(Date.parse(record.retrieved_at)))
    fail("retrieved_at no válido.");
  if (typeof record.reported_at !== "string" || !record.reported_at)
    fail("reported_at no válido.");
  if (JSON.stringify(record.fuels) !== JSON.stringify(FUELS))
    fail("Combustibles no admitidos.");
  const prices = record.prices;
  if (!prices || typeof prices !== "object" || Array.isArray(prices))
    fail("Faltan los precios.");
  const ids = Object.keys(prices);
  if (ids.length === 0) fail("Sin estaciones.");
  for (const id of ids) {
    const row = prices[id];
    if (
      !/^\d{1,8}$/.test(id) ||
      !Array.isArray(row) ||
      row.length !== FUELS.length ||
      row.every((value) => value === null) ||
      !row.every(
        (value) =>
          value === null ||
          (Number.isInteger(value) && value > 0 && value <= 10_000),
      )
    )
      fail(`Precios no válidos en la estación ${id}.`);
  }
  return record;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

/** Lee out/data/miteco: estaciones por provincia. */
export async function readStations(outData) {
  const manifest = await readJson(
    path.join(outData, "miteco", "manifest.json"),
  );
  const provinces = [];
  for (const entry of manifest.provinces) {
    const { stations } = await readJson(
      path.join(outData, "miteco", entry.file),
    );
    provinces.push({ id: entry.id, stations });
  }
  return provinces;
}

export function createStationRecord(provinces, snapshot) {
  const date = String(snapshot?.reported_at?.local ?? "").slice(0, 10);
  const prices = {};
  for (const { stations } of provinces)
    for (const station of stations) {
      const row = FUELS.map((fuel) => toMilli(station.fuels?.[fuel]));
      if (row.some((value) => value !== null)) prices[station.id] = row;
    }
  return validateStationRecord({
    schema_version: SCHEMA_VERSION,
    date,
    retrieved_at: snapshot?.retrieved_at,
    reported_at: snapshot?.reported_at?.raw,
    fuels: FUELS,
    prices,
  });
}

export async function readStationRecords(directory) {
  let names;
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error?.code === "ENOENT") return { records: [], invalid: [] };
    throw error;
  }
  const records = [];
  const invalid = [];
  for (const name of names.sort()) {
    const match = RECORD_FILE.exec(name);
    if (!match) continue;
    try {
      const bytes = await readFile(path.join(directory, name));
      if (bytes.byteLength > MAX_RECORD_BYTES) fail("Demasiado grande.");
      const record = validateStationRecord(JSON.parse(bytes.toString("utf8")));
      if (record.date !== match[1]) fail(`Contiene la fecha ${record.date}.`);
      records.push(record);
    } catch (error) {
      invalid.push({ file: name, reason: error.message });
    }
  }
  return { records, invalid };
}

async function writeAtomic(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/** Días que sobran por la ventana, del más antiguo al más reciente. */
export function expiredDates(dates, windowDays = WINDOW_DAYS) {
  return [...dates].sort().slice(0, Math.max(0, dates.length - windowDays));
}

async function pruneDirectory(directory) {
  const { records } = await readStationRecords(directory);
  const expired = expiredDates(records.map(({ date }) => date));
  for (const date of expired) await rm(path.join(directory, `${date}.json`));
  return expired;
}

/** Guarda el día si aún no existe y aplica la ventana de 90 días. */
export async function recordStations(outData, directory) {
  const snapshot = await readJson(path.join(outData, "estadisticas.json"));
  const record = createStationRecord(await readStations(outData), snapshot);
  const file = path.join(directory, `${record.date}.json`);
  let status = "added";
  try {
    await readFile(file);
    status = "kept";
  } catch {
    await writeAtomic(file, JSON.stringify(record));
  }
  const expired = await pruneDirectory(directory);
  return { date: record.date, status, expired };
}

/** Series de 90 días por provincia para la ficha. */
export function buildProvinceSeries(records, provinces) {
  const sorted = [...records]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-WINDOW_DAYS);
  const dates = sorted.map(({ date }) => date);
  return provinces.map(({ id, stations }) => {
    const series = {};
    for (const station of stations) {
      const rows = FUELS.map((_, fuelIndex) =>
        sorted.map((record) => record.prices[station.id]?.[fuelIndex] ?? null),
      );
      if (rows.some((row) => row.some((value) => value !== null)))
        series[station.id] = rows;
    }
    return {
      schema_version: SCHEMA_VERSION,
      province_id: id,
      fuels: FUELS,
      dates,
      stations: series,
    };
  });
}

export async function publishStations(directory, outData, output) {
  const { records, invalid } = await readStationRecords(directory);
  if (invalid.length > 0)
    console.warn(
      `Registros por estación apartados: ${invalid.map(({ file }) => file).join(", ")}.`,
    );
  const provinces = await readStations(outData);
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  for (const file of buildProvinceSeries(records, provinces))
    await writeFile(
      path.join(output, `${file.province_id}.json`),
      JSON.stringify(file),
    );
  return { days: records.length, provinces: provinces.length };
}

/**
 * Rehace los días que falten desde las series publicadas. Solo recupera días
 * completos: los de una provincia que no se pueda leer se dejan sin rehacer.
 */
export async function restoreFromSite(
  baseUrl,
  provinceIds,
  directory,
  fetchImpl = fetch,
) {
  const { records } = await readStationRecords(directory);
  const present = new Set(records.map(({ date }) => date));
  const byDate = new Map();
  for (const id of provinceIds) {
    const response = await fetchImpl(new URL(`${id}.json`, baseUrl));
    if (!response.ok) return { restored: [] };
    const file = await response.json();
    if (
      file?.schema_version !== SCHEMA_VERSION ||
      JSON.stringify(file.fuels) !== JSON.stringify(FUELS) ||
      !Array.isArray(file.dates)
    )
      return { restored: [] };
    file.dates.forEach((date, index) => {
      if (!isDate(date) || present.has(date)) return;
      const prices = byDate.get(date) ?? {};
      for (const [stationId, rows] of Object.entries(file.stations ?? {})) {
        const row = rows.map((values) => values?.[index] ?? null);
        if (row.some((value) => value !== null)) prices[stationId] = row;
      }
      byDate.set(date, prices);
    });
  }
  const restored = [];
  for (const [date, prices] of byDate) {
    try {
      const record = validateStationRecord({
        schema_version: SCHEMA_VERSION,
        date,
        retrieved_at: `${date}T00:00:00Z`,
        reported_at: "recuperado de la copia publicada",
        fuels: FUELS,
        prices,
      });
      await writeAtomic(
        path.join(directory, `${date}.json`),
        JSON.stringify(record),
      );
      restored.push(date);
    } catch {
      // Un día incompleto o inválido no se rehace.
    }
  }
  return { restored: restored.sort() };
}

/** Entrega solo los registros que falten en la rama (los nuevos del día). */
export async function exportStations(directory, output, onlyDate) {
  const { records } = await readStationRecords(directory);
  await mkdir(output, { recursive: true });
  const chosen = records.filter(({ date }) => !onlyDate || date === onlyDate);
  for (const { date } of chosen)
    await copyFile(
      path.join(directory, `${date}.json`),
      path.join(output, `${date}.json`),
    );
  return chosen.length;
}

function git(repo) {
  return (args, { allowFailure = false } = {}) => {
    const result = spawnSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && !allowFailure)
      fail(`git ${args[0]} falló: ${result.stderr.trim()}`);
    return result;
  };
}

/** Guarda en data/historico los registros nuevos y retira los caducados. */
export async function persistStations({
  repo,
  source,
  remote = "origin",
  branch = "data/historico",
  attempts = 3,
}) {
  if (!/^data\/[a-z0-9-]+$/.test(branch)) fail("Rama no válida.");
  const { records, invalid } = await readStationRecords(source);
  if (invalid.length > 0) fail("Registros no válidos para guardar.");
  if (records.length === 0) return { saved: [], removed: [] };
  const run = git(repo);
  const tracking = `refs/remotes/${remote}/${branch}`;
  const target = path.join(repo, "estaciones");
  let lastError = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    run(["fetch", "--no-tags", remote, `+refs/heads/${branch}:${tracking}`]);
    run(["switch", "--quiet", "--discard-changes", "-C", branch, tracking]);
    const saved = [];
    for (const record of records) {
      const file = path.join(target, `${record.date}.json`);
      try {
        await readFile(file);
      } catch {
        await writeAtomic(file, JSON.stringify(record));
        saved.push(record.date);
      }
    }
    const removed = await pruneDirectory(target);
    if (saved.length === 0 && removed.length === 0)
      return { saved, removed, attempts: attempt };
    run(["add", "--all", "--", "estaciones"]);
    run([
      "-c",
      `user.name=${BOT_NAME}`,
      "-c",
      `user.email=${BOT_EMAIL}`,
      "commit",
      "--quiet",
      "-m",
      `chore(historico): precios por estación del ${saved.join(", ") || "día"}${removed.length ? ` y retirar ${removed.length} día(s) de más de ${WINDOW_DAYS}` : ""}`,
    ]);
    const pushed = run(
      ["push", "--quiet", remote, `HEAD:refs/heads/${branch}`],
      {
        allowFailure: true,
      },
    );
    if (pushed.status === 0) return { saved, removed, attempts: attempt };
    lastError = pushed.stderr.trim();
  }
  fail(`No se pudo guardar en ${branch}: ${lastError}`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "record") {
    const result = await recordStations(args[0], args[1]);
    console.log(
      `Histórico por estación: ${result.date} ${result.status === "added" ? "registrado" : "ya estaba"}; retirados ${result.expired.length}.`,
    );
    if (process.env.GITHUB_OUTPUT)
      await writeFile(process.env.GITHUB_OUTPUT, `date=${result.date}\n`, {
        flag: "a",
      });
  } else if (command === "publish") {
    const result = await publishStations(args[0], args[1], args[2]);
    console.log(
      `Histórico por estación publicado: ${result.days} días en ${result.provinces} provincias.`,
    );
  } else if (command === "restore") {
    const manifest = await readJson(
      path.join(args[1], "miteco", "manifest.json"),
    );
    const { restored } = await restoreFromSite(
      args[0],
      manifest.provinces.map(({ id }) => id),
      args[2],
    );
    console.log(`Días por estación recuperados del sitio: ${restored.length}.`);
  } else if (command === "export") {
    const count = await exportStations(args[0], args[1], args[2]);
    console.log(`Registros por estación entregados: ${count}.`);
  } else if (command === "persist") {
    const result = await persistStations({ repo: args[0], source: args[1] });
    console.log(
      `Histórico por estación guardado: ${result.saved.length} nuevos, ${result.removed.length} retirados.`,
    );
  } else {
    fail("Uso: station-history.mjs record|publish|restore|export|persist …");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
