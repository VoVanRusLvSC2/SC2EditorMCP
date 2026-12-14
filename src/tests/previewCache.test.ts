import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { pngThumbnail } from "../modules/assets/dds.js";
import {
  ThumbnailMemory,
  cachedThumbnail,
  trimThumbnailCache,
} from "../modules/cutscenePreview/thumbnailCache.js";

const key = "a".repeat(64) + "-512-v1-cube-v2";
const make = () => ({
  ...pngThumbnail(
    {
      width: 1,
      height: 1,
      rgba: Buffer.from([1, 2, 3, 255]),
      format: "RGBA",
      mipmaps: 1,
      bits: 32,
      caps2: 0,
      depth: 0,
    },
    512,
  ),
  format: "RGBA",
});
async function cacheRoot(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "preview-cache-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test("cube thumbnail revisions round-trip, share concurrent work and obey the same disk quota", async (t) => {
  const root = await cacheRoot(t);
  let builds = 0;
  const build = () => {
    builds++;
    return make();
  };
  const entries = await Promise.all(
    Array.from({ length: 12 }, () => cachedThumbnail(root, key, build)),
  );
  assert.equal(builds, 1);
  assert.deepEqual(await cachedThumbnail(root, key, build), entries[0]);
  assert.equal(builds, 1);
  const lookalike = key + "-unknown.png";
  await fs.writeFile(path.join(root, lookalike), "unrelated");
  const result = await trimThumbnailCache(root, 0);
  assert.equal(result.removed, 1);
  assert.deepEqual(await fs.readdir(root), [lookalike]);
  await assert.rejects(cachedThumbnail(root, key + "-unknown", build), /CACHE_KEY/);
});
test("failed thumbnail creation can be retried without stale in-flight state", async (t) => {
  const root = await cacheRoot(t);
  await assert.rejects(
    cachedThumbnail(root, key, () => {
      throw Error("decode");
    }),
    /decode/,
  );
  const result = await cachedThumbnail(root, key, make);
  assert.deepEqual(result, make());
});
test("replacing a memory entry charges bytes once and eviction respects both budgets", () => {
  const value = make(),
    cache = new ThumbnailMemory(value.bytes.length * 2, 3);
  cache.store("a", value);
  cache.store("a", value);
  cache.store("b", value);
  assert.equal(cache.get("a"), value);
  cache.store("c", value);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), value);
  const one = new ThumbnailMemory(1024, 1);
  one.store("a", value);
  one.store("b", value);
  assert.equal(one.get("a"), undefined);
  one.store("c", { ...value, bytes: Buffer.alloc(1025) });
  assert.equal(one.get("b"), value);
  assert.equal(one.get("c"), undefined);
});
