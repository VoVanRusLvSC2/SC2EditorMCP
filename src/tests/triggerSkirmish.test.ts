import assert from "node:assert/strict";
import { test } from "node:test";
import os from "node:os";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import fs from "node:fs/promises";
import path from "node:path";
test(
  "skirmish normalizes optional GUI function bodies before planning and staging",
  { timeout: 180000 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "skirmish-"));
    t.after(() => fs.rm(root, { force: true, recursive: true, maxRetries: 3 }));
    await fs.writeFile(
      path.join(root, "Objects"),
      '<PlacedObjects><ObjectUnit Id="1" UnitType="Marine" Position="12,12,0" Player="1"/><ObjectUnit Id="2" UnitType="Marine" Position="32,32,0" Player="2"/><ObjectUnit Id="3" UnitType="CommandCenter" Position="20,20,0" Player="1"/></PlacedObjects>',
    );
    await fs.mkdir(path.join(root, "Base.SC2Data/GameData"), { recursive: true });
    await fs.writeFile(
      path.join(root, "Base.SC2Data/GameData/UnitData.xml"),
      '<Catalog><CUnit id="Marine"/><CUnit id="CommandCenter"/></Catalog>',
    );
    await fs.writeFile(
      path.join(root, "Base.SC2Data/GameData/AbilData.xml"),
      '<Catalog><CAbilAttack id="attack"/><CAbilEffectTarget id="VasyaDropPod"/></Catalog>',
    );
    await fs.writeFile(path.join(root, "ComponentList.SC2Components"), "<Components></Components>");
    await fs.writeFile(path.join(root, "Triggers"), "<TriggerData><Root/></TriggerData>");
    const client = new Client({ name: "skirmish-check", version: "1" });
    t.after(() => client.close());
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["dist/index.js"],
        env: {
          SC2_UI_ROOT: root,
          SC2_MCP_PROFILE: "all",
          SC2_MCP_MODULES: "",
          SC2_GAME_ALLOW_LAUNCH: "0",
        },
        stderr: "pipe",
      }),
    );
    async function call(name: string, input: Record<string, unknown>) {
      const r = await client.callTool({ name, arguments: input }, { timeout: 90000 });
      assert.ok(Array.isArray(r.content));
      assert.ok(r.content[0]?.type === "text");
      assert.ok(!r.isError, r.content[0].text);
      return JSON.parse(r.content[0].text);
    }
    const tool = "trigger.recipe_skirmish",
      args = {
        heroObjectId: 1,
        bossObjectId: 2,
        baseObjectId: 3,
        spawn: { x: 42, y: 40 },
        target: { x: 20, y: 20 },
        heroSpawn: { x: 12, y: 12 },
      };
    const plan = await call(tool, args);
    assert.equal(plan.steps, 9);
    assert.equal(plan.functions.length, 7);
    assert.equal(plan.sourceFilesStaged, false);
    assert.equal(plan.nativeProfile.issueCount, 0);
    const batch = await call("modkit.batch", {
      steps: [{ id: "plan", tool, args, select: ["steps", "planId"] }],
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.steps[0].result.steps, 9);
    assert.match(batch.steps[0].result.planId, /^[0-9a-f]{32}$/);
    await call("trigger.apply", { planId: plan.planId, dryRun: false, stage: true });
    const start = await call("trigger.get", { identifier: "DemoMissionStart" });
    assert.ok(plan.triggerIds.includes(start.id));
    assert.ok(start.total > 0);
    assert.ok(await call("trigger.discard", {}));
    assert.equal(
      await fs.readFile(path.join(root, "Triggers"), "utf8"),
      "<TriggerData><Root/></TriggerData>",
    );
  },
);
