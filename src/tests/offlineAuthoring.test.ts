import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test("Workflow discovers, preflights, batches and invokes all offline authoring tools", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "map-author-"));
  const client = new Client({ name: "offline-authoring-test", version: "1" });
  t.after(async () => {
    await client.close();
    await fs.rm(root, { force: true, recursive: true, maxRetries: 4 });
  });
  const file = "Test.SC2Cutscene";
  const scene =
    '<CutsceneState cutsceneVersion="1.3"><CCutsceneNodeActor guid="8"><CCutsceneElementObject guid="2" duration="15"/></CCutsceneNodeActor></CutsceneState>';
  const ai =
    '<AIData><Definition Id="D"><Step Type="Wave" Id="1"><Unit Type="Test"><Count DiffLevel="1" Value="3"/></Unit>' +
    '<Time Type="Arrival"><Duration DiffLevel="1" Value="10"/></Time></Step></Definition></AIData>';
  await fs.writeFile(
    path.join(root, "MapInfo"),
    gunzipSync(await fs.readFile("src/tests/fixtures/map-native/city/MapInfo.gz")),
  );
  await fs.writeFile(path.join(root, file), scene);
  await fs.writeFile(path.join(root, "CustomAI"), ai);
  await fs.writeFile(path.join(root, "ComponentList.SC2Components"), "<Components></Components>");
  await fs.writeFile(path.join(root, "broken.m3"), "bad");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  Object.assign(env, {
    SC2_UI_ROOT: root,
    SC2_GAME_ALLOW_LAUNCH: "0",
    SC2_MCP_PROFILE: "workflow",
    SC2_MCP_MODULES: "",
    SC2_MCP_EAGER: "0",
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["dist/index.js"],
      env,
      stderr: "pipe",
    }),
  );
  async function call(name: string, args: Record<string, unknown>, fail = false) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(!!r.isError, fail, name + " " + JSON.stringify(r.content).slice(0, 320));
    if (r.content[0].type !== "text") throw Error("Text expected");
    return JSON.parse(r.content[0].text);
  }
  const model = { file: process.env.SC2_MCP_TEST_MODEL ?? "broken.m3" };
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["ai.inspect", {}, "waves"],
    ["ai.references", {}, "links"],
    ["ai.schedule", {}, "items"],
    ["ai.strategy", { definition: "D", diffLevel: 1, waves: [{ wave: "1", total: 8 }] }, "apply"],
    ["mission.campaign", { start: "A", missions: [{ id: "A", ending: true }] }, "missionProject"],
    ["lighting.design", { id: "Outpost", look: "sunset" }, "operations"],
    [
      "ai.plan",
      {
        operations: [
          {
            op: "step.update",
            definition: "D",
            wave: "1",
            field: "Duration",
            type: "Arrival",
            diffLevel: 1,
            value: 20,
          },
        ],
      },
      "apply",
    ],
    ["cutscene.timeline.inspect", { file }, "items"],
    ["cutscene.timeline.conflicts", { file }, "issues"],
    ["cutscene.curves.inspect", { file }, "items"],
    ["cutscene.timeline.plan", { file, guids: ["2"], shiftTicks: 2 }, "apply"],
    ["settings.validate", {}, "diagnostics"],
    ["settings.references", {}, "references"],
    ["settings.impact", { playerId: 1, patch: { control: "Computer" } }, "after"],
    ...["materials", "animations", "dependencies", "attachments"].map(
      (kind): [string, Record<string, unknown>, string] => ["assets." + kind, model, "items"],
    ),
  ];
  for (const [tool, args, key] of cases) {
    await t.test(tool, async () => {
      const fail = tool.startsWith("assets.") && model.file === "broken.m3";
      const found = await call("modkit.tools", { query: tool });
      assert.ok(found.items.some((x: { name: string }) => x.name === tool));
      const steps = [{ id: "check", tool, args }];
      const preview = await call("modkit.batch", { steps, preflight: true });
      assert.equal(preview.steps[0].validation, "schema", JSON.stringify(preview).slice(0, 340));
      const batch = await call("modkit.batch", { steps }, fail);
      assert.equal(batch.ok, !fail, JSON.stringify(batch).slice(0, 400));
      await call("modkit.enable_tools", { names: [tool] });
      const direct = await call(tool, args, fail);
      if (!fail) {
        assert.ok(Object.hasOwn(direct, key), key);
        assert.deepEqual(batch.steps[0].result[key], direct[key]);
      } else assert.ok(direct.error);
    });
  }
  assert.equal(await fs.readFile(path.join(root, file), "utf8"), scene);
  assert.equal(await fs.readFile(path.join(root, "CustomAI"), "utf8"), ai);
});
