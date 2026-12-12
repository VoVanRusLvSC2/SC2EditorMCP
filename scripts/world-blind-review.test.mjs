import { Buffer } from "node:buffer";
import { test } from "node:test";
import assert from "node:assert/strict";
import { score, diagram, cameraTargets } from "./world-blind-review.mjs";
import sharp from "sharp";
const axes = ["function", "silhouette", "space", "repetition", "noise", "overall"];
const pair = (id, candidate, seed) => ({ id, candidate, seed, task: "field", theme: "base" });
const key = { bundle: "suite", pairs: [pair("p", "B", 1), pair("q", "A", 2), pair("r", "B", 3)] };
const vote = (id, mark) => ({
  id,
  note: "Synthetic fixture",
  ...Object.fromEntries(axes.map((axis) => [axis, mark])),
});
const ballot = { bundle: "suite", votes: [vote("p", "A"), vote("r", "tie"), vote("q", "A")] };
test("blind score restores shuffled sides, with a single vote per map pair at every level", () => {
  const results = score(key, ballot);
  assert.equal(results.summary.length, 18);
  for (const row of results.summary) assert.deepEqual([row.win, row.loss, row.tie], [1, 1, 1]);
  assert.deepEqual(
    results.pairs.map((row) => row.marks.overall),
    ["loss", "win", "tie"],
  );
});
test("blind score rejects another panel, omissions, repeats and invalid marks", () => {
  for (const bad of [
    { bundle: "other" },
    { votes: ballot.votes.slice(1) },
    { votes: ballot.votes.map(() => ballot.votes[0]) },
    { votes: [...ballot.votes.slice(1), vote("p", "skip")] },
    { votes: [...ballot.votes.slice(1), vote("z", "A")] },
  ])
    assert.throws(() => score(key, { ...ballot, ...bad }));
});
test("overview uses southwest coordinates and requires a complete purpose mask and route", async () => {
  const cells = Buffer.alloc(64, 1);
  cells[0] = 2;
  const purpose = {
    roles: ["unresolved", "background", "court"],
    encoding: "southwest row-major uint8",
    status: "passed",
    mask: cells.toString("base64"),
  };
  const a = {
    coverage: { width: 8, height: 8 },
    compositionAudit: { purpose },
    journeys: [
      {
        required: true,
        options: [
          {
            profiles: [
              {
                passed: true,
                profile: "infantry",
                path: [
                  { x: 3, y: 3 },
                  { x: 7, y: 6 },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const image = await diagram(a);
  const bytes = await sharp(image).greyscale().raw().toBuffer();
  assert.equal(bytes[0], 34);
  assert.equal(bytes[31 * 32], 175);
  await assert.rejects(diagram({ ...a, journeys: [] }), /JOURNEY/);
  cells[63] = 0;
  purpose.mask = cells.toString("base64");
  await assert.rejects(diagram(a), /CELL/);
  purpose.mask = cells.subarray(1).toString("base64");
  await assert.rejects(diagram(a), /LENGTH/);
});

import { comparePixels, markingMask } from "./world-repair-visibility.mjs";
test("stable image change requires separated intervals, and uses the observed sector", () => {
  const a = Buffer.alloc(27),
    b = Buffer.alloc(27),
    c = Buffer.alloc(27),
    d = Buffer.alloc(27);
  // Movement already present before the edit should not be attributed to the edit.
  b[0] = 255;
  c[0] = 140;
  d[0] = 150;
  c[3] = 37;
  d[3] = 38;
  c[6] = 100;
  d[6] = 240;
  c[24] = 30;
  c[25] = 7;
  d[24] = 40;
  d[25] = 7;
  const r = comparePixels([a, b, c, d], 3, 3);
  assert.equal(r.changed, 2);
  assert.equal(r.unstable, 2);
  assert.deepEqual(
    r.sectors.map((s) => s.changed),
    [0, 1, 0, 0, 0, 0, 0, 0, 1],
  );
  assert.deepEqual(comparePixels([d, c, b, a], 3, 3), r);
  assert.throws(() => comparePixels([a, b, c, d], 3, 4), /SIZE/);
});

import { compareSiteEvidence } from "./world-repair-visibility.mjs";
test("two improvements cannot conceal a stable regression at another site", () => {
  const scene = (site, bad, median = 40) => ({
    site,
    median,
    findings: bad ? ["little_spatial_detail_variation"] : [],
  });
  const pair = (views, repeat = views) => ({ views, repeat: { run: { views: repeat } } });
  const a = pair([scene("A", true), scene("B", true), scene("C", false)]);
  const b = pair([scene("B", false), scene("C", true), scene("A", false)]);
  assert.throws(
    () => compareSiteEvidence({ ...a, protocolSha256: "full" }, { ...b, protocolSha256: "views" }),
    /PROTOCOL/,
  );
  const comparison = compareSiteEvidence(a, b);
  assert.deepEqual(
    comparison.map((x) => x.regressed),
    [false, false, true],
  );
  assert.equal(comparison[0].removed.length, 1);
  assert.equal(comparison[2].added.length, 1);
  const clean = pair([scene("A", false)]);
  const flicker = pair([scene("A", true, 24)], [scene("A", false, 40)]);
  assert.equal(compareSiteEvidence(clean, flicker)[0].regressed, false);
  assert.equal(compareSiteEvidence(clean, pair([scene("A", false, 30)]))[0].regressed, true);
  assert.throws(() => compareSiteEvidence(clean, pair([scene("B", false)])), /SITES/);
  assert.throws(
    () => compareSiteEvidence(clean, pair([{ ...scene("A", false), width: 512 }])),
    /CAMERA/,
  );
  assert.throws(() => compareSiteEvidence(clean, { views: clean.views }), /REPEAT/);
});

test("ground paint must change pixels near projected archive placements", () => {
  const camera = { target: { x: 50, y: 50 }, pitch: 54.84, yaw: 0, distance: 28 };
  const p = { camera, width: 160, height: 90 };
  const mask = markingMask(p, [{ x: 54, y: 55 }]);
  const first = mask.indexOf(1);
  assert.ok(first > 0 && first % 160 < 80 && first < 45 * 160);
  const a = Buffer.alloc(160 * 90 * 3),
    b = Buffer.from(a);
  b[0] = 255;
  const delta = () => comparePixels([a, a, b, b], 160, 90, mask);
  assert.equal(delta().changed, 1);
  assert.equal(delta().target.changed, 0);
  b[first * 3] = 255;
  assert.equal(delta().target.changed, 1);
  assert.throws(() => markingMask(p, []), /MARKINGS/);
  assert.throws(
    () => markingMask({ ...p, camera: { ...camera, yaw: 90 } }, [{ x: 50, y: 50 }]),
    /PROJECTION/,
  );
});

test("verge projections use changed cell centres and return no evidence without an archive delta", () => {
  const projection = {
    camera: { target: { x: 32, y: 32 }, pitch: 54.8438, yaw: 0, distance: 28 },
    width: 320,
    height: 180,
  };
  const points = Array.from({ length: 60 }, (_, i) => ({
    x: 32.5 + (i % 6),
    y: 32.5 + Math.floor(i / 6),
  }));
  const mask = markingMask(projection, points, true);
  assert.ok(mask.some(Boolean));
  assert.equal(mask.at(-1), 0);
  assert.equal(markingMask(projection, undefined, true).some(Boolean), false);
  assert.throws(() => markingMask(projection, points), /MARKINGS/);
});

import { onlyWear, repairParent, tryRepair } from "./world-repair-visibility.mjs";

test("exhausted illumination falls through only for a confirmed detail defect", async () => {
  const stable = [{ repair: "review_focal_light", findings: ["little_spatial_detail_variation"] }];
  const parent = { review: { revision: "A" }, critique: { gameplay: { repeat: { stable } } } };
  const calls = [];
  const exhausted = async (args) => {
    calls.push(args);
    if (args.autoLighting) throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
    return args;
  };
  assert.deepEqual(await tryRepair(parent, false, exhausted), {
    review: parent.review,
    autoComposition: true,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].autoLighting, true);
  await assert.rejects(
    tryRepair(parent, false, async () => {
      throw Error("TIMEOUT");
    }),
    /TIMEOUT/,
  );
  stable[0].findings = [];
  await assert.rejects(tryRepair(parent, false, exhausted), /NO_NEW_CHANGE/);
  assert.equal(calls.length, 3);
});

test("an ineffective wear trial can be replaced without inheriting its material edits", async () => {
  const parent = {
    revision: "A",
    review: { revision: "A" },
    critique: {
      gameplay: {
        views: [{ repair: "review_focal_light", findings: ["little_spatial_detail_variation"] }],
      },
    },
  };
  const trial = { revision: "B", changes: [{ id: "Wear1G0L1" }, { id: "Wear1G1L1" }] };
  const sibling = { revision: "C", parentRevision: "A" };
  assert.ok(onlyWear(trial));
  assert.equal(onlyWear({ changes: [] }), false);
  assert.equal(onlyWear({ changes: [...trial.changes, { id: "Accent2" }] }), false);
  assert.equal(repairParent([parent, trial, sibling], 2), parent);
  assert.throws(() => repairParent([trial, sibling], 1), /MISSING_PARENT/);
  assert.deepEqual(await tryRepair(parent, true, async (args) => args), {
    review: parent.review,
    autoComposition: true,
    preferDressing: true,
  });
});

import { captureProtocol } from "./world-repair-visibility.mjs";
test("blind and repair panels compare gameplay order and observed builds", () => {
  const record = {
    manifest: { game: { routes: ["A", "B"], views: ["entry"] } },
    checks: [{ id: "game.build", evidence: { observed: "5.0.17" } }],
  };
  const a = captureProtocol(globalThis.structuredClone(record));
  record.manifest.game.routes.reverse();
  assert.notDeepEqual(a, captureProtocol(record));
  record.manifest.game.routes.reverse();
  record.checks[0].evidence.observed = "5.0.16";
  assert.notDeepEqual(a, captureProtocol(record));
  record.checks.push(record.checks[0]);
  assert.throws(() => captureProtocol(record), /AMBIGUOUS_BUILD/);
});

import { lightScopeMatches } from "./world-repair-visibility.mjs";
test("light-only edits cannot replace scenery inside a requested region", () => {
  const change = { site: "bend", at: { x: 52, y: 90.5 } };
  const row = { site: "bend", added: 1, removed: 0, requested: true };
  const trial = {
    changes: [change],
    impact: { regions: [row], unrequested: [], surface: [], materials: { texels: 0 } },
  };
  assert.ok(lightScopeMatches(trial));
  row.added = 2;
  row.removed = 6;
  assert.equal(lightScopeMatches(trial), false);
  row.removed = 1;
  assert.equal(lightScopeMatches(trial), false);
  trial.changes = [{ site: "all" }];
  assert.equal(lightScopeMatches(trial), false);
  trial.impact.regions = [];
  assert.ok(lightScopeMatches(trial));
  trial.impact.materials.texels = 1;
  assert.equal(lightScopeMatches(trial), false);
});

test("a brighter repair must not introduce persistent near-white highlights", () => {
  const view = (median, findings) => ({ site: "B", median, findings });
  const run = (a, b) => ({ views: [a], repeat: { run: { views: [b] } } });
  const low = view(30, []),
    safe = view(42, []),
    high = view(42, ["inspect_near_white_highlights"]);
  assert.ok(compareSiteEvidence(run(low, low), run(high, high))[0].regressed);
  assert.equal(compareSiteEvidence(run(low, low), run(high, safe))[0].regressed, false);
});

import { onlySurfaceTrial } from "./world-repair-visibility.mjs";
test("a failed shoulder trial may fall back on the unchanged parent", () => {
  const turn = { id: "Verge3G1", from: "stone", to: "tiles", actors: [] };
  assert.ok(onlySurfaceTrial({ changes: [turn] }));
  assert.ok(onlySurfaceTrial({ changes: [{ id: "Wear1G0L1" }] }));
  assert.equal(onlySurfaceTrial({ changes: [turn, { id: "Accent3" }] }), false);
  assert.equal(onlySurfaceTrial({ changes: [{ ...turn, actors: ["rock"] }] }), false);
  assert.equal(onlySurfaceTrial({ changes: [{ ...turn, to: turn.from }] }), false);
});

test("masked light change uses both repeat intervals and excludes distant bright pixels", () => {
  const img = (n) => Buffer.alloc(60, n);
  const mask = new Uint8Array(20);
  mask[5] = 1;
  const [a, b, c, d] = [40, 44, 37, 39].map(img);
  d.fill(255, 18);
  const r = comparePixels([a, b, c, d], 4, 5, mask);
  assert.deepEqual(r.target.meanLumaChange, [-7, -1]);
  assert.deepEqual(
    r.sectors.map((x) => x.pixels),
    [1, 1, 2, 2, 2, 4, 2, 2, 4],
  );
  assert.deepEqual(comparePixels([c, d, b, a], 4, 5, mask).target.meanLumaChange, [1, 7]);
  mask.fill(0);
  assert.equal(comparePixels([a, b, c, d], 4, 5, mask).target.meanLumaChange, undefined);
});

import { darkenedTarget } from "./world-repair-visibility.mjs";
test("a ground change must not darken an already dim approach in both repeats", () => {
  const view = { site: "ridge", repair: "review_focal_light" };
  const game = { repeat: { stable: [view] } };
  const darker = { meanLumaChange: [-4, -1] };
  assert.ok(darkenedTarget(game, "ridge", darker));
  assert.equal(darkenedTarget(game, "ridge", { meanLumaChange: [-3, 0.2] }), false);
  assert.equal(darkenedTarget(game, "crossing", darker), false);
  assert.equal(darkenedTarget({ views: [view] }, "ridge", darker), false);
  assert.equal(darkenedTarget(game, "ridge", {}), false);
  view.repair = null;
  assert.equal(darkenedTarget(game, "ridge", darker), false);
});

import { previousSurfaceReview, previousRepairReviews } from "./world-repair-visibility.mjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
test("prior rejections are only hints for the same parent and ordered jobs", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "surface-memory-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const location = (n) => ".sc2mcp-output/project-tests/" + String(n).repeat(36) + "/result.json";
  const parent = {
    planId: "a".repeat(64),
    revision: "b".repeat(64),
    review: { gameReport: location(1), repeatGameReport: location(2) },
  };
  const trial = {
    planId: "c".repeat(64),
    revision: "d".repeat(64),
    gameReport: location(3),
    repeatGameReport: location(4),
  };
  const rejected = {
    planId: trial.planId,
    revision: trial.revision,
    parentRevision: parent.revision,
    review: trial,
    technical: "game",
    changes: [{ id: "Wear1G0L1" }],
  };
  const folder = path.join(root, "world-review-test01");
  await fs.mkdir(folder);
  const save = async (item) =>
    fs.writeFile(
      path.join(folder, "Review.json"),
      JSON.stringify({ best: parent.planId, history: [parent, item] }),
    );
  await save(rejected);
  assert.equal(await previousSurfaceReview(root, parent), undefined);
  for (const n of [3, 4]) {
    const filename = path.join(root, location(n));
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, "{}");
  }
  assert.deepEqual(await previousSurfaceReview(root, parent), trial);
  await save({ ...rejected, changes: [{ id: "Accent2", sector: { row: 1, column: 0 } }] });
  assert.deepEqual(await previousRepairReviews(root, parent), { previousDressing: [trial] });
  await save({ ...rejected, changes: [{ id: "Accent2" }] });
  assert.deepEqual(await previousRepairReviews(root, parent), {});
  await save(rejected);
  assert.equal(
    await previousSurfaceReview(root, {
      ...parent,
      review: { ...parent.review, gameReport: location(5) },
    }),
    undefined,
  );
  for (const patch of [
    { technical: "failed" },
    { parentRevision: "e".repeat(64) },
    { changes: [null] },
    { review: { ...trial, gameReport: "../another.json" } },
    { review: { ...trial, gameReport: location(1) } },
  ]) {
    await save({ ...rejected, ...patch });
    assert.equal(await previousSurfaceReview(root, parent), undefined);
  }
  await fs.writeFile(path.join(folder, "Review.json"), "{");
  assert.equal(await previousSurfaceReview(root, parent), undefined);
});

import { holdTrialPassed } from "./world-repair-visibility.mjs";
test("hold improvement needs four readings and an isolated terrain mask", async () => {
  const sample = (status, distinctArcs, sampled = 26) => ({
    site: "Relay",
    hold: { status, distinctArcs, sampled, radius: 4 },
  });
  const pair = (a, b) => ({
    critique: {
      gameplay: {
        views: [a],
        repeat: {
          stable: [
            {
              confirmedHold: true,
              findings: ["indistinct_hold_boundary"],
              repair: "review_focal_light",
            },
          ],
          run: { views: [b] },
        },
      },
    },
  });
  const parent = pair(sample("weak", 2), sample("weak", 3));
  const trial = {
    ...pair(sample("distinct", 20), sample("distinct", 19)),
    changes: [{ id: "Hold3G0", site: "Relay", radius: 4 }],
    impact: { materials: { texels: 3033 }, surface: [], regions: [], unrequested: [] },
  };
  assert.ok(holdTrialPassed(parent, trial));
  assert.equal((await tryRepair(parent, false, async (a) => a)).autoComposition, true);
  assert.equal(
    holdTrialPassed(parent, {
      ...trial,
      impact: { ...trial.impact, regions: [{ site: "Relay" }] },
    }),
    false,
  );
  assert.equal(
    holdTrialPassed(parent, { ...trial, ...pair(sample("distinct", 20), sample("weak", 2)) }),
    false,
  );
  assert.equal(
    holdTrialPassed(parent, {
      ...trial,
      ...pair(sample("distinct", 20), sample("distinct", 16, 18)),
    }),
    false,
  );
  assert.equal(
    holdTrialPassed(parent, { ...trial, ...pair(sample("distinct", 20), { site: "Relay" }) }),
    false,
  );
});

test("blind camera-only comparison uses the verified centre for each site, without replacing partial movement evidence", () => {
  const a = {
    compositionAudit: {
      purpose: { regionIds: ["A", "B"] },
      sightlines: {
        gameFrames: [
          { site: "B", center: [4, 8, 2] },
          { site: "A", center: [2, 4, 0] },
        ],
      },
    },
  };
  const g = {
    points: {},
    startupEvents: [],
    pads: [],
    routes: [],
    pathing: [],
    formations: [],
    combats: [],
    presentations: [],
    scenarios: [],
    actions: [],
    views: [2, 4].map((x, i) => ({
      id: "zone" + i,
      required: true,
      includeUI: false,
      camera: { x, y: 2 * x, distance: 28, pitch: 55, yaw: 0 },
    })),
  };
  assert.deepEqual(cameraTargets(a, g).targets, [
    { x: 2, y: 4 },
    { x: 4, y: 8 },
  ]);
  for (const fn of [
    (v) => v.views.pop(),
    (v) => v.views[0].camera.x++,
    (v) => v.views[1].camera.yaw++,
    (v) => (v.views[0].includeUI = true),
    (v) => v.routes.push({}),
    (v) => (v.points.A = { x: 2, y: 4 }),
    (v) => (v.views[0].id = "zone1"),
  ]) {
    const copy = globalThis.structuredClone(g);
    fn(copy);
    assert.throws(() => cameraTargets(a, copy), /WORLD_BLIND/);
  }
  const movement = { ...g, points: { A: { x: 1, y: 3 }, B: { x: 4, y: 5 } } };
  assert.equal(cameraTargets(a, movement).source, "movement points");
});
