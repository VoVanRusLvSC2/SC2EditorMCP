import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import type {TerrainOperation} from "../modules/terrain/types.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";
import { readSyncTextureInfo, writeSyncTextureInfo } from "../modules/terrain/surface/format/formats/sync-texture-info.js";

const soil = {id: "Soil", textures: ["Dirt", "Stone"], cliffs: ["Cliff"], sourcePaths: []};
const rock = {...soil, id: "Rock", textures: ["Stone", "Dirt"]};
const copy = {
  op: "texture.copy_region",
  source: {x: 6, y: 1},
  destination: {x: 7, y: 1},
  width: 2,
  height: 1,
} satisfies TerrainOperation;

test("texture brushes paint solid level-zero ground but preserve holes and hidden cells", () => {
  const state = parseState(createFlatTerrain(32, 32, soil, "Dirt", 4));
  applyOperations(state, [{op: "cliff.paint", area: {type: "rectangle", minX: 8, minY: 8, maxX: 24, maxY: 24},
    parameters: {level: 0}}]);
  state.visibility!.setCliffHole(14, 14);
  state.visibility!.setHidden(15, 14, true);
  const originalHeight = Buffer.from(state.heights.bytes);
  applyOperations(state, [{op: "texture.paint", texture: "Stone",
    area: {type: "rectangle", minX: 12, minY: 13, maxX: 17, maxY: 16}}]);
  for (const [x, expected] of [[13, 15], [14, 0], [15, 0], [16, 15]]) {
    assert.equal(state.heights.mask(x, 14), 0);
    assert.equal(state.masks!.get(x * 8 + 4, 14 * 8 + 4, 1), expected);
  }
  assert.deepEqual(state.heights.bytes, originalHeight);
});

test("texture brushes continue canyon ground material across native cliff skirts", () => {
  const state = parseState(createFlatTerrain(32, 32, soil, "Dirt", 4));
  applyOperations(state, [{op: "cliff.paint", area: {type: "rectangle", minX: 8, minY: 8, maxX: 24, maxY: 24},
    parameters: {level: 0}}]);
  const skirt = [7, 13] as const;
  assert.equal(state.visibility!.raw(...skirt) & 1, 1);
  assert.equal(state.heights.sample({x: 7.8125, y: 13.3125}).mask, 0);

  const geometry = Buffer.from(state.heights.bytes);
  const visibility = Buffer.from(state.sources.get("t3CellFlags")!);
  applyOperations(state, [{op: "texture.paint", texture: "Stone",
    area: {type: "rectangle", minX: 7, minY: 12, maxX: 11, maxY: 15}}]);

  assert.equal(state.masks!.get(skirt[0] * 8 + 6, skirt[1] * 8 + 2, 1), 15);
  assert.equal(state.masks!.get(10 * 8 + 2, 13 * 8 + 2, 1), 15);
  assert.deepEqual(state.heights.bytes, geometry);
  assert.deepEqual(state.sources.get("t3CellFlags"), visibility);
});

test("an overlapping texture copy preserves exact mixtures and maps bank slots by texture ID", () => {
  const files = createFlatTerrain(16, 8, soil, "Dirt", 8, {sets: [soil, rock], blocks: [0, 1]});
  const state = parseState(files);
  const masks = state.masks!;
  for (let y = 8; y < 16; y++) {
    for (let x = 48; x < 56; x++) masks.setQuantizedWeights(x, y, Int16Array.of(11, 4, 0, 0, 0, 0, 0, 0));
    for (let x = 56; x < 64; x++) masks.setQuantizedWeights(x, y, Int16Array.of(8, 7, 0, 0, 0, 0, 0, 0));
  }
  const old = new Map([...files].map(([name, bytes]) => [name, Buffer.from(bytes)]));
  const sync = state.syncTextures!;
  const syncOffset = sync.dataOffset + (1 * 16 + 8) * 8;
  sync.bytes[syncOffset + 1] = 0x92;
  const result = applyOperations(state, [copy]);
  assert.equal(result.changedTexturePixels, 128);
  for (let y = 8; y < 16; y++) {
    for (let x = 56; x < 64; x++) assert.deepEqual(masks.weights(x, y), [11, 4, 0, 0, 0, 0, 0, 0]);
    for (let x = 64; x < 72; x++) assert.deepEqual(masks.weights(x, y), [7, 8, 0, 0, 0, 0, 0, 0]);
  }
  assert.deepEqual(masks.weights(55, 8), [11, 4, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(masks.weights(72, 8), [15, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...sync.bytes.subarray(syncOffset, syncOffset + 8)], [1, 0x92, 0, 0, 1, 0, 0, 0]);
  for (const [name, before] of old)
    if (name !== "t3TextureMasks" && name !== "t3SyncTextureInfo") assert.deepEqual(files.get(name), before, name);
});

test("cross-map texture copy rejects missing IDs and stale donors, then saves only texture data", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-texture-copy-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const donor = path.join(root, "donor");
  await fs.mkdir(donor);
  const donorFiles = createFlatTerrain(8, 8, soil, "Stone", 8);
  const files = createFlatTerrain(16, 16, soil, "Dirt", 8);
  for (const [name, bytes] of files) await fs.writeFile(path.join(root, name), bytes);
  for (const [name, bytes] of donorFiles) await fs.writeFile(path.join(donor, name), bytes);
  const terrain = new TerrainWorkspace(new Workspace(root));
  const operation = {...copy, donorDirectory: "donor", destination: {x: 9, y: 4}};
  await assert.rejects(terrain.plan({operations: [{...operation, width: 3}]}), /TEXTURE_COPY_OUT_OF_BOUNDS/);

  const donorXml = path.join(donor, "t3Terrain.xml");
  const original = donorFiles.get("t3Terrain.xml")!;
  await fs.writeFile(donorXml, original.toString().replace('name="Stone"', 'name="Mismatch"'));
  await assert.rejects(terrain.plan({operations: [operation]}), /TEXTURE_COPY_MATERIAL_UNAVAILABLE/);
  await fs.writeFile(donorXml, original);

  const stale = await terrain.plan({operations: [operation]});
  await fs.appendFile(donorXml, "\n");
  await assert.rejects(terrain.apply(stale.id, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  const plan = await terrain.plan({operations: [operation]});
  assert.notEqual(plan.id, stale.id);
  assert.equal(plan.changedTexturePixels, 128);
  const staged = await terrain.apply(plan.id, {dryRun: false, stage: true});
  await fs.writeFile(donorXml, original);
  await assert.rejects(terrain.save(staged.transaction!.transactionId!, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  await fs.appendFile(donorXml, "\n");
  await terrain.save(staged.transaction!.transactionId!, {dryRun: false});
  const reopened = await new TerrainWorkspace(new Workspace(root)).state();
  assert.deepEqual(reopened.masks!.weights(9 * 8, 4 * 8), [0, 15, 0, 0, 0, 0, 0, 0]);
  for (const [name, before] of files)
    if (name !== "t3TextureMasks" && name !== "t3SyncTextureInfo") assert.deepEqual(reopened.sources.get(name), before, name);
});
test("legacy v113 textures support guarded paint, palette changes and cross-version copy", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-legacy-texture-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const files = createFlatTerrain(16, 8, soil, "Dirt", 8);
  const syncFile = "t3SyncTextureInfo", xmlFile = "t3Terrain.xml";
  const sync = readSyncTextureInfo(files.get(syncFile)!);
  sync.cells.fill(0x5a392000);
  files.set(syncFile, Buffer.from(writeSyncTextureInfo({ ...sync, version: 100, secondary: undefined })));
  files.set(xmlFile, Buffer.from(files.get(xmlFile)!.toString().replace('<terrain version="115">', '<terrain version="113">')));
  await fs.mkdir(path.join(root, "modern"));
  for (const [name, bytes] of createFlatTerrain(16, 8, rock, "Stone", 8))
    await fs.writeFile(path.join(root, "modern", name), bytes);
  for (const [name, bytes] of files) await fs.writeFile(path.join(root, name), bytes);
  const terrain = new TerrainWorkspace(new Workspace(root));
  const inspected = await terrain.inspect();
  assert.ok("textureBrush" in inspected.capabilities && inspected.capabilities.textureBrush);
  assert.equal(inspected.syncTextureVersion, 100);
  await assert.rejects(terrain.plan({operations: [{
    op: "height.raise", amount: 1, area: {type: "rectangle", minX: 1, minY: 1, maxX: 2, maxY: 2},
  }]}), /TERRAIN_XML_WRITER_VERSION_UNSUPPORTED/);
  const plan = await terrain.plan({operations: [
    {op: "texture.paint", texture: "Stone", area: {type: "rectangle", minX: 2, minY: 1, maxX: 3, maxY: 2}},
    {...copy, source: {x: 1, y: 1}, destination: {x: 7, y: 1}, donorDirectory: "modern"},
  ]});
  await terrain.apply(plan.id, {dryRun: false, stage: false});
  const next = await terrain.state();
  const after = readSyncTextureInfo(next.syncTextures!.bytes);
  assert.equal(after.version, 100);
  assert.deepEqual([...after.cells.slice(16, 26)], [
    0x5a392000, 0x5a392000, 0x5a392001, 0x5a392000, 0x5a392000, 0x5a392000, 0x5a392000,
    0x5a392001, 0x5a392001, 0x5a392000,
  ]);
  for (const [name, before] of files)
    if (name !== syncFile && name !== "t3TextureMasks") assert.deepEqual(next.sources.get(name), before, name);
  const rename = new TerrainWorkspace(new Workspace(root));
  const palette = await rename.plan({operations: [{op: "palette.update", replacements: [{slot: 0, texture: "Stone"}]}]});
  const renamed = await rename.state("", palette.id);
  assert.deepEqual(renamed.syncTextures!.names.slice(0, 2), ["Stone", "Stone"]);
  assert.deepEqual(readSyncTextureInfo(renamed.syncTextures!.bytes).cells, after.cells);
});
