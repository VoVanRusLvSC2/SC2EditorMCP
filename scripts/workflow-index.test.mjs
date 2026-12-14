import { buildToolIndex, checkPortableTools } from "./tool-contract.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdtemp, rm, cp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import process from "node:process";
import { setTimeout, clearTimeout } from "node:timers";

test("workflow SDK preserves every route and the hidden handler contract across discovery, batch and activation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sc2-workflow-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  await cp("src/tests/fixtures/browse-placement-map", root, { recursive: true });
  const child = spawn(process.execPath, ["dist/index.js"], {
    env: {
      ...process.env,
      SC2_UI_ROOT: root,
      SC2_MCP_PROFILE: "workflow",
      SC2_MCP_MODULES: "",
      SC2_MCP_EAGER: "0",
      SC2_GAME_ALLOW_LAUNCH: "0",
    },
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  const timer = setTimeout(() => child.kill(), 120000);
  const stream = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  const send = (method, params, id) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  async function rpc(method, params = {}) {
    const id = ++seq;
    send(method, params, id);
    for (;;) {
      const row = await stream.next();
      assert.ok(!row.done, "workflow ended early");
      const response = JSON.parse(row.value);
      if (response.id !== id) continue;
      assert.equal(response.error, undefined, JSON.stringify(response.error));
      return response.result;
    }
  }
  async function call(name, args) {
    const result = await rpc("tools/call", { name, arguments: args });
    const text = result.content[0].text;
    assert.ok(!result.isError, text);
    return JSON.parse(text);
  }
  try {
    await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "workflow-test", version: "1" },
    });
    send("notifications/initialized", {});
    const all = async () => (await rpc("tools/list")).tools;
    const hidden = "placement.scan";
    const visible = await all();
    assert.ok(!visible.some((x) => x.name === hidden));
    const tasks = (await call("project.status", {})).guide;
    assert.equal(new Set(tasks).size, 15);
    for (const task of tasks) {
      const args = { task, saved: true };
      const direct = await call("project.status", args);
      const steps = [{ id: "start", tool: "project.status", args }];
      const dry = await call("modkit.batch", { preflight: true, steps });
      assert.equal(dry.completed, 0);
      assert.equal(dry.mutation, false);
      const ran = await call("modkit.batch", { steps });
      assert.equal(ran.ok, true);
      for (const field of ["guide", "capabilities", "blockers", "nextActions", "recovery"])
        assert.deepEqual(ran.steps[0].result[field], direct[field], field + " " + task);
    }
    const discovery = await call("modkit.tools", { query: hidden });
    assert.equal(discovery.items[0].name, hidden);
    assert.equal(discovery.items[0].enabled, false);
    const steps = [{ id: "scan", tool: hidden, args: {}, select: ["counts", "sha256"] }];
    const checked = await call("modkit.batch", { preflight: true, steps });
    assert.equal(checked.steps[0].validation, "schema");
    const batch = await call("modkit.batch", { steps });
    assert.equal(batch.ok, true);
    assert.equal((await all()).length, visible.length);
    await call("modkit.enable_tools", { names: [hidden] });
    const extended = await all();
    assert.equal(extended.length, visible.length + 1);
    assert.ok(extended.find((x) => x.name === hidden).inputSchema.properties.objectFile);
    const direct = await call(hidden, {});
    assert.ok(direct.sha256);
    assert.deepEqual(batch.steps[0].result, { counts: direct.counts, sha256: direct.sha256 });
  } finally {
    child.stdin.end();
    await exit;
    clearTimeout(timer);
  }
});

test("portable discovery checks schemas and identities independently of counts and ordering", () => {
  const tool = (name) => ({ name, inputSchema: { type: "object" } });
  const a = tool("read"),
    b = tool("edit"),
    c = tool("review");
  const index = buildToolIndex([a, b], [a]);
  checkPortableTools(index, [b, a]);
  assert.throws(() => checkPortableTools(index, [a, c]), /Missing SDK tool: edit/);
  assert.throws(() => checkPortableTools(index, [a, b, c]), /Unindexed SDK tools/);
  assert.throws(() => checkPortableTools(index, [a, a]), /Duplicate tool/);
  assert.throws(
    () =>
      checkPortableTools(index, [a, { ...b, inputSchema: { type: "object", required: ["id"] } }]),
    /contract mismatch/,
  );
  assert.throws(() => checkPortableTools({ ...index, hidden: [] }, [a, b]), /Stale hidden/);
  assert.throws(() => buildToolIndex([a, b], [c]), /Workflow contract/);
  assert.throws(() => buildToolIndex([a, b], [a, a]), /Duplicate tool/);
});
