import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { publishPreview } from "../modules/cutscenePreview/publishPreview.js";

async function setup(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "preview-publish-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const publish = (value: string, verify = async () => {}, snapshots = true) =>
    publishPreview(
      root,
      "same-scene",
      value,
      JSON.stringify({ value }),
      snapshots ? Buffer.from(value) : undefined,
      verify,
    );
  return { root, publish };
}

test("source failure during preview publication leaves the previous complete bundle intact", async (t) => {
  const { root, publish } = await setup(t);
  const before = await publish("old");
  await assert.rejects(
    publish("new", async () => {
      throw Error("STALE");
    }),
    /STALE/,
  );
  assert.equal(await fs.readFile(before.pngFile!, "utf8"), "old");
  assert.equal(await fs.readFile(before.htmlFile, "utf8"), "old");
  assert.deepEqual(JSON.parse(await fs.readFile(before.reportFile, "utf8")), { value: "old" });
  assert.deepEqual(await fs.readdir(root), [path.basename(path.dirname(before.htmlFile))]);
});

test("concurrent previews share identical output and separate different revisions", async (t) => {
  const { root, publish } = await setup(t);
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => publish(String(i % 3))));
  assert.equal(new Set(all.map((a) => a.htmlFile)).size, 3);
  for (const [i, bundle] of all.entries()) {
    assert.equal(await fs.readFile(bundle.pngFile!, "utf8"), String(i % 3));
    assert.equal(await fs.readFile(bundle.htmlFile, "utf8"), String(i % 3));
    assert.deepEqual(JSON.parse(await fs.readFile(bundle.reportFile, "utf8")), {
      value: String(i % 3),
    });
  }
  const noImage = await publish("1", undefined, false);
  assert.equal(noImage.pngFile, undefined);
  assert.equal((await fs.readdir(root)).length, 4);
  await fs.writeFile(all[0].htmlFile, "manual");
  await assert.rejects(publish("0"), /PREVIEW_ARTIFACT_CONFLICT/);
  assert.equal(await fs.readFile(all[0].htmlFile, "utf8"), "manual");
});
