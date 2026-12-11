import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compileAuthorScript} from '../app/authoringScript.js';

test('compact commands preserve numeric-looking scene names and literal text during parsing', () => {
  const [rename, bind] = compileAuthorScript([
    'live cutscene.rename windowId=007 expectedScene=001 from=010 to=011',
    'live trigger.bind windowId=007 stringValue=false',
  ].join('\n'), 'stage');
  assert.equal(rename.args.windowId, '007');
  assert.equal(rename.args.expectedScene, '001');
  assert.equal(rename.args.from, '010');
  assert.equal(rename.args.to, '011');
  assert.equal(bind.args.value, 'false');
});

test('compact style commands default to the native map stylesheet and retain explicit targets', () => {
  const command = 'text style id=Radio template=StandardExtendedTemplate height=20';
  const canonical = 'Base.SC2Data/UI/FontStyles.SC2Style';
  assert.deepEqual(compileAuthorScript(command,'save'), compileAuthorScript(command+' file='+canonical,'save'));
  assert.equal(compileAuthorScript(command+' file=Custom.SC2Style','save')[0].args.styleFile,'Custom.SC2Style');
});
import {compactResult,runMcpBatch,type BatchTool} from '../app/mcpBatch.js';
import {refreshBeginSchema} from '../modules/editorLive/refreshBegin.js';
import {refreshResourcesSchema} from '../modules/editorLive/refreshResources.js';
import {documentCreateDamageEffectSchema,documentCreateDataUnitSchema,documentCreateTypedDataSchema,documentRegionCircleSchema,documentRegionCreateSchema,documentRegionShapesSchema,documentRemoveDataUnitSchema} from '../modules/editorLive/document.js';

test("localized and cutscene edits compile to their complete save groups", () => {
  const file = 'Base.SC2Data/Cutscenes/Briefing.SC2Cutscene';
  const script = [
    'text localized key=Mission/Title <<LANGUAGES',
    '{"enUS":"Briefing","deDE":"Einsatzbesprechung"}', 'LANGUAGES',
    `cutscene edit file=${file} <<TIMELINE`,
    '[{"op":"bookmark.add","name":"Briefing"}]', 'TIMELINE', 'cutscene register',
  ].join('\n');
  const steps = compileAuthorScript(script, 'save');
  assert.deepEqual(steps.map(step => step.tool), ['text.apply', 'cutscene.apply', 'cutscene.save', 'cutscene.register_document', 'modkit.save']);
  assert.deepEqual(steps[0].args.stringFiles, {
    enUS: 'enUS.SC2Data/LocalizedData/GameStrings.txt', deDE: 'deDE.SC2Data/LocalizedData/GameStrings.txt',
  });
  assert.equal(steps[0].args.stage, false);
  assert.deepEqual(steps[1].args.operations, [{op:'bookmark.add', name:'Briefing'}]);
  assert.equal(steps[2].args.file, file);
  assert.equal(steps[4].args.file, 'ComponentList.SC2Components');
  assert.throws(() => compileAuthorScript(script, 'save', undefined, undefined, {textLocale:'enUS'}), /AUTHOR_TEXT_LOCALE_SCOPE_MISMATCH/);
});

test("typed first catalog entry uses the standard live mutation guard", () => {
  const command = 'live data.create_entry archive=Current.SC2Map windowId=123 entry.type=CActorModel entry.id=Impact entry.name="Local Impact"';
  assert.throws(() => compileAuthorScript(command, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(`${command} expectedSha256=${"2".repeat(64)}`, "stage");
  assert.equal(step.tool, "live.data.create_entry");
  assert.deepEqual(documentCreateTypedDataSchema.parse(step.args).entry, { type: "CActorModel", id: "Impact", name: "Local Impact" });
});

test("structured Data operations use the current author's pinned catalog file", () => {
  const file = "Base.SC2Data/GameData/LiveData.xml";
  const operation = { op: "array.append", object: "CActorModel:Impact", path: "On", attrs: { Terms: "Effect.Hit.Start; At Target", Send: "Create" } };
  const script = `data apply operations='${JSON.stringify([operation])}'`;
  const steps = compileAuthorScript(script, "save", undefined, undefined, { dataFile: file });
  assert.deepEqual(steps.map(step => step.tool), ["data.apply", "modkit.save"]);
  assert.deepEqual(steps[0].args.operations, [operation]);
  assert.ok(steps.every(step => step.args.file === file));
  assert.throws(() => compileAuthorScript(`${script} file=ActorData.xml`, "save", undefined, undefined, { dataFile: file }), /LIVE_DATA_SINGLE_DATASPACE_REQUIRED/);
});

test('compact object removal uses exact component IDs and guarded plan/apply/save',()=>{
 const steps=compileAuthorScript('objects remove ids=101,102','save');
 assert.deepEqual(steps.map(s=>s.tool),['placement.removeBatch','placement.apply','modkit.save']);
 assert.deepEqual(steps[0].args.objectIds,[101,102]);
 assert.equal(steps[2].args.file,'Objects');
 for(const invalid of ['0','1,1','1,','1.5','9007199254740992']) assert.throws(()=>compileAuthorScript(`objects remove ids=${invalid}`,'save'),/AUTHOR_OBJECT_IDS_INVALID/);
 assert.throws(()=>compileAuthorScript('objects remove objectKey=101','save'),/AUTHOR_OBJECT_IDS_REQUIRED/);
 const wrapped=['live refresh.author sessionId=d1d044cb-c1c0-46a6-a243-0c1dbb44967a <<EDITS','objects remove ids=101,102','EDITS'].join('\n');
 assert.equal(compileAuthorScript(wrapped,'stage')[0].tool,'live.refresh.author');
});

test('same-file refresh and one resource change use compact commands with explicit mutation mode',()=>{
 const begin='live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true';
 assert.throws(()=>compileAuthorScript(begin,'plan'),/AUTHOR_LIVE_REQUIRES_STAGE/);
 const step=compileAuthorScript(begin,'stage')[0];assert.equal(step.tool,'live.refresh.begin');assert.equal(step.args.windowId,'123');assert.equal(step.args.saveIfDirty,true);
 assert.equal(refreshBeginSchema.parse(step.args).saveIfDirty,true);
 const resource=compileAuthorScript('live refresh.resource sessionId=abc action=add path=Assets/Art/New.dds source=Textures/New.dds','stage')[0];
 assert.equal(resource.tool,'live.refresh.resources');assert.equal(resource.args.sessionId,'abc');assert.deepEqual({...((resource.args.changes as any[])[0])},{action:'add',path:'Assets/Art/New.dds',source:'Textures/New.dds'});
 resource.args.sessionId='d1d044cb-c1c0-46a6-a243-0c1dbb44967a';assert.equal(refreshResourcesSchema.parse(resource.args).changes[0].action,'add');
 assert.throws(()=>compileAuthorScript('live refresh.resource sessionId=abc action=remove path=Assets/Art/Old.dds','plan'),/AUTHOR_LIVE_REQUIRES_STAGE/);
});

test('a compact refresh batch binds a previous session without JSON and preserves its nested commands',()=>{
 const source=['live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true','live refresh.author sessionId=@s1.sessionId <<EDITS','terrain paint texture=AgriaDirt at=20,30 radius=8 strength=0.4','text set key=Mission/Title value="Defend the base"','EDITS','live refresh.apply sessionId=@s1.sessionId'].join('\n');
 const steps=compileAuthorScript(source,'stage');assert.deepEqual(steps.map(s=>s.tool),['live.refresh.begin','live.refresh.author','live.refresh.apply']);
 assert.deepEqual(steps[1].args.sessionId,{$from:'s1.sessionId'});assert.deepEqual(steps[2].args.sessionId,{$from:'s1.sessionId'});assert.equal(steps[1].args.script,'terrain paint texture=AgriaDirt at=20,30 radius=8 strength=0.4\ntext set key=Mission/Title value="Defend the base"');
 assert.throws(()=>compileAuthorScript('live refresh.apply sessionId=@s1.sessionId','stage'),/AUTHOR_REFRESH_SESSION_REFERENCE_INVALID/);
 assert.throws(()=>compileAuthorScript(source.replaceAll('@s1.sessionId','@s1.__proto__'),'stage'),/AUTHOR_REFRESH_SESSION_REFERENCE_INVALID/);
 assert.throws(()=>compileAuthorScript(source.replaceAll('@s1.sessionId',"'{\"$from\":\"s1.__proto__\"}'"),'stage'),/AUTHOR_REFRESH_SESSION_REFERENCE_INVALID/);
 assert.throws(()=>compileAuthorScript(source.replaceAll('@s1.sessionId',"'{\"$from\":\"s1.sessionId\",\"extra\":true}'"),'stage'),/AUTHOR_REFRESH_SESSION_REFERENCE_INVALID/);
 assert.throws(()=>compileAuthorScript(source.replace('sessionId=@s1.sessionId <<EDITS','sessionId=@s1.sessionId script=duplicate <<EDITS'),'stage'),/AUTHOR_REFRESH_SCRIPT_CONFLICT/);
 assert.throws(()=>compileAuthorScript(source,'plan'),/AUTHOR_LIVE_REQUIRES_STAGE/);
});

test('refresh author syntax is checked before begin without applying the public batch limit to ungrouped nested edits',()=>{
 const wrap=(body:string)=>['live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true','live refresh.author sessionId=@s1.sessionId <<EDITS',body,'EDITS','live refresh.apply sessionId=@s1.sessionId'].join('\n');
 const many=Array.from({length:50},(_,i)=>`text set key=Mission/Item${i} value=ok`).join('\n');
 assert.equal(compileAuthorScript(wrap(many),'stage').length,3);
 assert.throws(()=>compileAuthorScript(wrap('notacommand thing'),'stage'),/AUTHOR_COMMAND_UNSUPPORTED/);
 assert.throws(()=>compileAuthorScript(wrap('live document.save archive=Current.SC2Map windowId=123'),'stage'),/LIVE_REFRESH_AUTHORING_ONLY/);
 assert.throws(()=>compileAuthorScript(wrap('live refresh.author sessionId=x script=x'),'stage'),/LIVE_REFRESH_AUTHORING_ONLY/);
});

test('compact current GUI commands preserve window identity and never imply checkpoint/save stages',()=>{
 const steps=compileAuthorScript('live.trigger.prepare archive=Current.SC2Map windowId=199256 name="Round system" planFile=plans/rounds.json','stage');
 assert.deepEqual(steps.map(s=>s.tool),['live.trigger.prepare']);
 assert.equal(steps[0].args.windowId,'199256');
 assert.deepEqual(compileAuthorScript('live.trigger.inspect archive=Current.SC2Map windowId=199256','plan').map(s=>s.tool),['live.trigger.inspect']);
 assert.throws(()=>compileAuthorScript('live.trigger.apply planId=one','plan'),/AUTHOR_LIVE_REQUIRES_STAGE/);
});

test("compact live settings and history distinguish inspection from mutations", () => {
  const target = "archive=Current.SC2Map windowId=123";
  const player = `live settings.player ${target} playerId=2`;
  const options = `live settings.options ${target}`;
  const sha256 = "2".repeat(64);
  assert.equal(compileAuthorScript(player, "plan")[0].tool, "live.settings.player");
  assert.equal(compileAuthorScript(options, "plan")[0].tool, "live.settings.options");
  assert.equal(compileAuthorScript(`live document.history_pending ${target}`, "plan")[0].tool, "live.document.history_pending");
  assert.equal(compileAuthorScript(`live refresh.history ${target}`, "plan")[0].tool, "live.refresh.history");
  const patch = `${player} patch.control=Computer expectedSha256=${sha256}`;
  assert.throws(() => compileAuthorScript(patch, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  assert.throws(() => compileAuthorScript(`${options} patch.disableReplay=true`, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  assert.equal(compileAuthorScript(patch, "stage")[0].args.expectedSha256, sha256);
  assert.equal((compileAuthorScript(patch, "stage")[0].args.patch as { control: string }).control, "Computer");
  assert.equal(compileAuthorScript(`live terrain.seed_generate ${target}`, "stage")[0].tool, "live.terrain.seed_generate");
  for (const operation of ["terrain.lower", "terrain.paint_batch"]) {
    assert.throws(() => compileAuthorScript(`live ${operation} ${target}`, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
    assert.equal(compileAuthorScript(`live ${operation} ${target}`, "stage")[0].tool, "live." + operation);
  }
});

test("compact live circle inspection is read-only and writes require a pinned half-unit radius", () => {
  const command = 'live placement.region_circle archive=Current.SC2Map windowId=123 name="Lookout"';
  const read = compileAuthorScript(command, "plan")[0];
  assert.equal(read.tool, "live.placement.region_circle");
  assert.equal(documentRegionCircleSchema.parse(read.args).patch, undefined);
  const patch = `${command} patch.geometry.x=32.5 patch.geometry.y=24 patch.geometry.radius=3.5`;
  assert.throws(() => compileAuthorScript(patch, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const edit = compileAuthorScript(patch, "stage")[0];
  assert.equal(documentRegionCircleSchema.safeParse(edit.args).success, false);
  const guarded = { ...edit.args, expectedSha256: "1".repeat(64) };
  assert.deepEqual(documentRegionCircleSchema.parse(guarded).patch?.geometry, { x: 32.5, y: 24, radius: 3.5 });
  assert.equal(documentRegionCircleSchema.safeParse({
    ...guarded, patch: { geometry: { x: 32.5, y: 24, radius: 3.25 } },
  }).success, false);
});

test("native region creation requires the observed list fingerprint and a supported positive shape", () => {
  const command = 'live placement.region_create archive=Current.SC2Map windowId=123';
  const mutation = `${command} expectedSha256=${"1".repeat(64)} expectedFingerprint=123 shape.type=diamond shape.x=32.5 shape.y=24 shape.width=6 shape.height=4.5`;
  assert.throws(() => compileAuthorScript(mutation, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const step = compileAuthorScript(mutation, "stage")[0];
  assert.deepEqual(documentRegionCreateSchema.parse(step.args).shape, { type: "diamond", x: 32.5, y: 24, width: 6, height: 4.5 });
  assert.equal(documentRegionCreateSchema.safeParse({ ...step.args, expectedFingerprint: undefined }).success, false);
  assert.equal(documentRegionCreateSchema.safeParse({
    ...step.args, shape: { type: "rectangle", minX: 11, minY: 11, maxX: 11, maxY: 12 },
  }).success, false);
});

test("native Unit creation is staged and requires an exact archive guard", () => {
  const command = 'live data.create_unit archive=Current.SC2Map windowId=123 unit.id=LocalScout unit.name="Local Scout" unit.race=Terran';
  assert.throws(() => compileAuthorScript(command, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const step = compileAuthorScript(command, "stage")[0];
  assert.equal(documentCreateDataUnitSchema.safeParse(step.args).success, false);
  const target = { ...step.args, expectedSha256: "1".repeat(64) };
  assert.deepEqual(documentCreateDataUnitSchema.parse(target).unit, { id: "LocalScout", name: "Local Scout", race: "Terran" });
  assert.equal(documentCreateDataUnitSchema.safeParse({
    ...target, unit: { id: "Local Scout", name: "Local Scout", race: "Terran" },
  }).success, false);
});

test("native Unit removal is staged and pins one exact local ID and archive revision", () => {
  const command = 'live data.remove_unit archive=Current.SC2Map windowId=123 id=LocalScout';
  assert.throws(() => compileAuthorScript(command, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const step = compileAuthorScript(command, "stage")[0];
  assert.equal(documentRemoveDataUnitSchema.safeParse(step.args).success, false);
  assert.equal(documentRemoveDataUnitSchema.parse({ ...step.args, expectedSha256: "1".repeat(64) }).id, "LocalScout");
});

test("native Damage Effect creation uses an exact archive guard and a staged command", () => {
  const command = 'live data.create_damage_effect archive=Current.SC2Map windowId=123 effect.id=LocalImpact effect.name="Local Impact"';
  assert.throws(() => compileAuthorScript(command, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const step = compileAuthorScript(command, "stage")[0];
  assert.equal(documentCreateDamageEffectSchema.safeParse(step.args).success, false);
  const args = { ...step.args, expectedSha256: "1".repeat(64) };
  assert.deepEqual(documentCreateDamageEffectSchema.parse(args).effect, { id: "LocalImpact", name: "Local Impact" });
});

test("composite region edits pin the ordered shape list and can change polarity alone", () => {
  const command = 'live placement.region_shapes archive=Current.SC2Map windowId=123 name="Region 001"';
  assert.equal(compileAuthorScript(command, "plan")[0].tool, "live.placement.region_shapes");
  const mutation = `${command} expectedSha256=${"1".repeat(64)} patch.action=update patch.index=2 patch.negative=true patch.expectedFingerprint=123`;
  assert.throws(() => compileAuthorScript(mutation, "plan"), /AUTHOR_LIVE_REQUIRES_STAGE/);
  const args = compileAuthorScript(mutation, "stage")[0].args;
  const patch = documentRegionShapesSchema.parse(args).patch;
  assert.deepEqual(patch, { action: "update", index: 2, negative: true, expectedFingerprint: "123" });
  const remove = { action: "remove", index: 2, expectedFingerprint: "123" };
  assert.deepEqual(documentRegionShapesSchema.parse({ ...args, patch: remove }).patch, remove);
  assert.equal(documentRegionShapesSchema.safeParse({ ...args, patch: { ...remove, negative: true } }).success, false);
  assert.equal(documentRegionShapesSchema.safeParse({ ...args, patch: { ...remove, index: 0 } }).success, false);
  assert.equal(documentRegionShapesSchema.safeParse({ ...args, patch: { action: "add", negative: true, expectedFingerprint: "123" } }).success, false);
  assert.equal(documentRegionShapesSchema.safeParse({ ...args, expectedSha256: undefined, patch }).success, false);
});

test("empty document save uses the guarded planner/materializer and player.set preserves omitted fields", () => {
  const source =
    "document empty destination=Map width=32 height=32 terrain.enabled=true terrain.tileSet=Agria";
  const planned = compileAuthorScript(source, "plan");
  assert.deepEqual(
    planned.map((step) => step.tool),
    ["document.plan"],
  );
  const saved = compileAuthorScript(source, "save");
  assert.deepEqual(
    saved.map((step) => step.tool),
    ["document.plan", "document.create"],
  );
  assert.deepEqual(saved[1].args, {
    planId: { $from: "s1.id" },
    dryRun: false,
    output: "components",
  });
  assert.throws(() => compileAuthorScript(source, "stage"), /AUTHOR_DOCUMENT_NO_STAGING/);
  const player = compileAuthorScript("settings player.set id=1 color=2", "plan")[0];
  assert.equal(player.tool, "settings.plan");
  const operation = (player.args.operations as any[])[0];
  assert.equal(operation.op, "player.set");
  assert.equal(operation.playerId, 1);
  assert.deepEqual({ ...operation.patch }, { color: 2 });
});

test("one compact scene request carries several native tick samples without repeated scene preparation calls", () => {
  const steps = compileAuthorScript(
    "cutscene show file=Scene.SC2Cutscene times=0,1000,2500 snapshots=false",
    "plan",
  );
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tool, "cutscene.preview");
  assert.deepEqual(steps[0].args.times, [0, 1000, 2500]);
  assert.equal(steps[0].args.snapshots, false);
  assert.throws(
    () => compileAuthorScript("cutscene show file=Scene.SC2Cutscene times=0,,1000", "plan"),
    /AUTHOR_CUTSCENE_TIMES/,
  );
});

test('compact card review stays read-only and rejection receipts preserve bounded diagnostics',()=>{
 const steps=compileAuthorScript('data card.check unit=Hero','save');assert.deepEqual(steps.map(s=>s.tool),['data.card.check']);
 const rejected=compactResult({accepted:false,error:{code:'DATA_CARD_BINDING_REJECTED'},cardReview:{conflictCount:1}}) as any;assert.equal(rejected.cardReview.conflictCount,1);assert.equal(rejected.accepted,false);
 const lookup=compactResult({bindingAccepted:false,status:'review_required',conflictCount:1,conflicts:[{code:'CARD_SHARED_BUTTON_FACE'}]}) as any;assert.equal(lookup.bindingAccepted,false);assert.equal(lookup.conflicts[0].code,'CARD_SHARED_BUTTON_FACE');assert.equal(Object.hasOwn(lookup,'accepted'),false);
 const reviews=compactResult({cardReviews:Array.from({length:8},(_,operation)=>({operation})),cardReviewCount:8}) as any;assert.equal(reviews.cardReviews.length,4);assert.equal(reviews.cardReviewCount,8);assert.equal(reviews.cardReviewsTruncated,true);
});

test('compact commands cover terrain, placement, Data, UI, cutscene and settings',()=>{
  const steps=compileAuthorScript([
    'terrain paint texture=AgriaDirt at=20,30 radius=8 strength=0.4',
    'objects unit id=Marine at=25,31 owner=1',
    'data find id=Marine',
    'ui status',
    'cutscene show file=Base.SC2Data/Cutscenes/Intro.SC2Cutscene',
    'settings players',
  ].join('\n'),'plan');
  assert.deepEqual(steps.map(s=>s.tool),['terrain.paint','placement.addUnit','data.peek','ui.list_files','cutscene.preview','settings.players.list']);
  assert.deepEqual(steps[0].args.area,{type:'circle',center:{x:20,y:30},radius:8});
  assert.deepEqual(steps[1].args.position,{x:25,y:31,z:0});
  assert.deepEqual(steps[2].args.ids,['Marine']);
});

test('explicit legacy logic source remains Galaxy while GUI plans use native elements',()=>{
  const source='logic function file=Scripts/Waves.galaxy <<GALAXY\nvoid Wave() {\n  UIDisplayMessage(PlayerGroupAll(), c_messageAreaSubtitle, "Ready");\n}\nGALAXY';
  const steps=compileAuthorScript(source,'save');
  assert.deepEqual(steps.map(s=>s.tool),['script.plan','script.apply','script.save']);
  assert.match(String((steps[0].args.operations as Array<{source:string}>)[0].source),/UIDisplayMessage/);
  assert.deepEqual(steps[1].args.planId,{$from:'s1.planId'});
  assert.equal(steps[2].args.file,'Scripts/Waves.galaxy');
  assert.deepEqual(compileAuthorScript('gui plan file=plans/mission.json','plan').map(s=>s.tool),['trigger.plan_file']);
  assert.throws(()=>compileAuthorScript('logic gui file=x','plan'),/AUTHOR_GUI_EXPLICIT/);
});

test('compact variation assignments retain the existing placement plan/apply/save boundary',()=>{
 const steps=compileAuthorScript('objects variants assignments=\'[{"objectId":12,"variation":1},{"objectId":15,"variation":0}]\'','save');
 assert.deepEqual(steps.map(s=>s.tool),['placement.setVariations','placement.apply','modkit.save']);assert.deepEqual(steps[0].args.assignments,[{objectId:12,variation:1},{objectId:15,variation:0}]);assert.deepEqual(steps[1].args.planId,{$from:'s1.id'});assert.equal(steps[1].args.stage,true);assert.equal(steps[2].args.file,'Objects');
});

test('save expands into existing apply and save tools, preserving stage boundary',()=>{
  const unit=compileAuthorScript('objects unit id=Marine at=25,31 owner=1','save');assert.deepEqual(unit[1].args.planId,{$from:'s1.id'});
  const ability=compileAuthorScript('data ability.instant id=Pulse effect=PulseSearch button=Pulse energy=25 cooldown=5','save');assert.deepEqual(ability.map(s=>s.tool),['data.ability.instant','modkit.save']);assert.equal(ability[0].args.dryRun,false);assert.equal(ability[1].args.file,'Base.SC2Data/GameData/UnitData.xml');
  const target=compileAuthorScript('data ability.target id=TargetPulse sourceAbility=Snipe effect=PulseDamage button=Pulse range=6','save');assert.deepEqual(target.map(s=>s.tool),['data.ability.target','modkit.save']);assert.equal(target[0].args.range,6);assert.equal(target[0].args.sourceAbility,'Snipe');
  const timed=compileAuthorScript('data ability.target id=Channel sourceAbility=Snipe effect=Persistent button=Channel castIntroTime=1 castOutroTime=0 finishTime=2','save');assert.equal(timed[0].args.castOutroTime,0);assert.equal(timed[0].args.finishTime,2);
  const animation=compileAuthorScript('data actor.ability_animation id=PulseMotion actor=HeroActor unit=Hero ability=Pulse cast="Stand Victory" loopCast=true','save');assert.deepEqual(animation.map(s=>s.tool),['data.actor.ability_animation','modkit.save']);assert.equal(animation[0].args.cast,'Stand Victory');assert.equal(animation[0].args.loopCast,true);assert.equal(animation[1].args.file,'Base.SC2Data/GameData/ActorData.xml');
  const growth=compileAuthorScript('data hero.veterancy id=HeroXP unit=Hero levelEffect=LevelUp xp=0,50,150 lifeDelta=100 damageDelta=5','save');assert.deepEqual(growth.map(s=>s.tool),['data.hero.veterancy','modkit.save']);assert.deepEqual(growth[0].args.levels,[{xp:0,lifeDelta:0,damageDelta:0},{xp:50,lifeDelta:100,damageDelta:5},{xp:150,lifeDelta:100,damageDelta:5}]);
  assert.throws(()=>compileAuthorScript('data hero.veterancy id=HeroXP unit=Hero levelEffect=LevelUp xp=0,,150','save'),/AUTHOR_VETERANCY_THRESHOLDS/);
  const steps=compileAuthorScript('terrain raise rect=1,2,9,10 amount=2','save');
  assert.deepEqual(steps.map(s=>s.tool),['terrain.plan','terrain.apply','terrain.save']);
  assert.deepEqual(steps[0].args.operations,[{op:'height.raise',area:{type:'rectangle',minX:1,minY:2,maxX:9,maxY:10},amount:2}]);
  assert.deepEqual(steps[1].args.planId,{$from:'s1.id'});
  assert.deepEqual(steps[2].args.planId,{$from:'s1.id'});
  const cliff=compileAuthorScript('terrain cliff rect=2,4,12,16 level=2','plan')[0];
  assert.equal(cliff.tool,'terrain.cliff.paint');
  assert.deepEqual(cliff.args.area,{type:'rectangle',minX:2,minY:4,maxX:12,maxY:16});
  const ramp=compileAuthorScript('terrain ramp at=8,10 direction=east','plan')[0];
  assert.deepEqual(ramp.args.center,{x:8,y:10});
  const repair=compileAuthorScript('terrain cliff.repair rect=2,4,12,16','save');
  assert.deepEqual(repair.map(s=>s.tool),['terrain.cliff.repair','terrain.apply','terrain.save']);
  assert.deepEqual(repair[0].args.area,{type:'rectangle',minX:2,minY:4,maxX:12,maxY:16});
  assert.deepEqual(compileAuthorScript('terrain load.inspect','plan').map(s=>s.tool),['terrain.load.inspect']);
  assert.deepEqual(compileAuthorScript('terrain load.repair','save').map(s=>s.tool),['terrain.load.repair','terrain.apply','terrain.save']);
});

test('high-level recipes cover document, settings, AI, text and nested UI transaction',()=>{
  const commands=[
    'document empty kind=map width=64 height=64 destination=NewMap',
    'settings player id=2 control=Computer color=3',
    'ai wave id=WaveOne definition=TerranWave',
    'text set key=Mission/Title value="Defend the base" locale=ruRU',
  ];
  assert.deepEqual(compileAuthorScript(commands.join('\n'),'plan').map(s=>s.tool),['document.plan','settings.plan','ai.apply','text.apply']);
  const document=compileAuthorScript(commands[0],'plan')[0];
  assert.deepEqual(document.args.map,{width:64,height:64});
  const ui=compileAuthorScript('ui timer stylePrefix=MissionTimer','save');
  assert.deepEqual(ui.map(s=>s.tool),['ui.recipe_timer','ui.assets.save']);
  assert.deepEqual(ui[1].args.transactionId,{$from:'s1.transaction.transactionId'});
});

test('unsafe or unknown commands and malformed source fail before any tool runs',()=>{
  for(const source of ['modkit.save file=Objects','map export archive=x','terrain.paint __proto__.x=y','galaxy file file=Bad.galaxy <<END\nvoid X() {}'])
    assert.throws(()=>compileAuthorScript(source,'plan'));
  assert.throws(()=>compileAuthorScript('terrain pathing rect=1,1,3,3','save'),/AUTHOR_LIFECYCLE_UNSUPPORTED/);
  assert.throws(()=>compileAuthorScript('map create blueprintId=donor destinationDirectory=Test dryRun=false','plan'),/AUTHOR_PLAN_REQUIRES_DRY_RUN/);
});

test('compiled authoring uses existing schema validation and reference resolution',async()=>{
  const seen:Array<{tool:string;args:unknown}>=[];
  const fake=(tool:string,callback:(args:unknown)=>unknown):BatchTool=>({schema:{parse(value){return value;}},invoke:async(args)=>{seen.push({tool,args});return {content:[{type:'text',text:JSON.stringify(callback(args))}]};}});
  const tools=new Map<string,BatchTool>([
    ['script.plan',fake('script.plan',()=>({planId:'plan-1'}))],
    ['script.apply',fake('script.apply',()=>({staged:true}))],
    ['script.save',fake('script.save',()=>({saved:true}))],
  ]);
  const steps=compileAuthorScript('galaxy function file=Scripts/Test.galaxy <<END\nvoid Test() {}\nEND','save',tools);
  const result=await runMcpBatch(steps,tools,{});
  assert.equal(result.ok,true);
  assert.deepEqual(seen.map(s=>s.tool),['script.plan','script.apply','script.save']);
  assert.deepEqual(seen[1].args,{planId:'plan-1',dryRun:false});
});

test('compact receipts retain bounded Data and settings lookup results',()=>{
  assert.deepEqual(compactResult({objects:[{id:'Marine'}],pagination:{total:1}}),{pagination:{total:1},objects:[{id:'Marine'}]});
  assert.deepEqual(compactResult({version:39,players:[{id:1,control:'User'}]}),{version:39,players:[{id:1,control:'User'}]});
});

test('compact terrain receipts retain ownership/change counts without repeating the source hash table',()=>{
 const result=compactResult({id:'terrain_example',valid:true,files:[{file:'t3HeightMap',changedBytes:0},{file:'.sc2mcp/locations.json',changedBytes:42,afterBytes:50}],sourceSha256:Object.fromEntries(Array.from({length:24},(_,i)=>['file'+i,'a'.repeat(64)])),issues:[],ownership:{rebuilt:[{id:'forest',objects:80}],unchanged:['east']}}) as Record<string,any>;
 assert.equal(result.changedFiles,1);assert.equal(result.sourceSha256,undefined);assert.deepEqual(result.ownership.unchanged,['east']);assert.equal(result.files[0].file,'.sc2mcp/locations.json');
 const landscape=compileAuthorScript('terrain landscape file=plans/locations.json','save');assert.deepEqual(landscape.map(s=>s.tool),['terrain.landscape.plan_file','terrain.apply','terrain.save']);
});
