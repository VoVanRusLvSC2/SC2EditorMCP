import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { timelineMarkup } from "../modules/cutscenePreview/timeline.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { prepareModels } from "../modules/cutscene/customModels.js";
import type { CutsceneOperation } from "../modules/cutscene/types.js";

// A names-and-timing fixture, no mesh or game data.
function model() {
  const b = Buffer.alloc(208);
  b.write("43DM");
  b.writeUInt32LE(24, 4);
  b.writeUInt32LE(2, 8);
  b.write("RAHC", 24);
  b.writeUInt32LE(64, 28);
  b.writeUInt32LE(6, 32);
  b.write("SQES", 40);
  b.writeUInt32LE(80, 44);
  b.writeUInt32LE(1, 48);
  b.writeUInt32LE(2, 52);
  b.write("Stand\0", 64);
  b.writeUInt32LE(6, 88);
  b.writeUInt32LE(300, 100);
  b.writeUInt32LE(2300, 104);
  return b;
}

const file = "Base.SC2Data/Cutscenes/Rig.SC2Cutscene";
const actor = {
  op: "actor.add" as const,
  modelPath: "Assets/Rig.m3",
  name: "Rig",
  duration: 4000,
  localModel: { clip: "Stand", playback: "stretch" as const },
};
const lamp: CutsceneOperation = {
  op: "light.add",
  name: "Impulse",
  point: { color: [0.1, 0.6, 1], position: [-2, 3, 1], near: 0.25, range: 6, intensity: 1.8 },
  duration: 4000,
};

async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-m3-scene-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.mkdir(path.join(root, "Base.SC2Assets/Assets"), { recursive: true });
  await fs.writeFile(path.join(root, "Base.SC2Assets", actor.modelPath), model());
  const w = new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
  return { root, w };
}

test("native clip and point light are real elements, camera handles have bounded lifetimes", async (t) => {
  const { w } = await fixture(t);
  const scene = await w.compose({
    file,
    operations: [
      actor,
      {
        ...actor,
        name: "Sky",
        localModel: { role: "background", clip: "Stand", playback: "loop" },
      },
      lamp,
      {
        op: "camera.create",
        nativeType: "CCutsceneNodeTargetCamera",
        id: "Shot",
        start: 1300,
        duration: 2700,
      },
    ],
  });
  assert.equal(scene.accepted, true);
  assert.match(scene.source, /hitTest="0" locked="1"/);
  assert.match(scene.source, /hitTest="1" locked="0"/);
  assert.match(
    scene.source,
    /anim="Stand".*duration="4000" originalDuration="2000" looping="0" timeScale="0.5"/,
  );
  assert.match(scene.source, /anim="Stand".*looping="1"/);
  const read = parsePreviewScene(scene.source, file);
  assert.equal(read.actors[0].clips.length, 1);
  assert.equal(read.lights![0].type, 1);
  assert.equal(read.lights![0].range, 6);
  assert.deepEqual(read.lights![0].position, [-2, 3, 1]);
  assert.equal(read.cameras[0].windows![0].start, 1300);
  assert.equal(read.cameras[0].windows![0].end, 4000);
  read.shots.push({ start: 200, end: 4000, camera: read.cameras[0].id });
  const html = timelineMarkup(read);
  assert.match(html, /data-start="1300" data-end="4000"/);
  assert.doesNotMatch(html, /data-start="200" data-end="4000"/);
  assert.equal(read.shots[0].start, 200);
});

test("unknown sequences and invalid light ranges abort the full edit without replacing a file", async (t) => {
  const { w, root } = await fixture(t);
  const saved = await w.compose({ file, operations: [actor] }, { stage: false, dryRun: false });
  await assert.rejects(
    w.apply(file, [lamp, { ...actor, localModel: { clip: "Missing" } }], {
      dryRun: false,
      stage: false,
    }),
    /CUTSCENE_LOCAL_CLIP_UNRESOLVED/,
  );
  await assert.rejects(
    w.apply(file, [{ ...lamp, point: { ...lamp.point!, near: 6 } }]),
    /INVALID_POINT_LIGHT/,
  );
  await assert.rejects(
    w.apply(file, [{ ...lamp, properties: { type: 2 } }]),
    /POINT_LIGHT_PROPERTY_CONFLICT/,
  );
  await assert.rejects(
    w.apply(file, [{ ...actor, modelPath: "Assets/../Bad.m3" }]),
    /LOCAL_MODEL_PATH/,
  );
  await assert.rejects(
    w.apply(file, [{ ...actor, modelPath: "Assets/Gone.m3" }]),
    /LOCAL_MODEL_MISSING/,
  );
  assert.equal(await fs.readFile(path.join(root, file), "utf8"), saved.source);
});

test("binary drafts and repeated props use one local read per transaction", async () => {
  const ops = [actor, { ...actor, name: "Twin" }];
  let reads = 0;
  const bindings = await prepareModels(ops, async () => {
    reads++;
    return { bytes: model(), exists: false, staged: true };
  });
  assert.equal(reads, 1);
  assert.equal(bindings.size, 2);
  assert.equal(bindings.get(actor)?.sequence?.end, 2300);
  await assert.rejects(
    prepareModels(ops, async () => ({ bytes: Buffer.alloc(8), exists: true, staged: false })),
    /LOCAL_MODEL_INVALID/,
  );
});

test(
  "public cutscene.compose and modkit.batch retain local model and point light arguments",
  { timeout: 120000 },
  async (t) => {
    const { root } = await fixture(t);
    const client = new Client({ name: "cutscene-model-test", version: "1" });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [path.resolve("dist/index.js")],
          stderr: "pipe",
          env: { SC2_UI_ROOT: root, SC2_MCP_PROFILE: "all", SC2_GAME_ALLOW_LAUNCH: "0" },
        }),
      );
      const args = { file, operations: [actor, lamp], includeSource: true, dryRun: true };
      const call = async (name: string, input: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: input });
        const raw = (result.content as Array<{ text: string }>)[0].text;
        assert.ok(!result.isError, raw.slice(0, 400));
        return JSON.parse(raw);
      };
      const direct = await call("cutscene.compose", args);
      assert.match(direct.source, /CCutsceneElementAnim .*anim="Stand"/);
      assert.match(direct.source, /CCutsceneNodeLight .*type="1"/);
      const batch = await call("modkit.batch", {
        steps: [
          { id: "scene", tool: "cutscene.compose", args, select: ["accepted", "localModels"] },
        ],
      });
      assert.equal(batch.ok, true, JSON.stringify(batch).slice(0, 400));
      assert.deepEqual(batch.steps[0].result.localModels, direct.localModels);
    } finally {
      await client.close();
    }
  },
);

test("catalog actors keep the link while Stand comes from the registered local file", async (t) => {
  const { root, w } = await fixture(t);
  const dir = path.join(root, "Base.SC2Data/GameData");
  await fs.mkdir(dir, { recursive: true });
  const catalog = path.join(dir, "ModelData.xml");
  const row = '<CModel id="Ship"><Model value="Assets\\Rig.m3"/></CModel>';
  const op = { ...actor, modelLink: "Ship", modelPath: undefined };
  const compose = () => w.compose({ file, operations: [op] }, { dryRun: true });
  await assert.rejects(compose, /CUTSCENE_LOCAL_CATALOG_UNRESOLVED/);
  await fs.writeFile(catalog, "<Catalog>" + row + row + "</Catalog>");
  await assert.rejects(compose, /CUTSCENE_LOCAL_CATALOG_AMBIGUOUS/);
  await fs.writeFile(catalog, "<Catalog>" + row + "</Catalog>");
  const result = await compose();
  assert.match(result.source, /modelLink="Ship"/);
  assert.doesNotMatch(result.source, /modelPath=/);
  assert.match(result.source, /anim="Stand".*originalDuration="2000"/);
  await assert.rejects(
    w.compose({ file, operations: [{ ...op, modelPath: actor.modelPath }] }),
    /CUTSCENE_LOCAL_MODEL_REQUIRES/,
  );
});
