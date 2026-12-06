// Validación y sustitución segura del conjunto de recarga (recarga/). Lo usa
// scripts/prepare-charging-data.mjs y está pensado para reutilizarlo en la
// futura publicación automática: no depende de rutas fijas ni de la consola.
//
// Validar no repite las reglas del pipeline: comprueba cada documento contra
// su esquema de contracts/ (fuente única del formato) y, después, lo que un
// esquema no puede expresar: hashes, tamaños, recuentos, una sola generación
// y que el índice describa exactamente el detalle provincial.
//
// Admite los contratos 1.1.0 y 1.2.0 (ADR 0011, D3). Cada conjunto se valida
// con los esquemas exactos de la versión de su manifiesto; nunca con uno
// permisivo común. Los bytes se copian tal cual: no se migra nada en disco.

import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import Ajv2020 from "ajv/dist/2020.js";

const SCHEMAS = new URL("../contracts/schemas/", import.meta.url);
// Versión → sufijo de sus esquemas. 1.1.0 conserva sus archivos originales.
const SCHEMA_SUFFIX = { "1.1.0": "", "1.2.0": ".v1.2" };
/** Versiones del contrato de recarga que aceptan los lectores. */
export const CHARGING_SCHEMA_VERSIONS = Object.freeze(
  Object.keys(SCHEMA_SUFFIX),
);
// Igual que INDEX_COORDINATE_DECIMALS del pipeline: el índice redondea a 5.
const COORDINATE_TOLERANCE = 0.5e-5 + 1e-9;

export class ChargingDatasetError extends Error {}

const fail = (message) => {
  throw new ChargingDatasetError(message);
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// --- Rutas físicas -------------------------------------------------------

const samePathCase = (value) =>
  process.platform === "win32" ? value.toLowerCase() : value;

function isInside(parent, child) {
  const relative = path.relative(samePathCase(parent), samePathCase(child));
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

async function lstatOrNull(candidate) {
  try {
    return await lstat(candidate);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Exige que `target` esté dentro de `root` sin atravesar enlaces: ningún
 * componente existente entre ambos puede ser un enlace simbólico ni una
 * junction de Windows (Node las presenta como enlaces simbólicos), y la ruta
 * física del último componente existente sigue dentro de `root`. Así una
 * comprobación léxica no deja sustituir ni borrar carpetas exteriores.
 */
export async function assertPhysicalPath(root, target, label) {
  if (!isInside(root, target)) fail(`${label} debe estar dentro de ${root}.`);
  const physicalRoot = await realpath(root);
  let current = root;
  let deepest = root;
  for (const part of path.relative(root, target).split(path.sep)) {
    current = path.join(current, part);
    const stats = await lstatOrNull(current);
    if (!stats) break;
    if (stats.isSymbolicLink()) {
      fail(`${label}: ${current} es un enlace o una junction; no se admite.`);
    }
    deepest = current;
  }
  if (deepest !== root && !isInside(physicalRoot, await realpath(deepest))) {
    fail(`${label}: la ruta física sale de ${root}.`);
  }
}

async function assertRealDirectory(candidate, label) {
  const stats = await lstatOrNull(candidate);
  if (!stats || stats.isSymbolicLink() || !stats.isDirectory()) {
    fail(`${label} no es una carpeta real.`);
  }
}

// --- Contrato --------------------------------------------------------------

let validators;

async function contractValidators(version) {
  if (validators) return validators[version];
  const ajv = new Ajv2020({ allErrors: true });
  // Los esquemas declaran formatos; se comprueban los dos que usan.
  ajv.addFormat(
    "date-time",
    (value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(
        value,
      ) && !Number.isNaN(Date.parse(value)),
  );
  ajv.addFormat("uri", (value) => {
    try {
      return Boolean(new URL(value).protocol);
    } catch {
      return false;
    }
  });
  const compile = async (name) =>
    ajv.compile(
      JSON.parse(
        await readFile(new URL(`${name}.schema.json`, SCHEMAS), "utf8"),
      ),
    );
  const compiled = {};
  for (const [schemaVersion, suffix] of Object.entries(SCHEMA_SUFFIX)) {
    compiled[schemaVersion] = {
      manifest: await compile(`charging-manifest${suffix}`),
      index: await compile(`charging-index${suffix}`),
      province: await compile(`charging-province${suffix}`),
    };
  }
  validators = compiled;
  return validators[version];
}

/** Versión declarada por un documento, o fallo si no es una admitida. */
function schemaVersionOf(document, label) {
  const version = document?.schema_version;
  // Solo textos: Object.hasOwn convertiría ["1.1.0"] en la clave "1.1.0".
  if (typeof version !== "string" || !Object.hasOwn(SCHEMA_SUFFIX, version)) {
    fail(
      `${label} declara una versión de contrato no admitida: ${JSON.stringify(version ?? null)}.`,
    );
  }
  return version;
}

function sameVersion(document, version, label) {
  if (document?.schema_version !== version) {
    fail(
      `${label} no es de la misma versión de contrato que el manifiesto (${version}).`,
    );
  }
}

// Decimal exacto como fracción entera: "12.50" → { units: 1250n, scale: 2 }.
function exactDecimal(text) {
  const [whole, fraction = ""] = text.split(".");
  return { units: BigInt(whole + fraction), scale: fraction.length };
}

/**
 * Estado de coherencia que corresponde a un conector, con la regla del
 * pipeline: en DC con tensión e intensidad, incoherente si
 * P > 1,1 × V × A / 1000. Se compara con enteros para no depender de la coma
 * flotante: 10000·P > 11·V·A, con P y A llevados a la misma escala.
 *
 * Una tensión o intensidad cero ("0", "0.00") no es una medida sino un hueco
 * del registro: V × A = 0 haría incoherente cualquier potencia. Se trata como
 * dato insuficiente (`unverified`), igual que un valor ausente.
 */
export function powerConsistencyOf(connector) {
  const { power_type, max_voltage_v, max_amperage_a, max_power_kw } = connector;
  if (power_type !== "DC" || max_voltage_v === null || max_amperage_a === null)
    return "unverified";
  const power = exactDecimal(max_power_kw);
  const amperage = exactDecimal(max_amperage_a);
  if (max_voltage_v === 0 || amperage.units === 0n) return "unverified";
  const left = 10000n * power.units * 10n ** BigInt(amperage.scale);
  const right =
    11n * BigInt(max_voltage_v) * amperage.units * 10n ** BigInt(power.scale);
  return left > right ? "inconsistent" : "consistent";
}

function checkSchema(validate, document, label) {
  if (!validate(document)) {
    const [first] = validate.errors ?? [];
    fail(
      `${label} no cumple su contrato: ${first?.instancePath || "/"} ${first?.message ?? ""}`.trim(),
    );
  }
}

async function readRegularFile(root, relativeFile) {
  const file = path.join(root, ...relativeFile.split("/"));
  // También las carpetas intermedias (provinces/): ninguna puede ser un enlace.
  await assertPhysicalPath(root, file, relativeFile);
  const stats = await lstatOrNull(file);
  if (!stats || stats.isSymbolicLink() || !stats.isFile()) {
    fail(`${relativeFile} no es un archivo normal.`);
  }
  const bytes = await readFile(file);
  try {
    return { bytes, value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    fail(`${relativeFile} no es JSON válido.`);
  }
}

function checkFile(entry, bytes, label) {
  if (bytes.length !== entry.bytes) fail(`No coincide el tamaño de ${label}.`);
  if (sha256(bytes) !== entry.sha256) fail(`No coincide el hash de ${label}.`);
}

// En 1.2.0 el estado forma parte de la clave: un grupo del índice describe
// conectores que comparten los seis valores, no una mezcla de estados.
const groupKey = (standard, powerType, kw, inconsistent, state = "") =>
  `${standard}|${powerType}|${kw}|${inconsistent ? 1 : 0}|${state}`;

/** Lo que el índice debe decir de un emplazamiento, sacado de su detalle. */
function expectedRow(site, provinceId, version) {
  const groups = new Map();
  for (const evse of site.evses) {
    for (const connector of evse.connectors) {
      const key = groupKey(
        connector.standard,
        connector.power_type,
        Number(connector.max_power_kw),
        connector.power_inconsistent,
        version === "1.1.0" ? "" : connector.power_consistency,
      );
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
  }
  return { provinceId, site, groups };
}

function checkRow(row, expected, index, version) {
  const [
    id,
    provinceId,
    latitude,
    longitude,
    name,
    operator,
    municipality,
    address,
    evseCount,
    groups,
  ] = row;
  const { site } = expected;
  const decoded = new Map();
  for (const [standard, powerType, kw, count, inconsistent, state] of groups) {
    const key = groupKey(
      index.standards[standard],
      index.power_types[powerType],
      kw,
      inconsistent,
      version === "1.1.0" ? "" : state,
    );
    if (decoded.has(key))
      fail(`Grupo de conectores repetido en el índice: ${id}.`);
    decoded.set(key, count);
  }
  const same =
    provinceId === expected.provinceId &&
    Math.abs(latitude - site.location.latitude) <= COORDINATE_TOLERANCE &&
    Math.abs(longitude - site.location.longitude) <= COORDINATE_TOLERANCE &&
    name === site.name &&
    index.operators[operator] === site.operator.name &&
    index.municipalities[municipality] === site.municipality &&
    address === site.address &&
    evseCount === site.evses.length &&
    decoded.size === expected.groups.size &&
    [...expected.groups].every(([key, count]) => decoded.get(key) === count);
  if (!same) fail(`El índice contradice el detalle provincial de ${id}.`);
}

/**
 * Valida un conjunto completo antes de sustituir el último válido. Devuelve
 * los bytes leídos para copiarlos tal cual, sin volver a leer el origen.
 */
export async function validateChargingDataset(source) {
  const { bytes: manifestBytes, value: manifest } = await readRegularFile(
    source,
    "manifest.json",
  );
  // Versión desconocida: rechazo antes de elegir esquemas, sin ninguno común.
  const schemaVersion = schemaVersionOf(manifest, "manifest.json");
  const schemas = await contractValidators(schemaVersion);
  checkSchema(schemas.manifest, manifest, "manifest.json");
  const { generation } = manifest;

  const { bytes: indexBytes, value: index } = await readRegularFile(
    source,
    manifest.index.file,
  );
  checkFile(manifest.index, indexBytes, "index.json");
  sameVersion(index, schemaVersion, "index.json");
  checkSchema(schemas.index, index, "index.json");
  if (index.generation !== generation)
    fail("El índice no es de la misma generación que el manifiesto.");
  if (index.retrieved_at !== manifest.retrieved_at)
    fail("El índice y el manifiesto no son de la misma descarga.");

  const declared = (entries) =>
    entries.map((p) => `${p.id}:${p.file}:${p.name}:${p.site_count}`).join("|");
  if (
    manifest.province_count !== manifest.provinces.length ||
    declared(index.provinces) !== declared(manifest.provinces)
  ) {
    fail("El índice y el manifiesto no declaran las mismas provincias.");
  }

  const files = [];
  const expected = new Map();
  const evseIds = new Set();
  let evseCount = 0;
  let connectorCount = 0;
  for (const entry of manifest.provinces) {
    const { bytes, value } = await readRegularFile(source, entry.file);
    checkFile(entry, bytes, entry.file);
    sameVersion(value, schemaVersion, entry.file);
    checkSchema(schemas.province, value, entry.file);
    if (value.generation !== generation)
      fail(`${entry.file} no es de la misma generación.`);
    if (value.province.id !== entry.id || value.province.name !== entry.name) {
      fail(`${entry.file} no corresponde a la provincia ${entry.id}.`);
    }
    if (value.sites.length !== entry.site_count)
      fail(`Recuento de emplazamientos incorrecto en ${entry.file}.`);
    let provinceEvses = 0;
    for (const site of value.sites) {
      if (expected.has(site.id)) fail(`Emplazamiento repetido: ${site.id}.`);
      expected.set(site.id, expectedRow(site, entry.id, schemaVersion));
      for (const evse of site.evses) {
        if (evseIds.has(evse.id)) fail(`EVSE repetido: ${evse.id}.`);
        evseIds.add(evse.id);
        // El esquema fija la forma; la comparación numérica exacta va aquí.
        // 1.1.0 se acepta como antes: su booleano no se recalcula.
        if (schemaVersion !== "1.1.0") {
          for (const connector of evse.connectors) {
            if (connector.power_consistency !== powerConsistencyOf(connector)) {
              fail(
                `${entry.file}: estado de potencia incorrecto en ${evse.id}/${connector.id}.`,
              );
            }
          }
        }
        connectorCount += evse.connectors.length;
      }
      provinceEvses += site.evses.length;
    }
    if (provinceEvses !== entry.evse_count)
      fail(`Recuento de EVSE incorrecto en ${entry.file}.`);
    evseCount += provinceEvses;
    files.push({ file: entry.file, bytes });
  }
  if (
    expected.size !== manifest.site_count ||
    evseCount !== manifest.evse_count ||
    connectorCount !== manifest.connector_count
  ) {
    fail(
      "Los totales del manifiesto no coinciden con los archivos provinciales.",
    );
  }

  if (
    index.site_count !== manifest.site_count ||
    index.sites.length !== manifest.site_count
  ) {
    fail("El índice no tiene todos los emplazamientos.");
  }
  const seen = new Set();
  for (const row of index.sites) {
    if (seen.has(row[0]))
      fail(`Emplazamiento repetido en el índice: ${row[0]}.`);
    seen.add(row[0]);
    const site = expected.get(row[0]);
    if (!site)
      fail(
        `El índice incluye ${row[0]}, que no está en ningún archivo provincial.`,
      );
    checkRow(row, site, index, schemaVersion);
  }

  return {
    manifestBytes,
    indexBytes,
    files,
    siteCount: manifest.site_count,
    generation,
    schemaVersion,
  };
}

// --- Sustitución -------------------------------------------------------------

/**
 * Sustituye `destination` por el conjunto validado de una sola vez. Todas las
 * carpetas que se renombran o borran se comprueban justo antes: deben ser
 * carpetas reales dentro de `root`, nunca enlaces ni junctions.
 */
export async function replaceChargingDataset(root, destination, validated) {
  return replaceStaticDataset(root, destination, validated);
}

// Misma sustitución física para los conjuntos completos del publicador.
export async function replaceStaticDataset(root, destination, validated) {
  await assertPhysicalPath(root, destination, "El destino");
  const parent = path.dirname(destination);
  await mkdir(parent, { recursive: true });
  await assertPhysicalPath(root, destination, "El destino");
  await assertRealDirectory(parent, "La carpeta del destino");

  const temporary = await mkdtemp(path.join(parent, ".recarga-staging-"));
  const backup = path.join(
    parent,
    `.recarga-backup-${process.pid}-${Date.now()}`,
  );
  if (await lstatOrNull(backup)) fail(`Ya existe ${backup}.`);
  try {
    await mkdir(path.join(temporary, "provinces"));
    await writeFile(
      path.join(temporary, "manifest.json"),
      validated.manifestBytes,
    );
    if (validated.indexBytes) {
      await writeFile(path.join(temporary, "index.json"), validated.indexBytes);
    }
    for (const { file, bytes } of validated.files) {
      await assertPhysicalPath(temporary, path.resolve(temporary, file), file);
      await mkdir(path.dirname(path.join(temporary, file)), {
        recursive: true,
      });
      await writeFile(path.join(temporary, ...file.split("/")), bytes);
    }
    const previous = await lstatOrNull(destination);
    if (previous) await assertRealDirectory(destination, "El destino");
    if (previous) await rename(destination, backup);
    try {
      await rename(temporary, destination);
    } catch (error) {
      if (previous && (await lstatOrNull(backup)))
        await rename(backup, destination);
      throw error;
    }
    if (previous) {
      await assertRealDirectory(backup, "La copia anterior");
      await rm(backup, { recursive: true, force: true });
    }
  } catch (error) {
    const leftover = await lstatOrNull(temporary);
    if (leftover && !leftover.isSymbolicLink() && leftover.isDirectory()) {
      await rm(temporary, { recursive: true, force: true });
    }
    throw error;
  }
}
