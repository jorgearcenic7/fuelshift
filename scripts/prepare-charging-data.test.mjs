import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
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

import {
  CHARGING_SCHEMA_VERSIONS,
  powerConsistencyOf,
  validateChargingDataset,
} from "./charging-dataset.mjs";

// Pruebas del preparador sobre los ejemplos del contrato (contracts/examples/
// recarga), escritos en formato compacto como los produce el pipeline. Cada
// caso altera una pieza y, salvo que se pruebe justo eso, recalcula hashes y
// tamaños: el rechazo debe venir de la validación de contenido. Los casos
// 1.2.0 usan contracts/examples/recarga-1.2 (ADR 0011, D3).

const script = fileURLToPath(
  new URL("./prepare-charging-data.mjs", import.meta.url),
);
const EXAMPLES = {
  "1.1.0": "../contracts/examples/recarga/",
  "1.2.0": "../contracts/examples/recarga-1.2/",
};

let workspace;
let outside;

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const compact = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
const readExample = async (file, version = "1.1.0") =>
  JSON.parse(
    await readFile(
      path.join(
        fileURLToPath(new URL(EXAMPLES[version], import.meta.url)),
        file,
      ),
      "utf8",
    ),
  );

/**
 * Escribe un conjunto en `data/processed/recarga`. `tamper` recibe los tres
 * documentos y puede cambiarlos; `afterHashes` cambia el manifiesto después de
 * calcular hashes y tamaños.
 */
async function writeDataset({
  tamper = () => {},
  afterHashes = () => {},
  directory = path.join(workspace, "data/processed/recarga"),
  version = "1.1.0",
} = {}) {
  const documents = {
    manifest: await readExample("manifest.json", version),
    index: await readExample("index.json", version),
    province: await readExample("provinces/28.json", version),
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

// --- Contratos 1.1.0 y 1.2.0 (ADR 0011, D3) ------------------------------------

const source = () => path.join(workspace, "data/processed/recarga");
const connectors = (province) => province.sites[0].evses[0].connectors;
// Grupos del ejemplo 1.2.0: CHADEMO 50, T2 AC 22, CCS 150, CCS 1000.
const groups = (index) => index.sites[0][9];

describe("prepare-charging-data: versiones del contrato", () => {
  it.each(CHARGING_SCHEMA_VERSIONS)(
    "publica un conjunto %s con sus bytes, generación y fecha originales",
    async (version) => {
      const { manifest } = await writeDataset({ version });
      const written = await Promise.all(
        ["manifest.json", "index.json", "provinces/28.json"].map((file) =>
          readFile(path.join(source(), file)),
        ),
      );
      const result = run();
      expect(result.status, result.stderr).toBe(0);
      const copied = await Promise.all(
        ["manifest.json", "index.json", "provinces/28.json"].map((file) =>
          readFile(path.join(workspace, "public/data/recarga", file)),
        ),
      );
      // Ninguna migración en disco: 1.1.0 sigue sin estados de tres valores.
      expect(copied).toEqual(written);
      const publishedManifest = JSON.parse(await published());
      expect(publishedManifest.schema_version).toBe(version);
      expect(publishedManifest.generation).toBe(manifest.generation);
      expect(publishedManifest.retrieved_at).toBe(manifest.retrieved_at);
      expect(await published("provinces/28.json")).not.toContain(
        version === "1.1.0" ? "power_consistency" : "\u0000",
      );
    },
  );

  it("1.2.0: acepta los tres estados con el booleano y el índice coherentes", async () => {
    const { province, index } = await writeDataset({ version: "1.2.0" });
    const validated = await validateChargingDataset(source());
    expect(validated.schemaVersion).toBe("1.2.0");
    expect(
      connectors(province).map((c) => [
        c.power_consistency,
        c.power_inconsistent,
      ]),
    ).toEqual([
      ["consistent", false],
      ["unverified", false],
      ["inconsistent", true],
      ["unverified", false],
    ]);
    expect(groups(index).map((group) => group.slice(4))).toEqual([
      [0, "unverified"],
      [0, "unverified"],
      [0, "consistent"],
      [1, "inconsistent"],
    ]);
  });

  it.each([
    [
      "un estado que contradice V·A (DC comprobable dado como sin verificar)",
      ({ province, index }) => {
        connectors(province)[0].power_consistency = "unverified";
        groups(index)[2][5] = "unverified";
      },
      "estado de potencia incorrecto",
    ],
    [
      "un DC dentro del margen marcado como incoherente",
      ({ province, index }) => {
        Object.assign(connectors(province)[0], {
          power_consistency: "inconsistent",
          power_inconsistent: true,
        });
        groups(index)[2].splice(4, 2, 1, "inconsistent");
      },
      "estado de potencia incorrecto",
    ],
    [
      "un DC por encima del margen dado como coherente",
      ({ province, index }) => {
        Object.assign(connectors(province)[2], {
          power_consistency: "consistent",
          power_inconsistent: false,
        });
        groups(index)[3].splice(4, 2, 0, "consistent");
      },
      "estado de potencia incorrecto",
    ],
    [
      "un AC dado como coherente",
      ({ province, index }) => {
        connectors(province)[1].power_consistency = "consistent";
        groups(index)[1][5] = "consistent";
      },
      "no cumple su contrato",
    ],
    [
      "un DC sin tensión dado como coherente",
      ({ province, index }) => {
        connectors(province)[3].power_consistency = "consistent";
        groups(index)[0][5] = "consistent";
      },
      "no cumple su contrato",
    ],
    [
      "un booleano que contradice el estado",
      ({ province }) => {
        connectors(province)[2].power_inconsistent = false;
      },
      "no cumple su contrato",
    ],
    [
      "un conector sin power_consistency",
      ({ province }) => {
        delete connectors(province)[0].power_consistency;
      },
      "no cumple su contrato",
    ],
    [
      "un índice con otro estado que el detalle",
      ({ index }) => {
        groups(index)[2][5] = "unverified";
      },
      "contradice el detalle",
    ],
    [
      "un índice con grupos de cinco elementos",
      ({ index }) => {
        for (const group of groups(index)) group.pop();
      },
      "no cumple su contrato",
    ],
    [
      "un índice con marca y estado contradictorios",
      ({ index }) => {
        groups(index)[3][4] = 0;
      },
      "no cumple su contrato",
    ],
  ])("1.2.0: rechaza %s", async (_label, tamper, message) => {
    await writeDataset({ version: "1.2.0", tamper });
    await expect(validateChargingDataset(source())).rejects.toThrow(message);
  });

  // Intensidad cero: dato insuficiente. Se cambia el conector DC coherente
  // (CCS, grupo 2 del índice) y el grupo se mantiene alineado con el detalle,
  // de modo que el rechazo venga del estado y no de la falta de coherencia.
  const zeroAmperage =
    (amperage, consistency, inconsistent = consistency === "inconsistent") =>
    ({ province, index }) => {
      Object.assign(connectors(province)[0], {
        max_amperage_a: amperage,
        power_consistency: consistency,
        power_inconsistent: inconsistent,
      });
      groups(index)[2].splice(4, 2, inconsistent ? 1 : 0, consistency);
    };

  it.each(["0", "0.00", "000.0"])(
    "1.2.0: acepta intensidad %s como unverified en detalle e índice",
    async (amperage) => {
      const { province, index } = await writeDataset({
        version: "1.2.0",
        tamper: zeroAmperage(amperage, "unverified"),
      });
      await expect(validateChargingDataset(source())).resolves.toMatchObject({
        schemaVersion: "1.2.0",
      });
      expect(powerConsistencyOf(connectors(province)[0])).toBe("unverified");
      expect(groups(index)[2].slice(4)).toEqual([0, "unverified"]);
    },
  );

  it.each([
    ["0", "inconsistent"],
    ["0.00", "inconsistent"],
    ["0", "consistent"],
    ["0.00", "consistent"],
  ])(
    "1.2.0: rechaza intensidad %s marcada como %s",
    async (amperage, consistency) => {
      await writeDataset({
        version: "1.2.0",
        tamper: zeroAmperage(amperage, consistency),
      });
      await expect(validateChargingDataset(source())).rejects.toThrow(
        "no cumple su contrato",
      );
    },
  );

  it("1.2.0: rechaza un índice incoherente con un detalle de intensidad cero", async () => {
    await writeDataset({
      version: "1.2.0",
      tamper: (documents) => {
        zeroAmperage("0", "unverified")(documents);
        groups(documents.index)[2].splice(4, 2, 0, "consistent");
      },
    });
    await expect(validateChargingDataset(source())).rejects.toThrow(
      "contradice el detalle",
    );
  });

  it.each(["unverified", "consistent", "inconsistent"])(
    "1.2.0: rechaza tensión cero aunque el estado sea %s",
    async (consistency) => {
      await writeDataset({
        version: "1.2.0",
        tamper: ({ province, index }) => {
          const inconsistent = consistency === "inconsistent";
          Object.assign(connectors(province)[0], {
            max_voltage_v: 0,
            power_consistency: consistency,
            power_inconsistent: inconsistent,
          });
          groups(index)[2].splice(4, 2, inconsistent ? 1 : 0, consistency);
        },
      });
      await expect(validateChargingDataset(source())).rejects.toThrow(
        "no cumple su contrato",
      );
    },
  );

  it("1.1.0: sigue aceptando el legado con intensidad cero sin recalcular su booleano", async () => {
    // Limitación preexistente de 1.1.0: el booleano no se recalcula y se
    // adapta en memoria como inconsistent. Se conserva tal cual (ADR 0011).
    await writeDataset({
      tamper: ({ province, index }) => {
        Object.assign(connectors(province)[0], {
          max_amperage_a: "0",
          power_inconsistent: true,
        });
        groups(index)[1][4] = 1;
      },
    });
    await expect(validateChargingDataset(source())).resolves.toMatchObject({
      schemaVersion: "1.1.0",
    });
  });

  it.each([
    [
      "una versión desconocida",
      "1.2.0",
      ({ manifest, index, province }) => {
        for (const document of [manifest, index, province])
          document.schema_version = "1.3.0";
      },
      "versión de contrato no admitida",
    ],
    [
      "un manifiesto sin versión",
      "1.2.0",
      ({ manifest }) => {
        delete manifest.schema_version;
      },
      "versión de contrato no admitida",
    ],
    [
      "una versión que no es texto",
      "1.2.0",
      ({ manifest }) => {
        manifest.schema_version = ["1.2.0"];
      },
      "versión de contrato no admitida",
    ],
    [
      "un índice 1.1.0 con manifiesto 1.2.0",
      "1.2.0",
      ({ index }) => {
        index.schema_version = "1.1.0";
      },
      "misma versión de contrato",
    ],
    [
      "una provincia 1.1.0 con manifiesto 1.2.0",
      "1.2.0",
      ({ province }) => {
        province.schema_version = "1.1.0";
      },
      "misma versión de contrato",
    ],
    [
      "un índice 1.2.0 con manifiesto 1.1.0",
      "1.1.0",
      ({ index }) => {
        index.schema_version = "1.2.0";
      },
      "misma versión de contrato",
    ],
    [
      "un manifiesto 1.2.0 sobre un conjunto 1.1.0",
      "1.1.0",
      ({ manifest }) => {
        manifest.schema_version = "1.2.0";
      },
      "misma versión de contrato",
    ],
    [
      "un índice de otra generación",
      "1.2.0",
      ({ index }) => {
        index.generation = "e".repeat(20);
      },
      "misma generación",
    ],
    [
      "una provincia de otra generación",
      "1.2.0",
      ({ province }) => {
        province.generation = "f".repeat(20);
      },
      "misma generación",
    ],
  ])(
    "rechaza %s y conserva el último conjunto válido",
    async (_label, version, tamper, message) => {
      await writeDataset({ version: "1.2.0" });
      expect(run().status).toBe(0);
      const before = await published();
      await writeDataset({ version, tamper });
      await expect(validateChargingDataset(source())).rejects.toThrow(message);
      const result = run();
      expect(result.status).not.toBe(0);
      expect(await published()).toBe(before);
    },
  );

  it.each([
    [
      "el hash del índice",
      (manifest) => (manifest.index.sha256 = "0".repeat(64)),
      "hash",
    ],
    [
      "el tamaño de una provincia",
      (manifest) => (manifest.provinces[0].bytes -= 1),
      "tamaño",
    ],
    [
      "el recuento de conectores",
      (manifest) => (manifest.connector_count += 1),
      "totales",
    ],
    [
      "el recuento de EVSE",
      (manifest) => (manifest.provinces[0].evse_count += 1),
      "EVSE",
    ],
  ])(
    "1.2.0: reconocer la versión no basta; rechaza %s contradictorio",
    async (_label, afterHashes, message) => {
      await writeDataset({ version: "1.2.0", afterHashes });
      await expect(validateChargingDataset(source())).rejects.toThrow(message);
    },
  );
});

describe("powerConsistencyOf: regla exacta del pipeline", () => {
  const dc = (kw, volts, amps) => ({
    power_type: "DC",
    max_power_kw: kw,
    max_voltage_v: volts,
    max_amperage_a: amps,
  });

  it.each([
    // Límite exacto: 1,1 × 1000 × 200 / 1000 = 220 kW sigue siendo coherente.
    [dc("220", 1000, "200"), "consistent"],
    [dc("220.000", 1000, "200"), "consistent"],
    [dc("220.001", 1000, "200"), "inconsistent"],
    // Escalas decimales distintas: 1,1 × 400 × 32,5 / 1000 = 14,3.
    [dc("14.3", 400, "32.5"), "consistent"],
    [dc("14.30001", 400, "32.5"), "inconsistent"],
    // En coma flotante 5 × 113 / 1000 × 1,1 < 0,6215 y saldría incoherente.
    [dc("0.6215", 5, "113"), "consistent"],
    [dc("1000", 1000, "200"), "inconsistent"],
    [dc("150", 920, "200"), "consistent"],
    [dc("4000", 2000, "4000"), "consistent"],
    [dc("50", null, "125"), "unverified"],
    [dc("50", 400, null), "unverified"],
    // Intensidad o tensión cero: dato insuficiente, nunca incoherente.
    [dc("150", 920, "0"), "unverified"],
    [dc("150", 920, "0.00"), "unverified"],
    [dc("0", 920, "0"), "unverified"],
    [dc("150", 0, "200"), "unverified"],
    [dc("150", 0, "0"), "unverified"],
    [{ ...dc("22", 400, "32"), power_type: "AC_3_PHASE" }, "unverified"],
    [{ ...dc("999", 1, "1"), power_type: "AC_1_PHASE" }, "unverified"],
  ])("%o → %s", (connector, expected) => {
    expect(powerConsistencyOf(connector)).toBe(expected);
  });
});

// Salida exacta del productor Python (pipeline/tests/fixtures/recarga-productor),
// que Pytest regenera byte a byte: el preparador la copia sin tocarla.
describe("prepare-charging-data: salida del productor", () => {
  it.each(CHARGING_SCHEMA_VERSIONS)(
    "prepara la salida %s del productor sin cambiar sus bytes",
    async (version) => {
      const produced = fileURLToPath(
        new URL(
          `../pipeline/tests/fixtures/recarga-productor/${version}/`,
          import.meta.url,
        ),
      );
      await mkdir(path.dirname(source()), { recursive: true });
      await cp(produced, source(), { recursive: true });
      const result = run();
      expect(result.status, result.stderr).toBe(0);
      const files = [
        "manifest.json",
        "index.json",
        "provinces/05.json",
        "provinces/28.json",
      ];
      for (const file of files)
        expect(
          await readFile(path.join(workspace, "public/data/recarga", file)),
        ).toEqual(await readFile(path.join(produced, file)));
      const validated = await validateChargingDataset(source());
      expect(validated.schemaVersion).toBe(version);
      expect(result.stdout).toContain(validated.generation);
    },
  );
});
