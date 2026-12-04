import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Pruebas del preparador sobre los ejemplos del contrato (contracts/examples/
// recarga), escritos en formato compacto como los produce el pipeline. Cada
// caso altera una pieza y, salvo que se pruebe justo eso, recalcula hashes y
// tamaños: el rechazo debe venir de la validación de contenido.

const script = fileURLToPath(
  new URL("./prepare-charging-data.mjs", import.meta.url),
);
const examples = fileURLToPath(
  new URL("../contracts/examples/recarga/", import.meta.url),
);

let workspace;
let outside;

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compact = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
const readExample = async (file) =>
  JSON.parse(await readFile(path.join(examples, file), "utf8"));

/**
 * Escribe un conjunto en `data/processed/recarga`. `tamper` recibe los tres
 * documentos y puede cambiarlos; `afterHashes` cambia el manifiesto después de
 * calcular hashes y tamaños.
 */
async function writeDataset({
  tamper = () => {},
  afterHashes = () => {},
  directory = path.join(workspace, "data/processed/recarga"),
} = {}) {
  const documents = {
    manifest: await readExample("manifest.json"),
    index: await readExample("index.json"),
    province: await readExample("provinces/28.json"),
  };
  tamper(documents);
  const province = compact(documents.province);
  const index = compact(documents.index);
  const { manifest } = documents;
  manifest.index = {
    ...manifest.index,
    bytes: index.length,
    sha256: sha(index),
  };
  manifest.provinces[0] = {
    ...manifest.provinces[0],
    bytes: province.length,
    sha256: sha(province),
  };
  afterHashes(manifest);
  await mkdir(path.join(directory, "provinces"), { recursive: true });
  await writeFile(path.join(directory, "provinces/28.json"), province);
  await writeFile(path.join(directory, "index.json"), index);
  await writeFile(path.join(directory, "manifest.json"), compact(manifest));
  return documents;
}

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: workspace,
    encoding: "utf8",
  });
}

const published = (file = "manifest.json") =>
  readFile(path.join(workspace, "public/data/recarga", file), "utf8");

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "fuelshift-recarga-"));
  outside = await mkdtemp(path.join(os.tmpdir(), "fuelshift-exterior-"));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

describe("prepare-charging-data: integridad", () => {
  it("copia un conjunto coherente a public/data/recarga", async () => {
    const { manifest } = await writeDataset();
    const result = run();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(await published("index.json")).generation).toBe(
      manifest.generation,
    );
  });

  it("conserva el último conjunto válido si el nuevo no lo es", async () => {
    await writeDataset();
    expect(run().status).toBe(0);
    const before = await published();
    await writeDataset({
      tamper: ({ province }) => {
        province.schema_version = "1.0.0";
      },
    });
    expect(run().status).not.toBe(0);
    expect(await published()).toBe(before);
  });

  it.each([
    [
      "una provincia de otra versión",
      ({ province }) => {
        province.schema_version = "1.0.0";
      },
    ],
    [
      "una provincia de otra generación",
      ({ province }) => {
        province.generation = "f".repeat(20);
      },
    ],
    [
      "un índice de otra generación",
      ({ index }) => {
        index.generation = "e".repeat(20);
      },
    ],
    [
      "un índice de otra versión",
      ({ index }) => {
        index.schema_version = "1.0.0";
      },
    ],
    [
      "un archivo provincial de otra provincia",
      ({ province }) => {
        province.province.id = "45";
      },
    ],
    [
      "un índice que sitúa el emplazamiento en otra provincia",
      ({ index }) => {
        index.sites[0][1] = "45";
      },
    ],
    [
      "un índice con un nombre distinto del detalle",
      ({ index }) => {
        index.sites[0][4] = "Otro nombre";
      },
    ],
    [
      "un índice con otras coordenadas",
      ({ index }) => {
        index.sites[0][2] += 0.001;
      },
    ],
    [
      "un índice con otra potencia",
      ({ index }) => {
        index.sites[0][9][1][2] = 350;
      },
    ],
    [
      "un índice que no marca una potencia incoherente del detalle",
      ({ province }) => {
        province.sites[0].evses[0].connectors[0].power_inconsistent = true;
      },
    ],
    [
      "un índice con un emplazamiento que no está en las provincias",
      ({ index }) => {
        index.sites[0][0] = "2026000099";
      },
    ],
    [
      "un índice con emplazamientos repetidos",
      ({ index, manifest }) => {
        index.sites.push(index.sites[0]);
        index.site_count = 2;
        manifest.site_count = 2;
      },
    ],
    [
      "un recuento de conectores incorrecto",
      ({ manifest }) => {
        manifest.connector_count += 1;
      },
    ],
    [
      "un conector sin la señal de potencia",
      ({ province }) => {
        delete province.sites[0].evses[0].connectors[0].power_inconsistent;
      },
    ],
  ])("rechaza %s y no publica nada", async (_label, tamper) => {
    await writeDataset({ tamper });
    const result = run();
    expect(result.status).not.toBe(0);
    await expect(published()).rejects.toThrow();
  });

  it.each([
    [
      "el tamaño del índice",
      (manifest) => {
        manifest.index.bytes += 1;
      },
    ],
    [
      "el hash de una provincia",
      (manifest) => {
        manifest.provinces[0].sha256 = "0".repeat(64);
      },
    ],
    [
      "el tamaño de una provincia",
      (manifest) => {
        manifest.provinces[0].bytes -= 1;
      },
    ],
  ])("rechaza un manifiesto con %s incorrecto", async (_label, afterHashes) => {
    await writeDataset({ afterHashes });
    expect(run().status).not.toBe(0);
    await expect(published()).rejects.toThrow();
  });

  it("no sustituye una carpeta que no se llame recarga", async () => {
    await writeDataset();
    await mkdir(path.join(workspace, "public"), { recursive: true });
    await writeFile(path.join(workspace, "public/keep.txt"), "x");
    const result = run("data/processed/recarga", "public");
    expect(result.status).not.toBe(0);
    expect(
      await readFile(path.join(workspace, "public/keep.txt"), "utf8"),
    ).toBe("x");
  });
});

// Una junction de Windows (un enlace de directorio en otros sistemas) no debe
// permitir que el preparador lea, renombre o borre fuera del repositorio.
describe("prepare-charging-data: enlaces y junctions", () => {
  async function outsideRecarga() {
    const target = path.join(outside, "recarga");
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, "keep.txt"), "exterior");
    return target;
  }

  async function expectOutsideIntact() {
    expect(await readFile(path.join(outside, "recarga/keep.txt"), "utf8")).toBe(
      "exterior",
    );
    expect((await readdir(outside)).sort()).toEqual(["recarga"]);
    expect(await readdir(path.join(outside, "recarga"))).toEqual(["keep.txt"]);
  }

  it("rechaza un destino que es una junction hacia fuera", async () => {
    await writeDataset();
    const target = await outsideRecarga();
    await mkdir(path.join(workspace, "public/data"), { recursive: true });
    await symlink(
      target,
      path.join(workspace, "public/data/recarga"),
      "junction",
    );
    const result = run();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/enlace o una junction/);
    await expectOutsideIntact();
  });

  it("rechaza una carpeta intermedia del destino que es una junction", async () => {
    await writeDataset();
    await outsideRecarga();
    await mkdir(path.join(workspace, "public"), { recursive: true });
    await symlink(outside, path.join(workspace, "public/data"), "junction");
    const result = run();
    expect(result.status).not.toBe(0);
    await expectOutsideIntact();
  });

  it("rechaza un origen que es una junction hacia fuera", async () => {
    await outsideRecarga();
    await writeDataset({ directory: path.join(outside, "origen") });
    await mkdir(path.join(workspace, "data/processed"), { recursive: true });
    await symlink(
      path.join(outside, "origen"),
      path.join(workspace, "data/processed/recarga"),
      "junction",
    );
    const result = run();
    expect(result.status).not.toBe(0);
    await expect(published()).rejects.toThrow();
    expect(await readFile(path.join(outside, "recarga/keep.txt"), "utf8")).toBe(
      "exterior",
    );
  });

  it("rechaza una carpeta de provincias que es una junction", async () => {
    await writeDataset();
    const provinces = path.join(workspace, "data/processed/recarga/provinces");
    const copy = path.join(outside, "provinces");
    await mkdir(copy);
    await writeFile(
      path.join(copy, "28.json"),
      await readFile(path.join(provinces, "28.json")),
    );
    await rm(provinces, { recursive: true });
    await symlink(copy, provinces, "junction");
    expect(run().status).not.toBe(0);
    await expect(published()).rejects.toThrow();
  });
});
