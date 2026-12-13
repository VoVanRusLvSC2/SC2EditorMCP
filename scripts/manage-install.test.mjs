import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { manage, sealPackage } from "./manage-install.mjs";

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sc2 teams 9-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, "installed");
  const make = async (version) => {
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
  // Keep the fixture inert even on platforms which try to execute unrecognized files.
  await assert.rejects(update(second.sha), /NATIVE_SETUP_FAILED/);
  assert.equal((await state()).active.id, before.id);
});
