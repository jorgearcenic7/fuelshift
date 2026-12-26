import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  cp,
  readdir,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  boundedGet,
  checkDate,
  chooseCandidate,
  downloadSource,
  recoverSource,
  RIPREE_URL,
  sha,
  siteOrigin,
  SOURCE_URL,
  validateSource,
} from "./static-dataset.mjs";
import {
  ARTIFACT_BUDGET,
  listArtifacts,
  selectArtifact,
  storageDecision,
  trustedRun,
  trustedTrigger,
} from "./delivery-policy.mjs";
import {
  checkSnapshot,
  createReceipt,
  validateReceipt,
  verifyPublication,
} from "./publication-receipt.mjs";
import {
  CHARGING_SCHEMA_VERSIONS,
  powerConsistencyOf,
  replaceStaticDataset,
} from "./charging-dataset.mjs";
import { createDelivery } from "./energy-delivery.mjs";
import {
  HISTORY_FUELS,
  publishHistory,
  readRecords,
} from "./price-history.mjs";
import {
  checkChargingPublication,
  MONITORED_CHARGING_VERSIONS,
} from "./monitor-production.mjs";

const SITE = "https://published.invalid";
const REPO = "owner/fuelshift";
const NOW = new Date();
const at = (hours) => new Date(+NOW + hours * 3_600_000).toISOString();
let root;
const bytes = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
async function example(source, file) {
  return JSON.parse(
    await readFile(
      new URL(`../contracts/examples/${source}/${file}`, import.meta.url),
    ),
  );
}

// Carpeta de ejemplos de cada versión del contrato de recarga (ADR 0011, D3).
const CHARGING_EXAMPLES = { "1.1.0": "recarga", "1.2.0": "recarga-1.2" };

// Los ejemplos siguen siendo sintéticos. Solo la procedencia se configura como
// el productor oficial para probar su frontera; no se consultan APIs reales.
async function dataset(
  source,
  directory,
  {
    hours = -1,
    changed = false,
    corrupt = false,
    version = "1.1.0",
    reve = false,
  } = {},
) {
  const folder = source === "recarga" ? CHARGING_EXAMPLES[version] : source;
  const manifest = await example(folder, "manifest.json");
  const province = await example(folder, "provinces/28.json");
  manifest.retrieved_at = at(hours);
  await mkdir(path.join(directory, "provinces"), { recursive: true });
  if (source === "miteco") {
    manifest.source.url = SOURCE_URL;
    manifest.source.catalog =
      "https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/902a266d-5ba2-4735-a378-45818ba5a4f4";
    if (changed) province.stations[0].address += " modificada";
  } else {
    if (!reve) {
      manifest.sources.reve = null;
      for (const site of province.sites)
        for (const evse of site.evses) delete evse.reve;
    }
    manifest.sources.ripree.url = RIPREE_URL;
    const index = await example(folder, "index.json");
    index.retrieved_at = manifest.retrieved_at;
    if (changed) {
      province.sites[0].name += " cambiado";
      index.sites[0][4] = province.sites[0].name;
      manifest.generation = "aaaaaaaaaaaaaaaaaaaa";
      province.generation = manifest.generation;
      index.generation = manifest.generation;
    }
    const payload = { ...province };
    delete payload.generation;
    manifest.generation = sha(
      Buffer.from(`28${JSON.stringify(payload)}`),
    ).slice(0, 20);
    province.generation = manifest.generation;
    index.generation = manifest.generation;
    const data = bytes(index);
    manifest.index.bytes = data.length;
    manifest.index.sha256 = sha(data);
    await writeFile(path.join(directory, "index.json"), data);
  }
  const data = bytes(province);
  manifest.provinces[0].bytes = data.length;
  manifest.provinces[0].sha256 = sha(data);
  await writeFile(
    path.join(directory, "provinces/28.json"),
    corrupt ? Buffer.from("corrupto") : data,
  );
  await writeFile(path.join(directory, "manifest.json"), bytes(manifest));
  return manifest;
}

function service(files, amend = () => {}) {
  const seen = [];
  const fetchImpl = vi.fn(async (url, options) => {
    const pathname = new URL(url).pathname;
    seen.push(pathname);
    expect(options.redirect).toBe("error");
    const content = files.get(pathname);
    amend(pathname, files, seen);
    return new Response(content ?? null, {
      status: content === undefined ? 404 : 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { fetchImpl, seen };
}

async function sourceFiles(source, directory) {
  const valid = await validateSource(source, directory, { now: NOW });
  return new Map(
    valid.all.map(({ file, bytes: data }) => [`/data/${source}/${file}`, data]),
  );
}

async function snapshot({ version = "1.1.0" } = {}) {
  const directory = path.join(root, "snapshot");
  await dataset("miteco", path.join(directory, "miteco"));
  await dataset("recarga", path.join(directory, "recarga"), { version });
  await writeFile(
    path.join(directory, "estadisticas.json"),
    bytes({ retrieved_at: at(-1) }),
  );
  const receipt = await createReceipt(directory, {
    now: NOW,
    commit: "123456",
    runId: "123",
  });
  return { directory, receipt };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fuelshift-delivery-"));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Red real prohibida en pruebas.");
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

describe("conjuntos completos y fallos independientes", () => {
  it("la CLI prepara la entrega y respeta el interruptor cerrado sin realizar peticiones", async () => {
    await dataset("miteco", path.join(root, "data/processed/miteco"));
    await dataset(
      "miteco",
      path.join(root, "data/processed/miteco-candidate"),
      { changed: true, hours: 0 },
    );
    const retained = await dataset(
      "recarga",
      path.join(root, "data/processed/recarga"),
    );
    await dataset(
      "recarga",
      path.join(root, "data/processed/recarga-candidate"),
      { changed: true, hours: 0 },
    );
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./energy-delivery.mjs", import.meta.url)),
        "select",
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          RIPREE_ENABLED: "false",
          GITHUB_EVENT_NAME: "schedule",
          GITHUB_OUTPUT: path.join(root, "outputs"),
          MITECO_INGEST_OUTCOME: "success",
          FORCE_DEPLOY_REQUESTED: "false",
        },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(await readFile(path.join(root, "outputs"), "utf8")).toContain(
      "should_deploy=true",
    );
    expect(
      JSON.parse(
        await readFile(path.join(root, "public/data/recarga/manifest.json")),
      ),
    ).toEqual(retained);
    expect(
      (await validateSource("miteco", path.join(root, "public/data/miteco")))
        .manifest.retrieved_at,
    ).toBe(at(0));
  });
  it.each(["miteco", "recarga"])(
    "valida y recupera %s con fechas y bytes originales",
    async (source) => {
      const from = path.join(root, "from");
      const destination = path.join(root, "selected");
      const manifest = await dataset(source, from);
      const files = await sourceFiles(source, from);
      const mock = service(files);
      const restored = await recoverSource({
        source,
        site: SITE,
        workspace: root,
        destination,
        fetchImpl: mock.fetchImpl,
        now: NOW,
      });
      expect(restored.origin).toBe("site");
      expect(
        JSON.parse(await readFile(path.join(destination, "manifest.json"))),
      ).toEqual(manifest);
      expect(mock.seen).toContain(`/data/${source}/provinces/28.json`);
    },
  );
  it.each(["miteco", "recarga"])(
    "retiene %s si falla solo su candidato",
    async (source) => {
      const prior = path.join(root, "prior");
      const candidate = path.join(root, "candidate");
      const old = await dataset(source, prior, { hours: -100 });
      await dataset(source, candidate, { corrupt: true });
      const decision = await chooseCandidate(source, prior, candidate, {
        now: NOW,
      });
      expect(decision.fallback).toBe(true);
      expect(decision.selected.manifest.retrieved_at).toBe(old.retrieved_at);
    },
  );
  it.each(["miteco", "recarga"])(
    "no mezcla provincias de %s con una descarga corrupta",
    async (source) => {
      const from = path.join(root, "from");
      const destination = path.join(root, "selected");
      await dataset(source, from);
      await dataset(source, destination, { hours: -10 });
      const old = await readFile(path.join(destination, "manifest.json"));
      const files = await sourceFiles(source, from);
      files.set(`/data/${source}/provinces/28.json`, Buffer.from("{}"));
      await expect(
        recoverSource({
          source,
          site: SITE,
          workspace: root,
          destination,
          fetchImpl: service(files).fetchImpl,
          now: NOW,
        }),
      ).rejects.toThrow();
      expect(await readFile(path.join(destination, "manifest.json"))).toEqual(
        old,
      );
    },
  );
  it("actualiza recarga aunque falle MITECO y viceversa", async () => {
    for (const failed of ["miteco", "recarga"]) {
      for (const source of ["miteco", "recarga"]) {
        const prior = path.join(root, `${failed}-${source}-old`);
        const next = path.join(root, `${failed}-${source}-new`);
        await dataset(source, prior);
        await dataset(source, next, {
          changed: true,
          hours: 0,
          corrupt: source === failed,
        });
        const decision = await chooseCandidate(source, prior, next, {
          now: NOW,
        });
        expect(decision.changed).toBe(source !== failed);
        expect(decision.fallback).toBe(source === failed);
      }
    }
  });
  it("un candidato idéntico no rejuvenece la descarga ni genera despliegue", async () => {
    const prior = path.join(root, "old");
    const next = path.join(root, "new");
    await dataset("recarga", prior, { hours: -24 });
    await dataset("recarga", next, { hours: 0 });
    const decision = await chooseCandidate("recarga", prior, next, {
      now: NOW,
    });
    expect(decision.changed).toBe(false);
    expect(decision.selected.manifest.retrieved_at).toBe(at(-24));
  });
  it("conserva RIPREE byte a byte frente a un candidato DGT más reciente", async () => {
    const prior = path.join(root, "ripree");
    const next = path.join(root, "datex");
    await dataset("recarga", prior, { hours: -72, version: "1.2.0" });
    const archive = await validateSource("recarga", prior, { now: NOW });
    const candidate = await dataset("recarga", next, {
      hours: 0,
      changed: true,
      version: "1.2.0",
    });
    candidate.sources.ripree.url =
      "https://nap.dgt.es/datex2/v3/miterd/EnergyInfrastructureTablePublication/electrolineras.xml";
    await writeFile(path.join(next, "manifest.json"), bytes(candidate));
    const retained = await chooseCandidate("recarga", prior, next, {
      now: NOW,
    });
    expect(retained.fallback).toBe(true);
    expect(retained.changed).toBe(false);
    expect(retained.selected.all).toEqual(archive.all);
    expect(retained.selected.fingerprint).toBe(archive.fingerprint);
    await expect(
      chooseCandidate("recarga", path.join(root, "ausente"), next, {
        now: NOW,
      }),
    ).rejects.toThrow(/Procedencia RIPREE/);

    const returned = await dataset("recarga", next, {
      hours: 0,
      changed: true,
      version: "1.2.0",
    });
    const resumed = await chooseCandidate("recarga", prior, next, { now: NOW });
    expect(resumed.fallback).toBe(false);
    expect(resumed.changed).toBe(true);
    expect(resumed.selected.manifest.generation).toBe(returned.generation);
  });

  it("rechaza candidatos caducados y anteriores, pero conserva respaldos antiguos", async () => {
    const prior = path.join(root, "old");
    const next = path.join(root, "new");
    await dataset("recarga", prior, { hours: -30 });
    await dataset("recarga", next, { hours: -49, changed: true });
    expect(
      (await chooseCandidate("recarga", prior, next, { now: NOW })).fallback,
    ).toBe(true);
    await dataset("recarga", next, { hours: -40, changed: true });
    expect(
      (await chooseCandidate("recarga", prior, next, { now: NOW })).fallback,
    ).toBe(true);
  });
  it("recupera un respaldo completo si el sitio falla", async () => {
    const artifact = path.join(root, "artifact");
    await dataset("miteco", path.join(artifact, "miteco"), { hours: -100 });
    const result = await recoverSource({
      source: "miteco",
      artifact,
      workspace: root,
      destination: path.join(root, "selected"),
      site: SITE,
      fetchImpl: async () => new Response(null, { status: 503 }),
      now: NOW,
    });
    expect(result.origin).toBe("artifact");
    expect(result.valid.manifest.retrieved_at).toBe(at(-100));
  });
  it("un 404 de RIPREE antes de su primera publicación es ausencia, no fallo de carburantes", async () => {
    expect(
      await downloadSource("recarga", SITE, root, {
        fetchImpl: service(new Map()).fetchImpl,
        now: NOW,
      }),
    ).toBe(null);
  });
  it("no retrocede a un respaldo si el recibo vigente prueba que hay datos posteriores", async () => {
    const { receipt } = await snapshot();
    const artifact = path.join(root, "artifact");
    await dataset("miteco", path.join(artifact, "miteco"), { hours: -24 });
    const mock = service(new Map([["/data/publication.json", bytes(receipt)]]));
    await expect(
      recoverSource({
        source: "miteco",
        artifact,
        workspace: root,
        destination: path.join(root, "selected"),
        site: SITE,
        fetchImpl: mock.fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow("retrocede");
  });
  it("no acepta el 404 de una fuente declarada en un recibo", async () => {
    const { receipt } = await snapshot();
    await expect(
      downloadSource("recarga", SITE, root, {
        fetchImpl: service(
          new Map([["/data/publication.json", bytes(receipt)]]),
        ).fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow("Falta una fuente");
  });
  it("rechaza provincias ajenas al directorio y procedencia inventada", async () => {
    const from = path.join(root, "from");
    const manifest = await dataset("miteco", from);
    manifest.source.url = "https://fake.invalid";
    await writeFile(path.join(from, "manifest.json"), bytes(manifest));
    await expect(validateSource("miteco", from, { now: NOW })).rejects.toThrow(
      "Procedencia",
    );
    manifest.provinces[0].file = "../../outside.json";
    const files = new Map([["/data/miteco/manifest.json", bytes(manifest)]]);
    const mock = service(files);
    await expect(
      downloadSource("miteco", SITE, root, {
        fetchImpl: mock.fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow();
    expect(mock.seen.some((file) => file.includes("outside"))).toBe(false);
  });
  it("acepta REVE con procedencia oficial y datos íntegros", async () => {
    const from = path.join(root, "from");
    const manifest = await dataset("recarga", from, { reve: true });
    const valid = await validateSource("recarga", from, { now: NOW });
    expect(valid.manifest.sources.reve).toEqual(manifest.sources.reve);
    manifest.sources.reve.documentation = "https://fake.invalid";
    await writeFile(path.join(from, "manifest.json"), bytes(manifest));
    await expect(validateSource("recarga", from, { now: NOW })).rejects.toThrow(
      "REVE",
    );
  });
  it("rechaza un manifiesto REVE sin datos provinciales correspondientes", async () => {
    const from = path.join(root, "from");
    const manifest = await dataset("recarga", from);
    manifest.sources.reve = (
      await example("recarga", "manifest.json")
    ).sources.reve;
    await writeFile(path.join(from, "manifest.json"), bytes(manifest));
    await expect(validateSource("recarga", from, { now: NOW })).rejects.toThrow(
      "REVE",
    );
  });
  it("detecta cambio concurrente de publicación y deja intacto el destino", async () => {
    const { receipt, directory } = await snapshot();
    const files = await sourceFiles("miteco", path.join(directory, "miteco"));
    files.set("/data/publication.json", bytes(receipt));
    const mock = service(files, (url, map, seen) => {
      if (url.endsWith("28.json"))
        map.set("/data/publication.json", bytes({ ...receipt, id: "another" }));
      expect(seen.length).toBeLessThan(10);
    });
    await expect(
      downloadSource("miteco", SITE, root, {
        fetchImpl: mock.fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow("cambió");
  });
});

describe("recibo y verificación posterior", () => {
  it("vigila recarga con recibo, fecha, índice y provincia; admite el estado desactivado sin datos", async () => {
    const empty = await checkChargingPublication({
      siteUrl: SITE,
      enabled: false,
      fetchImpl: service(new Map()).fetchImpl,
      now: NOW,
    });
    expect(empty.ok).toBe(true);
    await expect(
      checkChargingPublication({
        siteUrl: SITE,
        enabled: true,
        fetchImpl: service(new Map()).fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow();
    const { directory, receipt } = await snapshot();
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const entry of receipt.files)
      files.set(
        `/data/${entry.file}`,
        await readFile(path.join(directory, entry.file)),
      );
    expect(
      (
        await checkChargingPublication({
          siteUrl: SITE,
          enabled: true,
          fetchImpl: service(files).fetchImpl,
          now: NOW,
        })
      ).ok,
    ).toBe(true);
    files.set("/data/recarga/index.json", Buffer.from("{}"));
    await expect(
      checkChargingPublication({
        siteUrl: SITE,
        fetchImpl: service(files).fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow("corruptos");
  });
  it("alerta de una fuente retenida y de datos RIPREE antiguos", async () => {
    const { directory, receipt } = await snapshot();
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const entry of receipt.files)
      files.set(
        `/data/${entry.file}`,
        await readFile(path.join(directory, entry.file)),
      );
    await expect(
      checkChargingPublication({
        siteUrl: SITE,
        fetchImpl: service(files).fetchImpl,
        enabled: true,
        now: new Date(+NOW + 73 * 3_600_000),
      }),
    ).rejects.toThrow("RIPREE");
    receipt.sources.miteco.status = "fallback";
    files.set("/data/publication.json", bytes(receipt));
    await expect(
      checkChargingPublication({
        siteUrl: SITE,
        fetchImpl: service(files).fetchImpl,
        now: NOW,
      }),
    ).rejects.toThrow("fallo");
  });
  it("verifica todos los archivos y esquemas con el servicio simulado", async () => {
    const { directory, receipt } = await snapshot();
    expect(await checkSnapshot(directory, { now: NOW })).toEqual(receipt);
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const entry of receipt.files)
      files.set(
        `/data/${entry.file}`,
        await readFile(path.join(directory, entry.file)),
      );
    const mock = service(files);
    await verifyPublication(SITE, receipt, root, { fetchImpl: mock.fetchImpl });
    expect(
      mock.seen.filter((file) => file !== "/data/publication.json"),
    ).toHaveLength(receipt.files.length);
  });
  it("detecta corrupción después del despliegue", async () => {
    const { receipt } = await snapshot();
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const entry of receipt.files)
      files.set(`/data/${entry.file}`, Buffer.from("{}"));
    await expect(
      verifyPublication(SITE, receipt, root, {
        fetchImpl: service(files).fetchImpl,
      }),
    ).rejects.toThrow("parcial");
  });
  it("rechaza un recibo antiguo aunque los datos sean correctos", async () => {
    const { receipt } = await snapshot();
    const mock = service(
      new Map([["/data/publication.json", bytes({ ...receipt, id: "old" })]]),
    );
    await expect(
      verifyPublication(SITE, receipt, root, { fetchImpl: mock.fetchImpl }),
    ).rejects.toThrow("recibo");
  });
  it("rechaza snapshots caducados, incompletos y con archivos extra", async () => {
    const { directory, receipt } = await snapshot();
    await expect(
      checkSnapshot(directory, {
        now: new Date(+NOW + 73 * 3_600_000),
        maxAgeHours: 72,
      }),
    ).rejects.toThrow("caducada");
    await writeFile(path.join(directory, "extra.json"), "{}");
    await expect(checkSnapshot(directory)).rejects.toThrow();
    await rm(path.join(directory, "extra.json"));
    await rm(path.join(directory, receipt.files[0].file));
    await expect(checkSnapshot(directory)).rejects.toThrow();
  });
  it("no publica estadísticas de otra descarga", async () => {
    const { directory } = await snapshot();
    await writeFile(
      path.join(directory, "estadisticas.json"),
      bytes({ retrieved_at: at(-24) }),
    );
    await expect(createReceipt(directory, { now: NOW })).rejects.toThrow(
      "estadísticas",
    );
  });
  it("rechaza rutas de escape y presupuestos desmesurados en recibos", async () => {
    const { receipt } = await snapshot();
    receipt.files[0].file = "miteco/../../outside.json";
    expect(() => validateReceipt(receipt)).toThrow();
    receipt.files[0].file = "miteco/provinces/28.json";
    receipt.files[0].bytes = 100_000_000;
    expect(() => validateReceipt(receipt)).toThrow();
  });
  it("la sustitución genérica conserva archivos anidados y rechaza escapes", async () => {
    const destination = path.join(root, "selected");
    const valid = {
      manifestBytes: bytes({ version: 1 }),
      files: [{ file: "sets/abc/01/fuel.json", bytes: bytes({ value: 1 }) }],
    };
    await replaceStaticDataset(root, destination, valid);
    expect(
      JSON.parse(await readFile(path.join(destination, valid.files[0].file))),
    ).toEqual({ value: 1 });
    await expect(
      replaceStaticDataset(root, destination, {
        ...valid,
        files: [{ file: "../../outside", bytes: Buffer.from("x") }],
      }),
    ).rejects.toThrow();
    expect(await readFile(path.join(destination, valid.files[0].file))).toEqual(
      valid.files[0].bytes,
    );
  });
});

describe("cuotas, confianza y seguridad de workflows", () => {
  const artifact = (extra = {}) => ({
    id: 1,
    name: "ripree-dataset",
    created_at: NOW.toISOString(),
    expires_at: at(71),
    expired: false,
    size_in_bytes: 10_000_000,
    digest: "sha256:" + "a".repeat(64),
    workflow_run: {
      id: 123,
      repository_id: 7,
      head_repository_id: 7,
      head_branch: "main",
      head_sha: "b".repeat(40),
    },
    ...extra,
  });
  const run = (extra = {}) => ({
    id: 123,
    head_sha: "b".repeat(40),
    repository: { full_name: REPO, id: 7 },
    head_repository: { full_name: REPO, id: 7 },
    head_branch: "main",
    path: ".github/workflows/update-ripree.yml",
    event: "schedule",
    status: "completed",
    conclusion: "success",
    ...extra,
  });
  it.each([
    { head_branch: "evil" },
    { head_repository: { full_name: "fork/repo" } },
    { event: "pull_request" },
    { conclusion: "failure" },
    { path: "other.yml" },
  ])("rechaza origen no confiable %j", (extra) => {
    expect(
      trustedRun(run(extra), REPO, ".github/workflows/update-ripree.yml"),
    ).toBe(false);
    expect(trustedTrigger({ workflow_run: run(extra) }, REPO)).toBe(false);
  });
  it("acepta solo entregas confiables, vigentes y del workflow esperado", async () => {
    const mock = service(
      new Map([["/repos/owner/fuelshift/actions/runs/123", bytes(run())]]),
    );
    expect(
      await selectArtifact({
        artifacts: [
          artifact({ expired: true }),
          artifact({ created_at: at(-73) }),
          artifact(),
        ],
        name: "ripree-dataset",
        repository: REPO,
        token: "fake",
        fetchImpl: mock.fetchImpl,
        now: NOW,
      }),
    ).toEqual({ runId: 123, artifactId: 1, digest: artifact().digest });
    expect(mock.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("un artefacto caducado nunca se descarga", async () => {
    const mock = service(new Map());
    expect(
      await selectArtifact({
        artifacts: [artifact({ expired: true })],
        name: "ripree-dataset",
        repository: REPO,
        fetchImpl: mock.fetchImpl,
        now: NOW,
      }),
    ).toBe(null);
    expect(mock.fetchImpl).not.toHaveBeenCalled();
  });
  it("respeta tamaños, presupuesto global y respaldo diario, sin limitar RIPREE a una entrega", () => {
    expect(() =>
      storageDecision([], "ripree-dataset", 65 * 1024 * 1024, NOW),
    ).toThrow();
    expect(() =>
      storageDecision(
        [artifact({ name: "other", size_in_bytes: ARTIFACT_BUDGET })],
        "energy-snapshot",
        100,
        NOW,
      ),
    ).toThrow();
    expect(storageDecision([artifact()], "ripree-dataset", 100, NOW)).toBe(
      true,
    );
    expect(
      storageDecision(
        [artifact({ name: "energy-snapshot" })],
        "energy-snapshot",
        100,
        NOW,
      ),
    ).toBe(false);
    expect(
      storageDecision(
        [artifact({ created_at: at(-25) })],
        "ripree-dataset",
        100,
        NOW,
      ),
    ).toBe(true);
  });
  it("pagina el presupuesto y falla de forma cerrada ante una respuesta inválida", async () => {
    const mock = service(
      new Map([
        ["/repos/owner/fuelshift/actions/artifacts", bytes({ artifacts: [] })],
      ]),
    );
    expect(
      await listArtifacts({
        repository: REPO,
        token: "fake",
        fetchImpl: mock.fetchImpl,
      }),
    ).toEqual([]);
    await expect(
      listArtifacts({ repository: "../evil", fetchImpl: mock.fetchImpl }),
    ).rejects.toThrow();
  });
  it("corta descargas grandes, rechaza redirecciones implícitas y URLs inseguras", async () => {
    await expect(
      boundedGet(`${SITE}/file`, {
        maxBytes: 2,
        fetchImpl: async () =>
          new Response("abcd", {
            headers: { "content-type": "application/json" },
          }),
      }),
    ).rejects.toThrow("grande");
    expect(() => siteOrigin("http://published.invalid")).toThrow();
    expect(() => siteOrigin("https://user:secret@published.invalid")).toThrow();
    expect(() => checkDate(at(1), NOW)).toThrow("futura");
  });
  it("mantiene un publicador, el interruptor cerrado, cron, retención y exclusión mutua", async () => {
    const readWorkflow = async (name) =>
      load(
        await readFile(
          new URL(`../.github/workflows/${name}`, import.meta.url),
          "utf8",
        ),
      );
    const producer = await readWorkflow("update-ripree.yml");
    const publisher = await readWorkflow("deploy-cloudflare.yml");
    // Cada 2 horas, en horas impares para no coincidir con el cron del publicador.
    expect(producer.on.schedule[0].cron).toBe("17 1-23/2 * * *");
    expect(producer.jobs.update.if).toContain("vars.RIPREE_ENABLED == 'true'");
    expect(producer.concurrency["cancel-in-progress"]).toBe(false);
    expect(publisher.concurrency.group).toBe("cloudflare-pages-production");
    expect(publisher.concurrency["cancel-in-progress"]).toBe(false);
    expect(producer.permissions).toEqual({ contents: "read", actions: "read" });
    expect(producer.jobs.update.steps[0].with.ref).toBe("${{ github.sha }}");
    expect(publisher.jobs.deploy.steps[0].with.ref).toBe("${{ github.sha }}");
    const steps = producer.jobs.update.steps;
    expect(
      steps.some((step) =>
        /wrangler|CLOUDFLARE_API_TOKEN/.test(JSON.stringify(step)),
      ),
    ).toBe(false);
    // La clave de REVE solo llega al paso que sincroniza, como secreto.
    const withReveKey = steps.filter((step) =>
      JSON.stringify(step).includes("REVE_API_KEY"),
    );
    expect(withReveKey.map((step) => step.name)).toEqual([
      "Sincronizar tarifas de REVE",
    ]);
    expect(withReveKey[0].env.REVE_API_KEY).toBe("${{ secrets.REVE_API_KEY }}");
    expect(
      steps.find((step) => step.uses?.startsWith("actions/upload-artifact@"))
        .with["retention-days"],
    ).toBe(1);
    expect(producer.jobs.update["timeout-minutes"]).toBe(30);
    expect(withReveKey[0].run).toContain("--max-seconds 1200");
    const deployment = publisher.jobs.deploy.steps.find(
      (step) => step.id === "deployment",
    );
    expect(deployment.env.CLOUDFLARE_API_TOKEN).toBeDefined();
    expect(
      publisher.jobs.deploy.steps.some((step) =>
        step.run?.includes("energy-delivery.mjs verify"),
      ),
    ).toBe(true);
  });
});

// Se invoca la misma entrada que usa la CLI, con servicios externos inyectados.
// El reloj de las fixtures conserva fechas relativas para no caducar la suite.
describe("comandos de entrega sin servicios reales", () => {
  const artifact = (name, id = 1) => ({
    id,
    name,
    created_at: at(-1),
    expires_at: at(71),
    expired: false,
    size_in_bytes: 1000,
    digest: "sha256:" + "a".repeat(64),
    workflow_run: {
      id,
      repository_id: 7,
      head_repository_id: 7,
      head_branch: "main",
      head_sha: "b".repeat(40),
    },
  });
  const run = (name) => ({
    head_sha: "b".repeat(40),
    repository: { full_name: REPO, id: 7 },
    head_repository: { full_name: REPO, id: 7 },
    head_branch: "main",
    path:
      name === "energy-snapshot"
        ? ".github/workflows/deploy-cloudflare.yml"
        : ".github/workflows/update-ripree.yml",
    event: "schedule",
    status: "completed",
    conclusion: "success",
  });
  function api(artifacts = [], files = new Map()) {
    files.set("/repos/owner/fuelshift/actions/artifacts", bytes({ artifacts }));
    for (const a of artifacts)
      files.set(
        `/repos/owner/fuelshift/actions/runs/${a.workflow_run.id}`,
        bytes({ ...run(a.name), id: a.workflow_run.id }),
      );
    return service(files).fetchImpl;
  }
  function cli(extra = {}, dependencies = {}) {
    return createDelivery({
      root,
      env: {
        RUNNER_TEMP: root,
        CLOUDFLARE_PAGES_URL: SITE,
        GITHUB_REPOSITORY: REPO,
        GITHUB_OUTPUT: path.join(root, "outputs"),
        RIPREE_ENABLED: "true",
        ...extra,
      },
      ...dependencies,
    });
  }
  const outputs = () => readFile(path.join(root, "outputs"), "utf8");
  async function candidates(current = true) {
    await dataset("miteco", path.join(root, "data/processed/miteco"));
    await dataset(
      "miteco",
      path.join(root, "data/processed/miteco-candidate"),
      { changed: true, hours: 0 },
    );
    if (current)
      await dataset("recarga", path.join(root, "data/processed/recarga"));
  }
  async function downloadFixture(source) {
    return vi.fn(async (_command, args) => {
      await cp(source, args.at(-1), { recursive: true });
    });
  }
  async function backupFixture() {
    const result = await snapshot();
    const backup = path.join(root, "energy-backup");
    await cp(result.directory, backup, { recursive: true });
    return { ...result, backup };
  }
  function record(date) {
    return {
      schema_version: "1.0.0",
      date,
      retrieved_at: `${date}T12:00:00Z`,
      reported_at: `${date}T13:00:00`,
      station_count: 11000,
      province_count: 52,
      source: {
        attribution: "MITECO",
        catalog: "https://example.invalid",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
      },
      fuels: Object.fromEntries(
        HISTORY_FUELS.map((fuel) => [
          fuel,
          {
            national: {
              mean: 1.5,
              min: 1.2,
              max: 2,
              count: 10000,
              excluded: 1000,
            },
            provinces: { 28: { mean: 1.5, count: 100 } },
          },
        ]),
      ),
    };
  }
  async function daily(directory, dates) {
    await mkdir(path.join(directory, "diario"), { recursive: true });
    for (const date of dates)
      await writeFile(
        path.join(directory, "diario", `${date}.json`),
        bytes(record(date)),
      );
    await publishHistory(path.join(directory, "diario"), directory);
  }
  async function publishedFiles(directory, receipt) {
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const f of receipt.files)
      files.set(
        `/data/${f.file}`,
        await readFile(path.join(directory, f.file)),
      );
    return files;
  }
  it("select publica ambas fuentes activas y conserva la fecha original si MITECO falló", async () => {
    await candidates();
    const delivered = path.join(root, "ripree");
    const expected = await dataset("recarga", delivered, {
      changed: true,
      hours: 0,
    });
    await cli(
      { MITECO_INGEST_OUTCOME: "failure" },
      {
        fetchImpl: api([artifact("ripree-dataset")]),
        execFile: await downloadFixture(delivered),
      },
    )(["select"]);
    expect(await outputs()).toContain("miteco_status=fallback");
    expect(await outputs()).toContain("recarga_status=updated");
    expect(await outputs()).toContain("should_deploy=true");
    expect(
      (await validateSource("recarga", path.join(root, "public/data/recarga")))
        .manifest,
    ).toEqual(expected);
  });
  it.each([false, true])(
    "limpia una descarga parcial y publica carburantes (RIPREE previo: %s)",
    async (hasCurrent) => {
      await candidates(hasCurrent);
      const execFile = vi.fn(async (_command, args) => {
        await dataset("recarga", args.at(-1), { corrupt: true });
        throw new Error("transferencia cortada");
      });
      await cli(
        {},
        { fetchImpl: api([artifact("ripree-dataset")]), execFile },
      )(["select"]);
      expect(await outputs()).toContain("should_deploy=true");
      expect(await outputs()).toContain("recarga_status=fallback");
      await expect(
        readFile(
          path.join(root, "data/processed/recarga-candidate/manifest.json"),
        ),
      ).rejects.toThrow();
      if (hasCurrent)
        expect(
          (
            await validateSource(
              "recarga",
              path.join(root, "public/data/recarga"),
            )
          ).manifest.retrieved_at,
        ).toBe(at(-1));
      else
        await expect(
          readFile(path.join(root, "public/data/recarga/manifest.json")),
        ).rejects.toThrow();
    },
  );
  it("un candidato inválido se limpia y se prueba el artefacto anterior", async () => {
    await candidates();
    const delivered = path.join(root, "ripree");
    await dataset("recarga", delivered, { changed: true, hours: 0 });
    const execFile = vi.fn(async (_command, args) => {
      if (execFile.mock.calls.length === 1) {
        await dataset("recarga", args.at(-1), { corrupt: true });
      } else await cp(delivered, args.at(-1), { recursive: true });
    });
    await cli(
      {},
      {
        fetchImpl: api([
          artifact("ripree-dataset", 2),
          artifact("ripree-dataset", 1),
        ]),
        execFile,
      },
    )(["select"]);
    expect(execFile).toHaveBeenCalledTimes(2);
    expect(await outputs()).toContain("recarga_status=updated");
  });
  it("una API de artefactos caída no bloquea la primera publicación de carburantes", async () => {
    await candidates(false);
    await cli({}, { fetchImpl: service(new Map()).fetchImpl })(["select"]);
    expect(await outputs()).toContain("should_deploy=true");
    expect(await outputs()).toContain("recarga_status=fallback");
  });
  it("recover recupera un snapshot completo sin depender de Pages", async () => {
    const { directory, receipt } = await snapshot();
    await cli(
      {},
      {
        fetchImpl: api([artifact("energy-snapshot")]),
        execFile: await downloadFixture(directory),
      },
    )(["recover"]);
    expect(
      (await validateSource("miteco", path.join(root, "data/processed/miteco")))
        .fingerprint,
    ).toBe(receipt.sources.miteco.manifest_sha256);
    expect(
      (
        await validateSource(
          "recarga",
          path.join(root, "data/processed/recarga"),
        )
      ).fingerprint,
    ).toBe(receipt.sources.recarga.manifest_sha256);
  });
  it("recover usa Pages íntegro aunque GitHub esté caído", async () => {
    const { directory, receipt } = await snapshot();
    await cli(
      {},
      {
        fetchImpl: service(await publishedFiles(directory, receipt)).fetchImpl,
      },
    )(["recover"]);
    expect(
      (
        await validateSource(
          "recarga",
          path.join(root, "data/processed/recarga"),
        )
      ).fingerprint,
    ).toBe(receipt.sources.recarga.manifest_sha256);
    expect(
      (await readdir(root)).some((name) =>
        name.startsWith(".source-download-"),
      ),
    ).toBe(false);
  });
  it.each([false, true])(
    "recover distingue ausencia inicial de pérdida de RIPREE publicado (%s)",
    async (published) => {
      const { receipt } = await snapshot();
      if (!published) {
        receipt.sources.recarga = null;
        receipt.files = receipt.files.filter(
          (f) => !f.file.startsWith("recarga/"),
        );
      }
      const fetchImpl = service(
        new Map([["/data/publication.json", bytes(receipt)]]),
      ).fetchImpl;
      if (published)
        await expect(
          cli({}, { fetchImpl })(["recover", "recarga"]),
        ).rejects.toThrow("publicada");
      else await cli({}, { fetchImpl })(["recover", "recarga"]);
    },
  );
  it.each([false, true])(
    "un fallo HTTP de RIPREE conserva la evidencia de publicación del snapshot (%s)",
    async (wasPublished) => {
      const { directory } = await snapshot();
      if (!wasPublished)
        await rm(path.join(directory, "recarga"), {
          recursive: true,
          force: true,
        });
      const saved = await createReceipt(directory, { now: NOW });
      const known = structuredClone(saved);
      known.sources.recarga = null;
      known.files = known.files.filter((f) => !f.file.startsWith("recarga/"));
      const mock = api(
        [artifact("energy-snapshot")],
        new Map([["/data/publication.json", bytes(known)]]),
      );
      const fetchImpl = (url, options) =>
        new URL(url).pathname === "/data/recarga/manifest.json"
          ? Promise.resolve(new Response(null, { status: 503 }))
          : mock(url, options);
      await cli(
        {},
        { fetchImpl, execFile: await downloadFixture(directory) },
      )(["recover", "recarga"]);
      if (wasPublished)
        expect(
          (
            await validateSource(
              "recarga",
              path.join(root, "data/processed/recarga"),
            )
          ).fingerprint,
        ).toBe(saved.sources.recarga.manifest_sha256);
      else
        await expect(
          readFile(path.join(root, "data/processed/recarga/manifest.json")),
        ).rejects.toThrow();
    },
  );
  it("history cuenta la unión de días de Pages sin duplicarlos al repetir", async () => {
    const { directory } = await snapshot();
    await daily(path.join(directory, "historico"), [
      "2026-10-12",
      "2026-10-13",
    ]);
    const receipt = await createReceipt(directory, { now: NOW });
    await daily(path.join(root, "historico"), ["2026-10-12"]);
    const command = cli(
      {},
      {
        fetchImpl: service(await publishedFiles(directory, receipt)).fetchImpl,
      },
    );
    await command(["history"]);
    expect(await outputs()).toContain("restored=1");
    await rm(path.join(root, "outputs"));
    await command(["history"]);
    expect(await outputs()).toContain("restored=0");
  });
  it("history cuenta días recuperados parcialmente y desde snapshot una sola vez", async () => {
    const { backup } = await backupFixture();
    await daily(path.join(backup, "historico"), ["2026-10-12", "2026-10-13"]);
    const receipt = await createReceipt(backup, { now: NOW });
    const files = await publishedFiles(backup, receipt);
    files.delete("/data/historico/diario/2026-10-13.json");
    await cli({}, { fetchImpl: service(files).fetchImpl })(["history"]);
    expect(await outputs()).toContain("restored=2");
    expect(
      (await readRecords(path.join(root, "historico/diario"))).records,
    ).toHaveLength(2);
  });
  it("history bloquea una recuperación incompleta sin snapshot válido", async () => {
    const { directory } = await snapshot();
    await daily(path.join(directory, "historico"), ["2026-10-12"]);
    const receipt = await createReceipt(directory, { now: NOW });
    const files = await publishedFiles(directory, receipt);
    files.delete("/data/historico/diario/2026-10-12.json");
    await expect(
      cli({}, { fetchImpl: service(files).fetchImpl })(["history"]),
    ).rejects.toThrow();
    await expect(
      readFile(path.join(root, "public/data/historico/nacional.json")),
    ).rejects.toThrow();
  });
  it("history conserva el snapshot si Pages pierde tanto el índice como el recibo", async () => {
    const { backup } = await backupFixture();
    await daily(path.join(backup, "historico"), ["2026-10-12"]);
    await createReceipt(backup, { now: NOW });
    await cli({}, { fetchImpl: service(new Map()).fetchImpl })(["history"]);
    expect(await outputs()).toContain("restored=1");
    expect(
      (await readRecords(path.join(root, "public/data/historico/diario")))
        .records,
    ).toHaveLength(1);
  });
  it("history admite ausencia inicial sin recibo", async () => {
    await cli({}, { fetchImpl: service(new Map()).fetchImpl })(["history"]);
    expect(await outputs()).toContain("restored=0");
  });
  async function monthly() {
    const { backup } = await backupFixture();
    const directory = path.join(backup, "historico-miteco");
    await mkdir(directory);
    await writeFile(
      path.join(directory, "manifest.json"),
      bytes({ last_date: "2026-10-01" }),
    );
    await writeFile(path.join(directory, "mes.json"), bytes({ value: 1 }));
    await mkdir(path.join(root, "public/data/historico-miteco"), {
      recursive: true,
    });
    await writeFile(
      path.join(root, "public/data/historico-miteco/manifest.json"),
      bytes({ last_date: "2026-09-01" }),
    );
    const receipt = await createReceipt(backup, { now: NOW });
    return { backup, receipt };
  }
  it("monthly-fallback conserva la copia que coincide con el recibo", async () => {
    const { receipt } = await monthly();
    await cli(
      {},
      {
        fetchImpl: service(
          new Map([["/data/publication.json", bytes(receipt)]]),
        ).fetchImpl,
      },
    )(["monthly-fallback"]);
    expect(
      JSON.parse(
        await readFile(
          path.join(root, "public/data/historico-miteco/mes.json"),
        ),
      ),
    ).toEqual({ value: 1 });
  });
  it.each(["receipt", "baseline"])(
    "monthly-fallback impide retrocesos frente a %s",
    async (reference) => {
      const { receipt } = await monthly();
      if (reference === "receipt")
        receipt.files.find(
          (f) => f.file === "historico-miteco/mes.json",
        ).sha256 = "f".repeat(64);
      else
        await writeFile(
          path.join(root, "public/data/historico-miteco/manifest.json"),
          bytes({ last_date: "2026-11-01" }),
        );
      await expect(
        cli(
          {},
          {
            fetchImpl: service(
              new Map([["/data/publication.json", bytes(receipt)]]),
            ).fetchImpl,
          },
        )(["monthly-fallback"]),
      ).rejects.toThrow(/retrocede/);
      await expect(
        readFile(path.join(root, "public/data/historico-miteco/mes.json")),
      ).rejects.toThrow();
    },
  );
  it("monthly-fallback permite recuperación si Pages ha perdido sus datos", async () => {
    await monthly();
    await cli(
      {},
      { fetchImpl: service(new Map()).fetchImpl },
    )(["monthly-fallback"]);
    expect(
      JSON.parse(
        await readFile(
          path.join(root, "public/data/historico-miteco/manifest.json"),
        ),
      ).last_date,
    ).toBe("2026-10-01");
  });
  it.each([false, true])(
    "verify reintenta exactamente tres veces y solo confirma contenido íntegro (%s)",
    async (recovers) => {
      const { directory, receipt } = await snapshot();
      const files = await publishedFiles(directory, receipt);
      let attempts = 0;
      const good = service(files).fetchImpl;
      const fetchImpl = async (url, options) => {
        if (
          new URL(url).pathname === "/data/publication.json" &&
          ++attempts < (recovers ? 3 : 100)
        )
          return new Response(null, { status: 503 });
        return good(url, options);
      };
      const sleep = vi.fn();
      const result = cli({}, { fetchImpl, sleep })(["verify", directory]);
      if (recovers) await result;
      else await expect(result).rejects.toThrow();
      expect(sleep).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledWith(10000);
    },
  );
  it.each(["private", "branch", "untrusted", "valid"])(
    "guard valida el contexto %s",
    async (context) => {
      const file = path.join(root, "event.json");
      await writeFile(
        file,
        bytes(
          context === "untrusted"
            ? {
                workflow_run: { ...run("ripree-dataset"), head_branch: "evil" },
              }
            : {},
        ),
      );
      const result = cli({
        GITHUB_EVENT_PATH: file,
        GITHUB_REF:
          context === "branch" ? "refs/heads/evil" : "refs/heads/main",
        GITHUB_REPOSITORY_VISIBILITY:
          context === "private" ? "private" : "public",
      })(["guard"]);
      if (context === "valid") await result;
      else await expect(result).rejects.toThrow();
    },
  );
  it.each([false, true])(
    "storage avisa del umbral y de entregas omitidas (%s)",
    async (duplicate) => {
      await dataset("recarga", path.join(root, "ripree"));
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      const a = {
        ...artifact(duplicate ? "energy-snapshot" : "other"),
        created_at: NOW.toISOString(),
        size_in_bytes: 240_000_000,
      };
      await cli(
        {},
        { fetchImpl: api([a]) },
      )(["storage", "energy-snapshot", "ripree"]);
      expect(warning.mock.calls.flat().join(" ")).toContain("240 MB");
      if (duplicate)
        expect(warning.mock.calls.flat().join(" ")).toContain("omitida");
      expect(await outputs()).toContain(`upload=${!duplicate}`);
      warning.mockRestore();
    },
  );
  it("receipt y validaciones usan la misma entrada que Actions", async () => {
    const { directory } = await snapshot();
    const command = cli();
    await command(["validate-ripree", path.join(directory, "recarga")]);
    await command([
      "validate-ripree-retained",
      path.join(directory, "recarga"),
    ]);
    await command(["receipt", directory]);
    await checkSnapshot(directory);
    await expect(command(["unknown"])).rejects.toThrow("desconocido");
  });
});

describe("desactivación voluntaria sin ocultar integridad", () => {
  it("conserva RIPREE antiguo sin alerta de frescura o fallback al apagar la ingesta", async () => {
    const { directory, receipt } = await snapshot();
    receipt.sources.recarga.status = "fallback";
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const f of receipt.files)
      files.set(
        `/data/${f.file}`,
        await readFile(path.join(directory, f.file)),
      );
    const check = (enabled) =>
      checkChargingPublication({
        siteUrl: SITE,
        enabled,
        now: new Date(+NOW + 100 * 3600000),
        fetchImpl: service(files).fetchImpl,
      });
    expect((await check(false)).ok).toBe(true);
    await expect(check(true)).rejects.toThrow("RIPREE");
    const manifestBytes = files.get("/data/recarga/manifest.json");
    const manifest = JSON.parse(manifestBytes);
    manifest.retrieved_at = "2099-01-01T00:00:00Z";
    files.set("/data/recarga/manifest.json", bytes(manifest));
    receipt.sources.recarga.manifest_sha256 = sha(bytes(manifest));
    files.set("/data/publication.json", bytes(receipt));
    await expect(check(false)).rejects.toThrow("futuro");
    files.set("/data/recarga/manifest.json", manifestBytes);
    receipt.sources.recarga.manifest_sha256 = sha(manifestBytes);
    files.set("/data/publication.json", bytes(receipt));
    files.set("/data/recarga/index.json", bytes({}));
    await expect(check(false)).rejects.toThrow("corruptos");
    files.delete("/data/recarga/manifest.json");
    await expect(check(false)).rejects.toThrow("esperado");
  });
  it("expone los outcomes originales después de publicar y limita GH_TOKEN", async () => {
    for (const file of [
      "deploy-cloudflare.yml",
      "update-ripree.yml",
      "update-miteco-history.yml",
      "vigilancia-produccion.yml",
    ]) {
      const workflow = load(
        await readFile(
          new URL(`../.github/workflows/${file}`, import.meta.url),
          "utf8",
        ),
      );
      for (const job of Object.values(workflow.jobs)) {
        expect(job.env?.GH_TOKEN).toBeUndefined();
        for (const step of job.steps) {
          if (step.env?.GH_TOKEN)
            expect(step.run).toMatch(
              /gh |energy-delivery.mjs (guard|recover|select|storage)|monthly_delivery recover --github/,
            );
        }
      }
      if (file !== "deploy-cloudflare.yml") continue;
      const steps = workflow.jobs.deploy.steps;
      const report = steps.at(-1);
      expect(report.if).toContain("!cancelled()");
      expect(report.env.MITECO_OUTCOME).toContain(
        "steps.miteco_ingestion.outcome",
      );
      expect(report.env.MONTHLY_OUTCOME).toContain(
        "steps.monthly_delivery.outcome",
      );
      expect(report.run).toContain('"$failed" == "true"');
      expect(report.run).toContain("Publicación correcta; falló el respaldo");
      expect(steps.findIndex((s) => s.id === "deployment")).toBeLessThan(
        steps.indexOf(report),
      );
      expect(steps.findIndex((s) => s.id === "snapshot_upload")).toBeLessThan(
        steps.indexOf(report),
      );
      expect(steps.find((s) => s.id === "history_source").run).not.toContain(
        "price-history.mjs restore",
      );
      expect(
        steps.find((s) => s.id === "history_plan").env.HISTORY_RESTORED,
      ).toContain("history_guard.outputs.restored");
    }
  });
});

describe("resultado final del publicador", () => {
  it.each([
    ["failure", "success", "success", 1, "ingesta MITECO"],
    ["success", "failure", "success", 1, "entrega mensual"],
    ["failure", "failure", "success", 1, "ingesta MITECO"],
    [
      "success",
      "success",
      "failure",
      0,
      "Publicación correcta; falló el respaldo",
    ],
    ["success", "success", "success", 0, ""],
  ])(
    "ejecuta el informe Bash con outcomes %s / %s / %s",
    async (miteco, monthly, backup, code, message) => {
      const workflow = load(
        await readFile(
          new URL(
            "../.github/workflows/deploy-cloudflare.yml",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const script = workflow.jobs.deploy.steps.at(-1).run;
      const summary = path.join(root, "summary.md");
      const result = spawnSync(
        process.platform === "win32"
          ? "C:/Program Files/Git/bin/bash.exe"
          : "bash",
        ["--noprofile", "--norc", "-c", script],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            GITHUB_STEP_SUMMARY: summary.replaceAll("\\", "/"),
            MITECO_OUTCOME: miteco,
            MONTHLY_OUTCOME: monthly,
            DEPLOY_OUTCOME: "success",
            VERIFY_OUTCOME: "success",
            BUDGET_OUTCOME: "success",
            BACKUP_OUTCOME: backup,
          },
        },
      );
      expect(result.status, result.stderr).toBe(code);
      expect(result.stdout).toContain(message);
      expect(await readFile(summary, "utf8")).toContain(
        "Despliegue: success; verificación: success",
      );
    },
  );
});

describe("snapshots publicados con alerta posterior", () => {
  it.each(["valid", "unverified", "untrusted", "ripree"])(
    "comprueba la evidencia de publicación: %s",
    async (kind) => {
      const name = kind === "ripree" ? "ripree-dataset" : "energy-snapshot";
      const artifact = {
        id: 1,
        name,
        created_at: at(-1),
        expires_at: at(71),
        expired: false,
        size_in_bytes: 1000,
        digest: "sha256:" + "a".repeat(64),
        workflow_run: {
          id: 123,
          repository_id: 7,
          head_repository_id: 7,
          head_branch: "main",
          head_sha: "b".repeat(40),
        },
      };
      const run = {
        id: 123,
        head_sha: "b".repeat(40),
        repository: { full_name: REPO, id: 7 },
        head_repository: { full_name: REPO, id: 7 },
        head_branch: kind === "untrusted" ? "evil" : "main",
        path:
          name === "energy-snapshot"
            ? ".github/workflows/deploy-cloudflare.yml"
            : ".github/workflows/update-ripree.yml",
        event: "schedule",
        status: "completed",
        conclusion: "failure",
      };
      const steps = [
        "Validar el disparador y coste cero",
        "Desplegar en Cloudflare Pages",
        "Comprobar el recibo y todos los datos publicados",
        "Conservar el último conjunto comprobado",
      ].map((name) => ({
        name,
        conclusion:
          kind === "unverified" && name.includes("recibo")
            ? "failure"
            : "success",
      }));
      const files = new Map([
        ["/repos/owner/fuelshift/actions/runs/123", bytes(run)],
        [
          "/repos/owner/fuelshift/actions/runs/123/jobs",
          bytes({ jobs: [{ name: "validar-construir-desplegar", steps }] }),
        ],
      ]);
      expect(
        await selectArtifact({
          artifacts: [artifact],
          name,
          repository: REPO,
          token: "fake",
          fetchImpl: service(files).fetchImpl,
          now: NOW,
        }),
      ).toEqual(
        kind === "valid"
          ? { runId: 123, artifactId: 1, digest: artifact.digest }
          : null,
      );
    },
  );
});

describe("N1: ausencia de recarga acreditada al recuperar un snapshot", () => {
  // `version` es la del conjunto publicado que sirve de evidencia posterior.
  async function withoutCharging(version = "1.1.0") {
    const { directory, receipt: published } = await snapshot({ version });
    await rm(path.join(directory, "recarga"), { recursive: true, force: true });
    const receipt = await createReceipt(directory, {
      now: new Date(+NOW - 30 * 60_000),
    });
    expect(await checkSnapshot(directory, { now: NOW })).toEqual(receipt);
    return { directory, receipt, published };
  }

  function recover(
    directory,
    fetchImpl,
    destination = path.join(root, "selected"),
  ) {
    return recoverSource({
      source: "recarga",
      site: SITE,
      workspace: root,
      destination,
      artifact: directory,
      fetchImpl,
      now: NOW,
    });
  }

  it("bloquea Pages caído con snapshot válido sin recarga si no puede acreditar que nunca se publicó", async () => {
    const { directory, receipt } = await withoutCharging();
    expect(receipt.sources.recarga).toBeNull();
    await expect(
      recover(directory, async () => new Response(null, { status: 503 })),
    ).rejects.toThrow("::error::No se puede acreditar la ausencia de RIPREE");
    await expect(
      readFile(path.join(root, "selected/manifest.json")),
    ).rejects.toThrow();
    expect(await checkSnapshot(directory, { now: NOW })).toEqual(receipt);
  });

  it("admite ausencia cuando el recibo público y el snapshot la acreditan aunque los datos respondan 503", async () => {
    const { directory, receipt } = await withoutCharging();
    const result = await recover(directory, async (url) =>
      new URL(url).pathname === "/data/publication.json"
        ? new Response(bytes(receipt), {
            headers: { "content-type": "application/json" },
          })
        : new Response(null, { status: 503 }),
    );
    expect(result).toEqual({ valid: null, origin: "absent" });
    await expect(
      readFile(path.join(root, "selected/manifest.json")),
    ).rejects.toThrow();
  });

  it("bloquea un manifiesto de recarga que contradice los recibos sin recarga", async () => {
    const { directory, receipt } = await withoutCharging();
    await expect(
      recover(
        directory,
        async (url) =>
          new Response(
            bytes(
              new URL(url).pathname === "/data/publication.json"
                ? receipt
                : { generation: "existing" },
            ),
            { headers: { "content-type": "application/json" } },
          ),
      ),
    ).rejects.toThrow("No se puede acreditar la ausencia de RIPREE");
    await expect(
      readFile(path.join(root, "selected/manifest.json")),
    ).rejects.toThrow();
  });

  it.each(
    CHARGING_SCHEMA_VERSIONS.flatMap((version) =>
      [
        "public",
        "observed-unavailable",
        "observed-absent",
        "local",
        "partial-local",
      ].map((evidence) => [evidence, version]),
    ),
  )(
    "un snapshot antiguo sin recarga no descarta evidencia posterior: %s (%s)",
    async (evidence, version) => {
      const { directory, published, receipt } = await withoutCharging(version);
      const destination = path.join(root, "selected");
      if (evidence === "local")
        await dataset("recarga", destination, {
          hours: 0,
          changed: true,
          version,
        });
      if (evidence === "partial-local") {
        await mkdir(destination);
        await writeFile(path.join(destination, "manifest.json"), "{}");
      }
      const retained = evidence.includes("local")
        ? await readFile(path.join(destination, "manifest.json"))
        : null;
      let receiptRequests = 0;
      await expect(
        recover(directory, async (url) => {
          if (new URL(url).pathname === "/data/publication.json") {
            receiptRequests++;
            if (
              evidence === "public" ||
              (evidence.startsWith("observed-") && receiptRequests === 1)
            )
              return new Response(bytes(published), {
                headers: { "content-type": "application/json" },
              });
            if (evidence === "observed-absent")
              return new Response(bytes(receipt), {
                headers: { "content-type": "application/json" },
              });
          }
          return new Response(null, { status: 503 });
        }),
      ).rejects.toThrow("No se puede acreditar la ausencia de RIPREE");
      if (retained)
        expect(await readFile(path.join(destination, "manifest.json"))).toEqual(
          retained,
        );
      else
        await expect(
          readFile(path.join(destination, "manifest.json")),
        ).rejects.toThrow();
      if (evidence.startsWith("observed-")) expect(receiptRequests).toBe(2);
    },
  );

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "recupera un snapshot completo con recarga %s cuando Pages no responde",
    async (version) => {
      const { directory, receipt } = await snapshot({ version });
      const original = await readFile(
        path.join(directory, "recarga/manifest.json"),
      );
      await checkSnapshot(directory, { now: NOW });
      const result = await recover(
        directory,
        async () => new Response(null, { status: 503 }),
      );
      expect(result.origin).toBe("artifact");
      const selected = await validateSource(
        "recarga",
        path.join(root, "selected"),
        { now: NOW },
      );
      expect(selected.fingerprint).toBe(
        receipt.sources.recarga.manifest_sha256,
      );
      expect(selected.manifest.retrieved_at).toBe(
        receipt.sources.recarga.retrieved_at,
      );
      // Sin rejuvenecer: la fecha es la de la descarga original, no la de ahora.
      expect(selected.manifest.retrieved_at).toBe(at(-1));
      expect(selected.manifest.schema_version).toBe(version);
      expect(await readFile(path.join(root, "selected/manifest.json"))).toEqual(
        original,
      );
      expect(selected.all).toEqual(result.valid.all);
    },
  );
});

// Matriz obligatoria de la PR 1 (docs/planificador-electrico-plan.md): el
// publicador, los respaldos y la vigilancia aceptan 1.1.0 y 1.2.0 sin migrar
// bytes ni fechas. Las reglas de N1 se repiten por versión en su bloque.
describe("contrato de recarga 1.1.0 y 1.2.0 en entrega y vigilancia", () => {
  async function publishedFiles(directory, receipt) {
    const files = new Map([["/data/publication.json", bytes(receipt)]]);
    for (const entry of receipt.files)
      files.set(
        `/data/${entry.file}`,
        await readFile(path.join(directory, entry.file)),
      );
    return files;
  }

  function monitor(files, { enabled = true, now = NOW } = {}) {
    return checkChargingPublication({
      siteUrl: SITE,
      enabled,
      now,
      fetchImpl: service(files).fetchImpl,
    });
  }

  // Sustituye un documento publicado y mantiene coherentes manifiesto y recibo,
  // para que el rechazo venga solo del contenido cambiado.
  function republish(files, receipt, file, document) {
    const data = bytes(document);
    files.set(`/data/recarga/${file}`, data);
    const manifest = JSON.parse(files.get("/data/recarga/manifest.json"));
    const entry =
      file === "index.json"
        ? manifest.index
        : manifest.provinces.find((item) => item.file === file);
    entry.bytes = data.length;
    entry.sha256 = sha(data);
    const manifestBytes = bytes(manifest);
    files.set("/data/recarga/manifest.json", manifestBytes);
    receipt.sources.recarga.manifest_sha256 = sha(manifestBytes);
    files.set("/data/publication.json", bytes(receipt));
  }

  it("la vigilancia admite exactamente las versiones del validador", () => {
    expect(MONITORED_CHARGING_VERSIONS).toEqual(CHARGING_SCHEMA_VERSIONS);
  });

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "conjunto y snapshot íntegros %s: bytes, generación y fecha originales",
    async (version) => {
      const from = path.join(root, "from");
      const manifest = await dataset("recarga", from, { hours: -5, version });
      const valid = await validateSource("recarga", from, { now: NOW });
      expect(valid.schemaVersion).toBe(version);
      expect(valid.generation).toBe(manifest.generation);
      expect(valid.manifest.retrieved_at).toBe(at(-5));
      for (const { file, bytes: data } of valid.all)
        expect(data).toEqual(await readFile(path.join(from, file)));

      const { directory, receipt } = await snapshot({ version });
      expect(await checkSnapshot(directory, { now: NOW })).toEqual(receipt);
      expect(receipt.sources.recarga.retrieved_at).toBe(at(-1));
      expect(receipt.sources.recarga.manifest_sha256).toBe(
        sha(await readFile(path.join(directory, "recarga/manifest.json"))),
      );
    },
  );

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "recupera %s desde Pages con fechas y bytes originales",
    async (version) => {
      const from = path.join(root, "from");
      const destination = path.join(root, "selected");
      await dataset("recarga", from, { hours: -30, version });
      const restored = await recoverSource({
        source: "recarga",
        site: SITE,
        workspace: root,
        destination,
        fetchImpl: service(await sourceFiles("recarga", from)).fetchImpl,
        now: NOW,
      });
      expect(restored.origin).toBe("site");
      for (const file of ["manifest.json", "index.json", "provinces/28.json"])
        expect(await readFile(path.join(destination, file))).toEqual(
          await readFile(path.join(from, file)),
        );
      expect(restored.valid.manifest.retrieved_at).toBe(at(-30));
    },
  );

  it("rechaza por completo un candidato mezclado y conserva el último válido", async () => {
    const prior = path.join(root, "prior");
    const candidate = path.join(root, "candidate");
    const legacy = path.join(root, "legacy");
    const old = await dataset("recarga", prior, {
      hours: -20,
      version: "1.2.0",
    });
    // Manifiesto e índice 1.2.0 con la provincia de un conjunto 1.1.0: hashes
    // y tamaños cuadran, pero versión y generación no.
    const manifest = await dataset("recarga", candidate, {
      hours: 0,
      changed: true,
      version: "1.2.0",
    });
    await dataset("recarga", legacy, { hours: 0, version: "1.1.0" });
    const foreign = await readFile(path.join(legacy, "provinces/28.json"));
    await writeFile(path.join(candidate, "provinces/28.json"), foreign);
    manifest.provinces[0].bytes = foreign.length;
    manifest.provinces[0].sha256 = sha(foreign);
    await writeFile(path.join(candidate, "manifest.json"), bytes(manifest));
    await expect(
      validateSource("recarga", candidate, { now: NOW }),
    ).rejects.toThrow("misma versión de contrato");
    const decision = await chooseCandidate("recarga", prior, candidate, {
      now: NOW,
    });
    expect(decision.fallback).toBe(true);
    expect(decision.selected.manifest).toEqual(old);
  });

  it("rechaza una versión desconocida aunque hashes y procedencia cuadren", async () => {
    const from = path.join(root, "from");
    const manifest = await dataset("recarga", from, { version: "1.2.0" });
    manifest.schema_version = "1.3.0";
    await writeFile(path.join(from, "manifest.json"), bytes(manifest));
    await expect(validateSource("recarga", from, { now: NOW })).rejects.toThrow(
      "versión de contrato no admitida",
    );
  });

  it("1.2.0: la procedencia inventada y la generación ajena se rechazan", async () => {
    const from = path.join(root, "from");
    const manifest = await dataset("recarga", from, { version: "1.2.0" });
    manifest.sources.ripree.url = "https://fake.invalid";
    await writeFile(path.join(from, "manifest.json"), bytes(manifest));
    await expect(validateSource("recarga", from, { now: NOW })).rejects.toThrow(
      "Procedencia",
    );
    // Generación coherente entre archivos pero que no es la huella del detalle.
    const forged = await dataset("recarga", from, { version: "1.2.0" });
    const generation = "b".repeat(20);
    forged.generation = generation;
    for (const file of ["index.json", "provinces/28.json"]) {
      const document = JSON.parse(await readFile(path.join(from, file)));
      document.generation = generation;
      const data = bytes(document);
      await writeFile(path.join(from, file), data);
      const entry = file === "index.json" ? forged.index : forged.provinces[0];
      entry.bytes = data.length;
      entry.sha256 = sha(data);
    }
    await writeFile(path.join(from, "manifest.json"), bytes(forged));
    await expect(validateSource("recarga", from, { now: NOW })).rejects.toThrow(
      "generación no corresponde",
    );
  });

  it("1.2.0: una fuente que falla no bloquea la otra", async () => {
    for (const failed of ["miteco", "recarga"]) {
      for (const source of ["miteco", "recarga"]) {
        const prior = path.join(root, `${failed}-${source}-old`);
        const next = path.join(root, `${failed}-${source}-new`);
        await dataset(source, prior, { version: "1.2.0" });
        await dataset(source, next, {
          changed: true,
          hours: 0,
          corrupt: source === failed,
          version: "1.2.0",
        });
        const decision = await chooseCandidate(source, prior, next, {
          now: NOW,
        });
        expect(decision.changed).toBe(source !== failed);
        expect(decision.fallback).toBe(source === failed);
      }
    }
  });

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "vigila %s y conserva la alerta posterior de una fuente retenida",
    async (version) => {
      const { directory, receipt } = await snapshot({ version });
      const files = await publishedFiles(directory, receipt);
      expect((await monitor(files)).ok).toBe(true);
      receipt.sources.miteco.status = "fallback";
      files.set("/data/publication.json", bytes(receipt));
      await expect(monitor(files)).rejects.toThrow("conservó carburantes");
    },
  );

  it.each([
    [
      "una versión desconocida",
      (files, receipt) => {
        const manifest = JSON.parse(files.get("/data/recarga/manifest.json"));
        manifest.schema_version = "1.3.0";
        const data = bytes(manifest);
        files.set("/data/recarga/manifest.json", data);
        receipt.sources.recarga.manifest_sha256 = sha(data);
        files.set("/data/publication.json", bytes(receipt));
      },
      "incompatibles",
    ],
    [
      "un índice 1.1.0 bajo un manifiesto 1.2.0",
      (files, receipt) => {
        const index = JSON.parse(files.get("/data/recarga/index.json"));
        republish(files, receipt, "index.json", {
          ...index,
          schema_version: "1.1.0",
        });
      },
      "mezclados",
    ],
    [
      "una provincia de otra generación",
      (files, receipt) => {
        const province = JSON.parse(
          files.get("/data/recarga/provinces/28.json"),
        );
        republish(files, receipt, "provinces/28.json", {
          ...province,
          generation: "c".repeat(20),
        });
      },
      "mezclados",
    ],
    [
      "un índice corrupto",
      (files) => files.set("/data/recarga/index.json", Buffer.from("{}")),
      "corruptos",
    ],
  ])(
    "1.2.0: la vigilancia rechaza %s, también con RIPREE desactivado",
    async (_label, change, message) => {
      const { directory, receipt } = await snapshot({ version: "1.2.0" });
      const files = await publishedFiles(directory, receipt);
      change(files, receipt);
      await expect(monitor(files)).rejects.toThrow(message);
      await expect(monitor(files, { enabled: false })).rejects.toThrow(message);
    },
  );

  it("1.2.0: desactivar RIPREE no es un fallo, pero no oculta su integridad", async () => {
    const { directory, receipt } = await snapshot({ version: "1.2.0" });
    receipt.sources.recarga.status = "fallback";
    const files = await publishedFiles(directory, receipt);
    const later = new Date(+NOW + 100 * 3_600_000);
    // Datos antiguos y retenidos: aceptables con la ingesta apagada.
    expect((await monitor(files, { enabled: false, now: later })).ok).toBe(
      true,
    );
    await expect(monitor(files, { now: later })).rejects.toThrow("RIPREE");
    files.set("/data/recarga/provinces/28.json", Buffer.from("corrupto"));
    await expect(
      monitor(files, { enabled: false, now: later }),
    ).rejects.toThrow();
  });
});

// Salidas exactas del productor Python (PR 3; ADR 0011, D3). Pytest exige que
// el productor las regenere byte a byte (test_producer_matches_its_reference_output);
// aquí recorren la cadena JS real sin rehacer sus bytes: huella de generación
// con los lexemas de Python, procedencia, recibo, vigilancia y recuperación.
describe("salida del productor Python en la cadena de entrega", () => {
  const PRODUCER = fileURLToPath(
    new URL("../pipeline/tests/fixtures/recarga-productor/", import.meta.url),
  );
  const PRODUCED_AT = "2026-11-30T20:31:37Z";
  // Una hora después de la descarga: dentro de las 48 h de validate-ripree.
  const AFTER = new Date(Date.parse(PRODUCED_AT) + 3_600_000);
  const produced = (version, file = "") => path.join(PRODUCER, version, file);
  const provinces = async (version) =>
    Promise.all(
      ["05", "28"].map(async (id) =>
        JSON.parse(await readFile(produced(version, `provinces/${id}.json`))),
      ),
    );

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "validate-ripree acepta %s tal como lo escribe el productor",
    async (version) => {
      const valid = await validateSource("recarga", produced(version), {
        now: AFTER,
        maxAgeHours: 48,
      });
      expect(valid.schemaVersion).toBe(version);
      expect(valid.generation).toBe(valid.manifest.generation);
      expect(valid.manifest.retrieved_at).toBe(PRODUCED_AT);
      for (const { file, bytes: data } of valid.all)
        expect(data).toEqual(await readFile(produced(version, file)));
      // Lexemas de Python que la huella conserva: 7.4, 55.22 y 220.01 en el
      // índice; enteros sin «.0».
      const index = (
        await readFile(produced(version, "index.json"))
      ).toString();
      for (const lexeme of [",7.4,", ",55.22,", ",220.01,", ",22,1,0", ",150,"])
        expect(index).toContain(lexeme);
      await expect(
        validateSource("recarga", produced(version), {
          now: new Date(Date.parse(PRODUCED_AT) + 49 * 3_600_000),
          maxAgeHours: 48,
        }),
      ).rejects.toThrow("caducada");
    },
  );

  it("1.2.0: el estado de cada conector es el que calculan los lectores", async () => {
    const connectors = (await provinces("1.2.0")).flatMap((province) =>
      province.sites.flatMap((site) =>
        site.evses.flatMap((evse) => evse.connectors),
      ),
    );
    expect(connectors).toHaveLength(9);
    for (const connector of connectors) {
      expect(connector.power_consistency).toBe(powerConsistencyOf(connector));
      expect(connector.power_inconsistent).toBe(
        connector.power_consistency === "inconsistent",
      );
    }
    expect(connectors.map((c) => c.power_consistency).sort()).toEqual([
      "consistent",
      "consistent",
      "consistent",
      "inconsistent",
      "inconsistent",
      "unverified",
      "unverified",
      "unverified",
      "unverified",
    ]);
    // 1.1.0 no recibe el campo nuevo.
    for (const province of await provinces("1.1.0"))
      expect(JSON.stringify(province)).not.toContain("power_consistency");
  });

  it("1.2.0: acepta la salida exacta del productor desde el CSV de más de 28 cifras", async () => {
    // Pytest genera estos mismos bytes desde precision.csv y exige conservarlos.
    const directory = produced("precision-1.2.0");
    const valid = await validateSource("recarga", directory, {
      now: AFTER,
      maxAgeHours: 48,
    });
    expect(valid.schemaVersion).toBe("1.2.0");
    for (const { file, bytes: data } of valid.all)
      expect(data).toEqual(await readFile(path.join(directory, file)));
    const province = JSON.parse(
      await readFile(path.join(directory, "provinces/28.json")),
    );
    const connectors = province.sites[0].evses[0].connectors;
    expect(connectors.map((c) => c.max_power_kw)).toEqual([
      "220.00000000000000000000000001",
      "150.12345678901234567890123456789",
      "55.220000000000000000000000011",
      "220",
    ]);
    expect(connectors.map((c) => c.max_amperage_a)).toEqual([
      "200",
      "200.00000000000000000000000000001",
      "125.500000000000000000000000025",
      "200",
    ]);
    expect(connectors.map((c) => c.power_consistency)).toEqual([
      "inconsistent",
      "consistent",
      "consistent",
      "consistent",
    ]);
    for (const connector of connectors)
      expect(connector.power_consistency).toBe(powerConsistencyOf(connector));
  });

  it.each(CHARGING_SCHEMA_VERSIONS)(
    "%s: snapshot, vigilancia y recuperación sin migrar bytes ni fechas",
    async (version) => {
      const directory = path.join(root, "snapshot");
      await dataset("miteco", path.join(directory, "miteco"));
      await cp(produced(version), path.join(directory, "recarga"), {
        recursive: true,
      });
      await writeFile(
        path.join(directory, "estadisticas.json"),
        bytes({ retrieved_at: at(-1) }),
      );
      const receipt = await createReceipt(directory, {
        now: NOW,
        commit: "123456",
        runId: "123",
      });
      expect(await checkSnapshot(directory, { now: NOW })).toEqual(receipt);
      const manifestBytes = await readFile(produced(version, "manifest.json"));
      const manifest = JSON.parse(manifestBytes);
      expect(receipt.sources.recarga).toEqual({
        manifest_sha256: sha(manifestBytes),
        retrieved_at: PRODUCED_AT,
        generation: manifest.generation,
        status: "retained",
      });

      const files = new Map([["/data/publication.json", bytes(receipt)]]);
      for (const entry of receipt.files)
        files.set(
          `/data/${entry.file}`,
          await readFile(path.join(directory, entry.file)),
        );
      const monitored = await checkChargingPublication({
        siteUrl: SITE,
        enabled: true,
        now: AFTER,
        fetchImpl: service(files).fetchImpl,
      });
      expect(monitored.ok).toBe(true);

      const restored = await recoverSource({
        source: "recarga",
        site: SITE,
        workspace: root,
        destination: path.join(root, "selected"),
        fetchImpl: service(files).fetchImpl,
        now: NOW,
      });
      expect(restored.origin).toBe("site");
      expect(restored.valid.manifest.retrieved_at).toBe(PRODUCED_AT);
      for (const file of [
        "manifest.json",
        "index.json",
        "provinces/05.json",
        "provinces/28.json",
      ])
        expect(await readFile(path.join(root, "selected", file))).toEqual(
          await readFile(produced(version, file)),
        );
    },
  );

  it("el rollback admite una descarga nueva 1.1.0 y conserva 1.2.0 si aquella es antigua o corrupta", async () => {
    const prior = path.join(root, "published-1.2");
    const candidate = path.join(root, "rollback-1.1");
    const published = await dataset("recarga", prior, {
      hours: -2,
      version: "1.2.0",
    });
    await dataset("recarga", candidate, { hours: -1, version: "1.1.0" });
    const accepted = await chooseCandidate("recarga", prior, candidate, {
      now: NOW,
    });
    expect(accepted).toMatchObject({ changed: true, fallback: false });
    expect(accepted.selected.schemaVersion).toBe("1.1.0");
    expect(accepted.selected.manifest.retrieved_at).toBe(at(-1));

    for (const options of [{ hours: -3 }, { hours: 0, corrupt: true }]) {
      await dataset("recarga", candidate, { ...options, version: "1.1.0" });
      const retained = await chooseCandidate("recarga", prior, candidate, {
        now: NOW,
      });
      expect(retained.fallback).toBe(true);
      expect(retained.selected.schemaVersion).toBe("1.2.0");
      expect(retained.selected.manifest).toEqual(published);
    }
  });

  it("la promoción sustituye 1.1.0 por 1.2.0 de la misma descarga por su generación", async () => {
    const decision = await chooseCandidate(
      "recarga",
      produced("1.1.0"),
      produced("1.2.0"),
      { now: AFTER },
    );
    expect(decision).toMatchObject({ changed: true, fallback: false });
    expect(decision.selected.schemaVersion).toBe("1.2.0");
    // Misma descarga: la fecha no rejuvenece al cambiar de formato.
    expect(decision.selected.manifest.retrieved_at).toBe(PRODUCED_AT);
  });
});
