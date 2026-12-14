import { strict as assert } from "node:assert";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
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
  const install = (id: string) =>
    writeFile(
      file,
      JSON.stringify({ schemaVersion: 1, pins: { blizzard: id.repeat(40), core: "b".repeat(40) } }),
    );
  await install("a");
  const loaded = await readModkitReceipt(root);
  assert.equal(loaded.state, "ready");
  assert.equal((await readModkitReceipt(root, loaded.receiptSha256)).restartRequired, false);
  await install("c");
  assert.equal((await readModkitReceipt(root, loaded.receiptSha256)).restartRequired, true);
});

test("a terrain receipt never authorizes the full runtime", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sc2-terrain-receipt-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "sc2-mcp-terrain.json");
  const receipt = {
    schemaVersion: 1,
    scope: "terrain",
    pins: { blizzard: "78104889bed092d901516044bd90734df8d5caac" },
  };
  await writeFile(file, JSON.stringify(receipt));
  assert.equal((await readModkitReceipt(root, undefined, true)).state, "ready");
  assert.equal((await readModkitReceipt(root)).state, "missing");
  receipt.pins.blizzard = "a".repeat(40);
  await writeFile(file, JSON.stringify(receipt));
  assert.equal((await readModkitReceipt(root, undefined, true)).state, "invalid");
});
