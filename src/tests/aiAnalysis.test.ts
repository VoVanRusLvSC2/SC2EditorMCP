import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import { AiSchemaRegistry } from "../modules/ai/schemaRegistry.js";
import { AiWorkspace } from "../modules/ai/workspace.js";
import { analyzeAi, planAi, accumulate } from "../modules/ai/analysis.js";

async function setup(t: TestContext, fields: string, extra = "") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ai-analysis-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  await fs.writeFile(
    path.join(root, "CustomAI"),
    '<AIData><Definition Id="D"><Wave Id="W">' +
      fields +
      "</Wave></Definition>" +
      extra +
      "</AIData>",
  );
  await fs.writeFile(
    path.join(root, "ComponentList.SC2Components"),
    "<Components/>".replace("/>", "></Components>"),
  );
  return new AiWorkspace(
    new Workspace(root, await SchemaRegistry.loadBundled()),
    await AiSchemaRegistry.load(),
  );
}
for (const field of [
  '<DiffLevel Value=""/>',
  '<Duration Value="0x1"/>',
  "<Time> </Time>",
  '<Step><Time Value="?"/></Step>',
  '<Arrival Value=" "/><Arrival Value="2"/>',
  '<EditorDelay Value="Infinity"/>',
]) {
  test("AI rejects invalid numeric fields " + field, async (t) => {
    const ai = await setup(t, field);
    assert.ok((await ai.validate()).diagnostics.some((d) => d.code === "AI_NUMBER_INVALID"));
  });
}
test("AI owner uncertainty preserves unconfirmed foreign fields", async (t) => {
  const ai = await setup(t, '<Active Value="1"/><Foreign x="1"/>');
  const report = await ai.validate();
  assert.equal(report.valid, true);
  assert.ok(report.diagnostics.some((d) => d.code === "AI_PROPERTY_OWNER"));
});
test("AI distinguishes same names across definitions and ambiguous bare links", async (t) => {
  const ai = await setup(t, "", '<Definition Id="Other"><Wave Id="W"/></Definition>');
  ai.references.triggerBindings = async () => [
    {
      file: "Triggers",
      sourcePath: "ref",
      runtimeOverride: false,
      referenceKind: "aidefwave",
      value: "W",
    },
  ];
  const result = await analyzeAi(ai, "references", {});
  assert.equal(result.bindings?.items[0].status, "ambiguous");
  assert.ok((await ai.validate()).diagnostics.some((d) => d.code === "AI_TRIGGER_WAVE_AMBIGUOUS"));
});
test("AI edit targets a specific occurrence of a repeated wave name", async (t) => {
  const ai = await setup(
    t,
    '<Time Value="1"/>',
    '<Definition Id="Other"><Wave Id="W"><Time Value="2"/></Wave></Definition>',
  );
  await ai.apply({
    dryRun: false,
    operations: [
      {
        op: "wave.update",
        wave: { id: "W", occurrence: 1 },
        properties: { Time: 7 },
        allowUnconfirmedStructure: true,
      },
    ],
  });
  assert.deepEqual(
    (await ai.open()).document.toIR(ai.schema).waves.map((w) => w.properties.Time),
    ["1", "7"],
  );
});
test("AI aggregation keeps malformed counts unknown", async (t) => {
  const ai = await setup(
    t,
    '<CreateUnits><Unit Type="Test" Count="2"/><Unit Type="Test" Count="3"/><Unit Type="Other" Count="?"/></CreateUnits>',
  );
  const r = await analyzeAi(ai, "inspect", {});
  assert.deepEqual(r.waves?.items[0].army, { counts: { Test: 5 }, knownTotal: 5, unknown: 1 });
  assert.ok(
    (await ai.validate()).diagnostics.some((d) => d.code === "AI_COMPOSITION_QUANTITY_INVALID"),
  );
});
test("AI schedule does not turn a delay into an absolute spawn", async (t) => {
  const ai = await setup(t, '<EditorDelay Value="5"/><Duration Value="2.5"/>');
  const r = await analyzeAi(ai, "schedule", {});
  assert.ok("items" in r);
  assert.equal(r.items?.[0].explicitTime, null);
  assert.equal(r.items?.[0].fields.Duration, 2.5);
});
test("AI lane projection retains skipped, inactive and absent positions", () => {
  const a = { active: true, flags: 0, delta: 2 };
  assert.deepEqual(
    accumulate({ rows: [[a, a], [{ ...a, flags: 8 }], [{ ...a, active: false }, a]] }).totals,
    [[2, 2], [2], [2, 4]],
  );
});
test("AI lane projection resumes only supplied prior positions", () => {
  assert.deepEqual(
    accumulate({
      previous: [9],
      rows: [
        [
          { active: true, flags: 0, delta: 1 },
          { active: true, flags: 0, delta: 2 },
        ],
      ],
    }).totals,
    [[10, 2]],
  );
});
const operation = {
  op: "wave.update",
  wave: "W",
  properties: { Time: 12 },
  allowUnconfirmedStructure: true,
} as const;
test("AI plan retains legacy problems, defends drafts and preserves opaque XML", async (t) => {
  const ai = await setup(t, '<Duration Value="?"/><Other x="x"/><Time Value="2"/>');
  const before = (await ai.open()).document.source;
  const plan = await planAi(ai, { operations: [operation] });
  assert.equal((await ai.open()).document.source, before);
  await ai.apply(plan.apply);
  assert.equal((await ai.open()).document.source, before.replace('Value="2"', 'Value="12"'));
  await assert.rejects(ai.apply(plan.apply), /STALE_SOURCE/);
});
test("AI altered invalid scalar aborts the whole operation group", async (t) => {
  const ai = await setup(t, '<Duration Value="?"/>');
  const before = (await ai.open()).document.source;
  await assert.rejects(
    ai.apply({
      dryRun: false,
      operations: [operation, { ...operation, properties: { Duration: "bad" } }],
    }),
    /validation failed/,
  );
  assert.equal((await ai.open()).document.source, before);
  assert.equal((await ai.open()).staged, false);
});
