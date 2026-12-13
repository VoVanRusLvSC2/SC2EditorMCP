#!/usr/bin/env node
// Review the fixed five-stop control route. Missions with side objectives
// or multiple combat phases require their own observation contract.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { inspectVictoryFrames } from "../dist/modules/testing/visualVictory.js";
import { checkSchedule } from "./world-quality-verify.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const stages = ["Approach", "Transition", "Reveal", "Interaction", "Finale"];

export function checkRoute(row, spec, run) {
  assert.equal(run.revision, row.sha256, "WORLD_PLAY_REVISION");
  assert.equal(run.planId, row.planId, "WORLD_PLAY_PLAN");
  assert.ok(
    run.detached === true && run.unchanged === true && !run.error && !run.cleanupError,
    "WORLD_PLAY_CLEANUP",
  );
  assert.equal(run.status, "review_result_dialog", "WORLD_PLAY_DIALOG");
  assert.equal(run.orders, 5, "WORLD_PLAY_ORDERS");
  assert.equal(spec.stages.length, 5, "WORLD_PLAY_STAGES");
  assert.equal(run.phases.length, 5, "WORLD_PLAY_PHASES");
  assert.equal(run.frames.length, 6, "WORLD_PLAY_FRAMES");
  assert.equal(new Set(run.frames.map((f) => f.sha256)).size, 6, "WORLD_PLAY_REUSED");
  const focus = stages.findIndex((zone) => zone.toLowerCase() === row.task);
  assert.ok(focus >= 0, "WORLD_PLAY_FOCUS");
  for (const [index, frame] of run.frames.entries()) {
    const i = Math.min(index, 4);
    const zone = stages[i],
      phase = "Reach" + zone;
    assert.equal(frame.name, "Scene" + index, "WORLD_PLAY_FRAME");
    assert.match(frame.sha256, /^[a-f0-9]{64}$/);
    assert.equal(frame.site, zone, "WORLD_PLAY_SITE");
    assert.equal(
      frame.label,
      index === 5 ? "result dialog review" : index === 4 ? "final approach" : "occupation",
      "WORLD_PLAY_MOMENT",
    );
    assert.equal(spec.stages[i].zone, zone, "WORLD_PLAY_STAGE");
    assert.equal(spec.stages[i].id, phase, "WORLD_PLAY_OBJECTIVE");
    assert.deepEqual(
      run.phases[i],
      { id: phase, observed: "spatial conditions met" },
      "WORLD_PLAY_PROGRESS",
    );
    const { x, y } = spec.architecture.sites[zone].actionArea;
    assert.deepEqual(
      frame.request,
      { x, y, distance: 28, pitch: 55, yaw: 0 },
      "WORLD_PLAY_REQUEST",
    );
    const { target, distance, pitch, yaw } = frame.camera;
    assert.ok(
      frame.atTarget === true &&
        [target.x, target.y, distance, pitch, yaw].every(Number.isFinite) &&
        Math.hypot(target.x - x, target.y - y) < 0.5 &&
        Math.abs(distance - 28) < 0.01 &&
        Math.abs(pitch - 55) < 0.25 &&
        Math.abs(yaw) < 0.01,
      "WORLD_PLAY_CAMERA",
    );
  }
  return { focus, frame: run.frames[focus], phase: spec.stages[focus].id };
}

export async function inspectRun(folder, row, directory, readVictory = inspectVictoryFrames) {
  assert.match(row.planId, /^[a-f0-9]{64}$/);
  assert.match(row.id, /^(base|city|forest|laboratory)-[a-z]+-4907[345]$/);
  const plan = await readFile(join(folder, ".sc2mcp-output", "world", row.planId, "plan.json"));
  assert.equal(digest(plan), row.planId, "WORLD_PLAY_PLAN_BYTES");
  const { spec, stage } = JSON.parse(plan.toString("utf8"));
  assert.equal(stage.level, 3, "WORLD_PLAY_LEVEL");
  assert.equal(spec.seed, row.seed, "WORLD_PLAY_SEED");
  assert.equal(digest(JSON.stringify(spec)), row.signature, "WORLD_PLAY_SPEC");
  assert.equal(
    digest(await readFile(join(folder, row.id + ".SC2Map"))),
    row.sha256,
    "WORLD_PLAY_ARCHIVE",
  );
  const bytes = await readFile(join(directory, "Run.json"));
  const run = JSON.parse(bytes.toString("utf8"));
  const { focus, frame, phase } = checkRoute(row, spec, run);
  const locations = [];
  let size;
  for (const f of run.frames) {
    const file = join(directory, f.name + ".png");
    const content = await readFile(file);
    assert.equal(digest(content), f.sha256, "WORLD_PLAY_PNG");
    const { format, width, height } = await sharp(content).metadata();
    assert.ok(format === "png" && width > 0 && height > 0, "WORLD_PLAY_FORMAT");
    size ??= { width, height };
    assert.deepEqual({ width, height }, size, "WORLD_PLAY_RESOLUTION");
    locations.push({ file, sha256: f.sha256 });
  }
  const victory = await readVictory(directory, "Victory", locations[4], locations[5]);
  assert.equal(
    digest(await readFile(join(directory, "Run.json"))),
    digest(bytes),
    "WORLD_PLAY_RUN_CHANGED",
  );
  const messages = run.diagnostics ?? [];
  const errors = messages.flatMap((d) => d.errors ?? []);
  const incomplete =
    run.diagnosticError ||
    !messages.length ||
    messages.at(-1)?.hasMore ||
    messages.some((d) => d.sources?.some((s) => s.dropped));
  return {
    id: row.id,
    planId: row.planId,
    revision: row.sha256,
    runSha256: digest(bytes),
    campaign: row.campaign,
    source: row.source,
    task: row.task,
    status: errors.length ? "failed" : !victory?.confirmed || incomplete ? "unknown" : "passed",
    diagnostics: {
      errors: errors.length,
      coverage: messages.length && messages.every((d) => d.clear === true) ? "clear" : "partial",
      incomplete: Boolean(incomplete),
    },
    completed: run.phases.map((p) => p.id),
    phase,
    frame: {
      name: "Scene" + focus,
      sha256: frame.sha256,
      camera: frame.camera,
      moment: frame.label,
      ...size,
    },
    result: {
      method: victory?.method ?? "unavailable",
      confirmed: victory?.confirmed === true,
      sha256: locations[5].sha256,
    },
  };
}

export async function verifyPlayed(folder) {
  const rows = JSON.parse(await readFile(join(folder, "Builds.json"), "utf8"));
  checkSchedule(rows);
  const reviewed = [],
    missing = [],
    failed = [],
    unknown = [];
  for (const row of rows) {
    const dir = join(folder, "Play", row.id);
    try {
      const result = await inspectRun(folder, row, dir);
      reviewed.push(result);
      if (result.status === "failed") failed.push({ id: row.id, reason: "diagnostics" });
      if (result.status === "unknown") unknown.push(row.id);
    } catch (e) {
      if (e.code === "ENOENT" && e.path === join(dir, "Run.json")) missing.push(row.id);
      else failed.push({ id: row.id, reason: e.message.slice(0, 320) });
    }
  }
  return {
    status: failed.length ? "failed" : missing.length || unknown.length ? "unknown" : "passed",
    scope:
      "Observed spatial objectives, cameras, visible Victory dialog, reported diagnostic errors and unchanged source. Diagnostic coverage can be partial. Separate artistic review is required.",
    passed: reviewed.filter((r) => r.status === "passed").length,
    missing,
    unknown,
    failed,
    reviewed,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error("Specify a Controls directory");
  const result = await verifyPlayed(resolve(process.argv[2]));
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (result.status !== "passed") process.exitCode = 1;
}
