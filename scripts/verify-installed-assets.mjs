import assert from "node:assert/strict";
import { stat } from "node:fs/promises";

// Requires local Core and Liberty data. Do not retain game assets in the test report.
export async function verifyInstalledAssets(call) {
  const file = "mods/core.sc2mod/base.sc2data/triggerlibs/natives.galaxy";
  const meta = await call("casc.file.inspect", { file });
  const text = await call("casc.read_text", { file });
  const bytes = await call("casc.read_bytes", { file });
  assert(meta.local && meta.size > 0 && text.text && bytes.hex);
  for (const result of [text, bytes]) {
    assert.equal(result.size, meta.size);
    assert.equal(result.contentKey, meta.contentKey);
  }
  const symbols = await call("casc.galaxy.symbols", { file, query: "UnitCreate", limit: 100 });
  assert.equal(symbols.sha256, text.sha256);
  assert(symbols.items.some((item) => item.name === "UnitCreate"));
  const mounted = await call("casc.mount", {
    packages: ["mods/core.sc2mod"],
    kinds: ["catalogs", "strings"],
    locales: ["enUS"],
    maxFiles: 1000,
  });
  assert(mounted.selectedCount > 0);
  const assets = await call("browse.assets", { query: "Marine", limit: 3 });
  assert(assets.assets.some((item) => /marine/i.test(item.path)));
  const model = "mods/liberty.sc2mod/base.sc2assets/assets/units/terran/marine/marine.m3";
  const matches = await call("casc.search", {
    prefix: "mods/liberty.sc2mod",
    query: "marine.m3",
    limit: 100,
  });
  assert(matches.items.some((item) => item.local && item.path === model));
  const single = await call("assets.inspect", { file: model });
  const batch = await call("assets.inspect_many", { files: [model] });
  const mesh = await call("assets.measure", { file: model });
  const preview = await call("assets.preview", { file: model });
  assert.match(single.sha256, /^[0-9a-f]{64}$/i);
  for (const result of [batch.items[0], mesh, preview]) assert.equal(result.sha256, single.sha256);
  assert(mesh.vertices > 0 && mesh.triangles > 0);
  assert.equal(mesh.vertices, preview.vertexCount);
  assert.equal(mesh.triangles, preview.triangleCount);
  assert((await stat(preview.htmlFile)).size > 0);
}
