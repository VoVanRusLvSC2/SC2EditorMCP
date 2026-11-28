import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import {inspectPaintedPathing, pathingFiles} from "../modules/terrain/paintedCellMasks.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";

const terrainSet = {id: "Test", textures: ["Dirt"], cliffs: ["Cliff"], sourcePaths: []};
const flat = (width = 16, height = 8) => createFlatTerrain(width, height, terrainSet, "Dirt", 8);

test("pathing strokes replace the same movement bits and preserve construction and burrowing overlays", () => {
  const state = parseState(flat());
  const cell = {x: 3, y: 4}, distant = {x: 6, y: 2};
  const sample = () => inspectPaintedPathing(state, [cell]).samples[0].masks;
  applyOperations(state, [
    {op: "pathing.brush", layer: "noPathing", mode: "add", cells: [cell, distant]},
    {op: "pathing.brush", layer: "ground", mode: "add", cells: [{...cell, mask: 35}]},
    {op: "pathing.brush", layer: "noBuilding", mode: "add", cells: [{...cell, mask: 252}]},
    {op: "pathing.brush", layer: "noBurrowing", mode: "add", cells: [{...cell, mask: 12}]},
    {op: "pathing.brush", layer: "shallowWater", mode: "add", cells: [{...cell, mask: 48}]},
    {op: "pathing.brush", layer: "deepWater", mode: "add", cells: [{...cell, mask: 17}]},
    {op: "pathing.brush", layer: "cliffBlocking", mode: "add", cells: [{...cell, mask: 64}]},
  ]);
  assert.deepEqual(sample(), {noPathing: 140, ground: 2, noBuilding: 252, noBurrowing: 12, cliffBlocking: 64, shallowWater: 32, deepWater: 17});
  applyOperations(state, [{op: "pathing.brush", layer: "deepWater", mode: "remove", cells: [{...cell, mask: 1}]}]);
  assert.deepEqual(sample(), {noPathing: 140, ground: 2, noBuilding: 252, noBurrowing: 12, cliffBlocking: 64, shallowWater: 32, deepWater: 16});
  assert.equal(inspectPaintedPathing(state, [distant]).samples[0].masks.noPathing, 255);
  assert.throws(() => applyOperations(state, [{op: "pathing.brush", layer: "ground", mode: "add", cells: [{x: 16, y: 0}]}]), /PATHING_CELL_OUT_OF_BOUNDS/);
});

test("pathing fill follows a connected boundary and preserves non-pathing bytes", () => {
  const state = parseState(flat());
  const seed = {x: 4, y: 3}, adjacent = {x: 5, y: 3}, diagonal = {x: 6, y: 4};
  applyOperations(state, [{op: "vision.paint", mode: "shrub", cells: [seed, adjacent, diagonal]}]);
  const nonPathing = new Map(state.sources);
  const legacy = Buffer.from([2, 4, 8]);
  state.sources.set("PaintedPathingLayer", legacy);
  const edited = applyOperations(state, [
    {op: "pathing.fill_region", layer: "ground", within: "shrub", seed},
    {op: "pathing.fill_region", layer: "noBuilding", within: "ground", seed},
    {op: "pathing.fill_region", layer: "deepWater", within: "shrub", seed},
  ]);
  const samples = inspectPaintedPathing(state, [seed, adjacent, diagonal]).samples;
  assert.deepEqual(samples.map(s => [s.masks.ground, s.masks.noBuilding, s.masks.deepWater]), [[0, 255, 255], [0, 255, 255], [0, 0, 0]]);
  for (const [name, bytes] of nonPathing) assert.deepEqual(state.sources.get(name), bytes);
  assert.deepEqual(state.sources.get("PaintedPathingLayer"), legacy);
  assert.equal(edited.issues.filter(issue => issue.code === "LEGACY_PAINTED_PATHING_PRESERVED").length, 1);
});

test("cross-map pathing copy preserves exact partial bytes and guards donor changes", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-pathing-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const donorDirectory = "donor";
  await fs.mkdir(path.join(root, donorDirectory));
  const destination = {x: 10, y: 2}, source = {x: 3, y: 4};
  const target = parseState(flat()), donor = parseState(flat(8, 16));
  applyOperations(target, [{op: "pathing.brush", layer: "ground", mode: "add", cells: [destination]}]);
  applyOperations(donor, [
    {op: "pathing.brush", layer: "noPathing", mode: "add", cells: [{...source, mask: 14}]},
    {op: "pathing.brush", layer: "noBuilding", mode: "add", cells: [{...source, mask: 240}]},
  ]);
  for (const [name, bytes] of target.sources) await fs.writeFile(path.join(root, name), bytes);
  for (const [name, bytes] of donor.sources) await fs.writeFile(path.join(root, donorDirectory, name), bytes);
  const terrain = new TerrainWorkspace(new Workspace(root));
  const plan = await terrain.plan({operations: [{
    op: "pathing.copy_region", donorDirectory, source, destination, width: 2, height: 1,
  }]});
  assert.deepEqual(new Set(plan.files.filter(f => f.changedBytes).map(f => f.file)),
    new Set([pathingFiles.ground, pathingFiles.noPathing, pathingFiles.noBuilding]));
  const staged = await terrain.apply(plan.id, {dryRun: false, stage: true});
  const donorPath = path.join(root, donorDirectory, pathingFiles.noBuilding);
  const original = await fs.readFile(donorPath);
  await fs.writeFile(donorPath, Buffer.alloc(original.length));
  await assert.rejects(terrain.save(staged.transaction!.transactionId!, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  await fs.writeFile(donorPath, original);
  await terrain.save(staged.transaction!.transactionId!, {dryRun: false});
  assert.deepEqual((await terrain.paintedPathing("", [destination])).samples[0].masks,
    {noPathing: 14, ground: 0, noBuilding: 240, noBurrowing: 0, cliffBlocking: 0, shallowWater: 0, deepWater: 0});
  assert.deepEqual(await fs.readFile(donorPath), original);
});
