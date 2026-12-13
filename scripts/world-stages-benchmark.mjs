#!/usr/bin/env node
// Run from the repository root against an isolated workspace. No Editor or game session.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { realpath } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import process from "node:process";
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import console from "node:console";

const { values: args } = parseArgs({
  options: {
    root: { type: "string" },
    plan: { type: "string" },
    design: { type: "string" },
    seed: { type: "string", default: "49073" },
    samples: { type: "string", default: "20" },
    x: { type: "string", default: "0" },
    y: { type: "string", default: "0" },
    build: { type: "boolean" },
    lights: { type: "string" },
  },
});
const count = Number(args.samples);
if (
  !args.root ||
  !!args.plan === !!args.design ||
  !Number.isInteger(count) ||
  count < 1 ||
  count > 100
)
  throw Error("Supply --root, either --plan or --design, and 1 to 100 samples");
const root = await realpath(args.root);
const probe = `setInterval(()=>console.error("peakKiB="+process.resourceUsage().maxRSS),100).unref();
await import("./dist/index.js");`;
const server = spawn(process.execPath, ["--input-type=module", "-e", probe], {
  env: {
    ...process.env,
    SC2_UI_ROOT: root,
    SC2_MCP_PROFILE: "all",
    SC2_MCP_MODULES: "",
    SC2_GAME_ALLOW_LAUNCH: "0",
  },
  stdio: "pipe",
  windowsHide: true,
});
const done = once(server, "exit");
const stream = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
let sequence = 0,
  peakKiB = 0;
createInterface({ input: server.stderr }).on("line", (line) => {
  if (line.startsWith("peakKiB=")) peakKiB = Math.max(peakKiB, Number(line.slice(8)));
  else console.error(line);
});
async function rpc(method, params, notify = false) {
  const id = notify ? undefined : ++sequence;
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
  if (notify) return;
  for (;;) {
    const row = await stream.next();
    if (row.done) throw Error("WORLD_BENCH_SERVER_ENDED");
    const reply = JSON.parse(row.value);
    if (reply.id !== id) continue;
    if (reply.error) throw Error(reply.error.message);
    return reply.result;
  }
}
const times = {};
async function call(name, params, label, batch = false) {
  const request = batch
    ? { name: "modkit.batch", arguments: { steps: [{ id: "check", tool: name, args: params }] } }
    : { name, arguments: params };
  const started = performance.now();
  const response = await rpc("tools/call", request);
  (times[label] ??= []).push(performance.now() - started);
  const text = response.content[0].text;
  if (response.isError) throw Error(text);
  const data = JSON.parse(text);
  const value = batch ? data.steps[0]?.result : data;
  if (value?.timings || value?.performance)
    phases.push({ label, timings: value.timings, performance: value.performance });
  if (batch && !data.ok) throw Error(text);
  return batch ? data.steps[0].result : data;
}
const phases = [];
try {
  await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "world-stages", version: "1" },
  });
  await rpc("notifications/initialized", {}, true);
  let planId = args.plan;
  const cell = { x: Number(args.x), y: Number(args.y) };
  let first;
  for (let n = 0; n < count; n++) {
    const cold = n === 0 ? "first" : "repeat";
    if (args.design) {
      const plan = await call(
        "world.plan_campaign",
        { file: args.design, seed: Number(args.seed), planning: { views: false } },
        cold + "Plan",
      );
      assert.equal(plan.stage.level, 3);
      planId = plan.planId;
    }
    const query = { planId, cell };
    const direct = await call("world.skeleton", query, cold + "Cell");
    const compact = await call("world.skeleton", query, cold + "Batch", true);
    assert.deepEqual(compact.cell, direct.cell);
    assert.equal(direct.stage.buildable, true);
    if (!args.design && first) assert.deepEqual(first, direct.cell);
    first = direct.cell;
    let selected = planId;
    if (args.lights) {
      const revised = await call(
        "world.skeleton",
        { planId, addLights: JSON.parse(args.lights) },
        cold + "LightEdit",
      );
      assert.equal(revised.stage.lightingRevision.basedOn, planId);
      selected = revised.planId;
    }
    if (args.build) {
      const built = await call(
        "world.build",
        { planId: selected, scope: direct.stage.scope },
        cold + "Build",
      );
      const check = await call(
        "world.verify",
        { planId: selected, revision: built.revision },
        cold + "Verify",
      );
      assert.equal(check.verifiedArchiveHash, true);
      assert.equal(check.stage.planId, selected);
    }
  }
  const metrics = {};
  for (const [key, values] of Object.entries(times)) {
    const sorted = values.toSorted((a, b) => a - b);
    const quantile = (q) => Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 100) / 100;
    metrics[key] = { samples: values.length, p50: quantile(0.5), p95: quantile(0.95) };
  }
  console.log(JSON.stringify({ planId, peakKiB, cell, unit: "ms", metrics, phases }, null, 2));
} finally {
  server.stdin.end();
  await done;
}
