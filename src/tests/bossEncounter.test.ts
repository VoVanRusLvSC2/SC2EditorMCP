import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { runInNewContext } from "node:vm";
import { Workspace } from "../core/workspace.js";
import { DataWorkspace } from "../modules/data/workspace.js";
import { TriggerWorkspace } from "../modules/trigger/workspace.js";
import { PlacementDocument } from "../modules/placement/document.js";
import { bossSchema } from "../modules/trigger/recipes/boss.js";
import { inspectCatalog } from "../modules/data/encounterCatalog.js";
import { research, timingEvidence, dependencyFile } from "../integrations/encounter.js";
import { GalaxyDocument } from "../modules/script/document.js";
import { compareNativeCalls, indexAiDeclarations } from "../modules/script/aiNatives.js";
import { reviewHookups, reviewProfile } from "../mcp/uiHookups.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import { isolationReview } from "../modules/data/isolation.js";

const args = {
  prefix: "Intake",
  bossObjectId: 8,
  heroObjectId: 1,
  spawnPointId: 257,
  ability: "Pulse",
  reinforcement: "Guard",
  portrait: "Assets/Textures/bar.dds",
  title: "Warden",
};
const objects =
  '<PlacedObjects Version="27"><ObjectUnit Id="1" Position="1,2,0" UnitType="Hero" Player="1"/><ObjectUnit Id="8" Position="3,4,0" UnitType="Guard" Player="2" Other="preserve"/><ObjectPoint Id="257" Position="5,6,0" Type="Normal" Name="Spawn"/></PlacedObjects>';
const swap = {
  op: "retypeUnit",
  objectId: 8,
  owner: 2,
  from: "Guard",
  to: "Warden",
  sourceKey: "Unit/Warden",
} as const;
test("boss placement keeps the exact ID, owner, position and opaque bytes", () => {
  const doc = new PlacementDocument(objects);
  doc.apply([swap]);
  assert.equal(doc.source, objects.replace('UnitType="Guard"', 'UnitType="Warden"'));
  assert.throws(() => doc.apply([swap]), /SOURCE_MISMATCH/);
  for (const bad of [{ owner: 1 }, { objectId: 257 }, { to: "not valid" }, { from: "Other" }]) {
    const candidate = new PlacementDocument(objects);
    assert.throws(() => candidate.apply([{ ...swap, ...bad }]), /SOURCE_MISMATCH/);
    assert.equal(candidate.source, objects);
  }
});
test("encounters require distinct roles, reachable radii and descending thresholds", () => {
  for (const bad of [
    { player: 2 },
    { first: 20 },
    { heroObjectId: 8 },
    { castRadius: 14, engageRadius: 5 },
    { barId: 0 },
  ])
    assert.equal(bossSchema.safeParse({ ...args, ...bad }).success, false);
});
test("the optional comparison keeps layout validation unchanged", async () => {
  const schema = await SchemaRegistry.loadBundled();
  const baseline = JSON.stringify(schema.getFrameType("UnitButton"));
  const report = reviewHookups(schema, "UnitButton", ["InfoLabel"]);
  assert.equal(report.rows.length, 4);
  assert.equal(report.rows.filter((r) => r.presentLocally).length, 1);
  assert.ok(report.rows.every((r) => r.differs));
  assert.equal(reviewHookups(schema).rows.length, 17);
  assert.equal(
    reviewHookups(schema, "ProgressBar").progressProperties.filter((p) => p.schemaReadOnly).length,
    3,
  );
  assert.equal(JSON.stringify(schema.getFrameType("UnitButton")), baseline);
});
test("AI index merges identical prototypes, tracks include provenance and refuses conflicting declarations", () => {
  const a = {
    file: "mods/core.sc2mod/base.sc2data/triggerlibs/ai.galaxy",
    text: "native int Pick (unit u);",
  };
  const b = { ...a, file: a.file.replace("ai.galaxy", "tactical/tacticalai.galaxy") };
  const rows = indexAiDeclarations([a, b], new Set([b.file]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].linked, true);
  assert.deepEqual(rows[0].includes, ["triggerlibs/ai", "triggerlibs/tactical/tacticalai"]);
  assert.equal(indexAiDeclarations([a])[0].linked, undefined);
  assert.throws(
    () => indexAiDeclarations([a, { ...b, text: "native int Pick (int u);" }]),
    /SIGNATURE_CONFLICT/,
  );
});
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-encounter-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  await fs.mkdir(path.join(root, "Base.SC2Data/GameData"), { recursive: true });
  await fs.mkdir(path.join(root, "enUS.SC2Data/LocalizedData"), { recursive: true });
  await fs.writeFile(
    path.join(root, "Base.SC2Data/GameData/UnitData.xml"),
    '<Catalog><CUnit id="Guard"/><CUnit id="Hero"/><CUnit id="Warden"><AbilArray Link="Pulse"/></CUnit><CAbilEffectInstant id="Pulse"/><CAbilAttack id="attack"/></Catalog>',
  );
  await fs.writeFile(
    path.join(root, "Base.SC2Data/GameData.xml"),
    '<Includes><Catalog path="GameData/UnitData.xml"/></Includes>',
  );
  await fs.writeFile(path.join(root, "Triggers"), "<TriggerData><Root/></TriggerData>");
  const doc = new PlacementDocument(objects);
  doc.apply([swap]);
  await fs.writeFile(path.join(root, "Objects"), doc.source);
  const ws = new Workspace(root),
    data = new DataWorkspace(ws),
    tr = new TriggerWorkspace(ws, undefined, data);
  return { root, ws, data, tr };
}
test("a partial usage graph distinguishes catalog ownership, shared links and GUI callers", async (t) => {
  const { data } = await fixture(t);
  const report = await data.referenceQuery({ id: "Pulse", domain: "Abil", direction: "incoming" });
  const row = report.items.find((r) => r.object === "CUnit:Warden")!;
  assert.ok(row);
  const owner = { object: row.object, path: row.path, file: row.file };
  const input = { id: "Pulse", domain: "Abil", owner };
  const caller = { ...row, object: "Param:A", rewrite: "xmlValue" as const };
  const single = isolationReview({ ...report, items: [row, caller] }, input);
  assert.equal(single.decision, "single_observed_owner");
  assert.equal(single.externalUses, 1);
  assert.equal(single.safeToEditInPlace, false);
  assert.equal(
    isolationReview({ ...report, items: [row, { ...row, object: "CUnit:Guard" }] }, input).decision,
    "shared",
  );
  assert.equal(
    isolationReview({ ...report, items: [row], truncated: true }, input).decision,
    "unknown",
  );
  assert.equal(
    isolationReview(report, { ...input, owner: { ...owner, path: "Missing" } }).selected,
    undefined,
  );
});
test("ModKit resolves exact owner indexes and detects a second owner without rewriting the map", async (t) => {
  const { data, root } = await fixture(t);
  const field = { object: "CUnit:Warden", path: "CUnit:Warden.AbilArray@Link" };
  const read = async () =>
    JSON.parse(JSON.stringify(await inspectCatalog(data, "Abil", "Pulse", "graph", field)));
  const initial = await read();
  if (dependencyFile("modkit.cjs").state === "missing") {
    assert.equal(initial.state, "missing");
    return;
  }
  assert.equal(initial.isolation?.state, "ready", JSON.stringify(initial));
  assert.equal(initial.isolation.cloneRequired, false);
  assert.deepEqual(initial.isolation.rewireFieldPaths, [["AbilArray", "0", "Link"]]);
  const file = path.join(root, "Base.SC2Data/GameData/UnitData.xml");
  const xml = (await fs.readFile(file, "utf8")).replace(
    '<CUnit id="Guard"/>',
    '<CUnit id="Guard"><AbilArray Link="Pulse"/></CUnit>',
  );
  await fs.writeFile(file, xml);
  const updated = await read();
  assert.equal(updated.isolation.cloneRequired, true);
  assert.equal(updated.isolation.otherReferrers[0].entityId, "Guard");
  await fs.writeFile(
    path.join(root, "enUS.SC2Data/LocalizedData/GameStrings.txt"),
    "Unit/Name/Warden=Gate Keeper\n",
  );
  const card = await inspectCatalog(data, "Unit", "Warden");
  assert.equal("card" in card && (card.card as { name: string }).name, "Gate Keeper");
  assert.equal("card" in card && JSON.stringify(card.card).includes("Pulse"), true);
  assert.equal(await fs.readFile(file, "utf8"), xml);
});

test("historical comparisons are optional, bounded and do not conflate timing sources", async () => {
  const schema = await SchemaRegistry.loadBundled();
  const page = reviewProfile(schema, undefined, undefined, {
    section: "hookups",
    limit: 1,
    offset: 0,
    differencesOnly: true,
  });
  const calls = compareNativeCalls(
    new GalaxyDocument('void Tick(){ AIGetTime(); AIGetTime(1); DebugString(Join("x,y", "a")); }'),
  );
  if (research().state === "missing") {
    assert.equal(page.rows.length, 0);
    assert.equal(calls.state, "missing");
    return;
  }
  assert.equal(page.rows.length, 1);
  assert.equal("examined" in page && page.examined, 2556);
  assert.equal("next" in page && page.next, 1);
  assert.equal(calls.compared, 3);
  assert.equal(calls.mismatches, 1);
  assert.equal(calls.examples?.[0].name, "AIGetTime");
  assert.deepEqual(timingEvidence(1.5).samples, []);
  assert.deepEqual(
    timingEvidence(0.25, "TriggerAddEventTimePeriodic").samples?.[0].gapLoopsHistogram,
    { "4": 251 },
  );
  assert.notDeepEqual(
    timingEvidence(0.07, "Wait").samples?.[0].gapLoopsHistogram,
    timingEvidence(0.07, "buff Period").samples?.[0].gapLoopsHistogram,
  );
});

test("editable encounter survives regeneration, handles a double threshold, honors Data cooldown, cleans up and restarts", async (t) => {
  const { tr, ws } = await fixture(t);
  await assert.rejects(tr.recipeBoss({ ...args, enemy: 3 }), /OWNER_MISMATCH/);
  const plan = await tr.recipeBoss(args);
  assert.equal(plan.nativeProfile?.issueCount, 0);
  await tr.applyPlan(plan.planId, false, true);
  await tr.generateRuntime(false, true);
  const galaxy = (await ws.readRaw("MapScript.galaxy")).text;
  assert.match(galaxy, /TriggerAddEventTimePeriodic\(gt_IntakeEncounter, 0\.2500, c_timeGame\)/);
  assert.doesNotMatch(galaxy, /GameOver\(|Wait\(/);
  const body = galaxy
    .split("bool gt_IntakeEncounter_Func (bool testConds, bool runActions) {")[1]
    ?.split("void gt_IntakeEncounter_Init")[0];
  assert.ok(body);
  let hp = 100,
    dist = 20,
    boss = true,
    hero = true,
    bar = false,
    disabled = false,
    spawns = 0,
    casts = 0,
    cd = 0,
    removed = 0;
  const env = {
    gv_IntakePhase: 0,
    gv_IntakeGuardA: null,
    gv_IntakeGuardB: null,
    UnitFromId: (n: number) => n,
    PointFromId: (n: number) => n,
    UnitIsAlive: (n: number) => (n === 8 ? boss : n === 1 ? hero : true),
    UnitGetPosition: () => 0,
    DistanceBetweenPoints: () => dist,
    UnitOrderCount: () => 1,
    c_unitPropLifeMax: 1,
    c_unitPropCurrent: true,
    c_unitPropLifePercent: 2,
    c_unitCreateIgnoreBirth: 1,
    c_orderQueueReplace: 1,
    UnitGetPropertyFixed: (_: number, k: number) => (k === 1 ? 100 : hp),
    PlayerGroupSingle: () => 1,
    FixedToInt: Math.floor,
    StringExternal: () => "",
    libNtve_gf_DisplayBossBar: () => {
      bar = true;
    },
    libNtve_gf_SetBossBarBoss: () => {},
    libNtve_gf_ShowHideBossBar: () => {
      bar = false;
    },
    UnitCreate: () => {
      spawns++;
    },
    UnitLastCreated: () => spawns + 10,
    UnitRemove: () => {
      removed++;
    },
    UnitAbilityGetCooldown: () => cd,
    UnitIssueOrder: (_: number, order: string) => {
      if (order === "Pulse") {
        casts++;
        cd = 8;
      }
    },
    Order: (x: string) => x,
    OrderTargetingUnit: (x: string) => x,
    AbilityCommand: (x: string) => x,
    TriggerGetCurrent: () => 1,
    TriggerEnable: () => {
      disabled = true;
    },
  };
  // Run only the locally generated, synthetic fixture's JS-compatible function body.
  const tick = () =>
    runInNewContext("(function(runActions){" + body + ")(true)", env, { timeout: 1000 });
  tick();
  assert.equal(bar, false);
  dist = 4;
  tick();
  assert.equal(bar, true);
  hp = 25;
  tick();
  tick();
  assert.equal(spawns, 2);
  assert.equal(casts, 1);
  assert.equal(env.gv_IntakePhase, 3);
  hp = 80;
  tick();
  hp = 5;
  tick();
  assert.equal(spawns, 2);
  hero = false;
  tick();
  assert.equal(bar, false);
  assert.equal(removed, 2);
  assert.equal(env.gv_IntakePhase, 0);
  hero = true;
  hp = 100;
  tick();
  assert.equal(bar, true);
  hp = 60;
  tick();
  assert.equal(spawns, 3);
  boss = false;
  tick();
  assert.equal(disabled, true);
  assert.equal(removed, 3);
  assert.equal(bar, false);
});
