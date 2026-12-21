import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";

const [file, baseline, candidate = "dist"] = process.argv.slice(2);
assert(file && baseline, "Pass a Triggers XML file and two independent build directories");
const xml = await readFile(file, "utf8");
const load = (dir) => import(pathToFileURL(resolve(dir, "modules/trigger/preparedXml.js")).href);
const A = await load(baseline);
const B = await load(candidate);
assert.notEqual(A, B);
let expected;
const measurements = [];
for (const build of "ABBAABBA") {
  const api = build === "A" ? A : B;
  const start = performance.now();
  const values = api.inspectGuiVariables(xml);
  const ms = performance.now() - start;
  expected ??= values;
  assert.deepEqual(values, expected);
  measurements.push({ build, ms, count: values.length });
}
console.log(JSON.stringify(measurements));
