import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import process from "node:process";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test(
  "Public mixed series and campaign dialogue contract over stdio",
  { timeout: 120000 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dialogue-contract-"));
    const client = new Client({ name: "offline-authoring-test", version: "1" });
    t.after(async () => {
      try {
        await client.close();
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    });
    const env = {
      ...process.env,
      SC2_UI_ROOT: root,
      SC2_MCP_PROFILE: "all",
      SC2_MCP_MODULES: "",
      SC2_GAME_ALLOW_LAUNCH: "0",
      SC2_LIVE_BRIDGE: path.join(root, "absent.exe"),
    };
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.resolve("dist/index.js")],
        env,
        stderr: "pipe",
      }),
    );
    const names = new Set((await client.listTools()).tools.map((x) => x.name));
    const file = "Base.SC2Data/Cutscenes/Missing.SC2Cutscene";
    const target = { archive: "Missing.SC2Map", windowId: "10" };
    const planId = "6f87ff62-9ffe-40d0-b69f-177609157f57";
    const entry = { conversation: "Missing", line: "A" };
    const requests = {
      "dialogue.catalog": {},
      "dialogue.lines": {},
      "dialogue.inspect": { entry },
      "dialogue.plan": { lines: [entry] },
      "dialogue.validate": { lines: [entry] },
      "dialogue.compose": { lines: [entry], file },
      "dialogue.bind": { file, triggerId: "10000001", identifier: "Start" },
      "dialogue.preview": { file },
      "live.performance": {},
      "live.session.status": {},
      "live.sequence.plan": {
        ...target,
        operations: [{ kind: "move", objectKey: "22", x: 1, y: 2 }],
      },
      "live.sequence.apply": { planId },
      "live.sequence.status": { planId },
      "live.sequence.recover": { planId, ...target },
    };
    const call = async (name, args) => {
      const res = await client.callTool({ name, arguments: args });
      const raw = res.content[0]?.text ?? "";
      assert.doesNotMatch(
        raw,
        /MCP_INDEX_MISMATCH|MCP_HANDLER_NOT_READY|Method not found|Unknown tool|Invalid arguments for tool/,
        name,
      );
      return { error: !!res.isError, raw };
    };
    for (const [name, args] of Object.entries(requests)) {
      assert.ok(names.has(name), name);
      const direct = await call(name, args);
      const batch = await call("modkit.batch", { steps: [{ id: "check", tool: name, args }] });
      const result = JSON.parse(batch.raw);
      if (
        ["dialogue.catalog", "dialogue.lines", "live.performance", "live.session.status"].includes(
          name,
        )
      ) {
        assert.equal(direct.error, false, direct.raw.slice(0, 320));
        assert.equal(result.ok, true, batch.raw.slice(0, 320));
        if (name === "live.performance") assert.ok(Array.isArray(result.steps[0].result.phases));
        if (name === "live.session.status") assert.equal(JSON.parse(direct.raw).available, false);
        if (name.startsWith("dialogue.")) assert.deepEqual(result.steps[0].result.items, []);
      } else {
        assert.ok(
          direct.error ||
            JSON.parse(direct.raw).passed === false ||
            JSON.parse(direct.raw).accepted === false,
          name,
        );
        assert.equal(result.ok, false, name + " " + batch.raw.slice(0, 250));
      }
    }
    assert.equal(
      await fs.stat(path.join(root, file)).then(
        () => true,
        () => false,
      ),
      false,
    );
  },
);
