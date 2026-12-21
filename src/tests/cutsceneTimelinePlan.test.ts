import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { CutsceneDocument } from "../modules/cutscene/document.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { validateCutscene } from "../modules/cutscene/validator.js";
import { timelineView, timeline } from "../modules/cutscene/timeline.js";
import { planTimeline } from "../modules/cutscene/timelinePlan.js";
const schema = await CutsceneSchemaRegistry.load();
const file = "Example.SC2Cutscene";
function scene(content: string) {
  return new CutsceneDocument(
    '<CutsceneState cutsceneVersion="1.3"><CCutsceneNodeActor guid="10"><CCutsceneNodeAnimLayer guid="11" name="Layer">' +
      content +
      '</CCutsceneNodeAnimLayer><Future key="keep"/></CCutsceneNodeActor></CutsceneState>',
    file,
  );
}
const clip = (guid: string, attrs: string) =>
  '<CCutsceneElementAnim guid="' + guid + '" ' + attrs + "/>";
const first = clip("1", 'start="5" duration="10"');
const linked = clip("2", 'start="15" duration="2" startLinkGuid="1" startLinkAttachToPoint="2"');
async function setup(t: TestContext, content = first + linked) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "timeline-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.writeFile(path.join(root, file), scene(content).source);
  return new CutsceneWorkspace(root, schema);
}
for (const [attrs, code] of [
  ['duration="??"', "TIMELINE_LINK_NUMBER"],
  ['duration=""', "TIMELINE_LINK_NUMBER"],
  ['startLinkGuid="1"', "TIMELINE_LINK_CYCLE"],
  ['duration="-5"', "NEGATIVE_TIME"],
]) {
  test("Cutscene validation rejects " + attrs, () => {
    const r = validateCutscene(scene(clip("1", attrs)), schema);
    assert.equal(r.valid, false);
    assert.ok(r.diagnostics.some((d) => d.code === code));
  });
}
test("Mutual link cycles do not hide an unrelated track", () => {
  const d = scene(
    clip("1", 'startLinkGuid="2"') + clip("2", 'startLinkGuid="1"') + clip("3", 'start="21"'),
  );
  const r = timeline(d, schema);
  assert.ok(r.issues.some((i) => i.code === "TIMELINE_LINK_CYCLE"));
  assert.equal(r.times.get(d.resolve({ guid: "3" }).id)?.start, 21);
});
test("Inspection resolves anchors without mutating the parsed document", () => {
  const d = scene(first + linked.replace('start="15"', 'start="2"')),
    snapshot = JSON.stringify(d.nodes);
  assert.equal(timeline(d, schema).times.get(d.resolve({ guid: "2" }).id)?.start, 15);
  assert.equal(JSON.stringify(d.nodes), snapshot);
});
test("Missing external target does not become an invented timestamp", () => {
  const d = scene(linked);
  assert.ok(validateCutscene(d, schema).valid);
  assert.equal(timeline(d, schema).times.has(d.resolve({ guid: "2" }).id), false);
});
test("Only overlapping interiors conflict on one track", () => {
  assert.equal(timelineView(scene(first + linked), schema, "conflicts").total, 0);
  assert.equal(
    timelineView(scene(first + clip("2", 'start="8" duration="3"')), schema, "conflicts").total,
    1,
  );
});
test("Unobserved parent and missing identity remain explicit warnings", () => {
  const d = scene("<CCutsceneElementBookmark/>");
  assert.ok(timeline(d, schema).issues.some((i) => i.code === "TIMELINE_PARENT_UNOBSERVED"));
  assert.ok(timeline(d, schema).issues.some((i) => i.code === "TIMELINE_GUID_MISSING"));
});
test("Group shift moves a linked pair exactly once and protects effective draft", async (t) => {
  const w = await setup(t);
  const p = await planTimeline(w, { file, guids: ["1", "2"], shiftTicks: 8 });
  assert.deepEqual(
    p.affected.map((a) => a.after.start),
    [13, 23],
  );
  assert.equal((await w.open(file)).staged, false);
  assert.ok(p.apply);
  await w.apply(file, p.apply.operations, p.apply);
  const staged = await w.open(file);
  assert.ok(staged.source.includes('<Future key="keep"/>'));
  assert.ok(staged.source.includes('start="23"'));
  await assert.rejects(w.apply(file, p.apply.operations, p.apply), /STALE_SOURCE/);
});
test("Standalone linked shift updates the distance", async (t) => {
  const p = await planTimeline(await setup(t), { file, guids: ["2"], shiftTicks: 7 });
  assert.equal(p.affected[0].after.start, 22);
});
test("Duration plan reports indirect movement of a follower", async (t) => {
  const p = await planTimeline(await setup(t), { file, guids: ["1"], durationTicks: 30 });
  assert.ok(p.affected.some((i) => !i.selected && i.after.start === 35));
});
test("Group shift refuses locked, negative and ambiguous edits", async (t) => {
  const w = await setup(t, first + clip("2", 'lockedToEnd="1"'));
  for (const guids of [["1"], ["2"], ["1", "1"]])
    await assert.rejects(planTimeline(w, { file, guids, shiftTicks: -8 }));
  assert.ok(!(await w.open(file)).staged);
});
test("Keyframe shift updates handle times and preserves curve values", async (t) => {
  const w = await setup(
    t,
    '<CCutsceneElementPropertyCurve guid="8" start="12" time="12.5" value="6" curveInValue="10,4"/>',
  );
  const p = await planTimeline(w, { file, guids: ["8"], shiftTicks: 10 });
  assert.ok(p.apply);
  await w.apply(file, p.apply.operations, p.apply);
  const d = (await w.open(file)).document;
  assert.equal(timelineView(d, schema, "curves").total, 1);
  assert.equal(d.resolve({ guid: "8" }).attrs.curveInValue, "20,4");
  assert.equal(d.resolve({ guid: "8" }).attrs.time, "22.5");
});
test("Old error survives unrelated change, new error rolls back group", async (t) => {
  const w = await setup(t, first + clip("2", 'duration="?"'));
  const p = await planTimeline(w, { file, guids: ["1"], shiftTicks: 1 });
  assert.ok(p.apply);
  const result = await w.apply(
    file,
    [
      ...p.apply.operations,
      {
        op: "property.set",
        object: { guid: "2" },
        path: "@duration",
        value: "invalid",
        allowUnknown: true,
      },
    ],
    { dryRun: false, stage: true },
  );
  assert.equal(result.accepted, false);
  assert.ok(!(await w.open(file)).staged);
});

test("unknown anchors are reported on direct and indirect clips without losing an independent track", () => {
  const target = "5707838880599711187";
  const d = scene(
    clip("1", 'start="5" duration="10" startLinkGuid="' + target + '"') +
      linked +
      clip("3", 'start="55" duration="3"'),
  );
  const source = d.source;
  const r = timelineView(d, schema, "inspect");
  assert.deepEqual(r.unresolvedTiming, { events: 2, affectedByMissingAnchors: 2 });
  for (const id of ["1", "2"]) {
    const row = r.items.find((item) => "guid" in item && item.guid === id);
    assert.ok(row && "unresolvedAnchors" in row);
    assert.deepEqual(row.unresolvedAnchors, [target]);
    assert.equal(row.start, null);
  }
  assert.equal(d.source, source);
  assert.equal(timeline(d, schema).times.get(d.resolve({ guid: "3" }).id)?.start, 55);
});
test("A native curve key serialized with only time moves once and retains its representation", async (t) => {
  const keys = '<CCutsceneElementPropertyCurve guid="1" value="0" time="0"/>' +
    '<CCutsceneElementPropertyCurve guid="2" value="3" time="500"/>';
  assert.equal(timelineView(scene(keys), schema, "conflicts").total, 0);
  const plan = await planTimeline(await setup(t, keys), { file, guids: ["2"], shiftTicks: 100 });
  assert.equal(plan.affected[0].before.start, 500);
  assert.equal(plan.affected[0].after.start, 600);
  assert.deepEqual(plan.apply?.operations.map(op => op.op === "property.set" ? [op.path, op.value] : op.op), [["@time", 600]]);
});
