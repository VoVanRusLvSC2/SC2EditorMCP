import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { checkRoute, inspectRun } from "./world-quality-play.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
function example(task = "approach") {
  const zones = ["Approach", "Transition", "Reveal", "Interaction", "Finale"];
  const sites = Object.fromEntries(
    zones.map((zone, i) => [zone, { actionArea: { x: 12 + i * 20, y: 25 } }]),
  );
  const stages = zones.map((zone) => ({ zone, id: "Reach" + zone }));
  const spec = { architecture: { sites }, stages, seed: 49073 };
  const plan = JSON.stringify({ spec, stage: { level: 3 } });
  const row = {
    id: "base-" + task + "-49073",
    task,
    planId: hash(plan),
    sha256: hash("test"),
    seed: 49073,
    signature: hash(JSON.stringify(spec)),
  };
  const frames = [...zones, "Finale"].map((site, i) => {
    const at = sites[site].actionArea;
    return {
      site,
      name: "Scene" + i,
      atTarget: true,
      sha256: hash(String(i)),
      label: i === 5 ? "result dialog review" : i === 4 ? "final approach" : "occupation",
      request: { ...at, pitch: 55, yaw: 0, distance: 28 },
      camera: { target: { ...at }, pitch: 54.8438, yaw: 0, distance: 28 },
    };
  });
  const run = {
    planId: row.planId,
    revision: row.sha256,
    orders: 5,
    status: "review_result_dialog",
    detached: true,
    unchanged: true,
    phases: stages.map(({ id }) => ({ id, observed: "spatial conditions met" })),
    frames,
    diagnostics: [
      { clear: null, hasMore: false, errors: [], sources: [{ access: "partial", dropped: false }] },
    ],
  };
  return { run, row, spec, plan };
}
test("a control binds the requested task to the observed phase and excludes the final dialog", () => {
  const { run, row, spec } = example("finale");
  const result = checkRoute(row, spec, run);
  assert.equal(result.phase, "ReachFinale");
  assert.equal(result.frame.name, "Scene4");
  for (const edit of [
    (r) => {
      r.frames[4].camera.target.x += 1;
    },
    (r) => {
      r.frames[0].request.x += 2;
    },
    (r) => {
      r.frames[2].camera.pitch = 40;
    },
    (r) => {
      r.frames[3].atTarget = false;
    },
    (r) => {
      r.frames[5].sha256 = r.frames[4].sha256;
    },
    (r) => {
      r.frames[1].name = "../frame";
    },
    (r) => {
      r.frames[4].label = "occupation";
    },
    (r) => {
      r.phases.reverse();
    },
    (r) => {
      r.phases[0].observed = "unconfirmed";
    },
    (r) => {
      r.unchanged = false;
    },
    (r) => {
      r.planId = row.sha256;
    },
    (r) => {
      r.revision = row.planId;
    },
  ]) {
    const copy = globalThis.structuredClone(run);
    edit(copy);
    assert.throws(() => checkRoute(row, spec, copy), /WORLD_PLAY_/);
  }
});

test("victory requires matching frame bytes and a result dialog independent of the orders", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sc2-route-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const { row, run, plan } = example();
  const dir = join(folder, "Play", row.id);
  const root = join(folder, ".sc2mcp-output", "world", row.planId);
  await mkdir(dir, { recursive: true });
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plan.json"), plan);
  await writeFile(join(folder, row.id + ".SC2Map"), "test");
  for (const [i, f] of run.frames.entries()) {
    const png = await sharp({
      create: { width: 24, height: 16, channels: 3, background: { r: i * 12, g: 15, b: 65 } },
    })
      .png()
      .toBuffer();
    f.sha256 = hash(png);
    await writeFile(join(dir, f.name + ".png"), png);
  }
  const save = () => writeFile(join(dir, "Run.json"), JSON.stringify(run));
  const review = async (d, title, first, last) => {
    assert.equal(d, dir);
    assert.equal(title, "Victory");
    assert.equal(first.sha256, run.frames[4].sha256);
    assert.equal(last.sha256, run.frames[5].sha256);
    return { method: "test", confirmed: true };
  };
  await save();
  const r = await inspectRun(folder, row, dir, review);
  assert.equal(r.status, "passed");
  assert.equal(r.diagnostics.coverage, "partial");
  assert.equal((await inspectRun(folder, row, dir, async () => undefined)).status, "unknown");
  run.diagnostics[0].sources[0].dropped = true;
  await save();
  assert.equal((await inspectRun(folder, row, dir, review)).status, "unknown");
  run.diagnostics[0].errors.push({ message: "failure" });
  await save();
  assert.equal((await inspectRun(folder, row, dir, review)).status, "failed");
  await writeFile(join(dir, "Scene3.png"), "replaced");
  await assert.rejects(inspectRun(folder, row, dir, review), /WORLD_PLAY_PNG/);
  await writeFile(join(folder, row.id + ".SC2Map"), "changed");
  await assert.rejects(inspectRun(folder, row, dir, review), /WORLD_PLAY_ARCHIVE/);
});
