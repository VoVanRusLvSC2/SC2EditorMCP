import test from "node:test";
import assert from "node:assert/strict";
import { holdFloor, holdPaint, measureHold, weakHold } from "../modules/world/holdBoundary.js";
import { compositionRepair, repeatEvidence } from "../modules/world/gameComposition.js";
import { materialStudies } from "../modules/world/materialStudies.js";
import type { WorldLayout, WorldSpec } from "../modules/world/plan.js";

const center = { x: 22, y: 28 },
  id = "Court";
const area = { ...center, radius: 4 };
const camera = { target: center, pitch: 54.8438, yaw: 0, distance: 28 };
const view = { width: 960, height: 540, camera };
const study = materialStudies.find((v) => v.id === "thorner03")!;
const layout = { zones: [{ id, center }] } as unknown as WorldLayout;
const spec = () =>
  ({
    architecture: {
      referenceMode: "wol_main",
      sites: {
        Court: {
          composition: {
            source: study.id,
            revision: study.revision,
            evidence: "measured",
            role: "loading",
          },
          actionArea: { ...area },
        },
      },
      courts: [{ site: id, footprint: "Deck" }],
    },
    stages: [{ zone: id, mechanic: "Stay", id: "Defend" }],
    missionPack: { mechanics: [{ id: "Stay", seconds: 6, radius: 4 }] },
    zones: [
      {
        id,
        biome: "engineered",
        materials: { continuousGround: true, trim: "Valhalla8", road: "Valhalla4" },
      },
    ],
    siteContours: [
      {
        id: "Deck",
        zone: id,
        material: "Valhalla5",
        points: [
          { x: 14, y: 20 },
          { x: 30, y: 20 },
          { x: 30, y: 36 },
          { x: 14, y: 36 },
        ],
      },
    ],
  }) as unknown as WorldSpec;
test("a paired hold trial reuses two verified layer contacts and stays inside the mission radius", () => {
  const s = spec();
  const target = holdFloor(s, id, center)!;
  assert.equal(target.reference.outerContacts, 368);
  assert.equal(target.reference.innerContacts, 165);
  assert.deepEqual(holdPaint(s, layout), []);
  const result = compositionRepair(
    s,
    [{ site: id, findings: [weakHold], confirmedHold: true }],
    layout,
  );
  assert.equal(result.changes[0].id, "Hold0G0");
  assert.deepEqual(s, spec());
  const ops = holdPaint(result.candidate, layout);
  assert.deepEqual(
    ops.map((v) => (v.op === "texture.blend" ? [v.texture, v.area] : null)),
    [
      ["Valhalla8", { type: "circle", center, radius: 4 }],
      ["Valhalla4", { type: "circle", center, radius: 3.1 }],
    ],
  );
  const clean = structuredClone(result.candidate);
  delete clean.zones[0].holdApron;
  assert.deepEqual(clean, s);
  assert.throws(
    () =>
      compositionRepair(
        result.candidate,
        [{ site: id, findings: [weakHold], confirmedHold: true }],
        layout,
      ),
    /NO_NEW_CHANGE/,
  );
  assert.throws(
    () => compositionRepair(s, [{ site: id, findings: [weakHold] }], layout),
    /NO_NEW_CHANGE/,
  );
});
test("no auto-paint on unrelated tasks, shared sites, unconfirmed materials, slopes or intersecting borders", () => {
  const mutations: ((s: WorldSpec) => void)[] = [
    (s) => (s.missionPack!.mechanics[0].seconds = 1),
    (s) => (s.missionPack!.mechanics[0].radius = 5),
    (s) => s.stages!.push({ ...s.stages![0], id: "Return" }),
    (s) => (s.stages![0].escortGroup = "Convoy"),
    (s) => (s.architecture!.sites[id].composition!.revision = "a".repeat(64)),
    (s) => (s.zones[0].materials!.trim = "Unknown"),
    (s) => (s.siteContours![0].grade = { offset: 1, feather: 2 }),
    (s) => s.siteContours![0].points.splice(2, 0, { x: 24, y: 28 }),
    (s) => s.siteContours!.push({ ...s.siteContours![0], id: "Manual" }),
  ];
  for (const change of mutations) {
    const s = spec();
    change(s);
    assert.equal(holdFloor(s, id, center), undefined);
    s.zones[0].holdApron = true;
    assert.throws(() => holdPaint(s, layout), /UNSUPPORTED/);
  }
  assert.equal(holdFloor(spec(), id, { x: 24, y: 28 }), undefined);
});
test("projected annulus needs both edges, visible ground and the calibrated camera", () => {
  const { width: w, height: h } = view,
    rgb = new Uint8Array(w * h * 3).fill(55);
  const measure = () => measureHold(rgb, view, center, 4)!;
  assert.equal(measure().status, "weak");
  // Invert the east-facing pinhole projection for each raster row.
  const pitch = (camera.pitch * Math.PI) / 180,
    f = (28 * h) / 13.86;
  for (let v = 0; v < h; v++) {
    const t = h / 2 - v;
    const dx = (t * 28) / (f * Math.sin(pitch) - t * Math.cos(pitch));
    for (let u = 0; u < w; u++) {
      const dy = ((w / 2 - u) * (28 + dx * Math.cos(pitch))) / f;
      const d = Math.hypot(dx, dy);
      if (d < 4 && d > 3.1) rgb[3 * (w * v + u)] = 105;
    }
  }
  assert.equal(measure().distinctArcs, 48);
  assert.equal(measure().status, "distinct");
  assert.equal(measureHold(rgb, { ...view, camera: { ...camera, yaw: 90 } }, center, 4), undefined);
  assert.equal(
    measureHold(rgb, { ...view, camera: { ...camera, distance: 15 } }, center, 4),
    undefined,
  );
  assert.equal(measureHold(rgb, view, center, 1), undefined);
  assert.equal(measureHold(rgb.slice(3), view, center, 4), undefined);
  rgb.fill(9);
  assert.equal(measure().status, "insufficient");
});
test("one weak observation cannot trigger a hold correction", () => {
  const report = (jobId: string, weak: boolean) => ({
    jobId,
    reportSha256: jobId,
    revision: "arch",
    testedRevision: "arch",
    protocolSha256: "same",
    views: [
      {
        ...view,
        site: id,
        id: "view:zone0",
        sha256: "x",
        median: 40,
        repair: null,
        findings: weak ? [weakHold] : [],
        hold: {
          radius: 4,
          sampled: 48,
          distinctArcs: weak ? 0 : 47,
          quadrants: [0, 0, 0, 0],
          status: weak ? "weak" : "distinct",
        },
      },
    ],
  });
  const paired = repeatEvidence(report("A", true), report("B", true));
  assert.equal(paired.stable[0].confirmedHold, true);
  assert.equal(paired.lower, 1);
  const mismatch = repeatEvidence(report("A", true), report("B", false));
  assert.equal(mismatch.stable[0].confirmedHold, false);
  assert.equal(mismatch.lower, 0);
  assert.deepEqual(mismatch.unstable, [id]);
});

import { missionDigest } from "../modules/world/holdMission.js";
test("regenerated GUI keys may change but the hold script, native functions and localized text may not", () => {
  const parts = (id: string) => ({
    Triggers:
      '<Element Type="Param" Id="' +
      id +
      '"><FunctionDef Library="Ntve" Id="00000400"/><Value Id="' +
      id +
      '"/></Element>',
    "MapScript.galaxy": 'PointFromId(17); StringExternal("Param/Value/' + id + '")',
    "enUS.SC2Data/LocalizedData/GameStrings.txt": "Param/Value/" + id + "=Stay",
  });
  const a = parts("ABCDEF12"),
    b = parts("C012ABCD");
  assert.deepEqual(missionDigest(a), missionDigest(b));
  for (const [key, replacement] of [
    ["Triggers", b.Triggers.replace("00000400", "00000500")],
    ["Triggers", b.Triggers.replace('Value Id="C012ABCD"', 'Value Id="F012ABCD"')],
    ["MapScript.galaxy", b["MapScript.galaxy"].replace("(17)", "(11)")],
    ["enUS.SC2Data/LocalizedData/GameStrings.txt", "Param/Value/C012ABCD=Leave"],
  ])
    assert.notEqual(missionDigest({ ...b, [key]: replacement }).sha256, missionDigest(a).sha256);
  assert.throws(() => missionDigest({ ...b, Triggers: b.Triggers.repeat(2) }), /DUPLICATE/);
});
test("rim fallback uses a single closed stroke, preserves the core and cannot extend past the timer", () => {
  const retry = compositionRepair(
    spec(),
    [{ site: id, findings: [weakHold], confirmedHold: true }],
    layout,
    true,
    false,
    0,
    [],
    true,
  );
  assert.equal(retry.changes[0].id, "Hold0G1");
  const ops = holdPaint(retry.candidate, layout);
  assert.equal(ops.length, 1);
  const op = ops[0];
  assert.ok(op.op === "texture.blend" && op.area.type === "corridor");
  const { points, width } = op.area;
  assert.deepEqual(points[0], points.at(-1));
  for (const p of points)
    assert.ok(Math.abs(Math.hypot(p.x - center.x, p.y - center.y) + width / 2 - 4) < 1e-8);
});
