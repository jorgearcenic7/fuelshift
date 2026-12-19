import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import {
  inspectDgt,
  inspectRipree,
  selectChargingForMap,
} from "./charging-fallback.mjs";
import { sha } from "./static-dataset.mjs";

it("cambia y se recupera con bytes validados, sin cambiar fechas o el último conjunto", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "recarga-sombra-"));
  const now = new Date("2026-11-30T21:00:00Z");
  const base = fileURLToPath(
    new URL("../contracts/examples/recarga-1.2/", import.meta.url),
  );
  const dgtPath = path.join(temp, "index.json");
  try {
    const original = await inspectRipree(base, { now });
    const [row] = JSON.parse(original.index).sites;
    const body = {
      schema_version: "1.0.0",
      source: "dgt-datex-ii",
      generation: "abcde000000000000000",
      reported_at: "2026-11-28T08:30:00Z",
      provinces: { 28: "Madrid" },
      sites: [
        {
          id: row[0],
          province_id: "28",
          latitude: row[2],
          longitude: row[3],
          name: row[4],
          operator: null,
          municipality: null,
          address: null,
          groups: [],
        },
      ],
    };
    await writeFile(dgtPath, JSON.stringify(body));
    const loadDgt = vi.fn(() => inspectDgt(dgtPath, original));
    const noPrimary = async () => {
      throw new Error("RIPREE sin conexión");
    };
    const window = new Date("2026-11-30T07:00:00Z");
    expect(
      await selectChargingForMap({
        loadPrimary: noPrimary,
        loadDgt,
        now: window,
      }),
    ).toMatchObject({ status: "unavailable" });
    expect(loadDgt).not.toHaveBeenCalled();
    const alternate = await selectChargingForMap({
      loadPrimary: noPrimary,
      loadDgt,
      now: window,
      enabled: true,
    });
    expect(alternate).toMatchObject({
      status: "fallback",
      attempts: { ripree: "RIPREE sin conexión" },
    });
    expect(alternate.selected.index.equals(await readFile(dgtPath))).toBe(true);
    expect(alternate.selected.lower).toBe(Date.parse(body.reported_at));
    await writeFile(
      dgtPath,
      JSON.stringify({ ...body, sites: [body.sites[0], body.sites[0]] }),
    );
    const failed = await selectChargingForMap({
      loadPrimary: noPrimary,
      loadDgt,
      now,
      enabled: true,
      previous: alternate.selected,
    });
    expect(failed.status).toBe("retained");
    expect(failed.attempts.dgt).toMatch(/continuidad/);
    expect(failed.selected).toBe(alternate.selected);
    loadDgt.mockClear();
    // La cota RIPREE de este fixture ya supera las 48 h al publicarse;
    // no se la trata como actual por el mero hecho de descargarla después.
    const tooOld = await selectChargingForMap({
      loadPrimary: () => Promise.resolve(original),
      loadDgt,
      now,
      enabled: true,
      previous: alternate.selected,
    });
    expect(tooOld.status).toBe("retained");
    expect(tooOld.selected).toBe(alternate.selected);

    const restoredFolder = path.join(temp, "ripree");
    await cp(base, restoredFolder, { recursive: true });
    const manifestFile = path.join(restoredFolder, "manifest.json");
    const restoredIndex = path.join(restoredFolder, "index.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    const index = JSON.parse(await readFile(restoredIndex, "utf8"));
    const testNow = new Date("2026-11-30T08:30:00Z");
    index.retrieved_at = manifest.retrieved_at = "2026-11-30T08:00:00Z";
    const bytes = Buffer.from(JSON.stringify(index));
    manifest.index.sha256 = sha(bytes);
    manifest.index.bytes = bytes.length;
    await writeFile(restoredIndex, bytes);
    await writeFile(manifestFile, JSON.stringify(manifest));
    loadDgt.mockClear();
    const restored = await selectChargingForMap({
      loadPrimary: () => inspectRipree(restoredFolder, { now: testNow }),
      loadDgt,
      now: testNow,
      enabled: true,
      previous: alternate.selected,
    });
    expect(restored.status).toBe("primary");
    expect(restored.selected.index.equals(bytes)).toBe(true);
    expect(loadDgt).not.toHaveBeenCalled();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
