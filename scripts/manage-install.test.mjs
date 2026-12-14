import { URL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { manage, sealPackage, inspectToolkit } from "./manage-install.mjs";

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sc2 teams 9-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, "installed");
  const make = async (version, extra = {}) => {
    const dir = path.join(base, version);
    for (const name of ["app/dist/index.js", "runtime/node.exe", "SC2-MCP.cmd"]) {
      const p = path.join(dir, name);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, "fixture");
    }
    await fs.writeFile(
      path.join(dir, "BUILD-INFO.json"),
      JSON.stringify({ platformBuiltOn: "win32", version, bundledNode: true }),
    );
    await fs.writeFile(path.join(dir, "PRIVACY-CHECK.json"), JSON.stringify({ passed: true }));
    for (const [name, content] of Object.entries(extra)) {
      const file = path.join(dir, name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
    }
    return { dir, sha: await sealPackage(dir) };
  };
  const state = async () => JSON.parse(await fs.readFile(path.join(home, "current.json"), "utf8"));
  const invoke = (action, source, check = async () => {}) =>
    manage(action, home, source?.dir, source?.sha, check);
  return { home, make, state, invoke };
}
test("managed installation verifies the full tree before switching and recovers after failure", async (t) => {
  const { home, make, state, invoke } = await setup(t);
  assert.equal((await invoke("doctor")).installed, false);
  await assert.rejects(fs.stat(home), { code: "ENOENT" });
  const first = await make("alpha"),
    second = await make("beta");
  const a = await invoke("install", first);
  await assert.rejects(
    invoke("update", second, async () => {
      throw Error("broken executable");
    }),
    /broken executable/,
  );
  assert.equal((await state()).active.id, a.id);
  await assert.rejects(invoke("update", { ...second, sha: "a".repeat(64) }), /MANIFEST_CHANGED/);
  const b = await invoke("update", second);
  await fs.writeFile(b.launcher, "corrupt");
  await assert.rejects(invoke("doctor"), /PACKAGE_CONTENT_CHANGED/);
  await assert.rejects(invoke("repair", first), /MANIFEST_CHANGED/);
  const repaired = await invoke("repair", second);
  assert.equal(repaired.previous, "alpha");
  assert.equal((await invoke("rollback")).id, a.id);
  await fs.writeFile(path.join(second.dir, "extra.dll"), "unsupported");
  await assert.rejects(invoke("update", second), /PACKAGE_CONTENT_CHANGED/);
  assert.equal((await state()).active.id, a.id);
});
test("unsafe pointers and simultaneous changes are rejected", async (t) => {
  const { home, make, invoke } = await setup(t);
  const first = await make("alpha");
  await invoke("install", first, async () => {
    await assert.rejects(invoke("install", first), { code: "EEXIST" });
  });
  await fs.writeFile(
    path.join(home, "current.json"),
    JSON.stringify({ active: { id: "..", sha256: first.sha } }),
  );
  await assert.rejects(invoke("doctor"), /INVALID_INSTALL_POINTER/);
});

test("toolkit provisioning fails closed before activation on absent pins or unavailable tools", async (t) => {
  const { home, make, state, invoke } = await setup(t);
  const first = await make("current"),
    second = await make("next");
  const before = await invoke("install", first);
  const update = (pin) =>
    manage("update", home, second.dir, pin, async () => {}, { toolkits: true });
  await assert.rejects(update(), /TRUSTED_PACKAGE_SHA_REQUIRED/);
  await assert.rejects(update(second.sha), /AUTHORIZED_CATALOG_CACHE_REQUIRED/);
  assert.equal((await state()).active.id, before.id);
});
import { spawnSync } from "node:child_process";
import process from "node:process";

test("a terminated installer leaves the current slot intact and its owner is recovered once", async (t) => {
  const { home, make, state, invoke } = await setup(t);
  const old = await invoke("install", await make("current")),
    next = await make("staged");
  const manager = new URL("./manage-install.mjs", import.meta.url).href;
  const code =
    "import {manage} from " +
    JSON.stringify(manager) +
    "; await manage('update',...process.argv.slice(1),async()=>process.exit(37));";
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", code, home, next.dir, next.sha],
    { timeout: 10000, windowsHide: true },
  );
  assert.equal(child.status, 37, child.stderr?.toString());
  assert.equal((await state()).active.id, old.id);
  const lock = JSON.parse(await fs.readFile(path.join(home, "change.lock"), "utf8"));
  assert.equal(lock.pid, child.pid);
  await invoke("update", next);
  const log = (await fs.readFile(path.join(home, "changes.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    log.filter((x) => x.stage === "recover").map((x) => x.prior),
    [lock.token],
  );
  assert.equal(log.at(-1).id, (await state()).active.id);
});
test("an ambiguous or live lock is never stolen", async (t) => {
  const { home, make, invoke } = await setup(t);
  const pkg = await make("new");
  await fs.mkdir(home);
  for (const data of [
    "",
    "{}",
    JSON.stringify({ host: os.hostname(), pid: process.pid, token: "live" }),
  ]) {
    const file = path.join(home, "change.lock");
    await fs.writeFile(file, data);
    await assert.rejects(invoke("install", pkg), /INSTALL_OWNER/);
    assert.equal(await fs.readFile(file, "utf8"), data);
  }
});
test("offline, missing source and denied writes leave the active installation unchanged", async (t) => {
  const { home, make, state, invoke } = await setup(t);
  const old = await invoke("install", await make("alpha")),
    pkg = await make("beta");
  await assert.rejects(invoke("update", { dir: path.join(home, "missing") }), { code: "ENOENT" });
  for (const code of ["ENETUNREACH", "EACCES", "ECONNREFUSED"]) {
    await assert.rejects(
      invoke("update", pkg, async () => {
        throw Object.assign(Error(code), { code });
      }),
      { code },
    );
    assert.equal((await state()).active.id, old.id);
  }
  await invoke("update", pkg);
  await assert.rejects(
    invoke("rollback", null, async (slot) =>
      fs.writeFile(path.join(slot, "runtime/node.exe"), "damaged"),
    ),
    /PACKAGE_CONTENT_CHANGED/,
  );
  assert.equal((await state()).active.version, "beta");
});

const sha = (s) => createHash("sha256").update(s).digest("hex");
test("offline setup rejects corrupt Game and catalog cache files before starting any provisioner", async (t) => {
  const { home, make, invoke, state } = await setup(t);
  const old = await invoke("install", await make("current"));
  const cache = path.join(home, "cache");
  await fs.mkdir(cache);
  const asset = "SC2GameToolkit-0.1.0-dev.zip";
  const pkg = await make("new", {
    "app/game-toolkit-release.json": JSON.stringify({ asset, archiveSha256: sha("authorized") }),
    "app/package.json": JSON.stringify({ type: "module" }),
    "app/dist/integrations/encounter.js":
      'export function dependencyFile(name){return {state:name==="reference.json"?"ready":"checksum_mismatch"}}',
  });
  const update = () =>
    manage("update", home, pkg.dir, pkg.sha, async () => {}, { toolkits: true, cache });
  const archive = path.join(cache, asset);
  await fs.writeFile(archive, "broken");
  await assert.rejects(update(), /GAME_CACHE_CHECKSUM_MISMATCH/);
  await fs.writeFile(archive, "authorized");
  for (const name of ["reference.json", "modkit.cjs"])
    await fs.writeFile(path.join(cache, name), "corrupt");
  await assert.rejects(update(), /VERIFIED_CATALOG_REQUIRED modkit.cjs/);
  assert.equal((await state()).active.id, old.id);
});
test("Doctor rejects a changed native protocol, executable or archive without launching the binary", async (t) => {
  const { home } = await setup(t);
  const root = path.join(home, "native");
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(home, "scripts"));
  await fs.copyFile(
    new URL("./native-release-assets.mjs", import.meta.url),
    path.join(home, "scripts/native-release-assets.mjs"),
  );
  const pin = {
    version: "1.2.0-rc.1",
    nativeProtocol: 16,
    archiveSha256: sha("approved"),
    asset: "Toolkit.zip",
  };
  const meta = { ...pin, executable: "probe.exe", executableSha256: sha("fixture") };
  const write = (name, data) =>
    fs.writeFile(path.join(root, name), typeof data === "string" ? data : JSON.stringify(data));
  const probe = () => inspectToolkit(home, "native", root);
  await fs.writeFile(path.join(home, "native-toolkit-release.json"), JSON.stringify(pin));
  await write("BUILD.json", pin);
  await write("sc2-mcp-runtime.json", meta);
  await write("probe.exe", "fixture");
  await write(pin.asset, "approved");
  assert.equal((await probe()).state, "verified");
  await write("BUILD.json", { ...pin, nativeProtocol: 15 });
  assert.equal((await probe()).reason, "NATIVE_PACKAGE_PROTOCOL_MISMATCH");
  await write("BUILD.json", pin);
  await write("probe.exe", "changed");
  assert.equal((await probe()).reason, "NATIVE_CHECKSUM_MISMATCH");
  await write("probe.exe", "fixture");
  await write(pin.asset, "changed");
  assert.equal((await probe()).reason, "NATIVE_CHECKSUM_MISMATCH");
});
