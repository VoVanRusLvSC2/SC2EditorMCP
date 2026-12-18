import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import { archiveBackendAvailable, packArchive } from "../archive/archiveAdapter.js";
import { liveFileDigest } from "../modules/editorLive/identity.js";
import { SavedCatalogOwners } from "../modules/editorLive/savedCatalogOwners.js";
import { DeclarationCache } from "../modules/editorLive/dataSnapshot.js";
import { withLiveCounters, type LiveCounters } from "../core/livePerformance.js";

const native = { skip: !archiveBackendAvailable() };
const one = '<Catalog><CEffectDamage id="Bolt"/><CUnit id="Guest"/><CUnit id="Other"/></Catalog>';
const two = '<Catalog><CWeapon id="Rifle"/><CUnit id="Guest"/></Catalog>';
async function fixture(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "live-owner-index-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "Test.SC2Map");
  const target = { archive, domain: "Unit" as const, windowId: "5", object: "Guest" };
  const cache = new SavedCatalogOwners();
  const save = async (sources: Record<string, string>) => {
    const folder = await fs.mkdtemp(path.join(dir, "Components-"));
    const game = path.join(folder, "Base.SC2Data", "GameData");
    await fs.mkdir(game, { recursive: true });
    for (const [name, source] of Object.entries(sources))
      await fs.writeFile(path.join(game, name + "Data.xml"), source);
    const next = folder + ".SC2Map";
    await packArchive(folder, next, { backup: false });
    await fs.copyFile(next, archive);
    return liveFileDigest(archive);
  };
  const query = async (hash: string, object = "Guest") => {
    const span: { live?: LiveCounters } = {};
    const match = await withLiveCounters(span, () => cache.find({ ...target, object }, hash));
    return { match, metrics: span.live! };
  };
  return { query, save };
}

test(
  "owner hints are shared across IDs, revised by bytes, and never decide ambiguous ownership",
  native,
  async (t) => {
    const { save, query } = await fixture(t);
    const first = await save({ Effect: one, Weapon: "<Catalog/>", Unit: "<Catalog/>" });
    const read = await query(first);
    assert.equal(read.match?.object, "Bolt");
    assert.equal(read.metrics.ownerFilesRead, 2);
    const second = await query(first, "Other");
    assert.equal(second.match?.domain, "Effect");
    assert.equal(second.metrics.ownerFilesRead, 0);
    assert.equal(second.metrics.ownerIndexHits, 1);
    const changed = await save({ Effect: one, Weapon: two });
    await assert.rejects(query(first), /LIVE_DATA_ARCHIVE_CHANGED/);
    assert.equal((await query(changed)).match, undefined);
    assert.equal((await query(changed)).match, undefined);
    const moved = await save({ Effect: "<Catalog/>", Weapon: two });
    assert.equal((await query(moved)).match?.object, "Rifle");
    const noAnchor = await save({ Effect: '<Catalog><CUnit id="Guest"/></Catalog>', Weapon: two });
    assert.equal((await query(noAnchor)).match, undefined);
    const malformed = await save({ Effect: one, Weapon: "<Catalog>" });
    await assert.rejects(query(malformed), /LIVE_DATA_XML_INVALID_CATALOG/);
    await assert.rejects(query(malformed), /LIVE_DATA_XML_INVALID_CATALOG/);
  },
);

test(
  "overflow of foreign identities falls back to fresh reads without losing later candidates",
  native,
  async (t) => {
    const { save, query } = await fixture(t);
    const rows = Array.from({ length: 8200 }, (_, i) => '<CUnit id="Item' + i + '"/>').join("");
    const hash = await save({ Effect: one.replace("<Catalog>", "<Catalog>" + rows) });
    for (const object of ["Guest", "Item8199"]) {
      const { match, metrics } = await query(hash, object);
      assert.equal(match?.object, "Bolt");
      assert.equal(metrics.ownerFilesRead, 1);
    }
  },
);

test("XML projections read exact indexed fields and keep malformed or oversized input out of cache", () => {
  const cache = new DeclarationCache();
  const xml =
    '<Catalog><CUnit id="U"><F index="1" value="one"/><F index="2" value="two"/></CUnit></Catalog>';
  const p = cache.view(xml);
  assert.deepEqual(p.fields("Unit", "U", ["F[2]", "Missing"]), [
    { path: "F[2]", xml: '<F index="2" value="two"/>' },
    { path: "Missing", xml: null },
  ]);
  assert.equal(cache.view(xml), p);
  assert.throws(() => cache.view(xml + "<Catalog/>"), /INVALID_CATALOG/);
  assert.throws(() => cache.view("<Root/>"), /INVALID_CATALOG/);
  assert.throws(() => cache.view("x".repeat(1024 * 1024 + 1)), /BUFFER_BOUND/);
  const large = xml.replace("two", "x".repeat(16500));
  assert.throws(() => cache.view(large).fields("Unit", "U", ["F[2]"]), /FIELD_OUTPUT_BOUND/);
  const many = "<Catalog>" + "<CUnit/>".repeat(14000) + "</Catalog>";
  assert.notEqual(cache.view(many), cache.view(many));
  assert.equal(cache.view(xml), p);
});
