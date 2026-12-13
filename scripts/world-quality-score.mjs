#!/usr/bin/env node
// Absolute ratings complement, and never replace, the paired blind preference ballot.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { z } from "zod";

export const weights = {
  geography: 15,
  architecture: 15,
  transitions: 15,
  composition: 15,
  detail: 10,
  light: 10,
  style: 10,
  originality: 5,
  readability: 5,
};
const campaigns = ["wol", "hots", "lotv", "nova"];
const environments = ["base", "forest", "laboratory", "city"];
const tasks = ["approach", "transition", "reveal", "interaction", "finale"];
export function schedule() {
  return environments.flatMap((theme, i) =>
    tasks.flatMap((task, j) =>
      [49073, 49074, 49075].map((seed, k) => ({
        id: [theme, task, seed].join("-"),
        theme,
        task,
        seed,
        campaign: campaigns[(i + j + k) % 4],
      })),
    ),
  );
}
const score = z
  .object(Object.fromEntries(Object.keys(weights).map((k) => [k, z.number().min(0).max(10)])))
  .strict();
const tag = z.string().trim().min(1);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const evidence = z
  .array(
    z
      .object({
        id: tag,
        campaign: z.enum(campaigns),
        candidate: hash,
        reference: hash,
        revision: hash,
        camera: tag,
        phase: tag,
        technical: z.enum(["passed", "failed", "unknown"]),
        reviews: z.array(z.object({ reviewer: tag, score }).strict()),
      })
      .strict(),
  )
  .max(60);
export function evaluate(input) {
  const cases = schedule(),
    records = evidence.parse(input),
    missing = [],
    unknown = [],
    failed = [],
    scores = [];
  const ids = new Set(),
    captures = new Set();
  for (const row of records) {
    const sample = cases.find((c) => c.id === row.id);
    if (!sample || sample.campaign !== row.campaign || ids.has(row.id))
      throw Error("WORLD_REVIEW_SAMPLE " + row.id);
    ids.add(row.id);
    if (row.candidate === row.reference || captures.has(row.candidate))
      throw Error("WORLD_REVIEW_REUSED_CAPTURE " + row.id);
    captures.add(row.candidate);
    if (row.technical === "failed") failed.push(row.id);
    const reviewers = new Set(row.reviews.map((r) => r.reviewer));
    if (reviewers.size !== row.reviews.length)
      throw Error("WORLD_REVIEW_DUPLICATE_REVIEWER " + row.id);
    if (reviewers.size < 2 || row.technical === "unknown") {
      unknown.push(row.id);
      continue;
    }
    const points = row.reviews.map((r) =>
      Object.entries(weights).reduce((s, [key, w]) => s + (r.score[key] * w) / 10, 0),
    );
    scores.push({
      campaign: row.campaign,
      id: row.id,
      score: points.reduce((s, n) => s + n, 0) / points.length,
    });
  }
  for (const c of cases) if (!ids.has(c.id)) missing.push(c.id);
  const mean = (rows) => (rows.length ? rows.reduce((s, r) => s + r.score, 0) / rows.length : null);
  const byCampaign = Object.fromEntries(
    campaigns.map((c) => [c, mean(scores.filter((s) => s.campaign === c))]),
  );
  const average = mean(scores);
  const status = failed.length
    ? "failed"
    : unknown.length || missing.length
      ? "unknown"
      : average >= 95 && Object.values(byCampaign).every((v) => v >= 90)
        ? "passed"
        : "failed";
  return {
    status,
    scope:
      "Supplied ratings and technical outcomes. Capture identity and reviewer independence require external review.",
    evaluated: scores.length,
    average,
    byCampaign,
    missing,
    unknown,
    failed,
  };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const file = process.argv[2];
  const result = file ? evaluate(JSON.parse(await readFile(file, "utf8"))) : schedule();
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (file && result.status !== "passed") process.exitCode = 1;
}
