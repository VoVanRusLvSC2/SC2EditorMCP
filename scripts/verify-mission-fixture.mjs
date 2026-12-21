import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Requires installed Liberty data. Neither Editor nor Game is launched.
export async function verifyMissionRoundTrip(root, session) {
  const projectId = "lantern-sdk";
  const spec = {
    version: 2,
    mode: "create",
    intent: "Recover the relay using two approaches.",
    name: "Relay Ridge",
    seed: 124,
    map: { width: 96, height: 96 },
    dependencies: { mode: "standard", expansion: "liberty", campaign: false },
    terrain: { tileSet: "Agria" },
    layout: {
      start: { id: "Camp", radius: 10 },
      objective: { id: "Relay", radius: 10 },
      bonus: { id: "Cache", radius: 6 },
      routeWidth: 6,
      variantCount: 8,
    },
  };

  const modId = "relay-mod";
  let original, mod, updated, pointId;
  const checkArchive = async (revision) => {
    const bytes = await readFile(join(root, revision.archive));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), revision.sha256);
  };
  const open = (fn) =>
    session(root, (call) =>
      fn(async (name, args) => (await call("mission." + name, args)).missionProject),
    );
  await open(async (run) => {
    const materials = await run("materials", { tileSet: "Agria" });
    assert(materials.items.some((item) => item.id === "AgriaDirt"));
    const layout = await run("layout", { spec });
    assert(layout.variants.length > 1);
    const built = await run("build", { projectId, spec, layoutId: layout.preferredId });
    original = built.current;
    assert.equal(built.creation.layoutId, layout.preferredId);
    assert.equal(built.creation.routeChecks.length, 2);
    assert(
      built.creation.routeChecks.every((route) => route.samples > 100 && route.maxSlope <= 0.25),
    );
    const verification = await run("verify", {
      projectId,
      sha256: original.sha256,
      editor: {},
      game: { unitType: "Marine" },
      run: false,
    });
    assert.equal(verification.plan.sourceSha256, original.sha256);
    assert.deepEqual(verification.plan.suites.editor, ["load", "save_reopen"]);
    const addon = await run("buildMod", {
      projectId: modId,
      spec: {
        version: 1,
        intent: "Adjust ability energy cost.",
        name: "Relay Control",
        ability: { id: "PsiStorm", energy: 60 },
      },
    });
    assert.equal(addon.mod.authored[0].id, "PsiStorm");
    assert.equal(addon.mod.authored[0].value, 60);
    mod = addon.current;
  });
  await open(async (run) => {
    for (const [id, revision] of [
      [projectId, original],
      [modId, mod],
    ]) {
      assert.deepEqual((await run("resume", { projectId: id })).current, revision);
      await checkArchive(revision);
    }
    await run("checkpoint", {
      action: "save",
      projectId,
      name: "initial",
      expectedSha256: original.sha256,
    });
    const list = await run("checkpoint", { action: "list", projectId });
    assert.deepEqual(list.checkpoints.find((c) => c.name === "initial").revision, original);
    const { plan } = await run("plan", {
      projectId,
      baseSha256: original.sha256,
      spec: {
        version: 1,
        intent: "Place navigation reference at the relay approach.",
        edits: [{ op: "ensurePoint", name: "Relay_Navigation", position: { x: 38, y: 40, z: 0 } }],
      },
    });
    pointId = plan.diff.changes[0].objectId;
    updated = (await run("apply", { projectId, planId: plan.id })).current;
    assert.notEqual(updated.sha256, original.sha256);
  });
  await open(async (run) => {
    assert.deepEqual((await run("resume", { projectId })).current, updated);
    await checkArchive(original);
    await checkArchive(updated);
    const { placements } = await run("inspect", {
      projectId,
      sha256: updated.sha256,
      query: "Relay_Navigation",
      limit: 1,
    });
    assert.equal(placements.matched, 1);
    assert.equal(placements.items[0].id, pointId);
    assert.deepEqual(placements.items[0].position, { x: 38, y: 40, z: 0 });
  });
}
