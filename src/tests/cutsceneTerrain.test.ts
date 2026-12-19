import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { CascWorkspace } from "../modules/casc/workspace.js";
import { TerrainDescriptor, HeightMap } from "../modules/terrain/document.js";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { prepareTerrain } from "../modules/cutscenePreview/terrain.js";
import { PreviewEngine } from "../modules/cutscenePreview/previewEngine.js";

const xml =
  '<terrain version="115"><heightMap dim="5 5" offset="-3 -2 1" scale="2 1 1"><vertData name="t3HeightMap" quantizeScale="0.00390625" quantizeBias="0"/></heightMap></terrain>';
const file = "test.SC2Cutscene";
const scene =
  '<CutsceneState><CCutsceneNodeActor guid="90" modelLink="Test" position="0,0,9" heightOffset="0.25" blendToTerrain="1"><CCutsceneElementObject guid="97" duration="1000"/></CCutsceneNodeActor></CutsceneState>';
const kernel = createPreviewKernel();
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cine-ground-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const heights = Buffer.alloc(32 + 25 * 6);
  heights.write("HMAP");
  heights.writeUInt32LE(101, 4);
  heights.writeUInt32LE(5, 8);
  heights.writeUInt32LE(5, 12);
  for (let i = 0; i < 25; i++) {
    heights.writeUInt16LE(i * 128, 32 + i * 6);
    heights.writeUInt16LE(256, 32 + i * 6 + 2);
    heights.writeUInt16LE(1, 32 + i * 6 + 4);
  }
  const w = new Workspace(root);
  const write = () =>
    Promise.all([
      fs.writeFile(path.join(root, "t3Terrain.xml"), xml),
      fs.writeFile(path.join(root, "t3HeightMap"), heights),
    ]);
  return { root, w, write, heights };
}

test("actor terrain sampling shares coordinates and height with Terrain, including map edges", async (t) => {
  const { w, write, heights } = await fixture(t);
  await write();
  const original = new HeightMap(heights, new TerrainDescriptor(xml));
  const view = parsePreviewScene(scene, file);
  const check = await prepareTerrain(view, w);
  await check!();
  const actor = view.actors[0];
  for (const [x, y] of [
    [-3, -2],
    [5, 2],
    [-1.2, -0.8],
    [0, 0],
  ]) {
    actor.position = [x, y, 9];
    const z = original.sample({ x, y }).height;
    for (const blend of [0, 0.5, 1]) {
      actor.blendToTerrain = blend;
      const state = kernel.sample(view, 50);
      assert.deepEqual(state.actors[0].matrix.slice(12, 14), [x, y]);
      assert.ok(Math.abs(state.actors[0].matrix[14] - (9 * (1 - blend) + z * blend + 0.25)) < 1e-8);
    }
  }
  actor.position = [-10, 15, 9];
  const state = kernel.sample(view, 50);
  assert.equal(state.actors[0].matrix[14], 9.25);
  assert.ok(state.constraintIssues.some((issue) => issue.code === "TERRAIN_SAMPLE_OUT_OF_BOUNDS"));
});

test("automatic fallback, required height, stale inputs, invalid maps and staged terrain", async (t) => {
  const { root, w, write, heights } = await fixture(t);
  const parse = () => parsePreviewScene(scene, file);
  const a = parse();
  const stale = await prepareTerrain(a, w);
  assert.ok(a.issues.some((i) => i.code === "TERRAIN_HEIGHT_UNAVAILABLE"));
  await assert.rejects(prepareTerrain(parse(), w, "required"), /COMPONENTS_MISSING/);
  await write();
  await assert.rejects(stale!(), /CHANGED_DURING_PREVIEW/);
  const changed = await prepareTerrain(parse(), w, "required");
  const staged = Buffer.from(heights);
  staged.writeUInt16LE(256, 32);
  await w.binary.apply(["t3HeightMap"], () => new Map([["t3HeightMap", staged]]), {
    stage: true,
    dryRun: false,
  });
  await assert.rejects(changed!(), /CHANGED_DURING_PREVIEW/);
  const b = parse();
  await prepareTerrain(b, w, "surface");
  assert.equal(b.terrain?.values[0], 3);
  assert.equal(b.terrain?.files[1].staged, true);
  assert.equal(b.actors.length, 2);
  assert.equal(b.models[b.actors[1].model!].indices.length, 96);
  const disk = path.join(root, "t3HeightMap");
  assert.deepEqual(await fs.readFile(disk), heights);
  w.discard("t3HeightMap");
  await fs.writeFile(disk, "bad");
  await assert.rejects(prepareTerrain(parse(), w, "surface"));
  const off = parse();
  await prepareTerrain(off, w, "off");
  assert.equal(off.terrain, undefined);
  assert.ok(off.issues.some((i) => i.code === "TERRAIN_FOLLOW_DISABLED"));
});

test("a typed terrain toggle round-trips and rendering a context mesh never adds an XML actor", async (t) => {
  const { root, w, write } = await fixture(t);
  await write();
  const edits = new CutsceneWorkspace(w, await CutsceneSchemaRegistry.load());
  const create = await edits.compose(
    {
      file,
      operations: [{ op: "actor.add", modelLink: "Ship", duration: 1000, blendToTerrain: 1 }],
    },
    { dryRun: false, stage: true },
  );
  assert.equal(create.accepted, true);
  assert.equal(
    parsePreviewScene((await edits.open(file)).source, file).actors[0].blendToTerrain,
    1,
  );
  const casc = new CascWorkspace(root);
  t.after(() => casc.close());
  const engine = new PreviewEngine(w, casc);
  const view = await engine.preview({
    file,
    times: [0],
    terrain: "surface",
    width: 240,
    height: 160,
    packages: [],
  });
  const report = JSON.parse(await fs.readFile(view.reportFile, "utf8"));
  assert.equal(report.terrain.width, 5);
  assert.equal(report.terrain.values, undefined);
  assert.equal(view.frameCount, 1);
  assert.ok(report.snapshots[0].triangles > 0);
  assert.equal(
    (await edits.open(file)).document.nodes.filter((n) => n.tag === "CCutsceneNodeActor").length,
    1,
  );
});
