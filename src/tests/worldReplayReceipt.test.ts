import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { digest } from "../modules/world/buildSupport.js";
import {
  rebuild,
  replayArchive,
  type ArchiveVerificationContext,
} from "../modules/world/archiveVerification.js";

test("replay finds the generator behind an equal-byte rebuild and still verifies its archive", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "replay-receipt-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const planId = digest("{}"),
    revision = digest("original");
  const plan = path.join(root, planId);
  await fs.mkdir(plan);
  await fs.writeFile(path.join(plan, "plan.json"), "{}");
  await fs.writeFile(path.join(root, "copy.SC2Map"), "original");
  async function add(name: string, rebuild: boolean) {
    const dir = path.join(plan, name);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "world.SC2Map"), "original");
    await fs.writeFile(
      path.join(dir, "receipt.json"),
      JSON.stringify({ planId, revision, rebuild, scope: "landscape" }),
    );
  }
  const reached = new Error("reached verified build");
  const ctx = {
    workspace: new Workspace(root),
    key: (file: string) => path.relative(root, file),
    root: () => root,
    build: async (id: string, _minimap: string, _signal: unknown, scope: string) => {
      assert.equal(id, planId);
      assert.equal(scope, "landscape");
      throw reached;
    },
  } as unknown as ArchiveVerificationContext;
  const replay = () => replayArchive(ctx, "copy.SC2Map");
  const reconcile = () => rebuild(ctx, { basePlanId: planId, baseRevision: revision, planId,
    generatedRevision: revision, editedArchive: "copy.SC2Map", editedSha256: revision });
  await add("build-a", true);
  await assert.rejects(reconcile, /WORLD_REBUILD_REQUIRES_GENERATOR_BASELINES/);
  await assert.rejects(replay, /WORLD_REPLAY_GENERATOR_RECEIPT_NOT_FOUND/);
  await add("build-b", false);
  await assert.rejects(reconcile, /WORLD_REBUILD_REQUIRES_MISSION/);
  await assert.rejects(replay, (error) => error === reached);
  await fs.writeFile(path.join(plan, "build-b", "world.SC2Map"), "changed");
  await assert.rejects(replay, /WORLD_REVISION_CHANGED/);
});
