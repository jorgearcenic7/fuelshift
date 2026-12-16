// Selector aislado: valida ficheros locales y devuelve los bytes, no publica.
import { open, readFile } from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import { validateSource, sha } from "./static-dataset.mjs";

const DAY = 86_400_000;
const MAX_INDEX_BYTES = 16 * 1024 * 1024;
const schema = new URL(
  "../contracts/schemas/charging-discovery-dgt.schema.json",
  import.meta.url,
);
const ajv = new Ajv2020({ validateFormats: false });
let schemaValidation;

function parseOfficialDate(value) {
  const d = Date.parse(value);
  if (!Number.isFinite(d)) throw new Error("Fecha oficial inválida.");
  return d;
}

export async function inspectRipree(directory, { now = new Date() } = {}) {
  const full = await validateSource("recarga", directory, { now });
  const retrieved = parseOfficialDate(full.manifest.retrieved_at);
  let newestLower = -Infinity;
  for (const { bytes } of full.files) {
    const province = JSON.parse(bytes.toString("utf8"));
    for (const site of province.sites)
      for (const point of site.evses) {
        const raw = point.updated_at_local;
        if (
          typeof raw !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
        )
          continue;
        const nominal = Date.parse(`${raw}Z`);
        if (!Number.isFinite(nominal) || nominal - DAY > retrieved) continue;
        newestLower = Math.max(newestLower, nominal - DAY);
      }
  }
  // Cotas de comparación, no fechas atribuidas al conjunto. RIPREE no
  // declara una zona global. Su fecha de descarga no se usa como fecha del dato.
  return {
    source: "ripree",
    generation: full.manifest.generation,
    retrieved,
    lower: newestLower,
    upper: retrieved,
    index: full.indexBytes,
    full,
  };
}

export async function inspectDgt(file, baseline) {
  if (!baseline || baseline.source !== "ripree")
    throw new Error("Falta la referencia RIPREE verificada.");
  const handle = await open(file, "r");
  let index;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 1 || info.size > MAX_INDEX_BYTES) {
      throw new Error("Tamaño de vista DGT fuera del límite.");
    }
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size)
      throw new Error("La vista DGT cambió durante la lectura.");
    index = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  const data = JSON.parse(index.toString("utf8"));
  schemaValidation ??= ajv.compile(JSON.parse(await readFile(schema, "utf8")));
  if (!schemaValidation(data)) throw new Error("Vista DGT fuera del contrato.");
  const official = parseOfficialDate(data.reported_at);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(
      data.reported_at,
    ) ||
    new Date(official).toISOString().slice(0, 19) !==
      data.reported_at.slice(0, 19)
  ) {
    throw new Error("Fecha DGT no canónica.");
  }
  const prior = JSON.parse(baseline.index.toString("utf8"));
  const byId = new Map(prior.sites.map((row) => [row[0], row]));
  const oldProvinces = new Map(
    prior.provinces.map((entry) => [entry.id, entry]),
  );
  const seen = new Set();
  const counts = new Map();
  for (const row of data.sites) {
    const old = byId.get(row.id);
    if (
      !old ||
      seen.has(row.id) ||
      row.province_id !== old[1] ||
      !Object.hasOwn(data.provinces, row.province_id) ||
      data.provinces[row.province_id] !== oldProvinces.get(old[1])?.name ||
      Math.abs(row.latitude - old[2]) > 0.00101 ||
      Math.abs(row.longitude - old[3]) > 0.00101
    ) {
      throw new Error(
        "ID, provincia o ubicación DGT sin continuidad comprobada.",
      );
    }
    seen.add(row.id);
    counts.set(old[1], (counts.get(old[1]) ?? 0) + 1);
  }
  if (
    Object.keys(data.provinces).length !== oldProvinces.size ||
    seen.size * 100 < byId.size * 95 ||
    [...oldProvinces.values()].some(
      (p) => (counts.get(p.id) ?? 0) * 100 < p.site_count * 95,
    )
  ) {
    throw new Error("Cobertura DGT insuficiente.");
  }
  return {
    source: "dgt",
    lower: official,
    upper: official,
    generation: data.generation,
    fingerprint: sha(index),
    index,
  };
}

export async function selectChargingForMap({
  loadPrimary,
  loadDgt,
  previous = null,
  enabled = false,
  now = new Date(),
}) {
  const epoch = +now;
  const attempts = {};
  function usable(candidate, source) {
    if (
      !candidate ||
      candidate.source !== source ||
      !Number.isFinite(epoch) ||
      !Number.isFinite(candidate.lower) ||
      candidate.lower > epoch ||
      epoch - candidate.lower > 2 * DAY ||
      !Number.isFinite(candidate.upper) ||
      candidate.upper > epoch ||
      candidate.upper < candidate.lower
    )
      return false;
    if (!previous) return true;
    return (
      candidate.lower > previous.upper ||
      (candidate.source === previous.source &&
        candidate.lower === previous.lower &&
        candidate.upper === previous.upper &&
        candidate.generation === previous.generation &&
        (!candidate.fingerprint ||
          candidate.fingerprint === previous.fingerprint))
    );
  }
  async function attempt(source, read) {
    try {
      const candidate = await read();
      if (usable(candidate, source)) return candidate;
      attempts[source] =
        "No se acredita actualidad o avance respecto al último conjunto.";
    } catch (error) {
      attempts[source] =
        error instanceof Error ? error.message : "Fuente no disponible.";
    }
    return null;
  }
  const primary = await attempt("ripree", loadPrimary);
  if (primary) return { status: "primary", selected: primary, attempts };
  if (enabled) {
    const discovery = await attempt("dgt", loadDgt);
    if (discovery) return { status: "fallback", selected: discovery, attempts };
  }
  return {
    status: previous ? "retained" : "unavailable",
    selected: previous,
    attempts,
  };
}
