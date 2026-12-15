import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { validateSource } from "./static-dataset.mjs";
import { verifyGeoportalConsumers } from "./verify-geoportal-consumers.mjs";

const catalog =
  "https://datos.gob.es/es/catalogo/e05068001-instalaciones-de-suministro-de-combustibles-a-vehiculos-con-venta-publica";

it("valida procedencia Geoportal en sombra sin abrir el perfil de publicación", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "fuelshift-geo-contract-"));
  const fixtures = new URL("../contracts/examples/miteco/", import.meta.url);
  try {
    const manifest = JSON.parse(
      await readFile(new URL("manifest.json", fixtures), "utf8"),
    );
    manifest.source.url =
      "https://geoportalgasolineras.es/geoportal/resources/files/preciosEESS_es.xls";
    manifest.source.catalog = manifest.source.documentation = catalog;
    const now = new Date(manifest.retrieved_at);
    await mkdir(path.join(temp, "provinces"));
    for (const item of manifest.provinces)
      await writeFile(
        path.join(temp, item.file),
        await readFile(new URL(item.file, fixtures)),
      );
    const location = path.join(temp, "manifest.json");
    await writeFile(location, JSON.stringify(manifest), "utf8");
    await expect(validateSource("miteco", temp, { now })).rejects.toThrow(
      /Procedencia/,
    );
    const options = { now, fuelProfile: "geoportal-shadow" };
    await expect(
      validateSource("miteco", temp, options),
    ).resolves.toMatchObject({
      manifest: { source: { catalog } },
    });
    await expect(verifyGeoportalConsumers(temp, now)).resolves.toMatchObject({
      provinces: manifest.province_count,
      stations: manifest.station_count,
      map_bytes_identical: true,
    });
    manifest.source.documentation = "https://example.invalid/";
    await writeFile(location, JSON.stringify(manifest), "utf8");
    await expect(validateSource("miteco", temp, options)).rejects.toThrow(
      /Procedencia/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
