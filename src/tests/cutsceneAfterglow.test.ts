import test from "node:test";
import assert from "node:assert/strict";
import { CutsceneDocument } from "../modules/cutscene/document.js";
import { applyCutsceneOperations } from "../modules/cutscene/operations.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { inspectFx } from "../modules/cutscene/effectInspection.js";
import type { EffectOperation } from "../modules/cutscene/effectSpecs.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { createMaterialPreviewAdapter } from "../modules/cutscenePreview/materialPreview.js";

const xml =
  '<CutsceneState><CCutsceneNodeTargetCamera guid="18111111111111111111" eyePositionY="-4" nearClip="0.05" farClip="60" futureField="keep"><CCutsceneElementObject guid="2" start="500" duration="1000"/></CCutsceneNodeTargetCamera></CutsceneState>';
const focus: Extract<EffectOperation, { op: "camera.focus" }> = {
  op: "camera.focus",
  camera: { guid: "18111111111111111111" },
  fstop: 2,
  maxcoc: 6,
  strength: 0.8,
  keys: [
    { time: 500, distance: 3 },
    { time: 1500, distance: 10 },
  ],
};

test("a rack focus changes only optical values and leaves a single editable native track", async () => {
  const doc = new CutsceneDocument(xml);
  const schema = await CutsceneSchemaRegistry.load();
  applyCutsceneOperations(doc, schema, [focus]);
  assert.match(doc.source, /futureField="keep"/);
  const camera = parsePreviewScene(doc.source, "control").cameras[0];
  assert.equal(camera.curves.length, 1);
  const k = createPreviewKernel();
  assert.equal(k.cameraAt(camera, 1000).optics?.focalDepth, 6.5);
  assert.equal(k.cameraAt(camera, 500).optics?.focalDepth, 3);
  assert.equal(k.cameraAt(camera, 1500).optics?.focalDepth, 10);
  assert.deepEqual(k.cameraAt(camera, 620).eye, [0, -4, 0]);
  const source = doc.source;
  assert.throws(() => applyCutsceneOperations(doc, schema, [focus]), /TRACK_CONFLICT/);
  assert.equal(doc.source, source);
});

test("focus guards reject unsafe times, conflicting or clipped keys before writing", async () => {
  const schema = await CutsceneSchemaRegistry.load();
  const doc = new CutsceneDocument(xml);
  for (const [keys, why] of [
    [[{ time: 499, distance: 3 }], /OUTSIDE_SHOT/],
    [[{ time: 1501, distance: 3 }], /OUTSIDE_SHOT/],
    [
      [
        { time: 900, distance: 3 },
        { time: 900, distance: 4 },
      ],
      /TIME_ORDER/,
    ],
    [[{ time: 500, distance: 0.05 }], /CLIPPED/],
    [[{ time: 500, distance: 60 }], /CLIPPED/],
  ] as const) {
    assert.throws(() => applyCutsceneOperations(doc, schema, [{ ...focus, keys: [...keys] }]), why);
    assert.equal(doc.source, xml);
  }
  applyCutsceneOperations(doc, schema, [{ ...focus, keys: [focus.keys[0]] }]);
  assert.doesNotMatch(doc.source, /PropertyCurve/);
});

test("halo preview samples the authored pedestal, half-height and peak on its own clock", async () => {
  const schema = await CutsceneSchemaRegistry.load();
  const doc = new CutsceneDocument(
    '<CutsceneState><CCutsceneNodeActor guid="3" modelLink="Ship"/></CutsceneState>',
  );
  applyCutsceneOperations(doc, schema, [
    {
      op: "halo.add",
      as: "glow",
      name: "rim",
      actors: [{ guid: "3" }],
      start: 100,
      duration: 1000,
      cycle: 1000,
      width: 1,
      emission: 1,
      color: [1, 1, 1],
      peak: [2, 3, 4],
      baseline: [0, 0.5, 1],
      strobeFalloff: 2,
      strobeHalfHeight: 0.15,
    },
    { op: "halo.update", controller: "@glow", width: 2 },
  ]);
  const scene = parsePreviewScene(doc.source, "halo"),
    k = createPreviewKernel();
  const at = (time: number) =>
    createMaterialPreviewAdapter().halo(scene, k, k.sample(scene, time))(scene.actors[0]);
  assert.deepEqual(at(100), [0, 0.5, 1, 2]);
  assert.deepEqual(at(600), [2, 3, 4, 2]);
  assert.deepEqual(at(1100), [0, 0, 0, 0]);
  for (const time of [450, 750]) assert.ok(Math.abs(at(time)[0] - 1) < 1e-6);
  applyCutsceneOperations(doc, schema, [
    { op: "halo.target", actor: { guid: "3" }, enabled: false },
  ]);
  assert.ok(inspectFx(doc, "effects", 500).items.some((n) => n.issues.includes("HALO_NO_TARGET")));
});

test("simultaneous replacement tracks are reported even across pages, windows are half-open", () => {
  const track = (id: number, start: number) =>
    '<CCutsceneNodeModelMaterial guid="' +
    id +
    '" modelMaterialType="Replacement" modelMaterialModel="Surface"><CCutsceneElementModelMaterial guid="' +
    (id + 10) +
    '" start="' +
    start +
    '" duration="200"/></CCutsceneNodeModelMaterial>';
  const doc = new CutsceneDocument(
    '<CutsceneState><CCutsceneNodeActor guid="1">' +
      track(2, 100) +
      track(3, 200) +
      "</CCutsceneNodeActor></CutsceneState>",
  );
  const conflict = (t: number) =>
    inspectFx(doc, "materials", t, 0, 1).items[0].issues.includes("REPLACEMENT_TRACK_CONFLICT");
  assert.equal(conflict(199), false);
  assert.equal(conflict(200), true);
  assert.equal(conflict(300), false);
});

test("Editor 98745 omits Glaze on animated 1.3 catalog tracks without changing raw XML", () => {
  function mode(attrs: string, version = "1.300000", animated = true) {
    const xml =
      '<CutsceneState cutsceneVersion="' +
      version +
      '"><CCutsceneNodeActor guid="1" modelLink="Hull">' +
      '<CCutsceneNodeModelMaterial guid="2" ' +
      attrs +
      ">" +
      (animated ? '<CCutsceneElementModelMaterial guid="3" start="100" duration="200"/>' : "") +
      "</CCutsceneNodeModelMaterial></CCutsceneNodeActor></CutsceneState>";
    const doc = new CutsceneDocument(xml);
    const item = inspectFx(doc, "materials", 120).items[0];
    const scene = parsePreviewScene(xml, "native");
    assert.equal(doc.source, xml);
    assert.deepEqual(item.properties, doc.nodes[2].attrs);
    assert.equal(item.issues.includes("MATERIAL_MODE_UNRESOLVED"), !item.material?.mode);
    assert.equal(
      scene.actors[0].materialTracks?.[0].mode,
      item.material?.mode ?? item.properties.modelMaterialType ?? "",
    );
    return item.material;
  }
  const link = 'modelMaterialModel="B07HullWave"';
  assert.deepEqual(mode(link), { mode: "Glaze", source: "editor-98745-default" });
  assert.equal(mode(link + ' modelMaterialType="Replacement"')?.mode, "Replacement");
  assert.equal(mode(link + ' modelMaterialType="Glaze"')?.source, "explicit");
  for (const attr of [
    'modelMaterialActor="A"',
    'modelMaterialModel="Raw.m3"',
    link + ' modelMaterialType=""',
    link + ' modelMaterialType="Future"',
    link + ' modelMaterialActor="A"',
  ])
    assert.equal(mode(attr)?.source, "unresolved");
  assert.equal(mode(link, "1.4")?.source, "unresolved");
  assert.equal(mode(link, "1.3", false)?.source, "unresolved");
});

test("Halo inspection resolves shared targets and overlap across pages without assuming native rendering", () => {
  const doc = new CutsceneDocument(`<CutsceneState>
   <CCutsceneNodeFolder guid="11" visible="0">
     <CCutsceneNodeActor guid="12" halo="1"/>
     <CCutsceneNodeHaloController guid="13"/>
   </CCutsceneNodeFolder>
   <CCutsceneNodeActor guid="1" halo="1" name="Relay"><CCutsceneElementObject guid="2" start="20" duration="50"/></CCutsceneNodeActor>
   <CCutsceneNodeActor guid="3" halo="0"/>
   <CCutsceneNodeHaloController guid="4"><CCutsceneElementObject guid="5" duration="80"/></CCutsceneNodeHaloController>
   <CCutsceneNodeHaloController guid="6"><CCutsceneElementObject guid="7" start="45" duration="25"/></CCutsceneNodeHaloController>
 </CutsceneState>`);
  const at = (t: number) => inspectFx(doc, "effects", t, 1, 1);
  assert.equal(at(19).halo?.registeredActors, 2);
  assert.ok(at(19).items[0].issues.includes("HALO_TARGETS_OUTSIDE_WINDOW"));
  assert.equal(at(20).halo?.controllersInWindow, 1);
  assert.deepEqual(at(20).halo?.actors, [{ guid: "1", name: "Relay" }]);
  assert.equal(at(45).halo?.controllersInWindow, 2);
  assert.equal(at(45).items.length, 1);
  assert.ok(at(45).items[0].issues.includes("HALO_CONTROLLER_OVERLAP"));
  assert.equal(at(45).halo?.editor.nativeContour, "unverified");
  assert.equal(at(70).halo?.actorsInWindow, 0);
  assert.equal(at(70).halo?.controllersInWindow, 1);
  assert.ok(!at(70).items[0].issues.includes("HALO_CONTROLLER_OVERLAP"));
  assert.equal(at(80).halo?.controllersInWindow, 0);
  assert.equal(inspectFx(doc, "materials", 45).halo, undefined);
});
