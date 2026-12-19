import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import type { CutsceneOperation } from "../modules/cutscene/types.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPositionDraft } from "../modules/cutscenePreview/positionDraft.js";

const file = "Base.SC2Data/Cutscenes/Draft.SC2Cutscene";
const kernel = createPreviewKernel();
test("position keys can be inspected, reset, replayed and rejected on a stale XML revision", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cutscene-xyz-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const w = new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
  const built = await w.compose({
    file,
    operations: [
      {
        op: "actor.add",
        name: "Ship",
        as: "ship",
        modelLink: "Runner",
        duration: 2000,
        position: [1, 2, 3],
      },
      {
        op: "property.animate",
        object: "@ship",
        property: "positionX",
        keyframes: [
          { time: 0, value: 1 },
          { time: 300, value: 3 },
        ],
      },
    ],
  });
  const scene = parsePreviewScene(built.source, file);
  const a = scene.actors[0],
    curves = a.curves;
  const draft = createPositionDraft(scene, kernel);
  assert.equal(draft.describe(a, 0, 150)?.value, 2);
  assert.equal(draft.move(a, 0, 150, 3), true);
  assert.equal(draft.move(a, 0, 150, 4), true);
  assert.equal(draft.move(a, 1, 160, 6), true);
  assert.equal(draft.move(a, 1, 50, 5), true);
  assert.equal(draft.move(a, 2, 100, NaN), false);
  assert.equal(draft.move(a, 2, scene.duration, 5), false);
  const request = draft.request();
  assert.equal(request.operations.length, 2);
  assert.ok(request.dryRun);
  const expected = kernel.actorAt(a, 150).matrix;
  draft.reset();
  assert.equal(a.curves, curves);
  assert.equal(draft.request().operations.length, 0);
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), built.source);
  const replay = await w.apply(file, request.operations as CutsceneOperation[], {
    ...request,
    dryRun: false,
  });
  assert.equal(replay.accepted, true);
  const current = await w.open(file);
  assert.deepEqual(
    kernel.actorAt(parsePreviewScene(current.document.source, file).actors[0], 150).matrix,
    expected,
  );
  await assert.rejects(
    w.apply(file, request.operations as CutsceneOperation[], request),
    /STALE_SOURCE/,
  );
  a.curves[0].keys[0].mode = "step";
  assert.equal(draft.move(a, 0, 150, 4), false);
  scene.sourceObjects!.find((x) => x.id === a.id)!.attrs.locked = "1";
  assert.equal(draft.move(a, 1, 150, 4), false);
});
test("perspective inverse tracks inclined axes in a rolled viewport", () => {
  const draft = createPositionDraft(parsePreviewScene("<CutsceneState/>", file), kernel);
  const camera = {
    id: "C",
    name: "C",
    eye: [-2, 4, 8],
    target: [0, 0, 0],
    roll: 25,
    fov: 43,
    near: 0.01,
    far: 100,
    vertical: false,
    curves: [],
  };
  const origin = [0.1, 0.2, 0.3];
  for (let i = 0; i < 3; i++) {
    const axis = draft.projectAxis(origin, camera, 1280, 720, i)!;
    for (const delta of [-2, -0.12, 1.3]) {
      const q = kernel.project(
        origin.map((n, j) => (i === j ? n + delta : n)),
        camera,
        1280,
        720,
      )!;
      const d = axis.offset(q[0] - axis.p[0], q[1] - axis.p[1])!;
      assert.ok(Math.abs(delta - d) < 1e-8);
    }
  }
});

test("detached camera snapshot validates against the public native schema", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cutscene-view-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const w = new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
  const nav = createCameraNavigation({
    id: "nav",
    name: "N",
    eye: [-2, 4, 8],
    target: [0, 0, 0],
    roll: 25,
    fov: 43,
    near: 0.03,
    far: 100,
    vertical: true,
    curves: [],
  });
  nav.pan(36, 15, 1920, 1080);
  const draft = nav.snapshot(file, "test", 100, 500);
  const scene = parsePreviewScene(
    (await w.compose({ file, operations: draft.operations })).source,
    file,
  );
  assert.equal(scene.shots.length, 0);
  const view = scene.cameras[0];
  assert.ok(view.vertical);
  assert.equal(view.roll, 25);
  view.eye.forEach((n, i) => assert.ok(Math.abs(n - nav.camera().eye[i]) < 1e-5));
});
import { createCameraNavigation } from "../modules/cutscenePreview/navigation.js";
