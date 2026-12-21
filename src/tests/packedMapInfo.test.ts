import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { archiveBackendAvailable, packArchive } from "../archive/archiveAdapter.js";
import { Workspace } from "../core/workspace.js";
import { createMapInfo } from "../modules/document/codecs/mapInfoFactory.js";
import { Writer } from "../modules/document/codecs/metadata.js";
import { inspectPackedMapInfo } from "../modules/map/packedMapInfo.js";
import { MapWorkspace } from "../modules/map/workspace.js";
import { PlayersDocument } from "../modules/settings/players.js";

const original = createMapInfo(96, 80, "Packed map", 8, 0);

test("reads v39 camera and nonempty start, team and bitset data", () => {
  const map = new PlayersDocument(original).registerStarts([42, 43]);
  const { tableEnd } = new PlayersDocument(map);
  const tail = new Writer()
    .u32(2).u32(42).u32(43)
    .u32(9).u32(9).u8(1).u8(1)
    .u32(2).u32(1).u32(15)
    .u32(1).i32(-1)
    .u32(1).u32(1).u8(1)
    .u32(2).u32(94)
    .u32(2).i32(5).i32(7).i32(80).i32(72)
    .done();
  const info = inspectPackedMapInfo(Buffer.concat([map.subarray(0, tableEnd), tail]));
  assert.equal(info.status, "checked");
  if (info.status !== "checked") return;
  assert.deepEqual(info.cells, [96, 80]);
  assert.deepEqual(info.camera, { type: 2, storedBounds: { left: 5, bottom: 7, right: 80, top: 72 } });
  assert.deepEqual(info.startLocationIds, [42, 43]);
  assert.deepEqual(info.teams, { slotIds: [1, 15], types: [-1], allianceBitCount: 9, enemyBitCount: 1 });
  assert.deepEqual(info.players.map(player => player.id), [0, 1, 15]);
});

test("truncated tail, overlong arrays and incorrect hash do not pass metadata checks", () => {
  const hash = Buffer.from(original);
  hash[8] ^= 1;
  assert.equal(inspectPackedMapInfo(hash).status, "invalid");
  assert.equal(inspectPackedMapInfo(original.subarray(0, -1)).status, "invalid");
  const inflated = Buffer.from(original);
  inflated.writeUInt32LE(0xffffffff, new PlayersDocument(inflated).tableEnd + 12);
  assert.equal(inspectPackedMapInfo(inflated).status, "invalid");
  const legacy = Buffer.from(original);
  legacy.writeUInt32LE(38, 4);
  assert.deepEqual(inspectPackedMapInfo(legacy), {
    status: "partial", version: 38, cells: [96, 80], reason: "LEGACY_MAPINFO_PREFIX_ONLY",
  });
});

test("packed inspection preserves enumeration and reports malformed metadata", { skip: !archiveBackendAvailable() }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "packed-mapinfo-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const components = path.join(root, "components");
  await fs.mkdir(components);
  const map = new MapWorkspace(new Workspace(root));
  await fs.writeFile(path.join(components, "MapInfo"), original);
  await packArchive(components, path.join(root, "Good.SC2Map"), { backup: false });
  const inspect = await map.inspectPacked("Good.SC2Map");
  assert.ok(inspect.entries.some(entry => entry.name === "MapInfo"));
  assert.equal(inspect.mapInfo.status, "checked");
  await fs.writeFile(path.join(components, "MapInfo"), original.subarray(0, 12));
  await packArchive(components, path.join(root, "Truncated.SC2Map"), { backup: false });
  assert.equal((await map.inspectPacked("Truncated.SC2Map")).mapInfo.status, "invalid");
  inspect.entries.splice(0);
  assert.ok((await map.inspectPacked("Good.SC2Map")).entries.length);
  await fs.copyFile(path.join(root, "Truncated.SC2Map"), path.join(root, "Good.SC2Map"));
  assert.equal((await map.inspectPacked("Good.SC2Map")).mapInfo.status, "invalid");
});
