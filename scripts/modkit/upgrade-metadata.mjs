// Explicit offline migration for an existing, locally patched Blizzard runtime.
// Never fetch, reset, stash or repatch an installation.
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath, URL } from "node:url";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { registry, verifyComponents } from "./verify-components.mjs";

const root = fileURLToPath(new URL("../../.modkit-runtime/ModKit-Blizzard/", import.meta.url));
const previous = "78104889bed092d901516044bd90734df8d5caac";
const next = registry.pins.blizzard;
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1" },
  }).trim();
const original = git("rev-parse", "HEAD");
if (original !== previous && original !== next) throw Error("MODKIT_UNEXPECTED_BASE");
if (git("branch", "--show-current")) throw Error("MODKIT_DETACHED_CHECKOUT_REQUIRED");
const paths = git("diff", "--no-renames", "--name-only", previous, next).split("\n");
if (
  !paths.every((file) =>
    /^(?:REFERENCES\.md|\.github\/ISSUE_TEMPLATE\/[a-zA-Z0-9._-]+\.yml)$/.test(file),
  )
)
  throw Error("MODKIT_CODE_CHANGE_REBUILD_REQUIRED");
if (git("status", "--porcelain", "--", ...paths)) throw Error("MODKIT_MODIFIED_DOCUMENTATION");

const updates = [];
for (const terrain of [true, false]) {
  const file = path.join(root, terrain ? "sc2-mcp-terrain.json" : "sc2-mcp-runtime.json");
  const raw = await fs.readFile(file, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (raw === undefined) continue;
  const receipt = JSON.parse(raw);
  if (receipt.schemaVersion !== 1 || ![previous, next].includes(receipt.pins.blizzard))
    throw Error("MODKIT_UNEXPECTED_RECEIPT");
  receipt.pins.blizzard = next;
  await verifyComponents(root, receipt, terrain);
  updates.push({ file, raw, data: JSON.stringify(receipt, null, 2) + "\n" });
}
if (!updates.length) throw Error("MODKIT_RECEIPT_REQUIRED");
async function replace(file, data) {
  const tmp = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(tmp, data, { flag: "wx", flush: true });
  try {
    await fs.rename(tmp, file);
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}
const changed = [];
try {
  if (original !== next) git("switch", "--detach", next);
  for (const entry of updates) {
    if ((await fs.readFile(entry.file, "utf8")) !== entry.raw)
      throw Error("MODKIT_RECEIPT_CHANGED");
    if (entry.data === entry.raw) continue;
    await replace(entry.file, entry.data);
    changed.push(entry);
  }
  if (git("rev-parse", "HEAD") !== next) throw Error("MODKIT_PIN_MISMATCH");
} catch (error) {
  for (const entry of changed.reverse())
    if ((await fs.readFile(entry.file, "utf8")) === entry.data)
      await replace(entry.file, entry.raw);
  if (original !== next && git("rev-parse", "HEAD") === next) git("switch", "--detach", original);
  throw error;
}
console.log(
  JSON.stringify({
    original,
    next,
    checked: updates.length,
    updated: changed.length,
    restartRequired: changed.length > 0,
  }),
);
