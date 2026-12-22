import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assessRuntime, snapshotCorpus } from "../runtime/runtimeEvidence.js";
import { compactToolResult, validationFailed } from "../app/batchReview.js";

const before = {
  manifestSha256: "m",
  indexSha256: "index",
  files: new Map([
    ["a", "1"],
    ["b", "2"],
  ]),
};
const entries = [...before.files].map(([file, sha256]) => ({
  file,
  sha256,
  loaded: true,
  errors: [],
  method: "property-readback",
}));
const good = {
  protocol: "sc2-ui-runtime-evidence-v1",
  build: "98745",
  runId: "current",
  manifestSha256: "m",
  positiveLoaded: true,
  negativeLoaded: false,
  entries,
};
function run(value: unknown, exitCode = 0, timedOut = false, after = before) {
  return assessRuntime(
    { stdout: "log\n" + JSON.stringify(value) + "\n", exitCode, timedOut },
    "current",
    before,
    after,
  );
}

test("unverified handles, stale results and failed controls block a batch", () => {
  for (const value of [
    { frames: 892, confirmed: 892, end: true },
    { ...good, negativeLoaded: true },
    { ...good, positiveLoaded: false },
    { ...good, runId: "old" },
    { ...good, manifestSha256: "old" },
    { ...good, entries: entries.slice(1) },
    { ...good, entries: [entries[0], entries[0]] },
    { ...good, entries: [entries[0], { ...entries[1], sha256: "x" }] },
    { ...good, entries: entries.map((e) => ({ ...e, method: "dialog-handle" })) },
    { ...good, entries: entries.map((e) => ({ ...e, loaded: false })) },
    { ...good, entries: entries.map((e) => ({ ...e, errors: ["missing"] })) },
  ]) {
    const result = run(value);
    assert.equal(result.engineValidated, false);
    assert.equal(validationFailed("ui.runtime_probe", result), true);
    assert.ok((compactToolResult("ui.runtime_probe", result) as { reason: string }).reason);
  }
});
test("only complete correlated results pass and process failures take precedence", () => {
  assert.equal(run(good, 1).ok, false);
  assert.equal(run(good, 0, true).ok, false);
  assert.deepEqual(run(good), {
    ok: true,
    engineValidated: true,
    confirmed: 2,
    total: 2,
    build: "98745",
  });
  assert.equal(
    run(good, 0, false, {
      ...before,
      files: new Map([
        ["a", "x"],
        ["b", "2"],
      ]),
    }).ok,
    false,
  );
});
test("snapshot binds the full corpus and rejects traversal and repeated filenames", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-corpus-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = "UI/Layout/RuntimeCorpus/0001_Frame.SC2Layout",
    manifest = path.join(root, "runtime-corpus.json");
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), "<Desc/>");
  const save = (files: string[]) =>
    writeFile(
      manifest,
      JSON.stringify({
        protocol: "sc2-ui-runtime-corpus-v1",
        frameTypes: files.length,
        entries: files.map((file) => ({ file })),
      }),
    );
  await save([file]);
  const snap = await snapshotCorpus(root, manifest);
  assert.equal(snap.files.get(file)?.length, 64);
  const index = path.join(root, "UI/Layout/RuntimeCorpusIndex.SC2Layout");
  await writeFile(index, `<Desc><Include path="${file}"/></Desc>`);
  const original = await snapshotCorpus(root, manifest);
  await writeFile(index, "<Desc/>");
  const modified = await snapshotCorpus(root, manifest);
  const execution = { stdout: JSON.stringify(good), exitCode: 0, timedOut: false };
  for (const [first, last] of [
    [original, modified],
    [original, snap],
    [snap, original],
  ] as const) {
    const result = assessRuntime(execution, "current", first, last);
    assert.ok("reason" in result);
    assert.equal(result.reason, "UI_RUNTIME_INPUT_CHANGED");
  }
  await save([file, file]);
  await assert.rejects(snapshotCorpus(root, manifest), /DUPLICATE/);
  await save(["../outside"]);
  await assert.rejects(snapshotCorpus(root, manifest));
});
