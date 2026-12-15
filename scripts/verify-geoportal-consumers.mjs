// Comprueba los mismos bytes del ensayo con los consumidores de entrega y de mapa.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateSource } from "./static-dataset.mjs";

export async function verifyGeoportalConsumers(source, now = new Date()) {
  const verified = await validateSource("miteco", source, {
    fuelProfile: "geoportal-shadow",
    now,
  });
  // El preparador solo acepta dos rutas relativas al espacio de trabajo.
  // El productor ha dejado el candidato en una carpeta temporal; usarla como
  // espacio de trabajo evita que la CLI pueda escribir en public/ del repositorio.
  const workspace = path.dirname(path.resolve(source));
  const temp = await mkdtemp(path.join(workspace, "mapa-verificado-"));
  try {
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./prepare-map-data.mjs", import.meta.url)),
        path.basename(source),
        path.basename(temp),
      ],
      { cwd: workspace, stdio: "pipe", timeout: 60_000 },
    );
    for (const { file, bytes } of verified.all) {
      if (!(await readFile(path.join(temp, file))).equals(bytes)) {
        throw new Error("El preparador del mapa alteró los bytes validados");
      }
    }
    return {
      manifest_sha256: verified.fingerprint,
      provinces: verified.manifest.province_count,
      stations: verified.manifest.station_count,
      map_bytes_identical: true,
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3)
    throw new Error("Se esperaba un directorio de ensayo");
  console.log(JSON.stringify(await verifyGeoportalConsumers(process.argv[2])));
}
