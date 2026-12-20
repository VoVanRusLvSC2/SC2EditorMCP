import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { sharedPreviewData } from "../modules/cutscenePreview/sharedPreview.js";
import { publishPreview } from "../modules/cutscenePreview/publishPreview.js";

test("shared preview stores one file per distinct payload across overlapping revisions", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "shared-preview-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const data = new Map<string, string>();
  const asset = { data: "</script> Корхал" };
  const pack = sharedPreviewData({ audio: { a: asset, b: asset } }, { actor: { mesh: 4 } }, data);
  assert.equal(pack.bindings.length, 3);
  assert.equal(data.size, 2);
  assert.ok(!pack.scripts.includes("Корхал"));
  const publish = (name: string) =>
    publishPreview(root, name, pack.scripts, "{}", undefined, async () => {}, data);
  await Promise.all([publish("one"), publish("two")]);
  const dir = path.join(root, "resources");
  assert.equal((await fs.readdir(dir)).length, 2);
  const id = pack.bindings.find(([kind]) => kind === "audio")![2];
  const file = path.join(dir, id + ".js");
  const script = await fs.readFile(file, "utf8");
  assert.deepEqual(
    JSON.parse(gunzipSync(Buffer.from(script.split('"')[1], "base64")).toString()),
    asset,
  );
  await fs.unlink(file);
  await publish("one");
  assert.equal(await fs.readFile(file, "utf8"), script);
  await fs.writeFile(file, "corrupt");
  await assert.rejects(publish("three"), /PREVIEW_RESOURCE_CONFLICT/);
});
