import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Workspace } from "../core/workspace.js";
import {
  unusedSchema,
  collectionAddSchema,
  helperAction,
} from "../modules/optimizer/helperActions.js";

test("Data Helper editing defaults to preview and explicit catalog identities", async () => {
  assert.deepEqual(unusedSchema.parse({}), { dryRun: true, stage: true, objects: [] });
  assert.equal(unusedSchema.safeParse({ objects: ["Actor,Hero,extra"] }).success, false);
  assert.equal(unusedSchema.safeParse({ probe: "tool.exe" }).success, false);
  assert.equal(collectionAddSchema.safeParse({ collection: "Hero", objects: [] }).success, false);
  assert.equal(
    collectionAddSchema.parse({ collection: "Hero", objects: ["Actor,Hero"] }).dryRun,
    true,
  );
  await assert.rejects(
    helperAction(new Workspace(os.tmpdir()), {
      action: "unused",
      objects: [],
      stage: false,
      dryRun: false,
    }),
    /at least one exact/,
  );
});

test(
  "collection addition and selective removal use staged and saved Data Helper transactions",
  { skip: !process.env.SC2_DATA_HELPER_PROBE },
  async (t) => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "helper-actions-"));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const root = path.join(temp, "Example.SC2Map"),
      ws = new Workspace(root);
    const file = "Base.SC2Data/GameData/Mixed.xml";
    await fs.mkdir(path.dirname(ws.resolveUserPath(file)), { recursive: true });
    const original =
      '<Catalog><CDataCollectionUnit id="Hero"/><CActorModel id="Member"/><CEffectDamage id="Old"/></Catalog>';
    await fs.writeFile(ws.resolveUserPath(file), original);
    const add = {
      action: "collectionAdd",
      collection: "Hero",
      objects: ["Actor,Member"],
      dryRun: false,
      stage: true,
    } as const;
    const staged = await helperAction(ws, { ...add, objects: [...add.objects] });
    assert.equal(staged.staged, true);
    assert.equal(await fs.readFile(ws.resolveUserPath(file), "utf8"), original);
    await assert.rejects(
      helperAction(ws, { action: "unused", ...unusedSchema.parse({}) }),
      /pending drafts/,
    );
    await ws.save(file);
    const before = await fs.readFile(ws.resolveUserPath(file), "utf8");
    assert.match(before, /DataRecord Entry="Actor,Member"/);
    const remove = { action: "unused" as const, stage: false, objects: ["Effect,Old"] };
    const plan = await helperAction(ws, { ...remove, dryRun: true });
    assert.ok(plan.candidates.includes("Effect,Old"));
    assert.ok(!plan.candidates.includes("Actor,Member"));
    assert.equal(await fs.readFile(ws.resolveUserPath(file), "utf8"), before);
    await assert.rejects(
      helperAction(ws, { ...remove, dryRun: false, objects: ["Actor,Member"] }),
      /protected/,
    );
    assert.equal(await fs.readFile(ws.resolveUserPath(file), "utf8"), before);
    const saved = await helperAction(ws, { ...remove, dryRun: false });
    assert.equal(saved.saved, true);
    const after = await fs.readFile(ws.resolveUserPath(file), "utf8");
    assert.doesNotMatch(after, /CEffectDamage/);
    assert.match(after, /CActorModel/);
  },
);
