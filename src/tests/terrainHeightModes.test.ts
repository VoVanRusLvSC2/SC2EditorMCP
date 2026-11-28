import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { Workspace } from "../core/workspace.js";
import { MapWorkspace } from "../modules/map/workspace.js";
import { TerrainWorkspace } from "../modules/terrain/workspace.js";

const size = 5;
const area = { type: "rectangle" as const, minX: 1, maxX: 3, minY: 1, maxY: 3 };

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-height-mode-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const grid = (magic: string, version: number, header: number, stride: number) => {
    const buffer = Buffer.alloc(header + size * size * stride);
    buffer.write(magic, "ascii");
    buffer.writeUInt32LE(version, 4);
    buffer.writeUInt32LE(size, 8);
    buffer.writeUInt32LE(size, 12);
    return buffer;
  };
  const heights = grid("HMAP", 101, 32, 6);
  const sync = grid("SMAP", 102, 64, 4);
  for (let i = 0; i < size * size; i++) {
    heights.writeUInt16LE(2560, 32 + i * 6);
    const mask = i === 12 ? 0 : 1;
    heights.writeUInt16LE(mask, 32 + i * 6 + 4);
    sync.writeInt16LE(2560, 64 + i * 4);
    sync.writeUInt16LE(mask, 64 + i * 4 + 2);
  }
  const descriptor = '<terrain version="115"><heightMap dim="5 5" offset="0 0 0" scale="1 1 1"><vertData name="t3HeightMap" quantizeScale="0.00390625" quantizeBias="0"/></heightMap></terrain>';
  await Promise.all([
    fs.writeFile(path.join(root, "t3Terrain.xml"), descriptor),
    fs.writeFile(path.join(root, "t3HeightMap"), heights),
    fs.writeFile(path.join(root, "t3SyncHeightMap"), sync),
  ]);
  return root;
}

test("absolute height reaches every vertex while the default brush reports a protected no-op", async (t) => {
  const root = await fixture(t);
  const terrain = new TerrainWorkspace(new Workspace(root));
  const request = { op: "height.set" as const, area, height: 5.25 };
  const preserved = await terrain.plan({ operations: [request] });
  const untouched = await terrain.apply(preserved.id, { dryRun: false, stage: false });
  assert.equal(untouched.outcome, "no_change");
  assert.equal(untouched.accepted, false);
  assert.equal(untouched.heightResults?.[0].skipped, 9);
  const exact = { operations: [{ ...request, heightMode: "absolute" as const }] };
  const plan = await terrain.plan(exact);
  assert.deepEqual(plan.heightResults?.[0], {
    operation: 0, mode: "absolute", target: 5.25, requested: 9, changed: 9,
    reachedTarget: 9, skipped: 0, sampleSkipped: [],
  });
  assert.equal((await terrain.apply(plan.id, { dryRun: false, stage: false })).outcome, "applied");
  const alreadyApplied = await terrain.apply(plan.id, { dryRun: false, stage: false });
  assert.equal(alreadyApplied.outcome, "already_applied");
  assert.equal(alreadyApplied.changed, false);
  const result = await terrain.state();
  assert.equal(result.heights.mask(2, 2), 0);
  assert.equal(result.heights.z(0, 0), 10);
  assert.equal(result.sync?.bytes.readInt16LE(64 + 12 * 4), 1344);
  const repeated = await terrain.plan(exact);
  assert.equal(repeated.heightResults?.[0].reachedTarget, 9);
  assert.equal((await terrain.apply(repeated.id, { dryRun: false, stage: false })).outcome, "no_change");
});

test("legacy export recognizes lowercase components and checks RTXT and MapInfo dimensions", async (t) => {
  const root = await fixture(t);
  const names = await fs.readdir(root);
  for (const name of names) await fs.rename(path.join(root, name), path.join(root, name.toLowerCase()));
  const mapInfo = Buffer.alloc(64);
  mapInfo.writeUInt32LE(0x4d617049, 0);
  mapInfo.writeUInt32LE(38, 4);
  mapInfo.writeUInt32LE(size - 1, 16);
  mapInfo.writeUInt32LE(size - 1, 20);
  const textureNames = Buffer.from(
    Array.from({ length: 8 }, (_, index) => "SyntheticTexture" + index).join("\0") + "\0",
  );
  const rtxt = Buffer.alloc(16 + textureNames.length + (size - 1) ** 2 * 4);
  textureNames.copy(rtxt, 16);
  rtxt.write("RTXT", "ascii");
  rtxt.writeUInt32LE(100, 4);
  rtxt.writeUInt32LE(size - 1, 8);
  rtxt.writeUInt32LE(size - 1, 12);
  await Promise.all([
    fs.writeFile(path.join(root, "mapinfo"), mapInfo),
    fs.writeFile(path.join(root, "t3synctextureinfo"), rtxt),
    fs.writeFile(path.join(root, "documentheader"), "opaque"),
    fs.writeFile(path.join(root, "documentinfo"), "<DocInfo/>"),
    fs.writeFile(path.join(root, "componentlist.sc2components"), '<Components><DataComponent Type="info">DocumentInfo</DataComponent><DataComponent Type="mapi">MapInfo</DataComponent><DataComponent Type="terr">t3Terrain.xml</DataComponent></Components>'),
  ]);
  const map = new MapWorkspace(new Workspace(root));
  const archive = ".sc2mcp-output/campaign.SC2Map";
  assert.equal((await map.inspect()).legacyExportReady, true);
  const draft = await map.export("", archive);
  assert.deepEqual(draft.legacyMapInfo, { version: 38, cells: [4, 4] });
  rtxt.writeUInt32LE(42, 8);
  await fs.writeFile(path.join(root, "t3synctextureinfo"), rtxt);
  assert.equal((await map.inspect()).legacyExportReady, false);
  await assert.rejects(map.export("", archive), /RTXT_V100_DIMENSIONS_OR_LENGTH_MISMATCH/);
});
