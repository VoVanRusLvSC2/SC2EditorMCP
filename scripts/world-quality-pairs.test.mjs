import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { checkPair, combine } from "./world-quality-pairs.mjs";
import { schedule, weights } from "./world-quality-score.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
async function sample(i = 0) {
  const item = schedule()[i];
  const bytes = await sharp({
    create: { width: 28, height: 18, channels: 3, background: { r: i, g: 20, b: 30 } },
  })
    .png()
    .toBuffer();
  const dimensions = await sharp(bytes).metadata();
  const target = {
    ...item,
    planId: hash("plan" + i),
    revision: hash("archive" + i),
    candidate: { x: 50, y: 35 },
    reference: { group: "grove", x: 25, y: 62 },
    mission: "sample",
    study: hash("catalog"),
    designGroup: "pinned",
    phase: "ReachApproach",
    moment: "occupation",
  };
  const { id, planId, revision, phase, moment, mission, study, campaign } = target;
  const camera = { target: { x: 25, y: 62 }, pitch: 54.8438, distance: 28, yaw: 0 };
  const ref = {
    id,
    mission,
    campaign,
    study,
    group: "grove",
    phase,
    moment,
    phaseEvidence: "arrival",
    includeUI: true,
    sha256: hash(bytes),
    camera,
  };
  const run = {
    id,
    planId,
    revision,
    status: "passed",
    phase,
    frame: {
      moment,
      camera: { ...camera, target: { x: 50, y: 35 } },
      width: 28,
      height: 18,
      sha256: hash("run" + i),
    },
  };
  return { target, run, ref, bytes, dimensions };
}
test("a reference may have its own centre but must match the pinned mission, observed pose and moment", async () => {
  const { target, run, ref, bytes, dimensions } = await sample();
  const pair = checkPair(target, run, ref, bytes, dimensions);
  assert.equal(pair.revision, target.revision);
  for (const edit of [
    { phase: "ReachFinale" },
    { moment: "result dialog review" },
    { mission: "other" },
    { study: hash("new") },
    { group: "pinned" },
    { campaign: "nova" },
    { includeUI: false },
    { phaseEvidence: "" },
    ...[{ pitch: 55 }, { yaw: 90 }, { target: { x: 0, y: 0 } }, { distance: 35 }].map((fields) => ({
      camera: { ...ref.camera, ...fields },
    })),
  ])
    assert.throws(() => checkPair(target, run, { ...ref, ...edit }, bytes, dimensions));
  assert.throws(() => checkPair(target, run, ref, bytes, { ...dimensions, width: 30 }), /CAMERA/);
  assert.throws(() => checkPair(target, run, ref, bytes.subarray(0, 40), dimensions), /FRAME/);
  assert.throws(
    () => checkPair(target, { ...run, revision: hash("new") }, ref, bytes, dimensions),
    /REVISION/,
  );
});
test("missing references, stale ballots and one person voting twice cannot pass review", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sc2-pairs-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const { target, run, ref, bytes } = await sample();
  const play = { reviewed: [run], status: "unknown", passed: 1 };
  const vote = (votes = []) => combine({ rows: [target] }, play, folder, votes);
  const missing = await vote();
  assert.equal(missing.skipped[0].reason, "reference_missing");
  assert.equal(missing.score.average, null);
  await writeFile(join(folder, target.id + ".json"), JSON.stringify(ref));
  await writeFile(join(folder, target.id + ".png"), bytes);
  const { ready } = await vote();
  const score = Object.fromEntries(Object.keys(weights).map((k) => [k, 10]));
  ready[0].reviews = [
    { reviewer: "A", score },
    { reviewer: "B", score },
  ];
  const actual = await vote(ready);
  assert.equal(actual.score.average, 100);
  assert.equal(actual.score.evaluated, 1);
  assert.equal(actual.status, "unknown");
  for (const key of ["candidate", "reference", "referenceRecord", "revision"]) {
    await assert.rejects(vote([{ ...ready[0], [key]: hash("other") }]), /STALE_RATINGS/);
  }
  ready[0].reviews[1].reviewer = " a ";
  await assert.rejects(vote(ready), /DUPLICATE_REVIEWER/);
  play.status = "failed";
  assert.equal((await vote()).status, "failed");
});
