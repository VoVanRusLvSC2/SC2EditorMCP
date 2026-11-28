import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import {inspectPaintedVision, visionFiles} from "../modules/terrain/paintedCellMasks.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";

const terrainSet = {id: "Test", textures: ["Dirt"], cliffs: ["Cliff"], sourcePaths: []};
const flat = (width = 16, height = 8) => createFlatTerrain(width, height, terrainSet, "Dirt", 8);

test("vision painting is independent and connected fill does not cross empty or diagonal cells", () => {
  const files = flat();
  const state = parseState(files);
  const seed = {x: 2, y: 2}, adjacent = {x: 3, y: 2}, diagonal = {x: 4, y: 3}, empty = {x: 4, y: 2};
  applyOperations(state, [
    {op: "vision.paint", mode: "blocked", cells: [seed, adjacent, diagonal]},
    {op: "vision.fill", mode: "shrub", seed, within: "blocked"},
    {op: "vision.paint", mode: "unrevealable", cells: [seed]},
    {op: "vision.paint", mode: "clear", cells: [seed]},
  ]);
  assert.deepEqual(inspectPaintedVision(state, [seed, adjacent, diagonal, empty]).samples.map(sample => sample.masks), [
    {blocked: 0, shrub: 0, unrevealable: 0},
    {blocked: 255, shrub: 255, unrevealable: 0},
    {blocked: 255, shrub: 0, unrevealable: 0},
    {blocked: 0, shrub: 0, unrevealable: 0},
  ]);
  const blocked = files.get(visionFiles.blocked)!;
  assert.equal(blocked.length, 4 + 16 * 8);
  assert.equal(blocked.readUInt32LE(0), 16 * 8 * 8);
  assert.equal(blocked[4 + 2 * 16 + 3], 255);
  assert.throws(() => applyOperations(state, [{op: "vision.paint", mode: "clear", cells: [{x: 16, y: 0}]}]), /VISION_CELL_OUT_OF_BOUNDS/);
});

test("vision copy snapshots overlapping masks, including absent and zero cells", () => {
  const state = parseState(flat());
  applyOperations(state, [
    {op: "vision.paint", mode: "blocked", cells: [{x: 2, y: 1}]},
    {op: "vision.paint", mode: "shrub", cells: [{x: 3, y: 1}]},
    {op: "vision.copy_region", source: {x: 2, y: 1}, destination: {x: 3, y: 1}, width: 2, height: 1},
  ]);
  const samples = inspectPaintedVision(state, [{x: 2, y: 1}, {x: 3, y: 1}, {x: 4, y: 1}]).samples;
  assert.deepEqual(samples.map(s => s.masks), [
    {blocked: 255, shrub: 0, unrevealable: 0},
    {blocked: 255, shrub: 0, unrevealable: 0},
    {blocked: 0, shrub: 255, unrevealable: 0},
  ]);
  assert.equal(state.sources.has(visionFiles.unrevealable), false);
});

test("the terrain transaction guards donor masks and changes only vision data", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-vision-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const donorDirectory = "donor";
  await fs.mkdir(path.join(root, donorDirectory));
  const before = flat();
  for (const [name, bytes] of before) await fs.writeFile(path.join(root, name), bytes);
  const donor = parseState(flat(8, 16));
  applyOperations(donor, [{op: "vision.paint", mode: "unrevealable", cells: [{x: 3, y: 7}]}]);
  for (const [name, bytes] of donor.sources) await fs.writeFile(path.join(root, donorDirectory, name), bytes);

  const target = {x: 6, y: 2};
  const terrain = new TerrainWorkspace(new Workspace(root));
  const plan = await terrain.plan({operations: [{
    op: "vision.copy_region", donorDirectory, source: {x: 3, y: 7}, destination: target, width: 1, height: 1,
  }]});
  assert.deepEqual(plan.files.filter(f => f.changedBytes).map(f => f.file), [visionFiles.unrevealable]);
  const staged = await terrain.apply(plan.id, {dryRun: false, stage: true});
  const file = path.join(root, donorDirectory, visionFiles.unrevealable);
  const original = await fs.readFile(file);
  await fs.writeFile(file, Buffer.alloc(original.length));
  await assert.rejects(terrain.save(staged.transaction!.transactionId!, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  await fs.writeFile(file, original);
  await terrain.save(staged.transaction!.transactionId!, {dryRun: false});
  assert.deepEqual((await terrain.paintedVision("", [target])).samples[0].masks, {blocked: 0, shrub: 0, unrevealable: 255});
  for (const [name, bytes] of before) assert.deepEqual(await fs.readFile(path.join(root, name)), bytes, name);

  const unpainted = {x: 0, y: 0};
  const noOp = await terrain.plan({operations: [{op: "vision.paint", mode: "clear", cells: [unpainted]}]});
  assert.ok(noOp.files.every(f => f.changedBytes === 0));
});
