// Recuperación de conjuntos completos. Nunca modifica fechas ni completa una
// descarga nueva con provincias de otra generación. Solo sustituye tras validar.
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import {
  assertPhysicalPath,
  replaceStaticDataset,
  validateChargingDataset,
} from "./charging-dataset.mjs";
import { validatePublishedManifest } from "./fetch-published-manifest.mjs";

const SOURCE_LIMIT = 32 * 1024 * 1024;
const CHARGING_LIMIT = 64 * 1024 * 1024;
const sourceLimit = (source) =>
  source === "recarga" ? CHARGING_LIMIT : SOURCE_LIMIT;
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = (bytes) => JSON.parse(bytes.toString("utf8"));
const fail = (message) => {
  throw new Error(message);
};
export const SOURCE_URL =
  "https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestres/";
export const RIPREE_URL =
  "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/GenerarExcel";
const CATALOG =
  "https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/";

const GEO_XLS_URL =
  "https://geoportalgasolineras.es/geoportal/resources/files/preciosEESS_es.xls";
const GEO_CATALOG_URL =
  "https://datos.gob.es/es/catalogo/e05068001-instalaciones-de-suministro-de-combustibles-a-vehiculos-con-venta-publica";

export function siteOrigin(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    fail("Se exige un origen HTTPS sin credenciales.");
  return url.origin;
}

export function checkDate(value, now = new Date(), maxAgeHours = Infinity) {
  const age = (+now - Date.parse(value)) / 3_600_000;
  if (!Number.isFinite(age) || age < -0.25 || age > maxAgeHours)
    fail("Fecha inválida, futura o caducada.");
  return age;
}

export async function boundedGet(
  url,
  { fetchImpl = fetch, maxBytes = SOURCE_LIMIT, missing = false } = {},
) {
  const response = await fetchImpl(url, {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: "application/json" },
  });
  if (response.status === 404 && missing) return null;
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0].trim() !==
      "application/json"
  )
    fail(
      `Respuesta no válida de ${new URL(url).pathname}: HTTP ${response.status}.`,
    );
  if (
    Number(response.headers.get("content-length")) > maxBytes ||
    !response.body
  )
    fail("Respuesta demasiado grande o vacía.");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      fail("Respuesta demasiado grande.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size);
}

let fuelSchemas;
async function validateFuel(directory) {
  if (!fuelSchemas) {
    const ajv = new Ajv2020({ allErrors: true });
    fuelSchemas = await Promise.all(
      ["miteco-manifest", "miteco-province"].map(async (name) =>
        ajv.compile(
          json(
            await readFile(
              new URL(
                `../contracts/schemas/${name}.schema.json`,
                import.meta.url,
              ),
            ),
          ),
        ),
      ),
    );
  }
  const manifestBytes = await regular(directory, "manifest.json");
  const manifest = validatePublishedManifest(manifestBytes);
  if (!fuelSchemas[0](manifest))
    fail("Manifiesto de carburantes fuera de contrato.");
  const ids = new Set();
  const provinces = new Set();
  const files = [];
  for (const entry of manifest.provinces) {
    if (entry.file !== `provinces/${entry.id}.json` || provinces.has(entry.id))
      fail("Provincia repetida o ruta incorrecta.");
    provinces.add(entry.id);
    const bytes = await regular(directory, entry.file);
    if (entry.bytes !== bytes.length || entry.sha256 !== sha(bytes))
      fail(`Hash/tamaño incorrecto: ${entry.file}.`);
    const province = json(bytes);
    if (
      !fuelSchemas[1](province) ||
      province.province.id !== entry.id ||
      province.province.name !== entry.name ||
      province.stations.length !== entry.station_count
    )
      fail(`Contrato/provincia incorrecta: ${entry.file}.`);
    for (const station of province.stations) {
      if (ids.has(station.id)) fail("Estación duplicada.");
      ids.add(station.id);
    }
    files.push({ file: entry.file, bytes });
  }
  if (ids.size !== manifest.station_count)
    fail("Recuento de estaciones incorrecto.");
  return { manifestBytes, files };
}

async function regular(root, file) {
  await assertPhysicalPath(path.resolve(root), path.resolve(root, file), file);
  const bytes = await readFile(path.join(root, file));
  if (bytes.length > SOURCE_LIMIT) fail("Archivo demasiado grande.");
  return bytes;
}

export async function validateSource(
  source,
  directory,
  {
    now = new Date(),
    maxAgeHours = Infinity,
    fuelProfile = "miteco-rest",
  } = {},
) {
  if (!["miteco", "recarga"].includes(source)) fail("Fuente desconocida.");
  if (
    !["miteco-rest", "geoportal-shadow"].includes(fuelProfile) ||
    (source !== "miteco" && fuelProfile !== "miteco-rest")
  )
    fail("Perfil de carburantes no permitido.");
  const result =
    source === "recarga"
      ? await validateChargingDataset(directory)
      : await validateFuel(directory);
  const manifest = json(result.manifestBytes);
  checkDate(manifest.retrieved_at, now, maxAgeHours);
  if (source === "recarga") {
    // El productor escribe claves ordenadas y números JSON con la precisión de
    // Python. Se conservan sus lexemas (2.0 no debe convertirse en 2 en JS).
    const digest = createHash("sha256");
    for (const [position, entry] of manifest.provinces.entries()) {
      const text = result.files[position].bytes
        .toString("utf8")
        .replace(/("(?:\\.|[^"\\])*")|\s+/g, (match, quoted) => quoted ?? "");
      const document = text.replace(/^\{"generation":"[a-f0-9]{20}",/, "{");
      if (text === document)
        fail("La provincia no usa la serialización canónica del productor.");
      digest.update(entry.id).update(document);
    }
    if (digest.digest("hex").slice(0, 20) !== manifest.generation)
      fail("La generación no corresponde al contenido provincial.");
    const origin = manifest.sources.ripree;
    if (
      origin.url !== RIPREE_URL ||
      origin.catalog !== `${CATALOG}6ee8d46f-93bd-478f-8e29-3ba4f6d8405c` ||
      origin.license?.id !== "CC-BY-4.0" ||
      origin.license?.url !== "https://creativecommons.org/licenses/by/4.0/"
    )
      fail("Procedencia RIPREE inválida.");
    const reve = manifest.sources.reve;
    const evses = result.files.flatMap((file) =>
      json(file.bytes).sites.flatMap((site) => site.evses),
    );
    if (reve === null) {
      if (evses.some((evse) => evse.reve != null))
        fail("REVE sin procedencia declarada.");
    } else {
      if (
        reve.attribution !== "Red Eléctrica de España (REE), Mapa REVE" ||
        reve.documentation !== "https://www.mapareve.es/docs/api/external/v1" ||
        reve.commercial_use !== false ||
        reve.license !== null ||
        reve.synced_at["connectors/tariffs"] === null ||
        reve.synced_at.locations === null ||
        !evses.length ||
        evses.some((evse) => evse.reve == null)
      )
        fail("Procedencia o cobertura REVE inválida.");
      checkDate(reve.as_of, now);
      for (const date of Object.values(reve.synced_at))
        if (date !== null) checkDate(date, now);
    }
  } else {
    // Solo la validación aislada pide el perfil Geoportal; los flujos de
    // recuperación y publicación no lo habilitan y siguen exigiendo MITECO REST.
    const expectedUrl =
      fuelProfile === "geoportal-shadow" ? GEO_XLS_URL : SOURCE_URL;
    const expectedCatalog =
      fuelProfile === "geoportal-shadow"
        ? GEO_CATALOG_URL
        : `${CATALOG}902a266d-5ba2-4735-a378-45818ba5a4f4`;
    const origin = manifest.source;
    if (
      origin.url !== expectedUrl ||
      origin.catalog !== expectedCatalog ||
      (fuelProfile === "geoportal-shadow" &&
        origin.documentation !== GEO_CATALOG_URL) ||
      origin.license.id !== "CC-BY-4.0" ||
      origin.license.url !== "https://creativecommons.org/licenses/by/4.0/"
    )
      fail("Procedencia de carburantes inválida para el perfil solicitado.");
  }
  const all = [
    { file: "manifest.json", bytes: result.manifestBytes },
    ...result.files,
  ];
  if (result.indexBytes)
    all.push({ file: "index.json", bytes: result.indexBytes });
  if (
    all.reduce((total, item) => total + item.bytes.length, 0) >
    sourceLimit(source)
  )
    fail("Conjunto por encima del presupuesto de la fuente.");
  return { ...result, manifest, all, fingerprint: sha(result.manifestBytes) };
}

export async function readReceipt(site, options = {}) {
  const bytes = await boundedGet(`${siteOrigin(site)}/data/publication.json`, {
    ...options,
    maxBytes: 2 * 1024 * 1024,
    missing: true,
  });
  if (bytes === null) return null; // Migración desde el publicador anterior.
  const receipt = json(bytes);
  if (
    receipt.version !== 1 ||
    typeof receipt.id !== "string" ||
    !receipt.sources?.miteco ||
    !Array.isArray(receipt.files)
  )
    fail("Recibo de publicación no válido.");
  return receipt;
}

export async function downloadSource(
  source,
  site,
  workspace,
  { fetchImpl = fetch, now = new Date(), onReceipt } = {},
) {
  const origin = siteOrigin(site);
  const before = await readReceipt(site, { fetchImpl });
  onReceipt?.(before);
  const expected = before?.sources[source];
  const bytes = await boundedGet(`${origin}/data/${source}/manifest.json`, {
    fetchImpl,
    maxBytes: 1024 * 1024,
    missing: source === "recarga",
  });
  if (bytes === null) {
    if (expected) fail("Falta una fuente ya publicada.");
    return null;
  }
  if (before && (!expected || expected.manifest_sha256 !== sha(bytes)))
    fail("La publicación cambió o el manifiesto no coincide con su recibo.");
  const manifest = json(bytes);
  const entries = [...(manifest.provinces ?? [])];
  if (source === "recarga") entries.push(manifest.index);
  if (!entries.length || entries.length > 53)
    fail("Lista de archivos inválida.");
  const temporary = await mkdtemp(path.join(workspace, ".source-download-"));
  try {
    await mkdir(path.join(temporary, "provinces"));
    await writeFile(path.join(temporary, "manifest.json"), bytes);
    let total = bytes.length;
    for (const entry of entries) {
      if (
        !entry ||
        !/^(?:index\.json|provinces\/\d{2}\.json)$/.test(entry.file) ||
        !Number.isSafeInteger(entry.bytes) ||
        entry.bytes <= 0 ||
        entry.bytes > SOURCE_LIMIT
      )
        fail("Referencia de archivo no permitida.");
      total += entry.bytes;
      if (total > sourceLimit(source))
        fail("Presupuesto de descarga excedido.");
      const body = await boundedGet(`${origin}/data/${source}/${entry.file}`, {
        fetchImpl,
        maxBytes: entry.bytes,
      });
      await writeFile(path.join(temporary, entry.file), body);
    }
    const result = await validateSource(source, temporary, { now });
    const after = await readReceipt(site, { fetchImpl });
    onReceipt?.(after);
    if ((before?.id ?? null) !== (after?.id ?? null))
      fail("La publicación cambió durante la recuperación.");
    // También protege la transición de un sitio antiguo sin recibo.
    const finalManifest = await boundedGet(
      `${origin}/data/${source}/manifest.json`,
      { fetchImpl, maxBytes: 1024 * 1024 },
    );
    if (sha(finalManifest) !== result.fingerprint)
      fail("El manifiesto cambió durante la recuperación.");
    return result;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

// La copia pública es persistente; los artefactos solo cubren fallos y entregas.
// Se admite un último válido antiguo como respaldo, sin rejuvenecer su fecha.
export async function recoverSource({
  source,
  site,
  workspace,
  destination,
  artifact,
  fetchImpl = fetch,
  now = new Date(),
}) {
  let valid;
  let origin = "site";
  let observedReceipt;
  try {
    valid = await downloadSource(source, site, workspace, {
      fetchImpl,
      now,
      onReceipt:
        source === "recarga"
          ? (receipt) => {
              if (
                receipt?.sources.recarga ||
                receipt?.files.some((file) => file.file.startsWith("recarga/"))
              )
                observedReceipt = receipt;
            }
          : undefined,
    });
    if (!valid && artifact) {
      const saved = json(
        await readFile(path.join(artifact, "publication.json")),
      );
      if (saved.sources[source])
        throw new Error(
          "Falta una fuente presente en la última copia validada.",
        );
    }
  } catch (error) {
    const known = await readReceipt(site, { fetchImpl }).catch(() => null);
    const saved =
      source === "recarga" && artifact
        ? json(await readFile(path.join(artifact, "publication.json")))
        : null;
    if (source === "recarga" && !saved?.sources.recarga) {
      const localFiles = await readdir(destination).catch((localError) => {
        if (localError.code === "ENOENT") return [];
        throw localError;
      });
      const absent = (receipt) =>
        receipt?.sources.recarga === null &&
        !receipt.files.some((file) => file.file.startsWith("recarga/"));
      const unavailable =
        error instanceof TypeError ||
        error.name === "TimeoutError" ||
        /: HTTP (?:429|5\d\d)\.$/.test(error.message);
      // Un snapshot antiguo no demuestra ausencia actual. Tampoco una segunda
      // lectura fallida puede borrar evidencia ni ocultar una contradicción.
      if (
        unavailable &&
        !observedReceipt &&
        !localFiles.length &&
        absent(known) &&
        (!artifact || absent(saved))
      ) {
        console.warn(
          "::warning::RIPREE aún no publicado y no disponible; no bloquea carburantes.",
        );
        return { valid: null, origin: "absent" };
      }
      if (artifact)
        throw new Error(
          "::error::No se puede acreditar la ausencia de RIPREE: el snapshot no contiene recarga y falta evidencia pública fiable o existe evidencia de publicación previa. Se bloquea la entrega para conservar la producción anterior.",
        );
    }
    if (!artifact) throw error;
    valid = await validateSource(source, path.join(artifact, source), { now });
    // Si aún se puede leer el recibo vigente, un respaldo no puede hacer
    // retroceder una fuente cuya publicación más reciente ya conocemos.
    const published =
      known?.sources[source] ?? observedReceipt?.sources[source];
    if (
      published &&
      (Date.parse(valid.manifest.retrieved_at) <
        Date.parse(published.retrieved_at) ||
        (valid.manifest.retrieved_at === published.retrieved_at &&
          valid.fingerprint !== published.manifest_sha256))
    )
      throw new Error(
        "El respaldo retrocede o contradice la publicación conocida.",
      );
    origin = "artifact";
  }
  if (valid) await replaceStaticDataset(workspace, destination, valid);
  return { valid, origin };
}

export async function chooseCandidate(
  source,
  currentDirectory,
  candidateDirectory,
  { now = new Date(), maxAgeHours = source === "recarga" ? 48 : 24 } = {},
) {
  let previous = null;
  try {
    previous = await validateSource(source, currentDirectory, { now });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let candidate;
  try {
    candidate = await validateSource(source, candidateDirectory, {
      now,
      maxAgeHours,
    });
  } catch (error) {
    if (!previous) throw error;
    return {
      selected: previous,
      changed: false,
      fallback: true,
      reason: error.message,
    };
  }
  if (
    previous &&
    Date.parse(candidate.manifest.retrieved_at) <
      Date.parse(previous.manifest.retrieved_at)
  )
    return {
      selected: previous,
      changed: false,
      fallback: true,
      reason: "El candidato es anterior al publicado.",
    };
  const content = (set) =>
    source === "recarga"
      ? set.manifest.generation
      : JSON.stringify(
          set.manifest.provinces.map((p) => [p.id, p.sha256]).sort(),
        );
  if (previous && content(previous) === content(candidate))
    return { selected: previous, changed: false, fallback: false };
  return { selected: candidate, changed: true, fallback: false };
}
