// Compare emitted tools, including hidden-profile discovery changes, without storing payloads.
import { readFileSync } from "node:fs";
import process from "node:process";
import console from "node:console";

function load(file) {
  const rows = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/).map(line => JSON.parse(line));
  const result = new Map();
  for (const { profile, contracts, visible } of rows) {
    if (!contracts || !Object.keys(contracts).length || visible !== Object.keys(contracts).length || result.has(profile)) throw Error("Expected one SC2_BENCH_CONTRACTS=1 record per profile");
    result.set(profile, contracts);
  }
  return result;
}
const before = load(process.argv[2]), after = load(process.argv[3]);
const changes = [], additions = [];
for (const name of new Set([...before.keys(), ...after.keys()])) {
  const a = before.get(name), b = after.get(name);
  if (!a || !b) { changes.push(name); continue; }
  for (const [tool, sha] of Object.entries(a)) if (b[tool] !== sha) changes.push([name, tool]);
  for (const tool of Object.keys(b)) if (!Object.hasOwn(a, tool)) {
    (tool === "project.status" ? additions : changes).push([name, tool]);
  }
}
console.log(JSON.stringify({profiles: before.size, changes, additions}));
if (changes.length) process.exitCode = 1;
