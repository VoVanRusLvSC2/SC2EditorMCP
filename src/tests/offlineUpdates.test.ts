import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectReceipt, sourceState } from "../integrations/modkit/updates.js";

test("offline comparison distinguishes receipts from complete runtime verification", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "receipts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "pin.json");
  const read = () => inspectReceipt(file, "version", "v1", { protocol: 16 });
  assert.equal((await read()).state, "missing");
  await fs.writeFile(file, '{"version":"v1","protocol":15}');
  assert.equal((await read()).state, "mismatch");
  await fs.writeFile(file, '{"version":"v1","protocol":16}');
  assert.equal((await read()).state, "receipt_matches");
  assert.equal((await inspectReceipt(file, "version")).state, "reported_only");
  await fs.writeFile(file, '{"version":"bad/path"}');
  assert.equal((await read()).state, "invalid");
  await fs.writeFile(file, "x".repeat(65537));
  assert.equal((await read()).state, "unreadable");
});

test("a known source zip is never accepted as a binary update", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "source-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "candidate.zip");
  const data = Buffer.alloc(62);
  const revision = "a".repeat(40);
  data.writeUInt32LE(0x06054b50, 0);
  data.writeUInt16LE(40, 20);
  data.write(revision, 22);
  const pin = {
    version: "test",
    bytes: data.length,
    revision,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
  assert.equal(await sourceState(file, pin), "missing");
  await fs.writeFile(file, data);
  assert.equal(await sourceState(file, pin), "verified_source_only");
  assert.equal(await sourceState(file, { ...pin, revision: "b".repeat(40) }), "invalid");
  data[7] = 1;
  await fs.writeFile(file, data);
  assert.equal(await sourceState(file, pin), "invalid");
});
