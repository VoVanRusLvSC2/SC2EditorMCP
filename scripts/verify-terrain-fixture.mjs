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
  const minimap = join(root, "Minimap.tga");
  const original = await readFile(minimap);
  let hash;
  await session(root, async (call) => {
    const preview = await call("map.preview", {
      mode: "topdown",
      output: "both",
      width: 320,
      height: 192,
    });
    const png = await readFile(preview.files.png);
    assert.equal(png.readUInt32BE(16), 320);
    assert.equal(png.readUInt32BE(20), 192);
    if (preview.renderer === "mapOverviewToPng") {
      assert.equal(preview.engineValidated, false);
      assert.ok((await readFile(preview.files.html, "utf8")).includes(png.toString("base64")));
    }
    const plan = await call("map.minimap.rebuild", {
      backend: "overview",
      size: 128,
      dryRun: false,
      stage: true,
    });
    assert.ok(plan.staged && !plan.saved && plan.transactionId);
    hash = plan.sha256;
    assert.deepEqual(await readFile(minimap), original);
    const saved = await call("map.save", { transactionId: plan.transactionId, dryRun: false });
    assert.ok(saved.saved);
  });
  await session(root, async (call) => {
    const bytes = await readFile(minimap);
    assert.equal(digest(bytes), hash);
    assert.equal(bytes.length, 18 + 128 * 128 * 3 + 26);
    assert.equal(bytes.readUInt16LE(12), 128);
    assert.equal(bytes.readUInt16LE(14), 128);
    assert.equal(bytes[16], 24);
    const again = await call("map.minimap.rebuild", {
      backend: "overview",
      size: 128,
      dryRun: true,
    });
    assert.equal(again.sha256, hash);
  });
}
