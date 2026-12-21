import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Only for the newly created 64x64 Agria fixture. Never use an existing document.
export async function verifyTerrain(root, session) {
  const component = "CellAttribute_Pnp",
    path = join(root, component);
  const before = Buffer.alloc(4 + 64 * 64);
  before.writeUInt32LE(64 * 64 * 8);
  await writeFile(path, before, { flag: "wx" });
  const expected = Buffer.from(before);
  for (let y = 18; y < 26; y++) expected.fill(255, 4 + y * 64 + 18, 4 + y * 64 + 26);
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const area = { type: "rectangle", minX: 18, minY: 18, maxX: 26, maxY: 26 };
  const request = { operations: [{ op: "pathing.paint", area, layer: "noPathing", value: 255 }] };
  const file = "pathing-request.json";
  await writeFile(join(root, file), JSON.stringify(request), { flag: "wx" });
  await session(root, async (call) => {
    const plan = await call("terrain.modkit.plan", request);
    const second = await call("terrain.modkit.plan_file", { file });
    for (const result of [plan, second]) {
      assert.equal(result.valid, true);
      assert.equal(result.files.length, 1);
      assert.equal(result.files[0].file, component);
      assert.equal(result.files[0].beforeSha256, digest(before));
      assert.equal(result.files[0].afterSha256, digest(expected));
    }
    const stage = await call("terrain.modkit.apply", { planId: plan.planId, dryRun: false });
    assert.ok(stage.accepted && stage.staged && !stage.saved && stage.transactionId);
    assert.deepEqual(await readFile(path), before);
    const save = await call("terrain.save", { transactionId: stage.transactionId, dryRun: false });
    assert.ok(save.accepted && save.saved);
  });
  assert.deepEqual(await readFile(path), expected);
  await session(root, async (call) => {
    for (const y of [17, 18, 25, 26]) {
      const offset = y * 64 + 17;
      const v = await call("terrain.modkit.inspect", { component, offset, limit: 10 });
      assert.equal(v.total, 4096);
      assert.deepEqual(v.items, Array.from(expected.subarray(4 + offset, 4 + offset + 10)));
    }
  });
}
