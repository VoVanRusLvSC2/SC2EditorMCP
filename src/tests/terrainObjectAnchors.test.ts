import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { Workspace } from "../core/workspace.js";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { TerrainWorkspace } from "../modules/terrain/workspace.js";
import { parseState } from "../modules/terrain/operations.js";

const source = `<PlacedObjects Version="27">
  <ObjectDoodad Id="3" Position=" 15.000 , 14.000 , 9.5 " Type="Tree" TintColor="NULL 1.5"><Flag Index="HeightAbsolute" Value="1"/></ObjectDoodad>
  <ObjectDoodad Id="4" Position="16,14,1.5" Type="Tree"><Flag Index="HeightAbsolute" Value="0"/></ObjectDoodad>
  <ObjectUnit Id="5" Position="18,14,2" UnitType="Marine" Player="1"/>
  <ObjectDoodad Id="6" Position="22,14,8" Type="Tree"><Flag Index="HeightAbsolute" Value="1"/></ObjectDoodad>
</PlacedObjects>`;
const operation = {
  op: "height.lower" as const,
  area: {type: "rectangle" as const, minX: 9, minY: 9, maxX: 21, maxY: 20},
  amount: 2,
};
const selected = {objectIds: [3, 4, 5]};

async function fixture(t: TestContext, hidden = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-terrain-anchor-"));
  t.after(() => fs.rm(root, {force: true, recursive: true}));
  const set = {id: "Test", textures: ["Dirt"], cliffs: ["Cliff"], sourcePaths: []};
  const state = parseState(createFlatTerrain(32, 32, set, "Dirt", 8));
  if (hidden) state.visibility!.setHidden(15, 14, true);
  for (const [name, bytes] of state.sources) await fs.writeFile(path.join(root, name), bytes);
  const objects = path.join(root, "Objects");
  const heights = path.join(root, "t3HeightMap");
  await fs.writeFile(objects, source);
  return {objects, heights, originalHeights: await fs.readFile(heights),
          terrain: new TerrainWorkspace(new Workspace(root))};
}

test("terrain staging preserves clearance for selected absolute doodads in one transaction", async t => {
  const f = await fixture(t);
  const planned = await f.terrain.plan({operations: [operation], objectAnchors: selected});
  const [absolute, unflagged, unit] = planned.objectAnchors!;
  assert.equal(absolute.objectId, 3);
  assert.equal(absolute.mode, "absolute_doodad");
  assert.ok(Math.abs(absolute.afterZ - 7.5) < 0.0003);
  assert.equal(unflagged.mode, "implicit_absolute_doodad");
  assert.ok(Math.abs(unflagged.afterZ + 0.5) < 0.0003);
  assert.equal(unit.beforeZ, unit.afterZ);
  const staged = await f.terrain.apply(planned.id, {dryRun: false, stage: true});
  assert.ok(staged.transactionId);
  assert.equal(await fs.readFile(f.objects, "utf8"), source);
  assert.deepEqual(await fs.readFile(f.heights), f.originalHeights);
  await f.terrain.save(staged.transactionId, {dryRun: false, backup: false});
  assert.equal(await fs.readFile(f.objects, "utf8"), source.replace(
    ' 15.000 , 14.000 , 9.5 ', ` 15.000 , 14.000 , ${absolute.afterZ} `,
  ).replace('Position="16,14,1.5"', `Position="16,14,${unflagged.afterZ}"`));
  assert.notDeepEqual(await fs.readFile(f.heights), f.originalHeights);
});

test("a stale Objects edit prevents both the height write and the placement write", async t => {
  const f = await fixture(t);
  const plan = await f.terrain.plan({operations: [operation], objectAnchors: selected});
  await fs.appendFile(f.objects, "\n<!-- independent edit -->");
  await assert.rejects(f.terrain.apply(plan.id, {dryRun: false, stage: false}), /STALE_TERRAIN_PLAN/);
  assert.deepEqual(await fs.readFile(f.heights), f.originalHeights);
  assert.equal(await fs.readFile(f.objects, "utf8"), source + "\n<!-- independent edit -->");
});

test("unknown IDs and protected samples reject the batch before publishing edits", async t => {
  const f = await fixture(t, true);
  await assert.rejects(f.terrain.plan({operations: [operation], objectAnchors: {objectIds: [99]}}),
    /TERRAIN_OBJECT_ANCHOR_NOT_PLACEABLE/);
  await assert.rejects(f.terrain.plan({operations: [operation], objectAnchors: selected}),
    /TERRAIN_OBJECT_ANCHOR_PROTECTED_GROUND/);
  assert.deepEqual(await fs.readFile(f.heights), f.originalHeights);
  assert.equal(await fs.readFile(f.objects, "utf8"), source);
});
