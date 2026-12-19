import { applyPreviewRim } from "../modules/cutscenePreview/render.js";
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { CutsceneDocument } from "../modules/cutscene/document.js";
import { addDirectorFades, planActorTint } from "../modules/cutscene/controllerEdits.js";

test("Director fades bracket the cut without changing the last frame and actor colors address one subject", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cutscene-color-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = "Base.SC2Data/Cutscenes/Color.SC2Cutscene";
  const w = new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
  const r = await w.compose({
    file,
    director: {
      nativeType: "CCutsceneNodeDirector",
      attrs: { name: "Director" },
      children: [
        {
          nativeType: "CCutsceneNodeEndScene",
          children: [{ nativeType: "CCutsceneElementEndScene", attrs: { start: 3000 } }],
        },
      ],
    },
    operations: [
      { op: "actor.add", as: "ship", modelLink: "Ship", duration: 3000 },
      { op: "actor.add", as: "station", modelLink: "Station", duration: 3000 },
      {
        op: "actor.tint",
        actor: "@ship",
        keys: [
          { time: 0, color: "#ffcc00" },
          { time: 1000, color: [0, 0.5, 1] },
        ],
      },
      { op: "actor.tint", actor: "@station", color: "#00ff00" },
      {
        op: "halo.add",
        name: "Rim",
        actors: ["@ship"],
        color: [0, 0.6, 1],
        cycle: 5000,
        width: 1,
        emission: 0.7,
        peak: [3, 3, 4],
        duration: 3000,
        lockedToEnd: true,
      },
      { op: "director.fades", duration: 3000, fadeIn: 400, fadeOut: 800 },
    ],
  });
  assert(r.accepted, JSON.stringify(r.validation).slice(0, 320));
  const k = createPreviewKernel(),
    scene = parsePreviewScene(r.source, file);
  assert.deepEqual(scene.endMarkers, [3000]);
  assert.deepEqual(
    [0, 200, 400, 2200, 2600, 3000].map((t) => k.fade(scene, t).alpha),
    [1, 0.5, 0, 0, 0.5, 1],
  );
  assert.deepEqual(scene.actors[1].tint, [0, 1, 0]);
  assert.deepEqual(scene.actors[0].tint, [1, 0.8, 0]);
  assert.equal(scene.actors[0].curves.length, 3);
  assert.match(r.source, /tintColorRed="1"/);
  assert.match(r.source, /CCutsceneElementPropertyCurve [^>]*value="255"/);
  assert.match(r.source, /CCutsceneElementPropertyCurve [^>]*value="127.5"/);
  assert.deepEqual(k.actorAt(scene.actors[0], 1000).tint, [0, 0.5, 1]);
  assert.match(r.source, /lockedToEnd="1"/);
});

test("Existing links, controller tracks and ambiguous inputs fail before modifying the document", () => {
  const fades = { op: "director.fades" as const, duration: 3000, fadeIn: 200, fadeOut: 300 };
  const actor =
    '<CCutsceneNodeActor guid="4" name="Ship" unrelated="keep"><CCutsceneNodePropertyValue propertyName="tintColorBlue"/></CCutsceneNodeActor>';
  const doc = new CutsceneDocument(
    '<CutsceneState><CCutsceneNodeDirector guid="1"><CCutsceneNodeFade guid="2"/></CCutsceneNodeDirector>' +
      actor +
      "</CutsceneState>",
  );
  const before = doc.sha256;
  assert.throws(
    () =>
      addDirectorFades(
        doc,
        fades,
        (x) => x,
        (x) => x,
      ),
    /TRACK_EXISTS/,
  );
  assert.throws(
    () =>
      addDirectorFades(
        doc,
        { ...fades, fadeOut: 2800 },
        (x) => x,
        (x) => x,
      ),
    /FADE_WINDOW/,
  );
  const tint = { op: "actor.tint" as const, actor: "guid:4" };
  assert.throws(
    () => planActorTint(doc, { ...tint, color: "#001122" }, tint.actor),
    /TINT_TRACK_EXISTS/,
  );
  assert.equal(doc.sha256, before);
  const plain = new CutsceneDocument(
    '<CutsceneState><CCutsceneNodeDirector guid="1"><CCutsceneNodeEndScene><CCutsceneElementEndScene start="3100"/></CCutsceneNodeEndScene></CCutsceneNodeDirector><CCutsceneNodeActor guid="4"/></CutsceneState>',
  );
  assert.throws(
    () =>
      addDirectorFades(
        plain,
        fades,
        (x) => x,
        (x) => x,
      ),
    /END_MISMATCH/,
  );
  assert.throws(
    () => planActorTint(plain, { ...tint, color: [0, 255, 1] }, tint.actor),
    /COLOR_RANGE/,
  );
  assert.throws(
    () =>
      planActorTint(
        plain,
        {
          ...tint,
          keys: [
            { time: 500, color: "#010203" },
            { time: 499, color: "#ff0088" },
          ],
        },
        tint.actor,
      ),
    /TIME_ORDER/,
  );
});

test("black silhouette has an independent rim confined to grazing angles, retaining opacity", () => {
  const at = (normal: number[], width = 2) => {
    const pixel = [0, 0, 0, 0.4];
    applyPreviewRim(pixel, normal, [0, 0, 0], [0, 0, 3], [0.4, 0.7, 1, width]);
    return pixel;
  };
  assert.deepEqual(at([4, 0, 0]), [0.4, 0.7, 1, 0.4]);
  assert.deepEqual(at([0, 0, -1]), [0, 0, 0, 0.4]);
  assert.deepEqual(at([1, 0, 0], 0), [0, 0, 0, 0.4]);
  assert.deepEqual(at([0, 0, 0]), [0, 0, 0, 0.4]);
  assert(at([1, 0, 1], 2)[0] > at([1, 0, 1], 1)[0]);
});

test("Native tint keys and Bezier handles use bytes and keep highlights above white", () => {
  const scene = parsePreviewScene(
    '<CutsceneState><CCutsceneNodeActor tintColorRed="0.5"><CCutsceneNodePropertyValue propertyName="tintColorRed">' +
      '<CCutsceneElementPropertyCurve time="0" value="1" curveOutValue="100,255"/>' +
      '<CCutsceneElementPropertyCurve time="300" value="510" curveInValue="200,127.5"/>' +
      "</CCutsceneNodePropertyValue></CCutsceneNodeActor></CutsceneState>",
    "test",
  );
  const a = scene.actors[0];
  const [first, last] = a.curves[0].keys;
  assert.equal(a.tint?.[0], 0.5);
  assert.equal(first.value, 1 / 255);
  assert.deepEqual(first.outgoing, [100, 1]);
  assert.deepEqual(last.incoming, [200, 0.5]);
  assert.equal(last.value, 2);
});
