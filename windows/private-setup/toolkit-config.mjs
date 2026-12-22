import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const root = path.dirname(fileURLToPath(import.meta.url));
const galaxy = path.join(root, "extras", "Galaxy");
const revision = "95d1ff82b8e89fb0078c4b8e5e6622271b927b94";
const configPath = path.join(root, "galaxy-runtime.json");
const config = JSON.stringify({ root: galaxy, revision });
const mode = process.argv[2];
const readJson = async (p) => JSON.parse(await fs.readFile(p, "utf8"));
const inspect = async (p) =>
  fs.lstat(p).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });

function relativeMember(value) {
  if (
    typeof value !== "string" ||
    !/^extras\/(Galaxy|ModKit-Blizzard)\//.test(value) ||
    value.split("/").some((part) => !part || part === "." || part === ".." || /[:\\]/.test(part))
  )
    throw Error("Invalid toolkit link");
  return path.join(root, value);
}
async function configureLinks(remove) {
  const links = await readJson(path.join(root, "toolkit-links.json"));
  for (const [source, target] of links) {
    const link = relativeMember(source),
      dest = relativeMember(target);
    const parent = path.dirname(link);
    if (
      (await fs.realpath(parent)).toLowerCase() !== parent.toLowerCase() ||
      (await fs.realpath(dest)).toLowerCase() !== dest.toLowerCase()
    )
      throw Error("Unexpected toolkit path: " + source);
    const existing = await inspect(link);
    if (existing) {
      if (
        !existing.isSymbolicLink() ||
        (await fs.realpath(link)).toLowerCase() !== dest.toLowerCase()
      )
        throw Error("Unexpected existing path: " + source);
      if (remove) await fs.unlink(link);
    } else if (!remove) await fs.symlink(dest, link, "junction");
  }
  const stat = await inspect(configPath);
  if (stat && (!stat.isFile() || (await fs.readFile(configPath, "utf8")) !== config))
    throw Error("Galaxy configuration was modified");
  if (remove && stat) await fs.unlink(configPath);
  if (!remove && !stat) await fs.writeFile(configPath, config, { flag: "wx" });
}

async function check() {
  const { inspectToolkit } = await import("./mcp/manage-install.mjs");
  const { readModkitReceipt } = await import("./mcp/app/dist/integrations/modkit/runtime.js");
  const { GalaxyToolkitRuntime } =
    await import("./mcp/app/dist/integrations/galaxyToolkit/runtime.js");
  const { dependencyFile } = await import("./mcp/app/dist/integrations/encounter.js");
  const app = await fs.realpath(path.join(root, "mcp", "app"));
  assert.equal((await inspectToolkit(app, "native")).state, "verified", "Editor Toolkit");
  for (const name of ["reference.json", "modkit.cjs"])
    assert.equal(dependencyFile(name).state, "ready", name);
  assert.equal(
    (await readModkitReceipt(process.env.SC2_MODKIT_HOME)).state,
    "ready",
    "ModKit full",
  );
  const toolkit = new GalaxyToolkitRuntime(configPath);
  assert.ok(Object.keys(await toolkit.layoutSchema()).length);
  for (const kind of [
    "galaxy",
    "layoutStore",
    "layoutChecker",
    "layoutRegistry",
    "xml",
    "mod",
    "trigger",
    "data",
    "text",
  ])
    assert.ok(await toolkit.load(kind, []), kind);
  const helper = await readJson(path.join(process.env.SC2_DATA_HELPER_HOME, "release.json"));
  const sha = createHash("sha256")
    .update(await fs.readFile(process.env.SC2_DATA_HELPER_PROBE))
    .digest("hex");
  assert.equal(sha, helper.probeHash, "Data Helper");
  const { translate } = await import("./mcp/app/dist/modules/localization/runtime.js");
  const translation = await translate({
    source: "enUS",
    target: "ruRU",
    provider: "glossary",
    items: [{ key: "Probe", text: "Armor" }],
  });
  assert.equal(translation.rows[0].via, "glossary");
  assert.ok(translation.rows[0].value && translation.rows[0].value !== "Armor");
  const { standaloneGameAdapter, packagedGameRuntime } = await import("./mcp/app/dist/integrations/game/runtime.js");
  const { GameStdioClient } = await import("./mcp/app/dist/integrations/game/transport.js");
  const adapter = await standaloneGameAdapter(path.join(root, "extras"));
  assert.ok(adapter, "Signed-off standalone game adapter");
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-install-probe-"));
  const home = await fs.realpath(process.env.SC2_GAME_TOOLKIT_HOME);
  const full = await packagedGameRuntime(home);
  assert.ok(full, "Pinned full Game Toolkit executable");
  const game = new GameStdioClient(full.file, ["--work", work, "--binaries", path.join(home, "bin")], home);
  let gameToolkitCommands;
  try {
    await game.start();
    gameToolkitCommands = game.tools().length;
    for (const name of ["game.status", "game.ui.inspect", "game.test.run"])
      assert.ok(game.tools().some((tool) => tool.name === name), name);
  } finally {
    await game.close();
    await fs.rm(work, { recursive: true, force: true });
  }
  const ai = JSON.parse(
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(root, "SC2EditorToolkit.ps1"),
        "-ValidateOnly",
      ],
      { encoding: "utf8", windowsHide: true },
    ),
  );
  assert.equal(ai.valid, true);
  console.log(
    JSON.stringify({
      version: "1.22.0",
      editorToolkit: true,
      gameToolkit: true,
      gameToolkitCommands,
      modkitFull: true,
      sc2Ida: true,
      galaxy: true,
      dataHelper: true,
      localization: true,
      aiButton: ai.module,
      editorLaunched: false,
    }),
  );
}

if (mode === "configure" || mode === "unlink") await configureLinks(mode === "unlink");
else if (mode === "check") await check();
else throw Error("Expected configure, unlink or check");
