import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Workspace } from "../core/workspace.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import { AiSchemaRegistry } from "../modules/ai/schemaRegistry.js";
import { AiWorkspace } from "../modules/ai/workspace.js";
import { analyzeAi, planAi, accumulate, planStrategy } from "../modules/ai/analysis.js";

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

const step =
  '<Step Type="Wave" Id="1" Text="Example"><Unit Type="Test"><Count DiffLevel="1" Value="2"/><Count DiffLevel="2" Value="3"/></Unit><Time Type="Arrival" Trigger="X"><Duration DiffLevel="2" Value="90"/></Time><Point Type="Waypoint" Id="12"/><Extra future="keep"/></Step>';
const patch = {
  op: "step.update",
  definition: "B",
  wave: "1",
  type: "Test",
  field: "Count",
  diffLevel: 2,
  value: 4,
} as const;
test("Nova steps separate difficulty levels, time types and references", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B"><RepeatWaves Value="3"/>' + step + "</Definition>",
  );
  const r = await analyzeAi(ai, "schedule", { definition: "B", wave: "1" });
  assert.ok("items" in r);
  assert.deepEqual(
    r.items[0].byDifficulty?.map((d) => d.army.knownTotal),
    [2, 3],
  );
  assert.equal(r.items[0].byDifficulty?.[1].times[0].value, 90);
  assert.equal(r.items[0].repeatWaves, "3");
  assert.equal(r.items[0].cost, null);
  const ref = await analyzeAi(ai, "references", { definition: "B" });
  assert.deepEqual(
    ref.links?.items.map((l) => l.kind),
    ["trigger", "point", "unit"],
  );
  assert.ok((await ai.validate()).valid);
});
test("Nova clone and row patch keep other levels and anonymous extensions intact", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' + step + '</Definition><Definition Id="C">' + step + "</Definition>",
  );
  const p = await planAi(ai, {
    operations: [
      { op: "step.clone", definition: "B", wave: "1", newId: "2" },
      { ...patch, wave: "2" },
    ],
  });
  await ai.apply(p.apply);
  const doc = (await ai.open()).document;
  assert.deepEqual(doc.toIR(ai.schema).definitions[1].waveIds, ["1", "2"]);
  assert.ok(
    doc.source.includes(step.replace('Id="1"', 'Id="2"').replace('Value="3"', 'Value="4"')),
  );
  assert.equal(doc.source.split(step).length, 3);
});
test("strategy redistributes native waves, preserves other levels and pins the draft", async (t) => {
  const mixed = step.replace(
    "<Time ",
    '<Unit Type="Medic"><Count DiffLevel="2" Value="1"/></Unit><Time ',
  );
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' + mixed + mixed.replace('Id="1"', 'Id="2"') + "</Definition>",
  );
  const args = {
    file: "CustomAI",
    definition: "B",
    diffLevel: 2,
    waves: [
      { wave: "1", total: 10, weights: { Medic: 2 }, duration: { type: "Arrival", value: 135 } },
      { wave: "2", total: 16 },
    ],
  };
  const plan = await planStrategy(ai, args);
  assert.deepEqual(
    plan.changes.map((c) => c.units.map((u) => u.after)),
    [
      [6, 4],
      [12, 4],
    ],
  );
  assert.ok("apply" in plan);
  assert.equal((await ai.open()).staged, false);
  await ai.apply(plan.apply);
  const xml = (await ai.open()).document.source;
  assert.match(xml, /DiffLevel="1" Value="2"/);
  assert.match(xml, /Value="135"/);
  assert.match(xml, /future="keep"/);
  await assert.rejects(ai.apply(plan.apply), /AI_STALE_SOURCE/);
  await assert.rejects(
    planStrategy(ai, { ...args, waves: [{ wave: "1", total: 1 }] }),
    /STRATEGY_TOTAL/,
  );
});
test("strategy checks planned costs, rejecting missing metrics and excess before apply", async (t) => {
  const ai = await setup(t, "", '<Definition Id="B">' + step + "</Definition>");
  const budget = { minerals: 300, vespene: 0, supply: 6 };
  const args = {
    file: "CustomAI",
    definition: "B",
    diffLevel: 2,
    waves: [{ wave: "1", total: 6, budget }],
  };
  await assert.rejects(planStrategy(ai, args), /COST_UNKNOWN/);
  const priced = new AiWorkspace(ai.workspace, ai.schema, {
    unitMetrics: async () => ({ minerals: 50, vespene: 0, supply: 1, provenance: ["fixture"] }),
  } as unknown as NonNullable<AiWorkspace["data"]>);
  assert.equal((await planStrategy(priced, args)).budgets[0].minerals, 300);
  budget.minerals = 299;
  await assert.rejects(planStrategy(priced, args), /OVER_BUDGET/);
  assert.equal((await ai.open()).staged, false);
});
test("Nova timing patch targets an existing duration only", async (t) => {
  const ai = await setup(t, "", '<Definition Id="B">' + step + "</Definition>");
  await ai.apply({
    operations: [{ ...patch, field: "Duration", type: "Arrival", value: 135 }],
    dryRun: false,
  });
  assert.ok((await ai.open()).document.source.includes(step.replace('"90"', '"135"')));
  await assert.rejects(ai.apply({ operations: [{ ...patch, diffLevel: 8 }] }), /AI_STEP_TARGET/);
});
test("Nova ambiguous rows cannot be overwritten by position", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' + step.replace('DiffLevel="1"', 'DiffLevel="2"') + "</Definition>",
  );
  await assert.rejects(ai.apply({ operations: [patch] }), /AI_STEP_TARGET/);
});
test("Nova malformed duration produces a field diagnostic", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' + step.replace('"90"', '""') + "</Definition>",
  );
  assert.ok(
    (await ai.validate()).diagnostics.some(
      (d) => d.code === "AI_NUMBER_INVALID" && d.path.includes("Arrival"),
    ),
  );
});

test("Nova GUI sibling Value and typed prefix guard definition renames", async (t) => {
  const ai = await setup(t, "", '<Definition Id="AB123456"/>');
  await fs.writeFile(
    path.join(ai.workspace.root, "Triggers"),
    '<TriggerData><Element Type="Param" Id="P"><Value>aiAB123456</Value><ValueType Type="aidef"/></Element></TriggerData>',
  );
  assert.ok((await ai.references.triggerBindings()).some((b) => b.value === "AB123456"));
  await assert.rejects(
    ai.apply({ operations: [{ op: "definition.rename", definition: "AB123456", newId: "Other" }] }),
    /AI_TRIGGER_EDITING_DISABLED/,
  );
});
test("A Nova point reference cannot resolve to itself", async (t) => {
  const ai = await setup(t, "", '<Definition Id="B">' + step + "</Definition>");
  assert.deepEqual(await ai.references.resolve("point", "12"), []);
});

test("Arrival filtering uses the same difficulty row for both bounds", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' +
      step.replace(
        '<Duration DiffLevel="2"',
        '<Duration DiffLevel="1" Value="10"/><Duration DiffLevel="2"',
      ) +
      "</Definition>",
  );
  assert.equal((await ai.query({ minTime: 20, maxTime: 80 })).waves?.length, 0);
  assert.equal((await ai.query({ minTime: 90, maxTime: 90 })).waves?.[0].personalityId, "B");
});
test("Per-level wave costs use known quantities without mixing difficulties", async (t) => {
  const ai = await setup(t, "", '<Definition Id="B">' + step + "</Definition>");
  ai.references.resolve = async () => [
    {
      kind: "unit",
      id: "Test",
      file: "Units.xml",
      source: "workspace",
      provenance: [],
      metrics: { minerals: 25, vespene: 0, supply: 1 },
    },
  ];
  const r = await analyzeAi(ai, "schedule", { definition: "B" });
  assert.ok("items" in r);
  assert.deepEqual(
    r.items[0].byDifficulty?.map((d) => d.cost?.minerals),
    [50, 75],
  );
});
test("A malformed point stays unresolved and does not crash reference search", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="B">' + step.replace('Id="12"', "") + "</Definition>",
  );
  const r = await analyzeAi(ai, "references", {});
  assert.ok(r.links?.items.some((l) => l.kind === "point" && l.status === "unresolved"));
});

test("ValueContext binds a shared native wave ID to the correct definition and protects its owner", async (t) => {
  const ai = await setup(
    t,
    "",
    '<Definition Id="DEADBEEF">' +
      step +
      '</Definition><Definition Id="AABBCCDD">' +
      step +
      "</Definition>",
  );
  await fs.writeFile(
    path.join(ai.workspace.root, "Triggers"),
    '<TriggerData><Element Type="Param" Id="P"><Value>1</Value><ValueType Type="aidefwave"/><ValueContext Value="aiAABBCCDD"/></Element></TriggerData>',
  );
  const result = await analyzeAi(ai, "references", { wave: "1" });
  assert.deepEqual(result.bindings?.items[0].definitions, ["AABBCCDD"]);
  assert.equal(result.bindings?.items[0].status, "resolved");
  assert.ok(!(await ai.validate()).diagnostics.some((d) => d.code === "AI_TRIGGER_WAVE_AMBIGUOUS"));
  await assert.rejects(
    ai.apply({
      operations: [{ op: "definition.delete", definition: "AABBCCDD", force: true }],
      validate: false,
    }),
    /AI_TRIGGER_EDITING_DISABLED/,
  );
  await ai.apply({ operations: [{ op: "definition.delete", definition: "DEADBEEF" }] });
});
test("A matching wave under a different owner cannot conceal a broken ValueContext", async (t) => {
  const ai = await setup(t, "", '<Definition Id="DEADBEEF">' + step + "</Definition>");
  await fs.writeFile(
    path.join(ai.workspace.root, "Triggers"),
    '<TriggerData><Element><Value>1</Value><ValueType Type="aidefwave"/><ValueContext Value="aiAABBCCDD"/></Element></TriggerData>',
  );
  assert.ok((await ai.validate()).diagnostics.some((d) => d.code === "AI_TRIGGER_WAVE_MISSING"));
});
