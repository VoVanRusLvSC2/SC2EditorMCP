import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";
import {readFluffDoodad} from "../modules/terrain/surface/format/formats/fluff-doodad.js";
import {inspectFoliage} from "../modules/terrain/foliage.js";
import type {TerrainOperation} from "../modules/terrain/types.js";

const tileset = {id: "Test", textures: ["Dirt", "Grass"], cliffs: ["Cliff"], sourcePaths: []};
const rightHalf = {type: "rectangle" as const, minX: 8, minY: 0, maxX: 16, maxY: 8};

test("native foliage candidates follow the permission grid and painted slots through one guarded terrain transaction", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-foliage-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const files = createFlatTerrain(16, 8, tileset, "Dirt", 8);
  const flagFile = "t3CellFlags", candidateFile = "t3FluffDoodad";
  files.get(flagFile)![32 + 3] |= 0x04;
  for (const [name, bytes] of files) await fs.writeFile(path.join(root, name), bytes);

  const terrain = new TerrainWorkspace(new Workspace(root));
  const operations: TerrainOperation[] = [
    {op: "texture.paint", texture: "Grass", area: rightHalf},
    {op: "foliage.paint", mode: "disallow", cells: [{x: 3, y: 0}, {x: 12, y: 4}]},
    {op: "foliage.generate", density: 5, seed: 42},
  ];
  const plan = await terrain.plan({operations});
  const sampleCells = [{x: 3, y: 0}, {x: 12, y: 4}, {x: 13, y: 4}];
  const planned = await terrain.foliage("", sampleCells, plan.id);
  assert.deepEqual(planned.samples.map(cell => cell.rawFlags), [4, 0, 2]);
  assert.equal(planned.allowedCells, 126);
  assert.equal((await terrain.foliage()).candidateCount, 0);

  const staged = await terrain.apply(plan.id, {dryRun: false, stage: true});
  await terrain.save(staged.transaction!.transactionId!, {dryRun: false});
  const stored = await fs.readFile(path.join(root, candidateFile));
  const {doodads} = readFluffDoodad(stored);
  assert.equal(doodads.length, planned.candidateCount);
  assert.ok(doodads.length > 600 && doodads.length < 640);
  for (const {x, y, type} of doodads) {
    assert.ok(x >= 0 && x < 16 && y >= 0 && y < 8);
    assert.ok(!sampleCells.slice(0, 2).some(cell => Math.floor(x) === cell.x && Math.floor(y) === cell.y));
    assert.equal(type, x < 8 ? 0 : 1);
  }
  const restored = await terrain.plan({operations: [{op: "foliage.paint", mode: "allow", cells: [sampleCells[0]]}]});
  assert.equal((await terrain.foliage("", sampleCells, restored.id)).samples[0].rawFlags, 6);
  assert.deepEqual(restored.files.filter(file => file.changedBytes).map(file => file.file), [flagFile]);

  const state = parseState(new Map([...files].map(([name, value]) => [name, Buffer.from(value)])));
  applyOperations(state, operations);
  assert.deepEqual(state.sources.get(candidateFile), stored);
  applyOperations(state, [{op: "foliage.generate", density: 5, seed: 43}]);
  assert.notDeepEqual(state.sources.get(candidateFile), stored);
  applyOperations(state, [{op: "foliage.generate", density: 0, seed: 43}]);
  assert.equal(state.sources.get(candidateFile)!.length, 28);
});

test("foliage selects locally painted slots across banks and rejects mismatched native bank assignments", () => {
  const ash = {...tileset, id: "Ash", textures: ["Basalt", "Cinders", "Coal", "Rubble", "Glass", "Crust"]};
  const files = createFlatTerrain(16, 8, tileset, "Grass", 8, {sets: [tileset, ash], blocks: [0, 1]});
  const state = parseState(files);
  assert.equal(inspectFoliage(state, []).generationSupported, true);
  applyOperations(state, [
    {op: "texture.paint", texture: "Crust", area: rightHalf},
    {op: "foliage.paint", mode: "disallow", cells: [{x: 8, y: 4}]},
    {op: "foliage.generate", seed: 31, density: 5},
  ]);
  const stored = files.get("t3FluffDoodad")!;
  const {doodads} = readFluffDoodad(stored);
  assert.ok(doodads.some(({x}) => x < 8) && doodads.some(({x}) => x >= 8));
  for (const {x, y, type} of doodads) {
    assert.equal(type, x < 8 ? 1 : 5);
    assert.ok(Math.floor(x) !== 8 || Math.floor(y) !== 4);
  }
  state.syncTextures!.set(8, 4, 0);
  assert.equal(inspectFoliage(state, []).generationSupported, false);
  assert.throws(() => applyOperations(state, [{op: "foliage.generate", seed: 1, density: 1}]), /FOLIAGE_GENERATION_PROFILE_UNSUPPORTED/);
  assert.equal(files.get("t3FluffDoodad"), stored);
});
