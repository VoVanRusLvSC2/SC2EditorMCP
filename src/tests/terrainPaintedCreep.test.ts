import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import {creepFiles, inspectPaintedCreep} from "../modules/terrain/paintedCellMasks.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";

const terrainSet = {id: "Test", textures: ["Dirt"], cliffs: ["Cliff"], sourcePaths: []};
const flat = (width = 16, height = 8) => createFlatTerrain(width, height, terrainSet, "Dirt", 8);

test("native creep paint and growth restriction are independent across add, disallow, allow and remove", () => {
  const state = parseState(flat());
  const cell = {x: 6, y: 4};
  const sample = () => inspectPaintedCreep(state, [cell]).samples[0].masks;
  applyOperations(state, [{op: "creep.paint", mode: "disallow", cells: [cell]}]);
  assert.deepEqual(sample(), {placed: 0, disallowed: 255});
  applyOperations(state, [{op: "creep.paint", mode: "add", cells: [cell]}]);
  assert.deepEqual(sample(), {placed: 255, disallowed: 255});
  applyOperations(state, [{op: "creep.paint", mode: "allow", cells: [cell]}]);
  assert.deepEqual(sample(), {placed: 255, disallowed: 0});
  applyOperations(state, [
    {op: "creep.paint", mode: "disallow", cells: [cell]},
    {op: "creep.paint", mode: "remove", cells: [cell]},
  ]);
  assert.deepEqual(sample(), {placed: 0, disallowed: 255});
});

test("native creep fills can follow a connected vision mask and preserve other components", () => {
  const state = parseState(flat());
  const seed = {x: 3, y: 3}, adjacent = {x: 4, y: 3}, diagonal = {x: 5, y: 4};
  applyOperations(state, [{op: "vision.paint", mode: "shrub", cells: [seed, adjacent, diagonal]}]);
  const before = new Map(state.sources);
  const legacy = Buffer.from([1, 2, 3]);
  state.sources.set("PaintedCreepLayer", legacy);
  const changes = applyOperations(state, [
    {op: "creep.fill", mode: "add", within: "shrub", seed},
    {op: "creep.fill", mode: "disallow", within: "placed", seed},
  ]);
  assert.deepEqual(inspectPaintedCreep(state, [seed, adjacent, diagonal]).samples.map(s => s.masks), [
    {placed: 255, disallowed: 255},
    {placed: 255, disallowed: 255},
    {placed: 0, disallowed: 0},
  ]);
  for (const [name, bytes] of before) assert.deepEqual(state.sources.get(name), bytes, name);
  assert.deepEqual(state.sources.get("PaintedCreepLayer"), legacy);
  assert.equal(changes.issues.filter(i => i.code === "LEGACY_PAINTED_CREEP_PRESERVED").length, 1);
});

test("cross-map creep copy transfers both masks and observes stale donor guards at save", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-creep-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const donorDirectory = "donor";
  await fs.mkdir(path.join(root, donorDirectory));
  const target = parseState(flat()), donor = parseState(flat(8, 16));
  applyOperations(target, [{op: "creep.paint", mode: "disallow", cells: [{x: 6, y: 2}]}]);
  applyOperations(donor, [
    {op: "creep.paint", mode: "add", cells: [{x: 2, y: 3}]},
    {op: "creep.paint", mode: "disallow", cells: [{x: 3, y: 3}]},
  ]);
  for (const [name, bytes] of target.sources) await fs.writeFile(path.join(root, name), bytes);
  for (const [name, bytes] of donor.sources) await fs.writeFile(path.join(root, donorDirectory, name), bytes);
  const terrain = new TerrainWorkspace(new Workspace(root));
  const selection = {
    op: "creep.copy_region" as const, donorDirectory, source: {x: 2, y: 3}, destination: {x: 6, y: 2}, width: 2, height: 1,
  };
  const plan = await terrain.plan({operations: [selection]});
  assert.deepEqual(new Set(plan.files.filter(f => f.changedBytes).map(f => f.file)), new Set(Object.values(creepFiles)));
  const staged = await terrain.apply(plan.id, {dryRun: false, stage: true});
  const donorPath = path.join(root, donorDirectory, creepFiles.disallowed);
  const donorBefore = await fs.readFile(donorPath);
  await fs.writeFile(donorPath, Buffer.alloc(donorBefore.length));
  await assert.rejects(terrain.save(staged.transaction!.transactionId!, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  await fs.writeFile(donorPath, donorBefore);
  await terrain.save(staged.transaction!.transactionId!, {dryRun: false});
  assert.deepEqual((await terrain.paintedCreep("", [{x: 6, y: 2}, {x: 7, y: 2}])).samples.map(s => s.masks), [
    {placed: 255, disallowed: 0},
    {placed: 0, disallowed: 255},
  ]);
  assert.deepEqual(await fs.readFile(donorPath), donorBefore);
});
