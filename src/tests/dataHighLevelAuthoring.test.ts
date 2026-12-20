import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { Workspace } from "../core/workspace.js";
import { DataWorkspace } from "../modules/data/workspace.js";
import { registerDataTools } from "../modules/data/tools.js";
import { DataDocument } from "../modules/data/document.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { runMcpBatch, type BatchTool } from "../app/mcpBatch.js";
import { spellRecipeSchema } from "../modules/data/spellRecipe.js";
import {reviewPulse} from "../modules/data/pulseReview.js";
import { expandSpellRecipe } from "../modules/data/spellRecipe.js";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const file = "Base.SC2Data/GameData/RecipeTest.xml";
const original = `<Catalog>
<CUnit id="Marine"><LifeMax value="45"/><LifeStart value="45"/><Speed value="2.25"/></CUnit>
<CActorUnit default="1" id="GenericUnitBase"><?token id="unitName" type="CUnitLink" value=""?><On index="0" Terms="UnitBirth.##unitName##" Send="Create"/></CActorUnit>
<CActorUnit id="Marine" parent="GenericUnitBase" unitName="Marine"><Model value="Marine"/><WalkAnimMoveSpeed value="2.25"/><On index="1" Terms="UnitDeath.Marine" Send="Destroy"/><On index="2" Terms="WeaponStart.*.AttackStart" Send="AnimBracketStart Attack Attack"/></CActorUnit>
<CModel id="Marine"><Model value="Assets/Units/Terran/Marine/Marine.m3"/></CModel>
<CModel id="Impact"><Model value="Assets/Effects/Impact.m3"/></CModel>
<CModel id="Warning"><Model value="Assets/Effects/Warning.m3"/></CModel>
<CButton id="Face"/>
<CAbilEffectInstant id="Stimpack"/>
<CAbilEffectTarget id="EMP"/>
<CAbilEffectTarget id="Snipe"/>
<CActorModel id="ModelAnimationStyleOneShotNoOrphan" default="1"/>
<CActorModel id="ModelAnimationStyleContinuous" default="1"/>
<CActor id="SOpShadow"/>
<CActor id="SOpAttachCenter"/>
</Catalog>`;

async function fixture(t: test.TestContext, beforeCleanup?: () => Promise<void> | void) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-high-level-"));
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  t.after(async () => {
    await beforeCleanup?.();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), original);
  await fs.writeFile(
    path.join(root, "Base.SC2Data/GameData.xml"),
    '<Includes><Catalog path="GameData/RecipeTest.xml"/></Includes>',
  );
  await fs.mkdir(path.join(root, "enUS.SC2Data/LocalizedData"), { recursive: true });
  await fs.writeFile(
    path.join(root, "enUS.SC2Data/LocalizedData/GameStrings.txt"),
    "Unit/Name/Marine=Marine\n",
  );
  const workspace = new Workspace(root),
    data = new DataWorkspace(workspace),
    tools = new Map<string, BatchTool>();
  const calls: string[] = [];
  registerDataTools(
    {
      registerTool(
        name: string,
        config: { inputSchema: BatchTool["schema"] },
        callback: (args: unknown) => Promise<unknown>,
      ) {
        tools.set(name, {
          schema: config.inputSchema,
          invoke: async (args) => {
            calls.push(name);
            return callback(args);
          },
        });
      },
    } as never,
    { workspace: data },
  );
  tools.set("modkit.save", {
    schema: z.object({ file: z.string() }),
    invoke: async (args) => {
      calls.push("modkit.save");
      const result = await workspace.save((args as { file: string }).file, { backup: false });
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    },
  });
  return { root, workspace, data, tools, calls };
}
const command = (body: string) => `data spell file=${file} ${body} model=Impact face=Face`;

test("pulse review follows independent Data and detects warning drift", async t => {
  const f=await fixture(t);
  const request={file,dryRun:false,stage:false,unit:{id:"Warden",from:"Marine"},
    spells:[{kind:"pulse",id:"Burst",slot:10,damage:18,model:"Impact",face:"Face",delay:1.5,warningModel:"Warning",cooldown:8,radius:5}]};
  const result=await runMcpBatch([{id:"hero",tool:"data.unit.with_spells",args:request}],f.tools,{});
  assert.equal(result.ok,true,JSON.stringify(result));
  const xml=await fs.readFile(path.join(f.root,file),"utf8");
  const report=reviewPulse(xml,"Warden","Burst");
  assert.equal(report.passed,true,JSON.stringify(report));assert.equal(report.referenceSteps,24);
  assert.equal(report.amount,18); assert.equal(report.cooldown,8);
  assert.ok(xml.includes(original.split("\n")[1]));
  assert.equal(reviewPulse(xml.replace("TimerSet 1.5","TimerSet 1.25"),"Warden","Burst").passed,false);
  assert.equal(reviewPulse(xml.replace('TimeUse="8"','TimeUse="0.5"'),"Warden","Burst").passed,false);
  assert.equal(reviewPulse(xml,"Marine","Burst").passed,false);
});

test("the public unit bundle builds two spells in one transaction and rejects duplicate cells", async t => {
  const f=await fixture(t), tool=f.tools.get("data.unit.with_spells")!;
  const spell={kind:"pulse",damage:25,model:"Impact",face:"Face"};
  const request={file,dryRun:false,stage:false,unit:{id:"Hero",from:"Marine"},
    spells:[{...spell,id:"Pulse",slot:10},{...spell,id:"Second",slot:11}]};
  assert.throws(()=>tool.schema.parse({...request,spells:[request.spells[0],{...request.spells[1],slot:10}]}),/Duplicate spell ID or command-card cell/);
  const result=await runMcpBatch([{id:"hero",tool:"data.unit.with_spells",args:request}],f.tools,{});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.deepEqual(f.calls,["data.unit.with_spells"]);
  const doc=new DataDocument(await fs.readFile(path.join(f.root,file),"utf8"));
  assert.ok(doc.objects().some(row=>row.domain==="Actor"&&row.id==="Hero"));
  assert.match(doc.source,/AbilCmd="Pulse,Execute"/);
  assert.match(doc.source,/AbilCmd="Second,Execute"/);
  assert.deepEqual(f.workspace.draftFiles(),[]);
});

test("compact spell animation participates in the same verified-asset transaction and invalid sequences roll everything back", async (t) => {
  const f = await fixture(t);
  f.data.animationModelReader = async (resources) => ({
    file: resources[0],
    sha256: "a".repeat(64),
    revision: "b".repeat(64),
    animations: ["Attack", "Stand"],
    assets: [{ resource: resources[0], file: resources[0], sha256: "a".repeat(64) }],
    warnings: [],
    supplementalCoverage: "resolved",
  });
  const create =
    `data unit file=${file} id=Hero from=Marine\n` +
    command("id=Pulse kind=pulse damage=25 radius=3 unit=Hero slot=11 cast=Attack finish=Stand");
  const result = await runMcpBatch(compileAuthorScript(create, "save", f.tools), f.tools, {});
  assert.equal(result.ok, true, JSON.stringify(result));
  const before = await fs.readFile(path.join(f.root, file), "utf8");
  assert.match(before, /Abil\.Pulse\.SourceCastStart/);
  assert.match(before, /AnimPlay MCP_PulseMotion_cast Attack/);
  assert.match(before, /WeaponStart\.\*\.AttackStart/);
  const bad = await runMcpBatch(
    compileAuthorScript(
      command("id=Bad kind=pulse damage=25 radius=3 unit=Hero slot=12 cast=Invented"),
      "save",
      f.tools,
    ),
    f.tools,
    {},
  );
  assert.equal(bad.ok, false);
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), before);
  assert.deepEqual(f.workspace.draftFiles(), []);
});

test("one Data tool creates a derived unit, spells and their cards as one transaction", async (t) => {
  const f = await fixture(t);
  const tool = f.tools.get("data.unit.with_spells")!;
  const request = {
    file, dryRun: false, stage: false, backup: false,
    unit: { from: "Marine", id: "FieldImmortal" },
    spells: [
      { kind: "damage", id: "FieldCannon", damage: 200, model: "Impact", face: "Face", slot: 10 },
      { kind: "pulse", id: "FieldPulse", damage: 35, model: "Impact", face: "Face", slot: 11 },
    ],
  };
  assert.throws(() => tool.schema.parse({
    ...request, spells: [request.spells[0], { ...request.spells[1], slot: 10 }],
  }), /Duplicate spell ID or command-card cell/);
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), original);
  const applied = await tool.invoke(tool.schema.parse({...request, spells: [
    request.spells[0], { ...request.spells[1], face: "PulseFace" },
  ]}), {});
  assert.equal((applied as { isError?: boolean }).isError, true, JSON.stringify(applied));
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), original);
  const successful = await tool.invoke(tool.schema.parse({...request, spells: [request.spells[0]]}), {});
  assert.notEqual((successful as { isError?: boolean }).isError, true, JSON.stringify(successful));
  const saved = await fs.readFile(path.join(f.root, file), "utf8");
  assert.match(saved, /<CUnit id="FieldImmortal" parent="Marine"/);
  assert.match(saved, /<CActorUnit id="FieldImmortal"/);
  assert.match(saved, /<CEffectDamage id="FieldCannonDamage"/);
  assert.match(saved, /AbilCmd="FieldCannon,Execute"/);
});

test("projectile spell expands native travel and impact presentation with explicit source templates", () => {
  const ops = expandSpellRecipe(
    spellRecipeSchema.parse({
      id: "Bolt",
      kind: "projectile",
      damage: 40,
      model: "Impact",
      face: "Face",
      sourceEffect: "NativeLaunch",
      sourceActor: "NativeAction",
    }),
  );
  const projectile = ops.find((o) => o.op === "recipe.projectileEffect");
  assert.equal(projectile?.sourceEffect, "NativeLaunch");
  assert.equal(projectile?.damageEffect, "BoltDamage");
  const ability = ops.find((o) => o.op === "recipe.targetAbility");
  assert.equal(ability?.effect, "BoltLaunch");
  assert.equal(ability?.sourceAbility, "Snipe");
  assert.throws(
    () =>
      spellRecipeSchema.parse({
        id: "Bolt",
        kind: "projectile",
        damage: 40,
        model: "Impact",
        face: "Face",
      }),
    /PROJECTILE_TEMPLATES_REQUIRED/,
  );
  assert.throws(
    () =>
      spellRecipeSchema.parse({
        id: "Bolt",
        kind: "pulse",
        damage: 40,
        model: "Impact",
        face: "Face",
        cast: "Attack",
      }),
    /ANIMATION_REQUIRES_UNIT/,
  );
});

test("compact projectile saves launch, native missile, impact and unit card atomically and rejects an incompatible template", async (t) => {
  const f = await fixture(t),
    source = original.replace(
      "</Catalog>",
      `<CEffectDamage id="NativeDamage"/>
<CEffectLaunchMissile id="NativeLaunch"><AmmoUnit value="NativeAmmo"/><ImpactEffect value="NativeDamage"/><ImpactLocation Value="TargetPoint"/></CEffectLaunchMissile>
<CUnit id="NativeAmmo"/>
<CModel id="NativeAmmo"><Model value="Assets/Missiles/NativeAmmo.m3"/></CModel>
<CActorMissile id="GenericAttackMissile" default="1"><Model value="##unitName##"/></CActorMissile>
<CActorMissile id="NativeMissile" parent="GenericAttackMissile" unitName="NativeAmmo"/>
<CActorAction id="GenericAttack" default="1"><?token id="effectLaunch" type="CEffectLink"?><?token id="effectImpact" type="CEffectLink"?></CActorAction>
<CActorAction id="NativeAction" parent="GenericAttack" effectLaunch="NativeLaunch" effectImpact="NativeDamage"><On Terms="Effect.NativeDamage.Start; At Caster" Send="ActionDamage"/></CActorAction>
</Catalog>`,
    );
  await fs.writeFile(path.join(f.root, file), source);
  const script =
    `data unit file=${file} id=Hero from=Marine\n` +
    command(
      "id=Bolt kind=projectile damage=40 sourceEffect=NativeLaunch sourceActor=NativeAction unit=Hero slot=11",
    );
  const result = await runMcpBatch(compileAuthorScript(script, "save", f.tools), f.tools, {});
  assert.equal(result.ok, true, JSON.stringify(result));
  const saved = await fs.readFile(path.join(f.root, file), "utf8"),
    document = new DataDocument(saved),
    objects = document.objects();
  const launch = objects.find((o) => o.domain === "Effect" && o.id === "BoltLaunch")!;
  assert.equal(launch.parent, "NativeLaunch");
  assert.equal(launch.fields.find((f) => f.name === "ImpactEffect")?.value, "BoltDamage");
  assert.equal(launch.fields.find((f) => f.name === "ImpactLocation")?.attrs.Value, "TargetUnit");
  const action = objects.find((o) => o.domain === "Actor" && o.id === "BoltAction")!;
  assert.equal(action.attrs.effectLaunch, "BoltLaunch");
  assert.equal(action.fields.find((f) => f.name === "Missile")?.value, "NativeMissile");
  assert.ok(action.fields.some((f) => f.attrs.Terms === "Effect.BoltDamage.Start; At Caster"));
  const preload = await fs.readFile(path.join(f.root, "Preload.xml"), "utf8");
  assert.match(preload, /<Actor id="NativeMissile"/);
  assert.match(preload, /<Unit id="NativeAmmo"/);
  const bad = await runMcpBatch(
    compileAuthorScript(
      command(
        "id=BadBolt kind=projectile damage=40 sourceEffect=NativeDamage sourceActor=NativeAction",
      ),
      "save",
      f.tools,
    ),
    f.tools,
    {},
  );
  assert.equal(bad.ok, false);
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), saved);
  assert.equal(await fs.readFile(path.join(f.root, "Preload.xml"), "utf8"), preload);
  assert.deepEqual(f.workspace.draftFiles(), []);
});

test("compound spell groups respect expanded operation budgets before execution", async (t) => {
  const f = await fixture(t),
    source = Array.from({ length: 150 }, (_, i) =>
      command(`id=Spell${i} kind=damage damage=3`),
    ).join("\n");
  const steps = compileAuthorScript(source, "save", f.tools);
  assert.deepEqual(
    steps.map((step) => step.tool),
    ["data.apply", "modkit.save", "data.apply", "modkit.save"],
  );
  const groups = steps
    .filter((step) => step.tool === "data.apply")
    .map(
      (step) =>
        step.args.operations as Array<{ op: string } & Parameters<typeof expandSpellRecipe>[0]>,
    );
  assert.deepEqual(
    groups.map((group) => group.length),
    [125, 25],
  );
  assert.deepEqual(
    groups.map((group) =>
      group.reduce(
        (sum, { op, ...recipe }) =>
          sum + (op === "recipe.spell" ? expandSpellRecipe(recipe).length : 1),
        0,
      ),
    ),
    [500, 100],
  );
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.workspace.draftFiles(), []);
});

test("compact configure commands tune a saved graph together while preserving manual Actor and spell fields", async (t) => {
  const f = await fixture(t);
  const create = [
    `data unit file=${file} id=Hero from=Marine life=600`,
    command("id=Burn kind=burn damage=2 duration=180 period=1 unit=Hero slot=10"),
  ].join("\n");
  const created = await runMcpBatch(compileAuthorScript(create, "save", f.tools), f.tools, {});
  assert.equal(created.ok, true, JSON.stringify(created));
  const before = await fs.readFile(path.join(f.root, file), "utf8");
  const source = before
    .replace('<Amount value="2"/>', '<Amount value="2"/>\n<!-- manual damage annotation -->')
    .replace(
      'id="Hero" parent="GenericUnitBase"',
      'id="Hero" parent="GenericUnitBase" Manual="keep"',
    );
  await fs.writeFile(path.join(f.root, file), source);
  f.calls.length = 0;
  const steps = compileAuthorScript(
    `data unit.configure file=${file} id=Hero life=800 speed=3 scale=1.4\ndata spell.configure file=${file} id=Burn damage=3 energy=20 cooldown=8 duration=240 period=2`,
    "save",
    f.tools,
  );
  assert.deepEqual(
    steps.map((s) => s.tool),
    ["data.apply", "modkit.save"],
  );
  const tuned = await runMcpBatch(steps, f.tools, {});
  assert.equal(tuned.ok, true, JSON.stringify(tuned));
  assert.deepEqual(f.calls, ["data.apply", "modkit.save"]);
  const saved = await fs.readFile(path.join(f.root, file), "utf8"),
    document = new DataDocument(saved, file);
  assert.match(saved, /manual damage annotation/);
  assert.match(saved, /Manual="keep"/);
  assert.match(saved, /<Scale value="1.4,1.4,1.4"/);
  assert.match(saved, /<Amount value="3"/);
  assert.match(saved, /<Duration value="240"/);
  assert.match(saved, /<Period value="2"/);
  const hero = document.objects().find((o) => o.domain === "Actor" && o.id === "Hero")!;
  assert.ok(
    hero.fields.some((f) => f.name === "On" && f.attrs.Terms === "WeaponStart.*.AttackStart"),
  );
  const rejected = await runMcpBatch(
    compileAuthorScript(
      `data unit.configure file=${file} id=Hero life=900\ndata spell.configure file=${file} id=Burn duration=1 period=2`,
      "save",
      f.tools,
    ),
    f.tools,
    {},
  );
  assert.equal(rejected.ok, false);
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), saved);
  assert.deepEqual(f.workspace.draftFiles(), []);
  assert.throws(
    () => f.tools.get("data.unit.configure")!.schema.parse({ file, id: "Hero" }),
    /CHANGE_REQUIRED/,
  );
});

test("unit plus two spells creates one guarded graph and saves catalog/registration/preloads together", async (t) => {
  const f = await fixture(t);
  const script = [
    `data unit file=${file} id=Hero from=Marine life=600 scale=1.2 heroic=true`,
    command("id=Pulse kind=pulse damage=30 radius=4 unit=Hero slot=10"),
    command("id=Rift kind=line damage=48 count=9 delay=1.4 warningModel=Warning unit=Hero slot=11"),
  ].join("\n");
  const steps = compileAuthorScript(script, "save", f.tools);
  assert.deepEqual(
    steps.map((s) => s.tool),
    ["data.apply", "modkit.save"],
  );
  const result = await runMcpBatch(steps, f.tools, {});
  assert.equal(result.ok, true, JSON.stringify(result));
  const receipt = result.steps[0].result as {
    authoring: { editor: string; runtime: string; accepted: boolean };
    efficiency: { authoredOperations: number };
  };
  assert.equal(receipt.authoring.accepted, true);
  assert.equal(receipt.authoring.editor, "NOT_RUN");
  assert.equal(receipt.authoring.runtime, "NOT_RUN");
  assert.equal(receipt.efficiency.authoredOperations, 3);
  assert.deepEqual(f.calls, ["data.apply", "modkit.save"]);
  assert.deepEqual(f.workspace.draftFiles(), []);
  const doc = new DataDocument(await fs.readFile(path.join(f.root, file), "utf8"));
  const hero = doc.objects().find((o) => o.domain === "Unit" && o.id === "Hero")!;
  assert.equal(hero.parent, "Marine");
  assert.equal(hero.fields.find((f) => f.name === "LifeStart")?.value, "600");
  const actor = doc.objects().find((o) => o.domain === "Actor" && o.id === "Hero")!;
  assert.equal(actor.parent, "GenericUnitBase");
  assert.equal(actor.attrs.unitName, "Hero");
  assert.equal(actor.fields.find((f) => f.name === "WalkAnimMoveSpeed")?.value, "2.25");
  assert.ok(actor.fields.some((f) => f.attrs.Terms === "UnitDeath.Hero"));
  assert.ok(actor.fields.some((f) => f.attrs.Terms === "WeaponStart.*.AttackStart"));
  assert.ok(doc.source.includes('AbilCmd="Pulse,Execute"'));
  assert.ok(doc.source.includes('AbilCmd="Rift,Execute"'));
  const preload = await fs.readFile(path.join(f.root, "Preload.xml"), "utf8");
  for (const fragment of [
    '<Unit id="Hero"',
    '<Actor id="Hero"',
    '<Actor id="RiftWarning"',
    '<Model id="Warning"',
    '<Actor id="RiftImpact"',
  ])
    assert.ok(preload.includes(fragment), fragment);
});

test("plan creates no drafts; stage leaves disk untouched and exposes strict validation", async (t) => {
  const f = await fixture(t),
    script = command("id=Burn kind=burn damage=2 duration=180 period=1");
  const planned = await runMcpBatch(compileAuthorScript(script, "plan", f.tools), f.tools, {});
  assert.equal(planned.ok, true, JSON.stringify(planned));
  assert.deepEqual(f.workspace.draftFiles(), []);
  const staged = await runMcpBatch(compileAuthorScript(script, "stage", f.tools), f.tools, {});
  assert.equal(staged.ok, true, JSON.stringify(staged));
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), original);
  assert.ok(f.workspace.draftFiles().includes("Preload.xml"));
  const doc = (await f.data.open(file)).document;
  const burn = doc.objects().find((o) => o.id === "BurnBurn")!;
  assert.equal(burn.fields.find((f) => f.name === "Duration")?.value, "180");
  assert.equal(burn.fields.find((f) => f.name === "MaxStackCount")?.value, "1");
});

test("a later card collision rejects the complete bundle without leaking a unit or preloads", async (t) => {
  const f = await fixture(t);
  const script = [
    `data unit file=${file} id=Hero from=Marine`,
    command("id=One kind=pulse damage=1 unit=Hero slot=10"),
    command("id=Two kind=pulse damage=2 unit=Hero slot=10"),
  ].join("\n");
  const result = await runMcpBatch(compileAuthorScript(script, "save", f.tools), f.tools, {});
  assert.equal(result.ok, false);
  assert.deepEqual(f.calls, ["data.apply"]);
  assert.deepEqual(f.workspace.draftFiles(), []);
  assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), original);
  await assert.rejects(fs.stat(path.join(f.root, "Preload.xml")), { code: "ENOENT" });
});

test("ring and direct-hit presets retain their separate point/unit presentation and targeting templates", async (t) => {
  const f = await fixture(t);
  const result = await runMcpBatch(
    compileAuthorScript(
      [
        command(
          "id=Ring kind=ring damage=58 radius=6 count=13 gap=100 delay=1.8 warningModel=Warning",
        ),
        command("id=Bolt kind=damage damage=14 range=9"),
      ].join("\n"),
      "stage",
      f.tools,
    ),
    f.tools,
    {},
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  const d = (await f.data.open(file)).document;
  const ring = d.objects().find((o) => o.id === "RingPattern")!;
  assert.equal(ring.fields.filter((f) => f.name === "PeriodicOffsetArray").length, 13);
  const impact = d.objects().find((o) => o.id === "RingImpact")!;
  assert.ok(impact.fields.some((f) => f.attrs.Terms === "Effect.RingSearch.Start"));
  assert.ok(!impact.fields.some((f) => (f.attrs.Terms ?? "").includes("At Target")));
  const bolt = d.objects().find((o) => o.domain === "Abil" && o.id === "Bolt")!;
  assert.equal(bolt.parent, "Snipe");
  assert.ok(
    d
      .objects()
      .find((o) => o.id === "BoltImpact")!
      .fields.some((f) => f.attrs.Terms === "Effect.BoltDamage.Start; At Target"),
  );
});

test("existing identities, missing models and unsupported primary Actors reject without writes", async (t) => {
  const f = await fixture(t);
  for (const script of [
    `data unit file=${file} id=Marine from=Marine`,
    `data unit file=${file} id=Hero from=Marine model=Missing`,
    command("id=Bad kind=damage damage=1 sourceAbility=Missing"),
  ]) {
    const result = await runMcpBatch(compileAuthorScript(script, "save", f.tools), f.tools, {});
    assert.equal(result.ok, false);
    assert.deepEqual(f.workspace.draftFiles(), []);
    assert.equal(await fs.readFile(path.join(f.root, file), "utf8"), original);
  }
});

test("spell-specific arguments cannot silently change mechanics and delayed spells require warning visuals", () => {
  const args = { id: "Rift", kind: "line", damage: 48, model: "Impact", face: "Face" };
  for (const patch of [
    { delay: 1.4 },
    { duration: 180 },
    { gap: 90 },
    { unit: "Hero" },
    { typo: 5 },
  ])
    assert.equal(spellRecipeSchema.safeParse({ ...args, ...patch }).success, false);
  assert.equal(
    spellRecipeSchema.safeParse({ ...args, delay: 1.4, warningModel: "Warning" }).success,
    true,
  );
});

test("aimed line cells advance on native negative Y toward the selected target", () => {
  const operations = expandSpellRecipe(
    spellRecipeSchema.parse({ id: "Aim", kind: "line", damage: 48, model: "Impact", face: "Face" }),
  );
  const pattern = operations.find((o) => o.op === "object.create" && o.id === "AimPattern");
  assert.ok(pattern?.op === "object.create");
  const offsets = pattern
    .fields!.filter((f) => f.name === "PeriodicOffsetArray")
    .map((f) => String(f.value).split(",").map(Number));
  assert.equal(offsets.length, 9);
  assert.deepEqual(offsets[0], [0, -2, 0]);
  assert.deepEqual(offsets.at(-1), [0, -14.8, 0]);
  assert.ok(offsets.every((v, i) => v[0] === 0 && (i === 0 || v[1] < offsets[i - 1][1])));
});

test(
  "real MCP transport discovers short help and saves a compound graph through one author call",
  { timeout: 30000 },
  async (t) => {
    const client = new Client({ name: "compound-authoring-acceptance", version: "1" });
    const f = await fixture(t, () => client.close());
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    Object.assign(env, {
      SC2_UI_ROOT: f.root,
      SC2_MCP_PROFILE: "focused-data",
      SC2_ASSET_ROOTS: "",
      SC2_BROWSE_INSTALLED_ROOTS: "",
    });
    delete env.SC2_MCP_MODULES;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve("dist/index.js")],
      env,
      stderr: "pipe",
    });
    await client.connect(transport);
    const invoke = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, JSON.stringify(r));
      const content = r.content as Array<{ type: string; text?: string }>;
      return JSON.parse(content.find((c) => c.type === "text")?.text ?? "{}");
    };
    const short = await invoke("modkit.author_help", { section: "data" });
    assert.ok(short.examples.some((e: string) => e.startsWith("data spell ")));
    assert.equal(short.nativeEditorPolicy, undefined);
    const script = [
      `data unit file=${file} id=Hero from=Marine life=600`,
      command("id=Rift kind=line damage=48 delay=1.4 warningModel=Warning unit=Hero slot=10"),
    ].join("\n");
    const result = await invoke("modkit.author", { script, mode: "save" });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.completed, 2);
    assert.ok((await fs.readFile(path.join(f.root, file), "utf8")).includes('id="RiftWarning"'));
    assert.ok(
      (await fs.readFile(path.join(f.root, "Preload.xml"), "utf8")).includes(
        '<Actor id="RiftWarning"',
      ),
    );
    const spell = spellRecipeSchema.parse({
      id: "Rift",
      kind: "line",
      damage: 48,
      delay: 1.4,
      warningModel: "Warning",
      unit: "Hero",
      slot: 10,
      model: "Impact",
      face: "Face",
    });
    const expandedBytes = Buffer.byteLength(
      JSON.stringify({ file, operations: expandSpellRecipe(spell) }),
    );
    const commandBytes = Buffer.byteLength(
      command("id=Rift kind=line damage=48 delay=1.4 warningModel=Warning unit=Hero slot=10"),
    );
    t.diagnostic(
      `Equivalent spell input: compact=${commandBytes} bytes; expanded operation JSON=${expandedBytes} bytes; ratio=${(expandedBytes / commandBytes).toFixed(1)}. Excludes tool schemas and model billing.`,
    );
    assert.ok(expandedBytes > commandBytes * 5);
  },
);
