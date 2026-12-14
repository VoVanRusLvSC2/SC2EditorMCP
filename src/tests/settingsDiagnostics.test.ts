import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { gunzipSync } from "node:zlib";
import { Workspace } from "../core/workspace.js";
import { SettingsWorkspace } from "../modules/settings/workspace.js";
import { checkAttributes, inspectSettings } from "../modules/settings/diagnostics.js";
import { AttributesDocument } from "../modules/settings/attributes.js";
import { PlayersDocument } from "../modules/settings/players.js";
async function fixture(t: TestContext, player = "1", ai = "1") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "settings-check-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const bytes = gunzipSync(await fs.readFile("src/tests/fixtures/map-native/city/MapInfo.gz"));
  const p = new PlayersDocument(bytes);
  await fs.writeFile(path.join(root, "MapInfo"), bytes);
  const starts = p.startLocationIds
    .map((id) => '<ObjectPoint Type="StartLoc" Id="' + id + '"/>')
    .join("");
  await fs.writeFile(
    path.join(root, "Objects"),
    "<PlacedObjects>" + starts + '<ObjectUnit Player="' + player + '" Id="200"/></PlacedObjects>',
  );
  await fs.writeFile(
    path.join(root, "CustomAI"),
    '<AIData><Definition Id="D"><SourcePlayer Value="' + ai + '"/></Definition></AIData>',
  );
  return { settings: new SettingsWorkspace(new Workspace(root)), root, bytes };
}
test("Settings references include owners and literal AI players", async (t) => {
  const { settings } = await fixture(t);
  const r = await inspectSettings(settings, "references", { playerId: 1, limit: 1 });
  assert.equal(r.references?.total, 2);
  assert.equal(r.references?.nextOffset, 1);
});
test("Settings diagnose a missing AI player", async (t) => {
  const { settings } = await fixture(t, "1", "16");
  const r = await inspectSettings(settings, "validate", {});
  assert.ok(
    r.diagnostics.items.some((d) => d.component === "CustomAI" && d.code === "PLAYER_MISSING"),
  );
  assert.equal(r.passed, false);
});
test("Settings do not infer a dynamic owner from an expression", async (t) => {
  const { settings } = await fixture(t, "SomeExpression");
  const r = await inspectSettings(settings, "validate", {});
  assert.ok(r.unknown > 0);
  assert.equal(r.valid, null);
  assert.equal(r.errors, 0);
});
test("Settings invalid object owner is a concrete issue", async (t) => {
  const { settings } = await fixture(t, "18");
  const r = await inspectSettings(settings, "validate", {});
  assert.ok(r.diagnostics.items.some((d) => d.code === "PLAYER_INVALID"));
});
test("Settings validates registered start point identities", async (t) => {
  const { settings, root } = await fixture(t);
  await fs.writeFile(path.join(root, "Objects"), "<PlacedObjects/>");
  assert.ok(
    (await inspectSettings(settings, "validate", {})).diagnostics.items.some(
      (d) => d.code === "START_LOCATION_MISSING",
    ),
  );
});
test("Staged CustomAI takes precedence over disk", async (t) => {
  const { settings } = await fixture(t);
  await settings.workspace.applyRawTransaction(
    ["CustomAI"],
    () =>
      new Map([
        ["CustomAI", '<AIData><Definition Id="D"><TargetPlayer Value="15"/></Definition></AIData>'],
      ]),
    { dryRun: false, stage: true },
  );
  const r = await inspectSettings(settings, "references", { playerId: 15 });
  assert.equal(r.components.CustomAI, "draft");
  assert.equal(r.references?.total, 1);
});
test("Settings impact predicts a disabled owner without staging bytes", async (t) => {
  const { settings, bytes, root } = await fixture(t);
  const result = await inspectSettings(
    settings,
    "impact",
    {},
    { op: "player.set", playerId: 1, patch: { control: "None" } },
  );
  assert.equal(result.affected, 2);
  assert.equal(result.after?.control, "None");
  assert.ok(result.requiresReview);
  assert.deepEqual(await fs.readFile(path.join(root, "MapInfo")), bytes);
  assert.deepEqual(settings.workspace.binary.draftFiles(), []);
});
test("Settings impact rejects an unregistered proposed start", async (t) => {
  const { settings } = await fixture(t);
  await assert.rejects(
    inspectSettings(
      settings,
      "impact",
      {},
      { op: "player.set", playerId: 1, patch: { startLocation: 12345 } },
    ),
    /START_LOCATION_NOT_REGISTERED/,
  );
});
test("Settings flags missing values without guessing external enum identities", () => {
  const doc = new AttributesDocument(
    '<Attributes><Attribute><Id Value="1"/><Type Value="Global"/><Value><Id Value="2"/></Value><Default><Slot Id="Global"/><Value Id="9"/></Default></Attribute><Variant><Id Value="3"/><Attribute Id="1" Namespace="999"><Default><Slot Id="Global"/><Value Id="9"/></Default></Attribute></Variant></Attributes>',
  );
  assert.deepEqual(
    checkAttributes(doc).map((d) => d.code),
    ["DEFAULT_VALUE_MISSING"],
  );
});
test("Settings identifies repeated variant default slots", () => {
  const entry = '<Default><Slot Id="1"/><Value Id="2"/></Default>';
  const doc = new AttributesDocument(
    '<Attributes><Variant><Id Value="3"/><Attribute Id="5" Namespace="999">' +
      entry +
      entry +
      "</Attribute></Variant></Attributes>",
  );
  assert.ok(checkAttributes(doc).some((d) => d.code === "DUPLICATE_DEFAULT_SLOT"));
});

test("Absent owner in a preserved campaign is advisory while invalid IDs are errors", async (t) => {
  const { settings } = await fixture(t, "15");
  const r = await inspectSettings(settings, "validate", {});
  assert.ok(
    r.diagnostics.items.some((d) => d.code === "PLAYER_MISSING" && d.severity === "warning"),
  );
  assert.equal(r.errors, 0);
});
