#!/usr/bin/env node
// Recheck a portable set of technical controls without opening the game.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { extractArchive } from "../dist/archive/archiveAdapter.js";
import { verifyComponents } from "../dist/modules/world/planningStages.js";
import { schedule } from "./world-quality-score.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));

export function checkSchedule(rows) {
  const cases = schedule();
  assert.equal(rows.length, cases.length, "WORLD_CONTROL_COUNT");
  const byId = new Map(rows.map((item) => [item.id, item]));
  for (const sample of cases) {
    const row = byId.get(sample.id);
    for (const [key, value] of Object.entries(sample))
      assert.equal(row?.[key], value, sample.id + "/" + key);
  }
  for (const key of ["signature", "planId", "sha256"]) {
    assert.equal(
      new Set(rows.map((row) => row[key])).size,
      cases.length,
      "WORLD_CONTROL_DUPLICATE " + key,
    );
  }
}

export function compareNative(components, actual) {
  // The minimap is rendered at build time and is covered by the whole archive hash.
  assert.match(actual["Minimap.tga"], /^[a-f0-9]{64}$/);
  verifyComponents({ ...components, "Minimap.tga": actual["Minimap.tga"] }, actual);
}

export async function verifyCase(folder, row, scratch) {
  const { id, planId, stage, signature } = row;
  assert.ok(schedule().some((s) => s.id === id));
  assert.equal(row.file, id + ".SC2Map");
  const archive = join(folder, row.file);
  assert.equal(hash(await readFile(archive)), row.sha256, id + "/archive");
  const result = await json(join(folder, id + ".json"));
  assert.equal(result.signature, signature);
  assert.deepEqual(result.design, await json(join(folder, id + ".campaign.json")));
  assert.equal(stage.planId, planId);
  assert.equal(stage.profile.catalog, row.campaign + "_main");
  assert.ok(stage.profile.complete && row.verify.verifiedArchiveHash);
  const scene = stage.profile.sites.find((s) => s.site.toLowerCase() === row.task);
  assert.equal(scene?.role, row.theme);
  assert.equal(scene.source, row.source);
  let current = planId;
  let cells = 0;
  let components;
  for (const level of [3, 2, 1]) {
    assert.match(current, /^[a-f0-9]{64}$/);
    const dir = join(folder, ".sc2mcp-output", "world", current);
    const bytes = await readFile(join(dir, "plan.json"));
    assert.equal(hash(bytes), current, id + "/plan");
    const plan = JSON.parse(bytes.toString("utf8"));
    assert.equal(plan.stage.level, level);
    assert.equal(plan.spec.seed, row.seed);
    assert.equal(hash(JSON.stringify(plan.spec)), signature, id + "/spec");
    if (level === 3) {
      const frozen = plan.stage.frozen;
      assert.equal(stage.parent, plan.stage.parent);
      assert.equal(stage.snapshotSha256, frozen.sha256);
      assert.equal(hash(await readFile(join(dir, "atlas.gz"))), frozen.sha256, id + "/atlas");
      cells = plan.spec.width * plan.spec.height;
      assert.equal(frozen.indexedCells, cells);
      assert.equal(frozen.coverage.cells, cells);
      assert.equal(row.cells, cells);
      components = frozen.components;
    } else {
      assert.deepEqual(
        plan.stage.decisions,
        level === 1 ? result.concept : result.districts,
        id + "/decisions",
      );
    }
    current = plan.stage.parent;
  }
  const contents = await extractArchive(archive, join(scratch, id));
  compareNative(components, contents.verification.contentSha256);
  return cells;
}

export async function verifySet(folder) {
  const rows = await json(join(folder, "Builds.json"));
  checkSchedule(rows);
  const scratch = await mkdtemp(join(tmpdir(), "sc2-controls-"));
  let cells = 0;
  try {
    for (const row of rows) {
      cells += await verifyCase(folder, row, scratch);
    }
    return {
      archives: rows.length,
      cells,
      scope:
        "Plan chain, cell coverage and native components only. Gameplay and artistic review are separate.",
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error("Specify a Controls directory");
  process.stdout.write(JSON.stringify(await verifySet(resolve(process.argv[2]))) + "\n");
}
