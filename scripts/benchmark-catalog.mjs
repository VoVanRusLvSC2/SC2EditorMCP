import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import process from "node:process";
import console from "node:console";
import { performance } from "node:perf_hooks";
import { Workspace } from "../dist/core/workspace.js";
import { DataWorkspace } from "../dist/modules/data/workspace.js";
import { inspectCatalog } from "../dist/modules/data/encounterCatalog.js";

const [directory, domain, id, mode = "card", repeats = "30"] = process.argv.slice(2);
const count = Number(repeats);
if (
  !directory ||
  !domain ||
  !id ||
  !["card", "graph"].includes(mode) ||
  !Number.isSafeInteger(count) ||
  count < 1 ||
  count > 1000
)
  throw Error("Expected component-directory domain id [card|graph] [1..1000]");
const data = new DataWorkspace(new Workspace(await realpath(directory)));
const samples = [];
let expected;
try {
  for (let i = 0; i <= count; i++) {
    const start = performance.now();
    const { cache, timing, ...result } = await inspectCatalog(data, domain, id, mode);
    const ms = performance.now() - start;
    assert.equal(result.state, "ready", result.reason ?? result.state);
    assert.equal(cache, i ? "result" : "cold");
    if (expected) assert.deepEqual(result, expected);
    else expected = result;
    samples.push({ ms, cache, ...timing });
  }
} finally {
  await data.catalogSession.close();
}
const [cold, ...warm] = samples;
const times = warm.map((s) => s.ms).sort((a, b) => a - b);
const median = (times[Math.floor((count - 1) / 2)] + times[Math.floor(count / 2)]) / 2;
console.log(
  JSON.stringify({
    mode,
    count,
    cold,
    median,
    p95: times[Math.ceil(count * 0.95) - 1],
    ratio: cold.ms / median,
    warm,
  }),
);
