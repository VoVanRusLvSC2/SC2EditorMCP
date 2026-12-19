import test from "node:test";
import assert from "node:assert/strict";
import { exportInspection, inspectExport } from "../modules/editorLive/cutsceneInspection.js";
const source =
  '<CutsceneState><CCutsceneNodeActor guid="10"><CCutsceneNodeModelMaterial guid="21" modelMaterialType="Glaze" modelMaterialModel="Pulse"><CCutsceneElementModelMaterial guid="22" start="500" duration="100" anim="Stand"/></CCutsceneNodeModelMaterial></CCutsceneNodeActor><CCutsceneNodeLight guid="24" type="1" minimumLightLevel="2" range="10"/></CutsceneState>';
test("Live Cutscene export inspects a single validated snapshot without replaying the editor request", async () => {
  assert.deepEqual(await inspectExport(source, undefined), {});
  const at = await inspectExport(source, 550, { domain: "materials" });
  assert.equal(at.inspection?.items[0].active, true);
  assert.equal(at.inspection?.engineValidated, false);
  const after = await inspectExport(source, 550, { domain: "materials", time: 600 });
  assert.equal(after.inspection?.items[0].active, false);
  assert.equal(after.inspection?.sourceSha256, at.inspection?.sourceSha256);
  assert.equal(
    (await inspectExport(source, 550, { domain: "lighting", quality: 1 })).inspection?.items[0]
      .active,
    false,
  );
  await assert.rejects(inspectExport("<Other/>", 550, { domain: "lighting" }), /SOURCE_INVALID/);
  await assert.rejects(inspectExport(source, undefined, { domain: "lighting" }), /CLOCK_UNKNOWN/);
  assert.throws(() => exportInspection.parse({ domain: "materials", limit: 999 }));
});

test("inspection observes actor lifetime and explains broken gaze and attachment targets", async () => {
  const xml =
    '<CutsceneState><CCutsceneNodeActor guid="10"><CCutsceneElementObject guid="2" start="20" duration="100"/><CCutsceneNodeLookAt guid="3"><CCutsceneElementLookAt guid="4" lookAtGUID="41" duration="500"/></CCutsceneNodeLookAt><CCutsceneNodeAttachment guid="5"><CCutsceneElementAttachment guid="6" attachGuid="42" duration="500"/></CCutsceneNodeAttachment></CCutsceneNodeActor></CutsceneState>';
  const result = await inspectExport(xml, 120, { domain: "effects" });
  const gaze = result.inspection!.items.find((x) => x.id === "4")!;
  assert.equal(gaze.active, false);
  assert(gaze.issues.includes("LOOK_AT_TARGET_UNRESOLVED"));
  assert(
    result
      .inspection!.items.find((x) => x.id === "6")!
      .issues.includes("ATTACHMENT_TARGET_UNRESOLVED"),
  );
  assert(
    (await inspectExport(xml, 119, { domain: "effects" })).inspection!.items.find(
      (x) => x.id === "4",
    )!.active,
  );
});

test("retention checks the full export across pages and rejects missing, moved or duplicate effects", async () => {
  const expected = [{ id: "24", kind: "CCutsceneNodeLight", properties: { range: "10" } }];
  const ok = await inspectExport(source, 0, { domain: "lighting", offset: 20, expected });
  assert.equal(ok.passed, true);
  assert.equal(ok.inspection?.items.length, 0);
  for (const [xml, reason] of [
    [source.replace('range="10"', 'range="12"'), "attributes"],
    [source.replace('guid="24"', 'guid="25"'), "missing"],
    [
      source.replace("</CutsceneState>", '<CCutsceneNodeLight guid="24"/></CutsceneState>'),
      "ambiguous",
    ],
    [source.replace("CCutsceneNodeLight", "CCutsceneNodeFog"), "kind"],
  ]) {
    const result = await inspectExport(xml, 0, { domain: "lighting", expected });
    assert.equal(result.passed, false);
    assert.equal(result.inspection?.retention?.changes[0].reason, reason);
  }
  const moved = await inspectExport(source, 0, {
    domain: "lighting",
    expected: [{ ...expected[0], parent: "other" }],
  });
  assert.equal(moved.inspection?.retention?.changes[0].reason, "parent");
});
