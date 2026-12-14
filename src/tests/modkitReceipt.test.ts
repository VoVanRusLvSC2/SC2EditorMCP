import { strict as assert } from "node:assert";
import test from "node:test";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readModkitReceipt } from "../integrations/modkit/runtime.js";

test("ModKit diagnostics distinguish missing, damaged, incompatible and replaced receipts", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sc2-receipt-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "sc2-mcp-runtime.json");
  assert.equal((await readModkitReceipt(root)).state, "missing");
  for (const text of ["{", "null", '{"schemaVersion":1,"pins":{}}']) {
    await writeFile(file, text);
    assert.equal((await readModkitReceipt(root)).state, "invalid");
  }
  await writeFile(file, '{"schemaVersion":2}');
  assert.equal((await readModkitReceipt(root)).state, "unsupported_version");
  const registry = JSON.parse(
    await readFile(new URL("../../scripts/modkit/pins.json", import.meta.url), "utf8"),
  );
  for (const key of ["core", "blizzard"]) {
    await writeFile(
      file,
      JSON.stringify({
        ...registry,
        scope: "full",
        schemaVersion: 1,
        pins: { ...registry.pins, [key]: "b".repeat(40) },
      }),
    );
    const rejected = await readModkitReceipt(root, "a".repeat(64));
    assert.equal(rejected.state, "invalid");
    assert.equal(rejected.restartRequired, true);
    assert.ok("reason" in rejected && rejected.reason === "MODKIT_PIN_MISMATCH");
  }
  await writeFile(file, JSON.stringify({ ...registry, scope: "full", schemaVersion: 1 }));
  assert.equal((await readModkitReceipt(root)).state, "invalid");
});

test("a terrain receipt never authorizes the full runtime", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sc2-terrain-receipt-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "sc2-mcp-terrain.json");
  const registry = JSON.parse(
    await readFile(new URL("../../scripts/modkit/pins.json", import.meta.url), "utf8"),
  );
  const receipt = {
    ...registry,
    schemaVersion: 1,
    scope: "terrain",
    pins: { blizzard: registry.pins.blizzard },
  };
  await writeFile(file, JSON.stringify(receipt));
  const result = await readModkitReceipt(root, undefined, true);
  assert.equal(result.state, "invalid");
  assert.ok("reason" in result && result.reason?.startsWith("MODKIT_COMPONENT_CHANGED"));
  assert.equal((await readModkitReceipt(root)).state, "missing");
  receipt.hostPatches[0].sha256 = "0".repeat(64);
  await writeFile(file, JSON.stringify(receipt));
  const changed = await readModkitReceipt(root, "a".repeat(64), true);
  assert.ok("reason" in changed && changed.reason === "MODKIT_MANIFEST_MISMATCH:hostPatches");
  assert.equal(changed.restartRequired, true);
});
