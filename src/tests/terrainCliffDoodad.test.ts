import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Workspace } from "../core/workspace.js";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { documentHeader } from "../modules/document/codecs/metadata.js";
import { prepareEditorLoad } from "../modules/map/editorLoad.js";
import { applyOperations, parseState } from "../modules/terrain/operations.js";
import { parseTerrainXml } from "../modules/terrain/surface/format/terrain-params.js";
import { TerrainWorkspace } from "../modules/terrain/workspace.js";

const operation = { op: "cliff_doodad.place", id: "TRaynor02DigSite", center: { x: 18, y: 20 } } as const;
const foundation = () => createFlatTerrain(48, 48, {
  id: "MarSara", textures: ["MarSaraDirt"], cliffs: ["MarSaraCliff0", "MarSaraCliff1"], sourcePaths: [],
}, "MarSaraDirt", 4);

test("the Dig Site and 256 cutout cells are one guarded edit and preload as TerrainObject", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-digsite-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sources = foundation();
  for (const [name, bytes] of sources) await fs.writeFile(path.join(root, name), bytes);
  const header = path.join(root, "DocumentHeader");
  const build = { major: 5, minor: 0, patch: 17, build: 98745 };
  const noCampaign = documentHeader([], [], build, "map", 1);
  const liberty = documentHeader(["bnet:Liberty (Campaign)/0.0/999,file:Campaigns/Liberty.SC2Campaign"], [], build, "map", 1);
  await fs.writeFile(header, noCampaign);
  const terrain = new TerrainWorkspace(new Workspace(root));
  await assert.rejects(terrain.plan({ operations: [operation] }), /REQUIRES_LIBERTY_CAMPAIGN/);
  await fs.writeFile(header, liberty);
  const plan = await terrain.plan({ operations: [operation] });
  assert.deepEqual(plan.files.filter(file => file.changedBytes).map(file => file.file).sort(),
    ["t3CellFlags", "t3Terrain.xml"]);
  const applied = await terrain.apply(plan.id, { dryRun: false, stage: true });
  await fs.writeFile(header, noCampaign);
  await assert.rejects(terrain.save(applied.transactionId!, { dryRun: false }), /STALE_TERRAIN_DONOR/);
  await fs.writeFile(header, liberty);
  await terrain.save(applied.transactionId!, { dryRun: false });
  const state = await terrain.state();
  for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
    const expected = x >= 10 && x < 26 && y >= 12 && y < 28 ? 3 : 2;
    assert.equal(state.visibility!.raw(x, y), expected, `${x},${y}`);
  }
  const entries = parseTerrainXml(state.descriptor.source).cliffDoodads!;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, operation.id);
  assert.deepEqual(entries[0].position, [18, 20, 0]);
  const repeated = await terrain.plan({ operations: [operation] });
  assert.equal(repeated.files.some(file => file.changedBytes), false);
  const preload = prepareEditorLoad(state.sources);
  assert.deepEqual(preload.changed, ["Preload.xml"]);
  assert.match(preload.next.get("Preload.xml")!.toString(), /<TerrainObject id="TRaynor02DigSite"\/>/);
  assert.deepEqual(prepareEditorLoad(preload.next).changed, []);
});

test("shaft placement refuses an off-lattice or already cut footprint without edits", () => {
  const sources = foundation(), state = parseState(sources);
  assert.throws(() => applyOperations(state, [{ ...operation, center: { x: 17, y: 20 } }]), /EVEN_CENTER/);
  state.visibility!.setCliffHole(10, 12);
  const original = Buffer.from(state.visibility!.bytes);
  assert.throws(() => applyOperations(state, [operation]), /CLEAR_LEVEL_ONE_GROUND/);
  assert.deepEqual(state.visibility!.bytes, original);
  assert.doesNotMatch(state.descriptor.source, /cliffDoodadList/);
});
