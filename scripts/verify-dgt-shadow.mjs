// Verifica localmente el selector sobre los mismos bytes del ensayo nacional.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  inspectDgt,
  inspectRipree,
  selectChargingForMap,
} from "./charging-fallback.mjs";
import { sha } from "./static-dataset.mjs";

const [baselineDirectory, previewFile] = process.argv.slice(2);
if (!baselineDirectory || !previewFile) {
  throw new Error("Se requieren la referencia RIPREE y el índice DGT local.");
}

const now = new Date();
const previous = await inspectRipree(baselineDirectory, { now });
const expected = await readFile(previewFile);
const failed = async () => {
  throw new Error("Indisponibilidad simulada sin consultas de red");
};
const loadDgt = () => inspectDgt(previewFile, previous);
let visitedWhenDisabled = false;
const off = await selectChargingForMap({
  loadPrimary: failed,
  loadDgt: () => {
    visitedWhenDisabled = true;
    return loadDgt();
  },
  previous,
  now,
});
const selected = await selectChargingForMap({
  loadPrimary: failed,
  loadDgt,
  previous,
  enabled: true,
  now,
});
assert.equal(visitedWhenDisabled, false);
assert.equal(off.status, "retained");
assert.equal(off.selected, previous);
assert.equal(selected.status, "fallback", JSON.stringify(selected.attempts));
assert.deepEqual(selected.selected.index, expected);
assert.equal(selected.selected.fingerprint, sha(expected));
assert.equal(
  selected.selected.lower,
  Date.parse(JSON.parse(expected).reported_at),
);
const bothFailed = await selectChargingForMap({
  loadPrimary: failed,
  loadDgt: failed,
  previous,
  enabled: true,
  now,
});
assert.equal(bothFailed.status, "retained");
assert.equal(bothFailed.selected, previous);
assert.deepEqual(
  bothFailed.selected.index,
  await readFile(join(baselineDirectory, "index.json")),
);
console.log(
  JSON.stringify({
    dgt_shadow_selector_ok: true,
    disabled_retains_ripree: true,
    primary_failure_selects_dgt: true,
    both_fail_retain_ripree: true,
    dgt_sha256: sha(expected),
    did_publish: false,
  }),
);
