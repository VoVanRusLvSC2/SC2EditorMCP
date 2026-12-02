import assert from "node:assert/strict";
import test from "node:test";
import { missionMaterialCatalog } from "../modules/mission/materialStyles.js";
import { StyleCatalog } from "../modules/placement/styleCatalog.js";

test("all bundled tileset textures have a description and a placement note", async () => {
  const catalog = new StyleCatalog();
  const { packs } = await catalog.read<{ packs: { id: string }[] }>("mcp_view/index.json");
  const notes = await catalog.read<Record<string, { description: string; use: string }>>(
    "style_rules/texture_descriptions.json",
  );
  for (const { id } of packs) {
    const pack = await catalog.pack(id);
    for (const texture of pack.texture_ids) {
      assert.ok(notes[texture]?.description && notes[texture]?.use, `${id}/${texture}`);
    }
  }
  const story = await missionMaterialCatalog({ tileSet: "HotS StoryMode" }, catalog);
  assert.deepEqual(story, { tileSet: "HotS StoryMode", items: [] });
  const inherited = await missionMaterialCatalog({ tileSet: "UmojaEx3" }, catalog);
  assert.equal(inherited.items.length, 8);
  assert.ok(inherited.items.some(row => row.roles.includes("floor")));
  await assert.rejects(catalog.read("mcp_view/.. /index.json"), /CATALOG_PATH_INVALID/);
});

test("material lookup distinguishes base flooring from loose rubble and unavailable assets", async () => {
  const catalog = new StyleCatalog();
  const floor = await missionMaterialCatalog({ tileSet: "Tarsonis", role: "floor", query: "yards" }, catalog);
  assert.deepEqual(floor.items.map(({ id }) => id), ["TarsonisConcrete"]);
  const quarry = await missionMaterialCatalog({ tileSet: "Tarsonis", role: "rock", query: "ballast" }, catalog);
  assert.deepEqual(quarry.items.map(({ id }) => id), ["TarsonisRubble"]);
  const unknown = await missionMaterialCatalog({ tileSet: "BlackopsLab_B" }, catalog);
  const missing = unknown.items.find(({ id }) => id === "BlackOpsLabB1");
  assert.equal(missing?.evidence, "CATALOG_ASSET_UNAVAILABLE");
  assert.deepEqual(missing?.roles, []);
});
