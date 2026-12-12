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
