// Copia el conjunto de recarga que genera el pipeline (RIPREE) a public/ para
// que lo sirva Next. Preparación local: la publicación automática irá en un
// workflow aparte y reutilizará scripts/charging-dataset.mjs.
//
// Antes de copiar valida los tres contratos y que manifiesto, índice y
// provincias sean de la misma generación y se correspondan por completo;
// después sustituye la carpeta de destino de golpe, sin seguir enlaces ni
// junctions, para no mezclar publicaciones ni tocar carpetas exteriores.
//
// Uso: node scripts/prepare-charging-data.mjs [origen] [destino]

import path from "node:path";
import process from "node:process";

import {
  assertPhysicalPath,
  ChargingDatasetError,
  replaceChargingDataset,
  validateChargingDataset,
} from "./charging-dataset.mjs";

const workspace = process.cwd();
const source = path.resolve(
  workspace,
  process.argv[2] ?? "data/processed/recarga",
);
const destination = path.resolve(
  workspace,
  process.argv[3] ?? "public/data/recarga",
);

const contains = (parent, child) => {
  const relative = path.relative(parent, child);
  return !relative.startsWith("..") && !path.isAbsolute(relative);
};

async function main() {
  // El destino se sustituye entero: se exige que se llame `recarga` y que no
  // contenga ni esté dentro del origen, para no borrar por error otra carpeta
  // (por ejemplo `public/`, con los datos de MITECO preparados).
  if (
    path.basename(destination) !== "recarga" ||
    contains(destination, source) ||
    contains(source, destination)
  ) {
    throw new ChargingDatasetError(
      "El destino debe ser una carpeta «recarga» del repositorio, distinta del origen y sin contenerlo.",
    );
  }
  await assertPhysicalPath(workspace, source, "El origen");
  await assertPhysicalPath(workspace, destination, "El destino");

  const validated = await validateChargingDataset(source);
  await replaceChargingDataset(workspace, destination, validated);
  console.log(
    `Recarga preparada: ${validated.siteCount} emplazamientos (generación ${validated.generation}) → ${path.relative(workspace, destination)}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof ChargingDatasetError
      ? `No se preparó la recarga: ${error.message}`
      : error,
  );
  process.exitCode = 1;
}
