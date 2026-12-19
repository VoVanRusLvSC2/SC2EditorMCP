import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { createMaterialPreviewAdapter } from "../modules/cutscenePreview/materialPreview.js";
import { CutsceneDocument } from "../modules/cutscene/document.js";
import { editController } from "../modules/cutscene/controllerEdits.js";

test("halo animation uses its own clock and only lights opted-in actors", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "halo-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = "Base.SC2Data/Cutscenes/Halo.SC2Cutscene";
  const w = new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
  const r = await w.compose({
    file,
    operations: [
      { op: "actor.add", name: "Ship", as: "ship", modelLink: "Runner", duration: 2000 },
      { op: "actor.add", name: "Station", as: "station", modelLink: "Hub", duration: 2000 },
      {
        op: "halo.add",
        name: "Pulse",
        as: "pulse",
        actors: ["@ship", "@station"],
        start: 200,
        duration: 900,
        cycle: 800,
        width: 2,
        color: [0.1, 0.5, 1],
        peak: [2, 2, 2],
        emission: 1,
      },
      { op: "halo.update", controller: "@pulse", emission: 2 },
      { op: "halo.target", actor: "@station", enabled: false },
    ],
  });
  assert(r.accepted, JSON.stringify(r.validation.diagnostics).slice(0, 320));
  const scene = parsePreviewScene(r.source, file),
    k = createPreviewKernel();
  const { halo } = createMaterialPreviewAdapter();
  const at = (t: number, i = 0) => halo(scene, k, k.sample(scene, t))(scene.actors[i]);
  assert.deepEqual(at(199), [0, 0, 0, 0]);
  assert.deepEqual(at(200), [0.2, 1, 2, 2]);
  assert.deepEqual(at(600), [0.4, 2, 4, 2]);
  assert.deepEqual(at(600, 1), [0, 0, 0, 0]);
  assert.deepEqual(at(1100), [0, 0, 0, 0]);
});
test("RTT preserves native link spelling and leaves unknown channel fields intact", () => {
  const doc = new CutsceneDocument(
    '<CutsceneState><CCutsceneNodeActor guid="12"/><CCutsceneNodeRTTChannel guid="15" RTTChannel="4"><CCutsceneElementRTTChannel guid="16" unknown="keep" cameraIndex="2" objectGuid="1"/></CCutsceneNodeRTTChannel></CutsceneState>',
  );
  const op = {
    op: "rtt.retarget" as const,
    block: { guid: "16" },
    actor: { guid: "12" },
    cameraIndex: 0,
  };
  assert.throws(
    () =>
      editController(
        doc,
        { ...op, aspectRatio: 1.5 },
        (r) => r,
        (r) => r,
      ),
    /UNVERIFIED/,
  );
  editController(
    doc,
    op,
    (r) => r,
    (r) => r,
  );
  const a = doc.resolve({ guid: "16" }).attrs;
  assert.equal(a.objectGuid, "12");
  assert.equal(a.objectGUID, undefined);
  assert.equal(a.unknown, "keep");
  assert.equal(a.cameraIndex, "0");
});
