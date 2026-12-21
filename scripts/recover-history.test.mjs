import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  HISTORY_FUELS,
  MIN_HISTORY_PROVINCES,
  validateRecord,
} from "./price-history.mjs";
import { loadStatisticsBuilder, recoverDay } from "./recover-history.mjs";

const EXAMPLE = fileURLToPath(
  new URL("../contracts/examples/miteco", import.meta.url),
);

/** Instantánea de estadísticas con la forma que publica el build. */
function snapshot({
  date = "2026-12-10",
  time = "0:00:00",
  stationCount = 11_000,
} = {}) {
  const [year, month, day] = date.split("-");
  const provinces = Array.from(
    { length: MIN_HISTORY_PROVINCES + 2 },
    (_, i) => ({
      id: String(i + 1).padStart(2, "0"),
      summary: { mean: 1.5, count: 200 },
    }),
  );
  return {
    retrieved_at: "2026-12-21T22:00:00Z",
    reported_at: {
      raw: `${day}/${month}/${year} ${time}`,
      local: `${date}T${time.padStart(8, "0")}`,
    },
    source: {
      attribution: "MITECO",
      catalog: "https://example.invalid/catalogo",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
    },
    station_count: stationCount,
    province_count: provinces.length,
    fuels: Object.fromEntries(
      HISTORY_FUELS.map((fuel) => [
        fuel,
        {
          national: {
            mean: 1.5,
            min: 1.2,
            max: 1.9,
            count: stationCount - 100,
          },
          provinces,
          excludedStations: 10,
        },
      ]),
    ),
  };
}

let workspace;
let history;
let output;

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "recover-history-"));
  history = path.join(workspace, "diario");
  output = path.join(workspace, "entrega");
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

const recover = (date, value = snapshot({ date })) =>
  recoverDay({
    datasetDirectory: "conjunto",
    historyDirectory: history,
    outputDirectory: output,
    date,
    buildSnapshot: async (directory) => {
      expect(directory).toBe("conjunto");
      return value;
    },
  });

describe("recuperación de un día del histórico diario", () => {
  it("añade el día al histórico y lo deja listo para guardar", async () => {
    await expect(recover("2026-12-10")).resolves.toEqual({
      status: "added",
      date: "2026-12-10",
    });

    const saved = JSON.parse(
      await readFile(path.join(output, "2026-12-10.json"), "utf8"),
    );
    expect(validateRecord(saved)).toBe(saved);
    expect(saved.reported_at).toBe("10/12/2026 0:00:00");
    expect(saved.retrieved_at).toBe("2026-12-21T22:00:00Z");
    expect(await readdir(history)).toEqual(["2026-12-10.json"]);
  });

  it("nunca sustituye una observación existente", async () => {
    await recover("2026-12-10");
    await rm(output, { recursive: true });

    await expect(recover("2026-12-10")).resolves.toEqual({
      status: "skipped",
      date: "2026-12-10",
    });
    await expect(readdir(output)).rejects.toThrow();
  });

  it("rechaza un conjunto de otro día", async () => {
    await expect(
      recover("2026-12-11", snapshot({ date: "2026-12-10" })),
    ).rejects.toThrow("es del 2026-12-10, no del 2026-12-11");
  });

  it("solo acepta la fotografía oficial de las 0:00", async () => {
    await expect(
      recover("2026-12-10", snapshot({ time: "17:30:00" })),
    ).rejects.toThrow("no es una fotografía oficial de las 0:00");
  });

  it("aplica el control de caída de estaciones frente al día anterior", async () => {
    await recover("2026-12-10");
    await expect(
      recover(
        "2026-12-11",
        snapshot({ date: "2026-12-11", stationCount: 5_000 }),
      ),
    ).rejects.toThrow("Caída de estaciones sospechosa");
  });

  it("rechaza fechas mal escritas", async () => {
    await expect(recover("10-12-2026")).rejects.toThrow("Fecha no válida");
  });
});

describe("estadísticas con el código de la web", () => {
  it("empaqueta el lector y el cálculo reales de src/", async () => {
    const build = await loadStatisticsBuilder();
    const result = await build(EXAMPLE);

    expect(result.province_count).toBe(1);
    expect(result.reported_at.raw).toBeTruthy();
    for (const fuel of HISTORY_FUELS) {
      expect(result.fuels[fuel]).toHaveProperty("national");
      expect(Array.isArray(result.fuels[fuel].provinces)).toBe(true);
    }
  }, 30_000);

  it("falla si la carpeta no contiene un conjunto", async () => {
    const build = await loadStatisticsBuilder();
    await writeFile(path.join(workspace, "vacía.txt"), "");
    await expect(build(workspace)).rejects.toThrow("No hay conjunto");
  }, 30_000);
});

describe("workflow de recuperación", () => {
  it("solo escribe en el job de guardado y no interpola las fechas en scripts", async () => {
    const workflow = load(
      await readFile(
        new URL(
          "../.github/workflows/recuperar-historico.yml",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.concurrency).toEqual({
      group: "cloudflare-pages-production",
      "cancel-in-progress": false,
    });
    expect(workflow.jobs.recuperar.permissions).toBeUndefined();
    expect(workflow.jobs.registrar.permissions).toEqual({ contents: "write" });
    expect(workflow.jobs.recuperar.steps[0].with.ref).toBe("${{ github.sha }}");

    const runs = Object.values(workflow.jobs)
      .flatMap((job) => job.steps)
      .map((step) => step.run ?? "");
    expect(runs.some((run) => run.includes("${{"))).toBe(false);
    expect(JSON.stringify(workflow.jobs.registrar)).not.toMatch(
      /secrets\.|wrangler|CLOUDFLARE/,
    );
  });
});
