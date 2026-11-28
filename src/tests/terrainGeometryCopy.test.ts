import assert from "node:assert/strict";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {Workspace} from "../core/workspace.js";
import {createFlatTerrain} from "../modules/document/codecs/flatTerrainFactory.js";
import {prepareNativeGeometryFoundation} from "../modules/terrain/nativeGeometry.js";
import {applyOperations, parseState} from "../modules/terrain/operations.js";
import {readVertexColor, writeVertexColor, type VtclEntry} from "../modules/terrain/surface/format/formats/vertex-color.js";
import {parseTerrainXml} from "../modules/terrain/surface/format/terrain-params.js";
import {TerrainWorkspace} from "../modules/terrain/workspace.js";

const defaultSet = {id: "Test", textures: ["Dirt"], cliffs: ["Cliff"], sourcePaths: []};
const rectangle = {type: "rectangle" as const, minX: 14, minY: 14, maxX: 26, maxY: 26};
const transfer = {
  op: "geometry.copy_region" as const, source: {x: 8, y: 8}, destination: {x: 32, y: 8}, width: 24, height: 24,
};

function raisedDonor() {
  const state = parseState(createFlatTerrain(48, 48, defaultSet, "Dirt", 8));
  prepareNativeGeometryFoundation(state, 12);
  applyOperations(state, [
    {op: "cliff.paint", area: rectangle, parameters: {level: 2}},
    {op: "ramp.create", parameters: {center: {x: 19, y: 14}, direction: "north"}},
  ]);
  return state;
}

function colorPatch(layerIndex: number, minX: number, minY: number, value: number): VtclEntry {
  const maxX = minX + 2, maxY = minY + 2, raw = Buffer.alloc(32);
  raw.writeInt32LE(layerIndex, 4);
  [minX, minY, maxX, maxY].forEach((coordinate, i) => raw.writeFloatLE(coordinate, 8 + i * 4));
  return {header: {raw, layerIndex, textureIndex: 0, enabled: false, blendMode: 0, minX, minY, minZ: 0, maxX, maxY},
    data: Buffer.alloc(9, value)};
}

test("geometry copy transports a complete ramp, requantizes heights, remaps cliff IDs and preserves independent flags", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "terrain-geometry-copy-"));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const target = parseState(createFlatTerrain(64, 48, {...defaultSet, cliffs: ["Other", "Cliff"]}, "Dirt", 8));
  const donor = raisedDonor();
  const vcol = "t3VertCol";
  const targetColor = colorPatch(1, 42, 14, 35), rampColor = colorPatch(4, 18, 14, 75);
  for (const [state, entry] of [[target, targetColor], [donor, rampColor]] as const) {
    const data = readVertexColor(state.sources.get(vcol)!);
    state.sources.set(vcol, Buffer.from(writeVertexColor({...data, entries: [entry]})));
  }
  target.visibility!.setFoliageAllowed(43, 13, false);
  target.visibility!.setHidden(43, 13, true);
  const donorDirectory = "donor";
  await fs.mkdir(path.join(root, donorDirectory));
  for (const [name, bytes] of target.sources) await fs.writeFile(path.join(root, name), bytes);
  for (const [name, bytes] of donor.sources) await fs.writeFile(path.join(root, donorDirectory, name), bytes);
  const terrain = new TerrainWorkspace(new Workspace(root));

  const plan = await terrain.plan({operations: [{...transfer, donorDirectory}]});
  assert.ok(plan.valid);
  const preview = await terrain.state("", plan.id);
  const parsed = parseTerrainXml(preview.descriptor.source);
  assert.equal(parsed.ramps?.[0].cliffSetIndex, 1);
  assert.deepEqual(parsed.ramps?.[0].frames.mid?.center, [43, 14]);
  assert.equal(parsed.cliffCells?.length, parseTerrainXml(donor.descriptor.source).cliffCells?.length);
  assert.ok(parsed.cliffCells?.every(cell => cell.cliffSetIndex === 1));
  assert.equal(preview.visibility!.raw(43, 13), (donor.visibility!.raw(19, 13) & 1) | 4);
  assert.equal(preview.descriptor.quantizeBias, target.descriptor.quantizeBias);
  assert.ok(Math.abs(donor.heights.z(20, 20) - preview.heights.z(44, 20)) < preview.descriptor.quantizeScale);
  const colors = readVertexColor(preview.sources.get(vcol)!).entries;
  assert.deepEqual(colors.map(e => [e.header.layerIndex, e.header.minX, e.data[0]]), [[1, 42, 35], [4, 42, 75]]);
  for (const name of ["t3TextureMasks", "t3SyncTextureInfo", "t3Water", "t3FluffDoodad"])
    assert.deepEqual(preview.sources.get(name), target.sources.get(name), name);

  const draft = await terrain.apply(plan.id, {dryRun: false, stage: true});
  const colorFile = path.join(root, donorDirectory, vcol);
  await fs.appendFile(colorFile, Buffer.from([0]));
  await assert.rejects(terrain.save(draft.transaction!.transactionId!, {dryRun: false}), /STALE_TERRAIN_DONOR/);
  await fs.writeFile(colorFile, donor.sources.get(vcol)!);
  await terrain.save(draft.transaction!.transactionId!, {dryRun: false});
  assert.deepEqual((await terrain.state()).sources.get("t3HeightMap"), preview.sources.get("t3HeightMap"));
});

test("geometry copy rejects clipped formations and incompatible seam vertices before writing", () => {
  const donor = raisedDonor(), target = parseState(createFlatTerrain(64, 48, defaultSet, "Dirt", 8));
  const before = Buffer.from(target.heights.bytes), donors = new Map([["donor", donor]]);
  assert.throws(() => applyOperations(target, [{...transfer, donorDirectory: "donor", source: {x: 14, y: 8}}], undefined, undefined, donors),
    /GEOMETRY_COPY_CLIFF_AT_SEAM/);
  assert.deepEqual(target.heights.bytes, before);
  target.heights.setZ(32, 8, 9);
  const edited = Buffer.from(target.heights.bytes);
  assert.throws(() => applyOperations(target, [{...transfer, donorDirectory: "donor"}], undefined, undefined, donors),
    /GEOMETRY_COPY_SEAM_MISMATCH: 32,8/);
  assert.deepEqual(target.heights.bytes, edited);
});
