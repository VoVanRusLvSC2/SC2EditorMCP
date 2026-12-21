import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
export async function verifyLogic(root, session) {
  const file = "Relay.galaxy",
    name = "RelayInit";
  await session(root, async (call) => {
    const recipe = await call("script.recipe", { file, name, kind: "init" });
    const persist = async (planId, file) => {
      assert((await call("script.apply", { planId, dryRun: false })).accepted);
      assert((await call("script.save", { file })).changed);
    };
    await persist(recipe.planId, file);
    const connection = await call("script.connect", { file, init: name });
    await persist(connection.planId, "MapScript.galaxy");
    const operations = [{ op: "function.rename", file, name, newName: "RelayTest" }];
    await writeFile(join(root, "rename.json"), JSON.stringify({ operations }));
    const plan = await call("script.plan_file", { file: "rename.json" });
    assert((await call("script.apply", { planId: plan.planId, dryRun: false })).accepted);
    assert.equal(await call("script.discard", { file }), true);
  });
  await session(root, async (call) => {
    const entry = await readFile(join(root, "MapScript.galaxy"), "utf8");
    assert(
      entry.includes('include "Relay"') &&
        entry.includes("RelayInit();") &&
        !entry.includes("RelayTest"),
    );
    assert.equal((await call("script.context", { file, name })).name, name);
    const request = {
      create: { identifier: "RelayStart", folder: "RELAY" },
      variables: [
        { name: "SignalCount", type: "int", initial: { kind: "literal", type: "int", value: 0 } },
      ],
    };
    await writeFile(join(root, "relay.json"), JSON.stringify(request));
    assert((await call("trigger.plan_file", { file: "relay.json" })).planId);
    await call("trigger.author", { request, mode: "save" });
    const trigger = await call("trigger.get", { identifier: "RelayStart" });
    const folder = await call("trigger.organize", {
      folders: ["RELAY/INCOMING"],
      dryRun: false,
      stage: true,
    });
    const items = [
      {
        kind: "action",
        identifier: "RelayCount",
        triggerId: trigger.id,
        folder: "RELAY",
        code: "int relayMarker = 1;",
      },
    ];
    await call("trigger.custom_script", { items, dryRun: false, stage: true });
    const label = await call("trigger.label_of", {
      library: "",
      type: "Category",
      id: folder.created[0].id,
    });
    assert.equal(label.source, "explicit");
    await call("trigger.save");
    await writeFile(join(root, "source.xml"), await readFile(join(root, "Triggers")));
    await call("trigger.author", {
      request: { create: { identifier: "RelayEnd", folder: "RELAY/INCOMING" } },
      mode: "save",
    });
    const graft = await call("trigger.graft", {
      sourceFile: "source.xml",
      sourceTrigger: "RelayStart",
      targetTrigger: "RelayEnd",
      kind: "Action",
      index: 0,
      dryRun: false,
      stage: true,
    });
    assert(graft.accepted);
    assert((await call("trigger.normalizeScriptLayout", { dryRun: true })).accepted);
    assert((await call("trigger.save")).changed);
  });
  await session(root, async (call) => {
    const actions = new Set();
    for (const identifier of ["RelayStart", "RelayEnd"]) {
      const { xml } = await call("trigger.get", { identifier });
      const match = xml.match(/<Action[^>]* Id="([A-F0-9]+)"/);
      assert(match);
      actions.add(match[1]);
    }
    assert.equal(actions.size, 2);
    assert((await call("trigger.validate")).valid);
    const runtime = await call("trigger.generate_runtime", { dryRun: false, stage: false });
    assert(runtime.validation.valid && runtime.triggers === 2);
    const source = await readFile(join(root, "MapScript.galaxy"), "utf8");
    assert.equal(source.split("relayMarker").length - 1, 2);
    assert(source.includes("RelayStart") && source.includes("RelayEnd"));
  });
}
