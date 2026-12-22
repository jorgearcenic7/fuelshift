import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";

import { describe, expect, it } from "vitest";

import {
  createStationRecord,
  expiredDates,
  exportStations,
  persistStations,
  publishStations,
  recordStations,
  restoreFromSite,
  toMilli,
  validateStationRecord,
} from "./station-history.mjs";

const snapshot = (date) => ({
  retrieved_at: `${date}T00:13:00Z`,
  reported_at: { raw: "x", local: `${date}T01:10:00` },
});
const provinces = [
  {
    id: "28",
    stations: [
      { id: "1", fuels: { gasoline_95_e5: "1.459", diesel_a: "1.399" } },
      { id: "2", fuels: { gasoline_98_e5: "1.6" } },
      { id: "3", fuels: {} },
    ],
  },
  { id: "37", stations: [{ id: "9", fuels: { diesel_a: "1.3" } }] },
];

async function outData(dir, date, price = "1.459") {
  const data = path.join(dir, "data");
  await mkdir(path.join(data, "miteco", "provinces"), { recursive: true });
  await writeFile(
    path.join(data, "miteco", "manifest.json"),
    JSON.stringify({
      provinces: [
        { id: "28", file: "provinces/28.json" },
        { id: "37", file: "provinces/37.json" },
      ],
    }),
  );
  const [madrid, salamanca] = structuredClone(provinces);
  madrid.stations[0].fuels.gasoline_95_e5 = price;
  await writeFile(
    path.join(data, "miteco", "provinces", "28.json"),
    JSON.stringify(madrid),
  );
  await writeFile(
    path.join(data, "miteco", "provinces", "37.json"),
    JSON.stringify(salamanca),
  );
  await writeFile(
    path.join(data, "estadisticas.json"),
    JSON.stringify(snapshot(date)),
  );
  return data;
}

const ajv = new Ajv2020({ allErrors: true });
const contract = (name) =>
  ajv.compile(
    JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(`../contracts/schemas/${name}.schema.json`, import.meta.url),
        ),
        "utf8",
      ),
    ),
  );

describe("registro por estación", () => {
  it("convierte precios a milésimas y omite estaciones sin precio", () => {
    expect(toMilli("1.459")).toBe(1459);
    expect(toMilli("")).toBeNull();
    expect(toMilli("0")).toBeNull();
    const record = createStationRecord(provinces, snapshot("2026-12-22"));
    expect(record.date).toBe("2026-12-22");
    expect(contract("station-history-record")(record)).toBe(true);
    expect(record.prices).toEqual({
      1: [1459, 1399, null],
      2: [null, null, 1600],
      9: [null, 1300, null],
    });
  });

  it("rechaza registros mal formados", () => {
    const good = createStationRecord(provinces, snapshot("2026-12-22"));
    expect(() =>
      validateStationRecord({ ...good, prices: { 1: [1.4, null, null] } }),
    ).toThrow();
    expect(() =>
      validateStationRecord({ ...good, prices: { 1: [null, null, null] } }),
    ).toThrow();
    expect(() => validateStationRecord({ ...good, date: "22/12" })).toThrow();
  });

  it("ventana de 90 días: retira solo los más antiguos", () => {
    const dates = Array.from({ length: 92 }, (_, index) =>
      new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
    );
    expect(expiredDates(dates)).toEqual(["2026-01-01", "2026-01-02"]);
    expect(expiredDates(dates.slice(0, 10))).toEqual([]);
  });
});

describe("record, publish, restore y export", () => {
  it("guarda el primer precio del día y publica series por provincia", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "estaciones-"));
    const store = path.join(dir, "estaciones");
    const first = await outData(path.join(dir, "a"), "2026-12-21", "1.5");
    expect((await recordStations(first, store)).status).toBe("added");
    const second = await outData(path.join(dir, "b"), "2026-12-22", "1.459");
    await recordStations(second, store);
    // Un segundo despliegue el mismo día no cambia el precio guardado.
    const later = await outData(path.join(dir, "c"), "2026-12-22", "1.399");
    expect((await recordStations(later, store)).status).toBe("kept");

    const output = path.join(dir, "publicado");
    expect(await publishStations(store, later, output)).toEqual({
      days: 2,
      provinces: 2,
    });
    const madrid = JSON.parse(
      await readFile(path.join(output, "28.json"), "utf8"),
    );
    expect(madrid.dates).toEqual(["2026-12-21", "2026-12-22"]);
    expect(madrid.stations["1"]).toEqual([
      [1500, 1459],
      [1399, 1399],
      [null, null],
    ]);
    expect(madrid.stations["3"]).toBeUndefined();

    // Restaurar desde lo publicado rehace los días que falten.
    const empty = path.join(dir, "vacio");
    const fetchImpl = async (url) =>
      new Response(
        await readFile(path.join(output, path.basename(url.pathname)), "utf8"),
      );
    const { restored } = await restoreFromSite(
      "https://example.test/data/historico/estaciones/",
      ["28", "37"],
      empty,
      fetchImpl,
    );
    expect(restored).toEqual(["2026-12-21", "2026-12-22"]);
    const rebuilt = JSON.parse(
      await readFile(path.join(empty, "2026-12-22.json"), "utf8"),
    );
    expect(rebuilt.prices["9"]).toEqual([null, 1300, null]);

    const delivery = path.join(dir, "entrega");
    expect(await exportStations(store, delivery, "2026-12-22")).toBe(1);
    expect(await readdir(delivery)).toEqual(["2026-12-22.json"]);
  });

  it("si el sitio no responde no recupera nada", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "estaciones-"));
    const result = await restoreFromSite(
      "https://example.test/",
      ["28"],
      dir,
      async () => new Response("", { status: 404 }),
    );
    expect(result).toEqual({ restored: [] });
  });
});

describe("persist", () => {
  const sh = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };

  it("añade el día a data/historico con un push normal", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "rama-"));
    const remote = path.join(dir, "remoto.git");
    sh(dir, "init", "--quiet", "--bare", remote);
    const seed = path.join(dir, "semilla");
    sh(dir, "init", "--quiet", seed);
    await mkdir(path.join(seed, "diario"));
    await writeFile(path.join(seed, "diario", ".keep"), "");
    sh(seed, "add", ".");
    sh(
      seed,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-qm",
      "init",
    );
    sh(seed, "push", "--quiet", remote, "HEAD:refs/heads/data/historico");

    const clone = path.join(dir, "clon");
    sh(dir, "clone", "--quiet", "--branch", "data/historico", remote, clone);
    const source = path.join(dir, "entrega");
    await mkdir(source);
    const record = createStationRecord(provinces, snapshot("2026-12-22"));
    await writeFile(
      path.join(source, "2026-12-22.json"),
      JSON.stringify(record),
    );

    const result = await persistStations({ repo: clone, source });
    expect(result.saved).toEqual(["2026-12-22"]);
    expect(
      sh(clone, "ls-tree", "--name-only", "-r", "origin/data/historico"),
    ).toContain("estaciones/2026-12-22.json");
    // Repetirlo no crea otro commit.
    expect((await persistStations({ repo: clone, source })).saved).toEqual([]);
  });
});
