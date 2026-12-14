import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { withWorkspaceLock } from "../core/workspaceLock.js";

async function setup(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-owner-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 4 }));
  return { root, file: path.join(root, ".sc2mcp-lock.json") };
}

test("a second writer cannot enter while the exact owner is alive", async (t) => {
  const { root, file } = await setup(t);
  const events: string[] = [];
  let later: Promise<void> | undefined;
  await withWorkspaceLock(root, async () => {
    const first = await fs.readFile(file, "utf8");
    later = withWorkspaceLock(root, async () => {
      events.push("second");
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(await fs.readFile(file, "utf8"), first);
    events.push("first");
  });
  await later;
  assert.deepEqual(events, ["first", "second"]);
});

test(
  "Windows recovery recognizes a later process with the same PID",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { root, file } = await setup(t);
    const token = await withWorkspaceLock(root, async () =>
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    assert.ok(Number.isSafeInteger(token.observedAtMs));
    await fs.writeFile(file, JSON.stringify({ ...token, observedAtMs: Date.now() - 86_400_000 }));
    const next = await withWorkspaceLock(root, async () =>
      JSON.parse(await fs.readFile(file, "utf8")),
    );
    assert.notEqual(next.nonce, token.nonce);
    assert.equal(next.pid, token.pid);
    assert.ok(next.observedAtMs >= token.observedAtMs);
    assert.deepEqual(await fs.readdir(root), []);
  },
);

test("missing identity, a foreign host and a later recorded start never authorize lock stealing", async (t) => {
  const { root, file } = await setup(t);
  for (const owner of [
    { pid: process.pid, nonce: "old" },
    { pid: 2100000000, nonce: "remote", host: os.hostname() + "-other" },
    {
      pid: process.pid,
      nonce: "future",
      host: os.hostname(),
      observedAtMs: Date.now() + 86_400_000,
    },
  ]) {
    await fs.writeFile(file, JSON.stringify(owner));
    let entered = false;
    const waiting = withWorkspaceLock(root, async () => {
      entered = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(entered, false);
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), owner);
    await fs.unlink(file);
    await waiting;
    assert.equal(entered, true);
  }
});
test("an invalid identity never authorizes recovery or replaces an existing lock", async (t) => {
  const { root, file } = await setup(t);
  const invalid = JSON.stringify({
    pid: process.pid,
    nonce: "bad",
    host: os.hostname(),
    observedAtMs: "garbage",
  });
  await fs.writeFile(file, invalid);
  await assert.rejects(
    withWorkspaceLock(root, async () => assert.fail()),
    /INVALID_WORKSPACE_LOCK/,
  );
  assert.equal(await fs.readFile(file, "utf8"), invalid);
});

test("interrupted reclaim never admits a writer or removes ambiguous locks", async (t) => {
  const { root, file } = await setup(t);
  const marker = file + ".reclaim";
  const stopped = JSON.stringify({ pid: 2100000000, nonce: "dead", host: os.hostname() });
  for (const body of ["", stopped]) {
    await fs.writeFile(marker, body);
    await assert.rejects(
      withWorkspaceLock(root, async () => assert.fail()),
      /WORKSPACE_LOCK_RECLAIM/,
    );
    assert.equal(await fs.readFile(marker, "utf8"), body);
    assert.deepEqual(await fs.readdir(root), [path.basename(marker)]);
  }
});
