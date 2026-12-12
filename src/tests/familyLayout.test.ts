import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { catalogActivation } from "../modules/data/activation.js";
import { Workspace } from "../core/workspace.js";
import { exportFamilyLayout, familyLayoutSchema } from "../modules/optimizer/familyLayout.js";

test("family layout defaults to preview and accepts no executable or path override", () => {
  assert.deepEqual(familyLayoutSchema.parse({}), { dryRun: true });
  assert.equal(familyLayoutSchema.safeParse({ output: "../other" }).success, false);
});

test(
  "Data Helper exports mixed catalogs separately from saved sources",
  { skip: !process.env.SC2_DATA_HELPER_PROBE },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "family layout "));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const data = path.join(root, "Base.SC2Data/GameData");
    await fs.mkdir(data, { recursive: true });
    const unit = '<Catalog><CUnit id="Hero"/></Catalog>';
    await fs.writeFile(path.join(data, "UnitData.xml"), unit);
    await fs.writeFile(
      path.join(data, "ActorData.xml"),
      '<Catalog><CActorUnit id="Hero" unitName="Hero"/></Catalog>',
    );
    const workspace = new Workspace(root);
    const preview = await exportFamilyLayout(workspace, { dryRun: true });
    assert.equal(preview.dryRun, true);
    assert.deepEqual(await fs.readdir(root), ["Base.SC2Data"]);
    const result = await exportFamilyLayout(workspace, { dryRun: false });
    assert.deepEqual(result.catalogs, preview.catalogs);
    const out = workspace.resolveUserPath(result.output);
    const xml = await fs.readFile(path.join(out, "GameData/Unit/Hero/Hero.xml"), "utf8");
    assert.match(xml, /CUnit /);
    assert.match(xml, /CActorUnit /);
    assert.match(
      await fs.readFile(path.join(out, "GameData.xml"), "utf8"),
      /GameData\/Unit\/Hero\/Hero.xml/,
    );
    const activation = await catalogActivation((file) =>
      fs.readFile(path.join(out, "..", file), "utf8"),
    );
    assert.equal(activation.mode, "EXPLICIT_INCLUDES");
    assert.deepEqual([...activation.files], ["base.sc2data/gamedata/unit/hero/hero.xml"]);
    assert.equal(await fs.readFile(path.join(data, "UnitData.xml"), "utf8"), unit);
  },
);
