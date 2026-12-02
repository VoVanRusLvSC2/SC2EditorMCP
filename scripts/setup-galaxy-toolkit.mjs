import { execFileSync } from "node:child_process";
import console from "node:console";
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const revision = "95d1ff82b8e89fb0078c4b8e5e6622271b927b94";
const checkout = process.argv[2];
if (!checkout)
  throw Error("Usage: node scripts/setup-galaxy-toolkit.mjs <built Galaxy Toolkit checkout>");
if (Number(process.versions.node.split(".")[0]) < 22)
  throw Error("GALAXY_TOOLKIT_REQUIRES_NODE_22");
const destination =
  process.env.SC2_GALAXY_TOOLKIT_CONFIG ??
  fileURLToPath(new URL("../dist-runtime/galaxy-toolkit.json", import.meta.url));
if (!path.isAbsolute(destination)) throw Error("GALAXY_TOOLKIT_RECEIPT_PATH_MUST_BE_ABSOLUTE");
const root = await fs.realpath(checkout);
function git(...args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
}
if (git("rev-parse", "HEAD") !== revision) throw Error("GALAXY_TOOLKIT_CHECKOUT_REVISION_MISMATCH");
git("diff", "--exit-code", "HEAD", "--", "packages", "pnpm-lock.yaml");
for (const pkg of [
  "sc2-galaxy-lang",
  "sc2-layout-lang",
  "sc2-xml",
  "sc2-mod",
  "sc2-trigger",
  "sc2-data",
  "sc2-text",
]) {
  await fs.access(path.join(root, "packages", pkg, "lib/src/index.js"));
}
const schema = path.join(root, "packages/sc2-layout-lang/sc-min.json");
execFileSync(
  process.execPath,
  [
    path.join(root, "packages/sc2-layout-lang/lib/src/bin/s2l-update-schema-cache.js"),
    path.join(root, "packages/sc2-layout-schema/sc2layout"),
    schema,
  ],
  { stdio: "inherit" },
);
await fs.mkdir(path.dirname(destination), { recursive: true });
await fs.writeFile(destination, JSON.stringify({ root, revision }, null, 2) + "\n");
console.log(`Galaxy Toolkit registered at ${destination}`);
