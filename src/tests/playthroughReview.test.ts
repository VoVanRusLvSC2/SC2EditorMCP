import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { assessLandscapeComposition } from "../integrations/native/landscapeAssessment.js";
import { inspectPlaythrough, landmarkPhotometry } from "../modules/world/playthroughReview.js";

test("playthrough keeps phase cameras separate and rejects stale or incomplete evidence", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "world-phase-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = { resolveUserPath: (file: string) => path.join(root, file) };
  const target = { x: 22, y: 45 };
  const camera = { target, distance: 28, pitch: 54.84, yaw: 0 };
  const frames = [];
  for (const [i, label] of ["final approach", "result dialog review"].entries()) {
    const png = await sharp({
      create: { width: 640, height: 360, channels: 3, background: i ? "white" : "black" },
    })
      .png()
      .toBuffer();
    const name = "Scene" + i;
    await fs.writeFile(path.join(root, name + ".png"), png);
    frames.push({
      name,
      id: "View4",
      site: "Rail",
      camera,
      label,
      sha256: createHash("sha256").update(png).digest("hex"),
      atTarget: true,
    });
  }
  const data = {
    planId: "a".repeat(64),
    revision: "b".repeat(64),
    status: "review_result_dialog",
    orders: 2,
    detached: true,
    unchanged: true,
    phases: [{ id: "Leave", observed: "spatial conditions met" }],
    frames,
  };
  async function check(changes: object = {}) {
    await fs.writeFile(path.join(root, "Run.json"), JSON.stringify({ ...data, ...changes }));
    return inspectPlaythrough(
      workspace,
      "Run.json",
      data.planId,
      data.revision,
      { missionStages: [{ id: "Leave", zone: "Rail" }] },
      [
        {
          phase: "Leave",
          site: "Rail",
          id: "View4",
          purpose: "Exit",
          camera: { ...target, z: 4, distance: 47, yaw: 180, pitch: 56, roll: 0, fov: 33 },
        },
      ],
    );
  }
  const sample = (await check()).observations;
  assert.equal(sample.length, 2);
  assert.equal(sample[0].landmark.status, "unknown");
  assert.deepEqual(sample[1].landmark, { status: "unknown", reason: "result dialog" });
  await assert.rejects(check({ revision: "c".repeat(64) }), /REVISION/);
  await assert.rejects(check({ detached: false }));
  await assert.rejects(check({ phases: [] }), /SEQUENCE/);
  await assert.rejects(check({ frames: frames.slice(1) }), /SEQUENCE/);
  await assert.rejects(
    check({ frames: frames.map((f) => ({ ...f, camera: { ...camera, pitch: 46 } })) }),
    /CAMERA/,
  );
  await fs.copyFile(path.join(root, "Scene0.png"), path.join(root, "Scene1.png"));
  await assert.rejects(check(), /IMAGE/);
});

import {
  compareNativeViews,
  viewSignature,
  repeatEvidence,
  exhaustedSurface,
  gameProtocol,
} from "../modules/world/gameComposition.js";
test("compare distinct game sites only at matching settings, and expose repeated frames", async () => {
  const signal = async (background: string) =>
    viewSignature(
      await sharp({ create: { width: 160, height: 90, channels: 3, background } })
        .png()
        .toBuffer(),
    );
  const a = await signal("black"),
    b = await signal("white");
  const camera = { target: { x: 1, y: 2 }, distance: 28, yaw: 0, pitch: 55 };
  const views = [
    { site: "A", camera, sha256: "a" },
    { site: "B", camera: { ...camera, target: { x: 3, y: 7 } }, sha256: "a" },
    { site: "C", camera, sha256: "c" },
    { site: "D", camera: { ...camera, yaw: 5 }, sha256: "d" },
  ];
  const result = compareNativeViews(views, [a, a, b, b]);
  assert.equal(result.duplicates, 1);
  assert.equal(result.checked, 3);
  assert.equal(result.incompatible, 3);
  assert.equal(result.closest[0].tone, 0);
  assert.equal(result.closest[1].tone, 255);
  assert.throws(() => compareNativeViews(views, [a]), /SIGNATURE_COUNT/);
});

test("repeat evidence bounds automatic repair and rejects mismatched jobs and projections", () => {
  const v = {
    width: 512,
    height: 288,
    id: "view:zone0",
    site: "Gate",
    camera: { target: { x: 1, y: 2 }, distance: 15, pitch: 55, yaw: 0 },
    sha256: "png1",
    median: 31,
    findings: ["little_spatial_detail_variation", "edge"],
    repair: "review_focal_light",
  };
  const a = {
    views: [v],
    revision: "rev",
    testedRevision: "rev",
    jobId: "one",
    reportSha256: "first",
    protocolSha256: gameProtocol({ views: [1, 2], routes: ["north"] }),
  };
  const b = {
    ...a,
    jobId: "two",
    reportSha256: "second",
    views: [{ ...v, median: 33, repair: null, findings: ["edge"] }],
  };
  const r = repeatEvidence(a, b);
  const control = { ...a, repeat: { ...r, run: b } };
  const trial = {
    ...a,
    revision: "other",
    jobId: "third",
    repeat: { lower: 2, upper: 3, run: { jobId: "fourth" } },
  };
  assert.ok(exhaustedSurface(control, trial));
  assert.equal(
    exhaustedSurface(control, { ...trial, repeat: { ...trial.repeat, lower: 1 } }),
    false,
  );
  assert.equal(exhaustedSurface(control, { ...trial, protocolSha256: "different" }), false);
  assert.equal(exhaustedSurface(control, { ...trial, views: [{ ...v, width: 1024 }] }), false);
  assert.equal(exhaustedSurface(control, { ...trial, jobId: b.jobId }), false);
  assert.equal(exhaustedSurface(control, { ...trial, repeat: undefined }), false);
  const dark = { ...a, views: [{ ...v, p99Luma: 60 }] };
  const bright = { ...b, views: [{ ...b.views[0], p99Luma: 250 }] };
  assert.equal(repeatEvidence(dark, bright).stable[0].p99Luma, 250);
  assert.equal(repeatEvidence(bright, dark).stable[0].p99Luma, 250);
  assert.equal(repeatEvidence(dark, b).stable[0].p99Luma, undefined);
  assert.deepEqual(
    [r.lower, r.upper, r.unstable, r.stable[0].repair, r.stable[0].findings],
    [0, 2, ["Gate"], null, ["edge"]],
  );
  assert.equal(a.protocolSha256, gameProtocol({ routes: ["north"], views: [1, 2] }));
  assert.throws(
    () => repeatEvidence(a, { ...b, protocolSha256: gameProtocol({ views: [1, 2], routes: [] }) }),
    /REPEAT_PROTOCOL/,
  );
  assert.throws(
    () =>
      repeatEvidence(a, {
        ...b,
        protocolSha256: gameProtocol({ views: [2, 1], routes: ["north"] }),
      }),
    /REPEAT_PROTOCOL/,
  );
  assert.throws(() => repeatEvidence(a, a), /SAME_RUN/);
  assert.throws(() => repeatEvidence(a, { ...b, revision: "other" }), /REPEAT_REVISION/);
  assert.throws(() => repeatEvidence(a, { ...b, views: [{ ...v, width: 511 }] }), /REPEAT_CAMERA/);
  assert.throws(
    () => repeatEvidence(a, { ...b, views: [{ ...v, camera: { ...v.camera, yaw: 1 } }] }),
    /REPEAT_CAMERA/,
  );
  const same = repeatEvidence(a, { ...b, views: [v] });
  assert.deepEqual(
    [same.lower, same.upper, same.unstable, same.stable[0].repair],
    [2, 2, [], v.repair],
  );
});

test("landscape variation uses the reported hundredths at the two-point boundary", async () => {
  for (const delta of [-1, 0, 1]) {
    // Each 7x7 sector has 84 adjacent pairs. Vary one corner of the first sector.
    const pixels = Buffer.alloc(21 * 21, 100);
    for (let y = 0; y < 21; y++)
      for (let x = 0; x < 21; x++) if (x % 7 === 0 && y % 7 === 0) pixels[y * 21 + x] = 166;
    pixels[0] = 250 + delta;
    const png = await sharp(pixels, { raw: { width: 21, height: 21, channels: 1 } })
      .png()
      .toBuffer();
    const result = await assessLandscapeComposition(png);
    assert.equal(result.regions[1].edgeContrast, 1.57);
    assert.equal(result.regions[0].edgeContrast, [3.55, 3.57, 3.6][delta + 1]);
    assert.equal(result.findings.includes("little_spatial_detail_variation"), delta < 0);
  }
});

test("replay comparisons bind actual client builds even for optional version checks", () => {
  const game = { views: ["entry"] };
  const check = (observed: string, status: string) => ({
    id: "game.build",
    status,
    evidence: { observed },
  });
  const measured = gameProtocol(game, [check("5.0.17", "passed")]);
  assert.equal(measured, gameProtocol(game, [check("5.0.17", "not_checked")]));
  assert.notEqual(measured, gameProtocol(game, [check("5.0.16", "passed")]));
  assert.notEqual(measured, gameProtocol(game));
  assert.throws(
    () => gameProtocol(game, [check("a", "passed"), check("b", "passed")]),
    /AMBIGUOUS_BUILD/,
  );
});

test("a near-white patch remains detectable despite dark sector medians", async () => {
  for (const count of [100, 101]) {
    const pixels = Buffer.alloc(10000, 25);
    pixels.fill(250, 0, count);
    const png = await sharp(pixels, { raw: { width: 100, height: 100, channels: 1 } })
      .png()
      .toBuffer();
    const result = await assessLandscapeComposition(png);
    assert.ok(result.regions.every((r) => r.medianLuma === 25));
    assert.equal(result.p99Luma, count === 100 ? 25 : 250);
    assert.equal(result.findings.includes("inspect_near_white_highlights"), count > 100);
  }
});

test("a previous accent can be skipped only with no possible benefit at the target", async () => {
  const { exhaustedAccents } = await import("../modules/world/gameComposition.js");
  type Pair = Parameters<typeof exhaustedAccents>[0];
  const pair = (revision: string, median: number, detail = true) => {
    const views = [
      {
        site: "bend",
        id: "a",
        width: 160,
        height: 90,
        camera: {},
        median,
        findings: detail ? ["little_spatial_detail_variation"] : [],
      },
    ];
    return {
      views,
      protocolSha256: "same",
      revision,
      jobId: revision + "1",
      repeat: { lower: 3, upper: 4, run: { views: structuredClone(views), jobId: revision + "2" } },
    } as unknown as Pair;
  };
  const before = pair("B", 30);
  assert.ok(exhaustedAccents(before, pair("A", 30), ["bend"]));
  assert.equal(exhaustedAccents(before, pair("A", 31), ["bend"]), false);
  assert.equal(exhaustedAccents(before, pair("A", 30, false), ["bend"]), false);
  assert.equal(exhaustedAccents(before, pair("A", 30), ["bend", "missing"]), false);
  assert.equal(exhaustedAccents(before, before, ["bend"]), false);
  const edited = pair("A", 30);
  edited.repeat!.run.views[0].findings = [];
  assert.equal(exhaustedAccents(before, edited, ["bend"]), false);
});

test("live landmark photometry samples the inside and outside of the projected boundary", () => {
  const image = new Uint8Array(320 * 180 * 3).fill(24);
  const runs = Array.from({ length: 10 }, (_, i): [number, number] => [
    (85 + i) * 320 + 155,
    (85 + i) * 320 + 165,
  ]);
  const projection = {
    site: "Gate",
    center: [12, 15, 4],
    width: 320,
    height: 180,
    status: "estimated",
    subject: { id: 3, actor: "Marker", visible: 100, visibleRuns: runs },
  };
  const pose = { target: { x: 12, y: 15 }, distance: 28, pitch: 54.8438, yaw: 0 };
  const get = (p = projection, c = pose, width = 1794) =>
    landmarkPhotometry(image, width, 1009, c, p);
  for (const [a, b] of runs) image.fill(112, a * 3, b * 3);
  assert.deepEqual(get(), {
    status: "sampled",
    actor: "Marker",
    objectId: 3,
    samples: 100,
    excluded: 0,
    comparisons: 40,
    medianLuma: 112,
    boundaryDelta: 88,
  });
  image.fill(17);
  const dim = get();
  assert.ok(dim.status === "sampled" && dim.review === "weak projected boundary contrast");
  for (const f of [
    get(projection, pose, 1670),
    get(projection, { ...pose, distance: 28.2 }),
    get({ ...projection, center: [12.3, 15] }),
    get({ ...projection, status: "unknown" }),
  ])
    assert.equal(f.status, "unknown");
  for (const visibleRuns of [
    runs.slice(1),
    [...runs, runs[0]],
    runs.map(([a, b]): [number, number] => [a + 60 * 320, b + 60 * 320]),
    [[319, 419]] as [number, number][],
  ]) {
    const f = get({ ...projection, subject: { ...projection.subject, visibleRuns } });
    assert.equal(f.status, "unknown");
  }
});
