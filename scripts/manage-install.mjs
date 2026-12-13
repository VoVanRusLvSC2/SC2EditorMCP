// Trusted local portable packages only. The digest checks integrity, not publisher identity.
import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import process from "node:process";
import console from "node:console";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const receipt = "SC2MCP-SHA256.json";
async function regular(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("UNSAFE_INSTALL_DIRECTORY");
}
async function scan(dir) {
  await regular(dir);
  const files = [];
  async function visit(root) {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      const file = path.join(root, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (!entry.isFile()) throw Error("UNSUPPORTED_PACKAGE_ENTRY " + file);
      else if (file !== path.join(dir, receipt))
        files.push([path.relative(dir, file).replaceAll("\\", "/"), file]);
    }
  }
  await visit(dir);
  // Bound I/O fan-out. Buffering every file at once exhausts handles on Windows.
  let cursor = 0;
  async function hashNext() {
    while (cursor < files.length) {
      const record = files[cursor++];
      record[1] = digest(await fs.readFile(record[1]));
    }
  }
  await Promise.all(Array.from({ length: 4 }, hashNext));
  return files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
export async function sealPackage(dir) {
  const data = JSON.stringify(await scan(dir));
  await fs.writeFile(path.join(dir, receipt), data, { flag: "wx" });
  return digest(data);
}
export async function verify(dir, pin) {
  await regular(dir);
  const raw = await fs.readFile(path.join(dir, receipt), "utf8");
  if (pin && digest(raw) !== pin) throw Error("MANIFEST_CHANGED");
  if (JSON.stringify(await scan(dir)) !== raw) throw Error("PACKAGE_CONTENT_CHANGED");
  const info = JSON.parse(await fs.readFile(path.join(dir, "BUILD-INFO.json"), "utf8"));
  if (!info.bundledNode || info.platformBuiltOn !== "win32" || !info.version)
    throw Error("WINDOWS_RUNTIME_REQUIRED");
  const privacy = JSON.parse(await fs.readFile(path.join(dir, "PRIVACY-CHECK.json"), "utf8"));
  if (privacy.passed !== true) throw Error("PACKAGE_PRIVACY_FAILED");
  for (const name of ["SC2-MCP.cmd", "runtime/node.exe", "app/dist/index.js"])
    await fs.access(path.join(dir, name));
  return { version: info.version, sha256: digest(raw) };
}
async function smoke(dir) {
  const bin = path.join(dir, "runtime/node.exe");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2mcp-smoke-"));
  try {
    const check = spawnSync(
      bin,
      [
        "--input-type=module",
        "-e",
        'const {resolveModuleSelection}=await import("./app/dist/app/moduleSelection.js");const {minimalSession}=await import("./app/dist/app/minimal.js");const s=await minimalSession(process.env.SC2_UI_ROOT,resolveModuleSelection({SC2_MCP_PROFILE:"minimal"}));const server=s.server();await server.close();await s.close();',
      ],
      {
        cwd: dir,
        env: { ...process.env, SC2_UI_ROOT: root, SC2_GAME_ALLOW_LAUNCH: "0", NODE_OPTIONS: "" },
        timeout: 30000,
        windowsHide: true,
        encoding: "utf8",
      },
    );
    if (check.status !== 0)
      throw Error(
        "PACKAGE_SMOKE_FAILED " + (check.error ?? check.stderr)?.toString().slice(0, 1200),
      );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
function resolveSlot(home, slot) {
  if (
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(slot?.id) ||
    !/^[a-f0-9]{64}$/.test(slot?.sha256)
  )
    throw Error("INVALID_INSTALL_POINTER");
  return path.join(home, slot.id);
}
async function current(home) {
  try {
    return JSON.parse(await fs.readFile(path.join(home, "current.json"), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
}
async function inspectRuntime(dir) {
  const load = (file) => import(pathToFileURL(path.join(dir, "app/dist/", file)).href);
  const encounter = await load("integrations/encounter.js");
  const kit = await load("integrations/modkit/runtime.js");
  const notes = {
    node: process.version,
    editorLaunched: false,
    gameLaunched: false,
    modkit: await kit.readModkitReceipt(kit.modkitHome()),
    catalog: {
      state: encounter.dependencyFile("modkit.cjs").state,
      revision: encounter.modkitVersion,
    },
    research: {
      state: encounter.dependencyFile("reference.json").state,
      revision: encounter.researchVersion,
    },
  };
  for (const [kind, env] of [
    ["native", "SC2_NATIVE_TOOLKIT_HOME"],
    ["game", "SC2_GAME_TOOLKIT_HOME"],
  ]) {
    const pin = JSON.parse(
      await fs.readFile(path.join(dir, "app", kind + "-toolkit-release.json"), "utf8"),
    );
    const root =
      process.env[env] || path.join(dir, "app", "." + kind + "-toolkit-runtime", pin.version);
    notes[kind] = {
      pinned: pin.version,
      root,
      state: await fs.access(root).then(
        () => "detected",
        () => "missing",
      ),
      verify: "npm run " + kind + ":verify",
    };
  }
  for (const name of [
    "SC2_DATA_HELPER_PROBE",
    "SC2_GALAXY_TOOLKIT_CONFIG",
    "SC2_CASC_ROOT",
    "SC2_NATIVE_MCP_PATH",
    "SC2_GAME_EXE",
  ]) {
    const value = process.env[name];
    notes[name] = value
      ? await fs.access(value).then(
          () => "detected",
          () => "missing",
        )
      : "not_configured";
  }
  const install =
    process.env.SC2_CASC_ROOT ||
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "StarCraft II");
  const versions = path.join(install, "Versions");
  const installed = (await fs.readdir(versions).catch(() => []))
    .filter((name) => /^Base\d+$/.test(name))
    .sort((a, b) => Number(b.slice(4)) - Number(a.slice(4)));
  notes.gameExecutables = [];
  for (const name of installed) {
    const file = path.join(versions, name, "SC2_x64.exe");
    if (
      await fs.stat(file).then(
        (s) => s.isFile(),
        () => false,
      )
    )
      notes.gameExecutables.push(file);
  }
  if (!process.env.SC2_GAME_EXE && notes.gameExecutables.length)
    notes.gameHint = "Set SC2_GAME_EXE to the verified client build before running a game test.";
  return notes;
}
// Enrich only a private, unactivated slot. Never change the portable download.
async function installToolkits(dir, cache) {
  const app = path.join(dir, "app");
  for (const kind of ["native", "game"]) {
    const env = {
      ...process.env,
      NODE_OPTIONS: "",
      SC2_GAME_ALLOW_LAUNCH: "0",
      SC2_ARCHIVE_CACHE: cache || "",
      SC2_MANAGED_SETUP: "1",
    };
    delete env.SC2_NATIVE_TOOLKIT_HOME;
    delete env.SC2_GAME_TOOLKIT_HOME;
    const result = spawnSync(
      path.join(dir, "runtime/node.exe"),
      [path.join(app, "scripts", "setup-" + kind + "-toolkit.mjs")],
      { cwd: app, env, timeout: 180000, windowsHide: true, encoding: "utf8" },
    );
    if (result.status !== 0)
      throw Error(
        kind.toUpperCase() + "_SETUP_FAILED " + String(result.error ?? result.stderr).slice(0, 800),
      );
    if (JSON.parse(result.stdout)?.ready !== true) throw Error("TOOLKIT_READBACK_FAILED");
  }
  if (!cache) throw Error("AUTHORIZED_CATALOG_CACHE_REQUIRED");
  const dep = await import(pathToFileURL(path.join(app, "dist/integrations/encounter.js")).href);
  for (const name of ["reference.json", "modkit.cjs"]) {
    const file = path.join(app, ".modkit-runtime", "encounter", name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.copyFile(path.resolve(cache, name), file);
    if (dep.dependencyFile(name).state !== "ready")
      throw Error("VERIFIED_CATALOG_REQUIRED " + name);
  }
}
export async function manage(action, home, source, pin, check = smoke, options = {}) {
  if (!["doctor", "install", "update", "repair", "rollback"].includes(action))
    throw Error("UNKNOWN_ACTION");
  home = path.resolve(home);
  if (action === "doctor") {
    const state = await current(home);
    if (!state) return { installed: false, node: process.version };
    await regular(home);
    const dir = resolveSlot(home, state.active);
    const metadata = await verify(dir, state.active.sha256);
    return {
      installed: true,
      optional: await inspectRuntime(dir),
      ...metadata,
      launcher: path.join(dir, "SC2-MCP.cmd"),
      previous: state.previous?.version,
    };
  }
  await fs.mkdir(home, { recursive: true });
  await regular(home);
  const lock = path.join(home, "change.lock");
  const exclusive = await fs.open(lock, "wx");
  try {
    const state = await current(home);
    if (state) resolveSlot(home, state.active);
    if (action === "install" && state) throw Error("ALREADY_INSTALLED");
    if (action !== "install" && !state) throw Error("INSTALL_REQUIRED");
    let active,
      previous = state?.active;
    if (action === "rollback") {
      if (!state.previous) throw Error("NO_PREVIOUS_VERSION");
      active = state.previous;
      const dir = resolveSlot(home, active);
      await verify(dir, active.sha256);
      await check(dir);
    } else {
      source = path.resolve(source);
      const from = await fs.realpath(source),
        to = await fs.realpath(home);
      const rel = path.relative(from, to);
      if (!rel || (!rel.startsWith(".." + path.sep) && rel !== ".." && !path.isAbsolute(rel)))
        throw Error("NESTED_INSTALL_DIRECTORY");
      if (action === "repair") {
        pin = state.active.sourceSha256 ?? state.active.sha256;
        previous = state.previous;
      }
      const toolkits = options.toolkits || (action === "repair" && state.active.toolkits);
      if (toolkits && !pin) throw Error("TRUSTED_PACKAGE_SHA_REQUIRED");
      const meta = await verify(source, pin);
      const id = randomUUID(),
        dir = path.join(home, id);
      await fs.cp(source, dir, { recursive: true, errorOnExist: true, force: false });
      await verify(dir, meta.sha256);
      active = { ...meta, id };
      if (toolkits) {
        const manifest = await fs.readFile(path.join(dir, receipt), "utf8");
        if (digest(manifest) !== meta.sha256) throw Error("MANIFEST_CHANGED");
        await installToolkits(dir, options.cache);
        // Reject replacement or removal of any original package file.
        const tree = new Map(await scan(dir));
        for (const [name, sum] of JSON.parse(manifest)) {
          if (tree.get(name) !== sum) throw Error("PACKAGE_CONTENT_CHANGED");
        }
        await fs.unlink(path.join(dir, receipt));
        active = {
          ...active,
          sourceSha256: meta.sha256,
          sha256: await sealPackage(dir),
          toolkits: true,
        };
      }
      await check(dir);
      await verify(dir, active.sha256);
    }
    const tmp = path.join(home, randomUUID() + ".tmp");
    await fs.writeFile(tmp, JSON.stringify({ active, previous }), { flag: "wx" });
    await fs.rename(tmp, path.join(home, "current.json"));
    return {
      action,
      ...active,
      launcher: path.join(resolveSlot(home, active), "SC2-MCP.cmd"),
      previous: previous?.version,
    };
  } finally {
    await exclusive.close();
    await fs.unlink(lock);
  }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  console.log(
    JSON.stringify(
      await manage(
        process.argv[2],
        process.argv[3],
        process.argv[4],
        process.argv[5] || undefined,
        smoke,
        { toolkits: process.argv[6] === "toolkits", cache: process.argv[7] },
      ),
      null,
      2,
    ),
  );
}
