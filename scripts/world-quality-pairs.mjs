#!/usr/bin/env node
// Cross-check captured pairs before handing scores to the existing campaign evaluator.
// Event meaning, capture provenance and reviewer independence still need human review.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { z } from "zod";
import sharp from "sharp";
import { evaluate, schedule } from "./world-quality-score.mjs";
import { verifySet } from "./world-quality-verify.mjs";
import { verifyPlayed } from "./world-quality-play.mjs";
import { targets } from "./world-quality-targets.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
const label = z.string().trim().min(1);
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const measured = z.number().finite();
const referenceInput = z
  .object({
    id: label,
    campaign: label,
    mission: label,
    group: label,
    study: sha,
    phase: label,
    moment: label,
    phaseEvidence: label,
    sha256: sha,
    includeUI: z.literal(true),
    camera: z
      .object({
        target: z.object({ x: measured, y: measured }).strict(),
        distance: measured,
        pitch: measured,
        yaw: measured,
      })
      .strict(),
  })
  .strict();
const ratingInput = z
  .array(
    z
      .object({
        id: label,
        revision: sha,
        candidate: sha,
        reference: sha,
        referenceRecord: sha,
        reviews: z.array(
          z.object({ reviewer: label, score: z.record(z.string(), measured) }).strict(),
        ),
      })
      .strict(),
  )
  .max(60);
function requireMatch(ok, code, id) {
  if (!ok) throw Error("WORLD_PAIR_" + code + " " + id);
}
export function checkPair(target, run, raw, bytes, dimensions) {
  const ref = referenceInput.parse(raw);
  const { id } = target;
  requireMatch(
    run.id === id &&
      ref.id === id &&
      run.revision === target.revision &&
      run.planId === target.planId,
    "REVISION",
    id,
  );
  requireMatch(
    ref.campaign === target.campaign &&
      ref.mission === target.mission &&
      ref.study === target.study &&
      target.reference?.group === ref.group &&
      target.designGroup !== ref.group,
    "SOURCE",
    id,
  );
  requireMatch(
    ref.phase === target.phase &&
      run.phase === target.phase &&
      ref.moment === target.moment &&
      run.frame.moment === target.moment,
    "PHASE",
    id,
  );
  const pose = run.frame.camera;
  requireMatch(
    Math.hypot(pose.target.x - target.candidate.x, pose.target.y - target.candidate.y) < 0.5 &&
      Math.hypot(
        ref.camera.target.x - target.reference.x,
        ref.camera.target.y - target.reference.y,
      ) < 0.5 &&
      ["distance", "pitch", "yaw"].every((k) => Math.abs(pose[k] - ref.camera[k]) < 0.01) &&
      dimensions.format === "png" &&
      dimensions.width === run.frame.width &&
      dimensions.height === run.frame.height,
    "CAMERA",
    id,
  );
  requireMatch(hash(bytes) === ref.sha256 && ref.sha256 !== run.frame.sha256, "FRAME", id);
  return {
    id,
    revision: run.revision,
    candidate: run.frame.sha256,
    reference: ref.sha256,
    referenceRecord: hash(JSON.stringify(ref)),
  };
}

export async function combine(targetList, gameplay, references, ratings) {
  const ballots = ratingInput.parse(ratings);
  const votes = new Map(ballots.map((b) => [b.id, b]));
  requireMatch(votes.size === ballots.length, "DUPLICATE_BALLOT", "input");
  const all = schedule();
  const byId = new Map(targetList.rows.map((r) => [r.id, r]));
  const frames = new Map(gameplay.reviewed.map((r) => [r.id, r]));
  const captures = new Set();
  const ready = [],
    skipped = [],
    records = [];
  for (const sample of all) {
    const { id, campaign } = sample;
    const target = byId.get(id);
    const run = frames.get(id);
    if (!run || run.status !== "passed") {
      skipped.push({ id, reason: "gameplay" });
      continue;
    }
    if (!target?.reference) {
      skipped.push({ id, reason: "no_reference_location" });
      continue;
    }
    requireMatch(
      sample.campaign === target.campaign &&
        target.task === sample.task &&
        sample.theme === target.theme,
      "SCHEDULE",
      id,
    );
    let text;
    try {
      text = await readFile(join(references, id + ".json"), "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      skipped.push({ id, reason: "reference_missing" });
      continue;
    }
    const bytes = await readFile(join(references, id + ".png"));
    const dimensions = await sharp(bytes).metadata();
    const pair = checkPair(target, run, JSON.parse(text), bytes, dimensions);
    for (const sha of [pair.candidate, pair.reference]) {
      requireMatch(!captures.has(sha), "REUSED_FRAME", id);
      captures.add(sha);
    }
    const ballot = votes.get(id);
    if (ballot) {
      requireMatch(
        Object.entries(pair).every(([key, value]) => ballot[key] === value),
        "STALE_RATINGS",
        id,
      );
      const people = ballot.reviews.map((r) => r.reviewer.normalize("NFKC").toLowerCase());
      requireMatch(new Set(people).size === people.length, "DUPLICATE_REVIEWER", id);
      votes.delete(id);
    }
    ready.push({ ...pair, reviews: ballot?.reviews ?? [] });
    records.push({
      id,
      campaign,
      revision: pair.revision,
      candidate: pair.candidate,
      reference: pair.reference,
      phase: target.phase,
      camera: JSON.stringify(run.frame.camera),
      technical: "passed",
      reviews: ballot?.reviews ?? [],
    });
  }
  requireMatch(votes.size === 0, "UNMATCHED_RATINGS", [...votes.keys()].join(","));
  const score = evaluate(records);
  const status =
    gameplay.status === "failed"
      ? "failed"
      : gameplay.status !== "passed" && score.status === "passed"
        ? "unknown"
        : score.status;
  return {
    status,
    scope:
      "Verified archive and run, matched camera metadata, phase declarations and file bytes. Validate source provenance, phase semantics and independent reviewers separately.",
    gameplay: {
      status: gameplay.status,
      passed: gameplay.passed,
      failed: gameplay.failed,
      unknown: gameplay.unknown,
    },
    score,
    skipped,
    ready,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [controls, refs, file] = process.argv.slice(2);
  if (!controls || !refs)
    throw Error("Expected Controls, references directory and optional ratings JSON");
  const dir = resolve(controls);
  const archive = await verifySet(dir);
  const targetList = await targets(dir);
  const gameplay = await verifyPlayed(dir);
  const result = await combine(
    targetList,
    gameplay,
    resolve(refs),
    file ? JSON.parse(await readFile(file, "utf8")) : [],
  );
  process.stdout.write(JSON.stringify({ ...result, archive }, null, 2) + "\n");
  if (result.status !== "passed") process.exitCode = 1;
}
