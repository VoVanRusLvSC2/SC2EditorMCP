import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { resolve, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import console from "node:console";
import process from "node:process";
import assert from "node:assert/strict";

const [file, windowId, pid, reps = "10", entry = "dist/index.js"] = process.argv.slice(2);
assert(file && windowId && pid, "Pass a disposable map path, window ID and process ID");
const archive = resolve(file),
  target = { archive: basename(archive), windowId };
const digest = async () =>
  createHash("sha256")
    .update(await readFile(archive))
    .digest("hex");
const sha256 = await digest();
const client = new Client({ name: "live-read-benchmark", version: "1" });
const first = performance.now();
const results = { sha256, samples: {} };
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve(entry)],
      env: {
        SC2_UI_ROOT: dirname(archive),
        SC2_MCP_PROFILE: "editor-live",
        SC2_GAME_ALLOW_LAUNCH: "0",
        SC2_MCP_MODULES: "",
      },
      stderr: "pipe",
    }),
  );
  async function call(name, args = {}) {
    const t = performance.now();
    const response = await client.callTool({ name, arguments: args });
    const ms = performance.now() - t;
    const text = response.content[0].text;
    if (response.isError) throw Error(name + " " + text.slice(0, 320));
    return { ms, v: JSON.parse(text) };
  }
  await call("live.capabilities");
  results.first = performance.now() - first;
  const check = (v) => {
    assert.equal(v.windowId, windowId);
    assert.equal(v.processId, Number(pid));
    assert.equal(v.sha256, sha256);
    assert.equal(v.dialogPresent, false);
    assert.equal(v.pendingInput, false);
    assert.equal(v.stateComplete, true);
  };
  const w = (await call("live.session.status")).v.windows.find((x) => x.windowId === windowId);
  assert(w && w.processId === Number(pid) && w.enabled && w.title.includes(basename(archive)));
  let ref, scene;
  const operations = [];
  assert(Number.isInteger(Number(reps)) && Number(reps) > 0 && Number(reps) <= 100);
  for (const [name, args] of [
    ["live.windows", {}],
    ["live.document.status", target],
    ["live.session.status", { target }],
    ["live.placement.inspect", { ...target, limit: 10 }],
    ["live.sequence.plan", { ...target, operations }],
  ]) {
    const times = [];
    for (let i = 0; i <= Number(reps); i++) {
      const { ms, v } = await call(name, args);
      if (name === "live.document.status" || name === "live.session.status") {
        const doc = v.document ?? v;
        check(doc);
        ref ??= doc;
        assert.deepEqual(doc, ref);
      } else if (name === "live.windows") {
        assert(
          v.windows?.some((x) => x.windowId === windowId) ||
            v.some?.((x) => x.windowId === windowId),
        );
      } else if (name === "live.placement.inspect") {
        assert.equal(v.windowId, windowId);
        assert.equal(v.mutation, false);
        const fingerprint = createHash("sha256")
          .update(JSON.stringify([v.sceneHash, v.count, v.layer, v.objects]))
          .digest("hex");
        scene ??= fingerprint;
        assert.equal(scene, fingerprint);
        results.scene = { fingerprint, count: v.count, layer: v.layer };
        if (!i) {
          assert.equal(v.objects.length, 10);
          for (const o of v.objects)
            operations.push({ kind: "move", objectKey: o.key, x: 50, y: 50 });
        }
      } else {
        assert.equal(v.status, "prepared");
        assert.equal(v.sha256, sha256);
        assert.equal(v.mutation, false);
        assert.equal(v.save, false);
        assert.deepEqual(v.operations, Array(10).fill("move"));
      }
      times.push(ms);
    }
    const cold = times.shift(),
      sorted = [...times].sort((a, b) => a - b);
    const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
    results.samples[name] = { cold, p50: percentile(0.5), p95: percentile(0.95), times };
    console.error(name, percentile(0.5));
  }
  results.performance = (await call("live.performance")).v;
  assert.equal(await digest(), sha256);
  console.log(JSON.stringify(results, null, 2));
} finally {
  await client.close();
}
