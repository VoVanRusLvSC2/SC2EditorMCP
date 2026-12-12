import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { qualitySummary, writeQuality } from "./world-quality.mjs";

const hash = (b) => createHash("sha256").update(b).digest("hex");
test("a report never treats a camera review as a ground test or a release", () => {
  const review = {
    best: "p",
    history: [
      {
        planId: "p",
        revision: "r",
        technical: "camera",
        critique: { gameplay: { routeChecks: 0, views: [] } },
      },
    ],
  };
  const audit = {
    archiveSha256: "r",
    archiveComponentsVerified: true,
    compositionAudit: { purpose: { counts: { unresolved: 3 } } },
  };
  const lines = qualitySummary(review, audit);
  assert.match(lines, /Route checks — 0/);
  assert.match(lines, /Unassigned cells — 3/);
  assert.match(lines, /Art review remains open/);
  assert.throws(() => qualitySummary(review, { ...audit, archiveSha256: "other" }), /STALE/);
});
test("local campaign report checks archive, audit, job and actual capture bytes", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "sc2-summary-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = async (name, data) => writeFile(path.join(root, name), data);
  const id = hash("world"),
    audit = JSON.stringify({ archiveSha256: id, archiveComponentsVerified: true });
  const observation = {
    jobId: "one",
    revision: id,
    testedRevision: id,
    views: [{ id: "view:One", sha256: hash("frame"), site: "One", findings: [] }],
  };
  const job = JSON.stringify({
    jobId: "one",
    outcome: "passed",
    state: "completed",
    sourceSha256: id,
    checks: [
      { id: "view:One", status: "passed", evidence: { file: "view.png", sha256: hash("frame") } },
    ],
  });
  const review = {
    best: "p",
    history: [
      {
        planId: "p",
        revision: id,
        archive: "world.SC2Map",
        technical: "camera",
        review: { gameReport: "camera.json" },
        critique: { gameplay: { ...observation, reportSha256: hash(job) } },
      },
    ],
  };
  await file("world.SC2Map", "world");
  await file("camera.json", job);
  await file("view.png", "frame");
  await file("audit.json", audit);
  await file(
    "receipt.json",
    JSON.stringify({
      revision: id,
      planId: "p",
      architecture: { audit: "audit.json", auditSha256: hash(audit) },
    }),
  );
  await writeQuality(root, root, review);
  assert.match(await readFile(path.join(root, "Quality.md"), "utf8"), /One/);
  const frame = {
    name: "Scene0",
    site: "Gate",
    id: "v",
    label: "occupation",
    sha256: hash("scene"),
    camera: { target: { x: 1, y: 2 }, yaw: 0, pitch: 54.84, distance: 28 },
  };
  const run = JSON.stringify({ planId: "p", revision: id, frames: [frame] });
  const landmark = {
    status: "sampled",
    actor: "Bunker",
    objectId: 21,
    samples: 500,
    excluded: 55,
    medianLuma: 19,
    boundaryDelta: 6,
    comparisons: 31,
    review: "weak projected boundary contrast",
  };
  const live = async (patch = {}) =>
    file(
      "Playthrough.json",
      JSON.stringify({
        evidence: "Run.json",
        playthrough: { reportSha256: hash(run), observations: [{ ...frame, landmark, ...patch }] },
      }),
    );
  await file("Run.json", run);
  await file("Scene0.png", "scene");
  await live();
  await writeQuality(root, root, review);
  assert.match(
    await readFile(path.join(root, "Quality.md"), "utf8"),
    /median edge difference 6 .*weak projected boundary contrast/,
  );
  for (const bad of [
    { site: "Other" },
    { id: "x" },
    { camera: { ...frame.camera, yaw: 3 } },
    { sha256: "x" },
  ]) {
    await live(bad);
    await assert.rejects(writeQuality(root, root, review), /PLAYTHROUGH_SEQUENCE/);
  }
  await live();
  for (const [name, code] of [
    ["Scene0.png", /PLAYTHROUGH_FRAME/],
    ["view.png", /FRAME_CHANGED/],
    ["camera.json", /CAPTURE_CHANGED/],
    ["audit.json", /AUDIT_CHANGED/],
    ["world.SC2Map", /ARCHIVE_CHANGED/],
  ]) {
    await file(name, "changed");
    await assert.rejects(writeQuality(root, root, review), code);
  }
});
