export const authoringGuide = {
  start:
    "Read project.status for draft, saved and current-document boundaries. Supply a listed task to see its steps. Use modkit.batch for compatible steps and review before any write.",
  liveQuickStart: {
    section: "live",
    scope:
      "Edit the current document with supported direct live tools, or prepare existing generators and refresh the same saved path when reload is accepted. A refresh closes and reopens the map in the same Editor and resets native Undo.",
    format:
      "Use one compact command per line with modkit.author; mode=plan previews, while mode=stage performs supported live operations. Obtain the actual sessionId from the begin receipt; @s1.sessionId only references a prior step inside the same author request.",
    examples: [
      "Inspect live.windows and live.capabilities first; do not save or dismiss dialogs just to inspect.",
      "live history archive=Current.SC2Map windowId=123",
      "live undo archive=Current.SC2Map windowId=123 historyId=<historyId>",
      "live refresh.history archive=Current.SC2Map windowId=123",
      "live redo archive=Current.SC2Map windowId=123 mode=same_file_refresh revisionId=<revisionId>",
      "live settings.player archive=Current.SC2Map windowId=123 playerId=2",
      "live lighting.ambient archive=Current.SC2Map windowId=123 preset=LiveRelayDusk",
      "live terrain.point archive=Current.SC2Map windowId=123 x=648 y=434",
      'live placement.group archive=Current.SC2Map windowId=123 type=Barrels points="26.5,26.5;28.5,26.5"',
      'live placement.start archive=Current.SC2Map windowId=123 type=Barrels points="26.5,26.5;28.5,26.5"',
      "Poll live placement.job_status jobId=<jobId> before any subsequent Save.",
      'live trigger.income archive=Current.SC2Map windowId=<AI-or-Terrain-window> player=1 every=5 amount=100 name="Mineral Income"',
      'live trigger.append_action archive=Current.SC2Map windowId=456 path="MAIN/End Phase" action=skip_remaining',
      'live trigger.append_action archive=Current.SC2Map windowId=456 path="MAIN/End Phase" action=builtin_default actionName="Set Variable" useDefaults=true',
      'live trigger.append_event archive=Current.SC2Map windowId=456 path="MAIN/End Phase" eventName="Map Initialization" useDefaults=true',
      'live trigger.append_event archive=Current.SC2Map windowId=456 path="MAIN/End Phase" event=periodic seconds=5',
      'live trigger.append_numeric archive=Current.SC2Map windowId=456 path="MAIN/End Phase" kind=action name="Set Global Time Scale" parameter="Time Scale" numberType=real value=2.5',
      'live trigger.details archive=Current.SC2Map windowId=456 path="MAIN/End Phase"',
      'live trigger.details archive=Current.SC2Map windowId=456 path="MAIN/Rounds" groupPath=3/1/1/2',
      'live trigger.parameters archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions groupPath=3/1/1/2 itemIndex=1 parameterPath=2 expectedDetailHash=<fingerprint>',
      'live trigger.append_condition archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions groupPath=3/1/1/1 expectedDetailHash=<fingerprint> conditionName=Comparison useDefaults=true',
      'live trigger.set_wait archive=Current.SC2Map windowId=456 path="MAIN/End Phase" actionIndex=2 expectedDetailHash=<fingerprint> seconds=3.5',
      'live trigger.append_configured archive=Current.SC2Map windowId=456 path="MAIN/Start" kind=action name="Create Units With Default Facing" edits="integer:Count=6;unit:Type=Murloc Marine;point:Point=Spawn"',
      'live trigger.configure archive=Current.SC2Map windowId=456 path="MAIN/Start" section=actions itemIndex=1 expectedDetailHash=<fingerprint> edits="integer:Count=7;unit:Type=Murloc Marine;point:Point=Spawn"',
      'live trigger.set_unit archive=Current.SC2Map windowId=456 path="MAIN/Start" section=actions itemIndex=1 expectedDetailHash=<fingerprint> parameterIndex=2 expectedParameterHash=<fingerprint> unitName="Murloc Marine"',
      'live trigger.bind archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions groupPath=3/1/1/2 parameterPath=2 itemIndex=1 parameterIndex=1 expectedDetailHash=<detail> expectedParameterHash=<parameters> source=variable name=Round origin=Local',
      'live trigger.declaration archive=Current.SC2Map windowId=456 path="MAIN/Reward"',
      'live trigger.declaration_set archive=Current.SC2Map windowId=456 path="MAIN/Reward" field=initial value=100 expectedDeclarationHash=<declaration>',
      'live trigger.patch archive=Current.SC2Map windowId=456 path="MAIN/Start" saveOnComplete=true <<EDITS\nappend_action action=wait seconds=0.25 as=Pause\nset_wait actionIndex=@Pause seconds=0.5\nEDITS',
      'live trigger.move archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions itemIndex=7 expectedDetailHash=<detail> destinationGroupPath=6/2',
      'live trigger.edit archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions groupPath=6/2 itemIndex=1 expectedDetailHash=<detail> operation=delete',
      'live trigger.set_point archive=Current.SC2Map windowId=456 path="MAIN/Start" section=actions itemIndex=1 expectedDetailHash=<fingerprint> parameterIndex=4 expectedParameterHash=<fingerprint> pointName="MCP Spawn Point"',
      "live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true",
      "live refresh.author sessionId=<sessionId> <<EDITS\n<compact component commands>\nEDITS",
      "If GUI Triggers changed: live refresh.compile_begin sessionId=<sessionId>; then live refresh.compile_finish sessionId=<sessionId>.",
      "When preparation is complete and Save was requested: live refresh.apply sessionId=<sessionId>.",
      "Alternatively after compile_begin, when Save was requested: live refresh.compile_apply sessionId=<sessionId> combines finish and guarded apply.",
    ],
    limitations: [
      "Use saveIfDirty=true only when the user requested saving their current edits; otherwise do not overwrite unsaved work.",
      "compile_pending means observe the same job with compile_finish again; compile_stale requires compile_begin after edits. After confirmed compile_failed, fix the issue and call compile_begin retryFailed=true. Unknown submission or adoption requires inspection, never blind retry.",
      "Native compilation is not a visual or gameplay test. Reconnect an outdated MCP; job bindings are process-local.",
      "Use native history for the selected module. Confirmed same-file publications have durable revision IDs for package-level Undo and Redo.",
    ],
  },
  liveCompilePolicy:
    "When a prepared same-file refresh changes GUI triggers, run live refresh.compile_begin sessionId=... once, then poll live refresh.compile_finish sessionId=... until prepared. Pending means observe the same job, never restart it. Finish adopts only the exact compiled snapshot; apply separately after the user requested saving. Unknown submission or adoption requires inspection, not replay. Reconnect loses this shortcut's in-memory job binding. Native compilation does not establish gameplay.",
  livePolicy:
    "Full current-document authoring is the target; do not mark the live mode complete while component providers are missing. Use live document.status/save for native same-file Save. Existing Doodads/Units use live placement.prepare/inspect/duplicate/move. New palette types use live placement.catalog/create with a fresh scene snapshot, exact palette row/type/hash and explicit Unit owner; native footprint/grid snapping can fail exact coordinate verification. Inspect that same instance instead of recreating it. Data batches use live data.read/author with existing compact Data recipes, omitted file= and explicit apply=true; one current XML dataspace, pending XML and stale guards are preserved. Full XML is distinct from model/rendered proof. Scalar fields require the requested Unit's value-panel header, not just its selected row. Use live.trigger.create with trigger and/or definitions for a complete GUI system in a new library. Use live.trigger.patch for coordinated edits to existing GUI and individual Trigger tools for exact single edits. Use live.trigger.prepare/apply for staged library import; current layouts use live.ui.create/read/author. Localized Text uses live.text.read/author, then requested native Save and live.text.verify: its original exporter is cached until Save, and the shared pending guard must not be bypassed. Resource files use live.import.prepare/apply in the current Import window under Assets/<folder>/ (16 files, 16 MiB each and 64 MiB total). Use replaceExisting=true for exact saved files in a clean document. Requested native Save then live.import.verify confirms saved bytes. Direct Terrain and existing GUI-graph replacement remain unfinished. When same-file refresh is accepted, use live refresh.begin with mode=same_file_refresh and saveIfDirty=true only if the user requested saving; author through live.refresh.author/call, then apply once. Existing generators can prepare Terrain, GUI and linked components. live refresh.resource accepts one add/replace/remove with sessionId, action, path and source; live.refresh.resources accepts a grouped changes array. Refresh reloads the same path, resets native Undo and protects pending buffers; never substitute another map. Connectivity uses live.windows/capabilities without save or live.connect. A stale connection may need reconnecting. Checkpoint copies require explicit user selection. Never replay unknown native commits, replace an open archive with an offline writer, dismiss user dialogs or repurpose the hidden test DLL.",
  nativeEditorPolicy:
    "Optional pinned SC2NativeToolkit: editor.status reports connection without Editor startup; editor.check queues native load/Data, compile and save/reopen checks on a saved archive; editor.data.audit submits a full original effective-Data audit with separate native status/cancel and explicit coverage limits; editor.job polls compact results; editor.capture queues native images; editor.stop closes the owned hidden Editor. map.preview remains the fast ModKit renderer. Unknown diagnostics and native images do not certify gameplay.",
  testPolicy:
    "project.test.plan file=tests.json resolves a reusable saved-map suite; project.test.run planId=... in stage mode explicitly launches checks. Existing retained bridges are leased sequentially. Read compact status/report; source changes invalidate prior acceptance. Five trigger folders are recommended, never mandatory.",
  landscapePolicy:
    "For a whole designed location, prefer terrain scene.plan profile=outpost|woodland zone=... tileset=... rect=... baseTexture=... pathTexture=...; optional accentTexture/detailTexture/lighting use verified target IDs. This combines measured hierarchy, clear routes/plaza, materials and optional lighting in the owned Terrain transaction; preview=false skips the one schematic. Inspect named owned zones with terrain landscape.inspect; use zone and field to page exact config values. Refine with terrain landscape.zone zone=... expectedRequestHash=... changes.config.clusterRadius=8. Only config/terrain merge; nested objects and arrays replace whole fields. Omitted values and bindings remain unchanged. Stage/save uses the existing Terrain transaction.",
  qualityPolicy:
    "project quality.plan prepares a bounded reusable review plan without starting native jobs. Retain separate static, Editor, rendered and gameplay evidence.",
  presentationPolicy:
    "Player-facing abilities/effects normally include native Actor/Model feedback for cast, movement/travel and impact/area, plus sound when appropriate. Invisible helper effects/passives are explicit exceptions. Use native event/host/site-op/lifecycle bindings and visual preloads; mechanics or a Model ID alone do not prove visible playback.",
  format:
    "One command per line: section verb key=value. Quote values containing spaces. Use dotted keys for nested arguments and JSON only for complex arrays. A <<TAG block preserves Galaxy source, a live GUI command patch or a live refresh authoring batch verbatim. In the same command script, sessionId=@s1.sessionId refers to the earlier refresh begin/prepare/resume step s1.",
  modes: {
    plan: "Read or preview only; module tools keep their dry-run defaults.",
    stage: "For supported recipes, apply to staged workspace files without saving.",
    save: "For supported recipes, apply and save with existing stale guards. Compatible adjacent same-catalog Data commands form one atomic group; earlier distinct groups may remain saved if a later group fails.",
  },
  dataGroupingPolicy:
    "Adjacent compatible Data, Text, Settings, Terrain and single-object Placement commands share one candidate and grouped save. Original schemas/defaults and per-tool limits remain authoritative. Reads, differing files/options, advanced guards and external result references retain boundaries. Data recipes expand inside the transaction with a final limit of 500 native operations. Receipts keep the first command ID; compilation reports declared scopes and avoided calls, while module results report actual files and validity.",
  dataQuickStart: {
    preferred:
      "Use data unit and data spell before low-level XML/JSON. Send multiple adjacent commands in one modkit.author call. mode=plan previews; mode=save stages and saves the complete Data group once.",
    spells:
      "kind=damage|pulse|line|ring|burn|projectile. Required id/kind/damage/model/face. Projectile additionally requires sourceEffect/sourceActor native launch templates and retains their ammo/mover/travel model. Optional unit+slot binds a 3x5 card. cast/channel/finish use actual main-model sequence names in the same transaction; actor defaults to unit ID for derived units. A positive area delay requires warningModel. Burn damage is per tick. Sound optional; target templates and sourceAbility remain explicit.",
    unit: "data unit id=Hero from=Marine life=600 scale=1.2 heroic=true creates a derived Unit and independent main Actor, retaining the source movement/attack/death presentation. Existing weapons, abilities and morph forms remain shared. Unsupported layered actors or ambiguous templates reject; no recursive graph duplication or silent replacement.",
    limits:
      "Button text/icon/hotkey inherit face. Spell cast/channel/finish and standalone data actor.ability_animation verify real model sequences; invented sequences reject the whole transaction. data unit.presentation unit=Hero reviews standard icons, armor, primary Actor, weapon animation selectors and effect links. data unit.presentation.repair unit=Hero actor=HeroActor sourceActor=Marine restores native selection/armor/attack groups while preserving custom spell events and modules. Static links do not prove native playback or balance. Creation rejects existing IDs; configure commands preserve omitted fields.",
    updates:
      "data unit.configure id=Hero life=800 speed=3 scale=1.4 changes explicit local Unit values and optional main Actor scale. data spell.configure id=Pulse damage=50 energy=20 cooldown=8 tunes an existing compact spell; target range and burn duration/period are supported where applicable. Omitted values, shape, cards, presentation and manual fields remain unchanged. No graph replacement or implicit creation.",
  },
  examples: [
    "live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true",
    "project organize genre=mission",
    "terrain catalog tileset=Agria section=vegetation limit=8",
    "terrain catalog section=missions mission=zlab02 limit=12",
    "terrain style tileset=Agria profile=forest",
    "terrain palette_preview tileset=Agria section=vegetation limit=6 includeImage=false",
    "terrain visual_reference category=doodads query=forest limit=8",
    "terrain measure id=ChainLinkFenceStraight includeImage=false",
    "terrain load.inspect",
    "terrain prefab tileset=Agria recipe=base_entrance clearance=6 includeImage=false",
    "terrain scene.plan zone=west_outpost profile=outpost tileset=Agria rect=8,8,96,96 baseTexture=AgriaDirt pathTexture=AgriaDirtRoad accentTexture=AgriaGrass density=standard preview=false",
    "terrain assemble zone=north_gate tileset=Agria recipe=base_entrance at=40,50 clearance=6 includeImage=false",
    "terrain compose zone=west_forest tileset=Agria profile=forest rect=10,10,30,30 count=40 seed=42",
    "map status",
    "terrain paint texture=AgriaDirt at=20,30 radius=8 strength=0.4",
    "terrain pathing rect=10,10,20,20 layer=noBuilding mode=block",
    "objects unit id=Marine at=25,31 owner=1 count=3",
    "objects remove ids=101,102",
    "objects unit_refs ids=101,102",
    "data set id=MyMarine path=LifeMax value=600",
    "data card.check unit=Hero",
    "data unit id=Hero from=Marine life=600 scale=1.2 heroic=true",
    "data spell id=Pulse kind=pulse unit=Hero slot=11 damage=40 radius=4 model=GhostEMPAttackImpactEffect face=EMP energy=25 cooldown=5",
    "data spell id=Rift kind=line damage=48 model=GhostEMPAttackImpactEffect face=EMP delay=1.4 warningModel=MyWarningModel",
    "data spell id=Burn kind=burn damage=2 duration=180 period=1 model=MyFireModel face=Snipe",
    "data ability.instant id=Pulse effect=PulseSearch button=Pulse energy=25 cooldown=5",
    "data ability.target id=TargetPulse sourceAbility=Snipe effect=TargetDamage button=TargetPulse range=6 energy=25 cooldown=5",
    "data ability.charges id=TargetPulse max=3 start=3 use=1 regen=8 location=Unit",
    "data effect.projectile id=PointLaunch sourceEffect=EMPLaunchMissile sourceActor=GhostEMPAttack impactEffect=PointSearch damageEffect=PointDamage impactModel=GhostEMPAttackImpactEffect",
    "data hero.veterancy id=HeroXP unit=Hero levelEffect=LevelUp xp=0,50,150 lifeDelta=100 damageDelta=5",
    "data xp.search radius=0",
    "data hero.learn id=HeroLearn unit=Hero veterancy=HeroXP ability=Pulse button=LearnPulse card.page=0 card.slot=14 card.row=1 card.column=3",
    "data actor.ability_animation id=PulseMotion actor=HeroActor unit=Hero ability=Pulse cast=Attack loopCast=true",
    "logic function file=Scripts/Waves.galaxy <<END\\nvoid SpawnWave() { }\\nEND",
    "gui plan file=plans/gui-mission.json",
    "gui folder path=ROUNDS/WAVES genre=arena",
    "gui move type=Trigger id=0123ABCD folder=ROUNDS/WAVES genre=arena",
    "gui script identifier=RoundHelpers folder=ROUNDS/WAVES genre=arena <<END\\nvoid PrepareRound() { }\\nEND",
    "ui timer stylePrefix=MissionTimer",
    "cutscene show file=Base.SC2Data/Cutscenes/Intro.SC2Cutscene",
    'text set key=Mission/Title value="Defend the base" locale=ruRU',
    "settings player id=2 control=Computer color=3",
    "ai find text=Wave",
    "assets find query=marine",
    "casc find query=marine",
    "document empty kind=map width=64 height=64 destination=NewMap",
  ],
  logicDefault:
    "Native GUI triggers and real folders for new gameplay logic. Hand-authored Galaxy requires an explicit request; legacy logic/galaxy file/function/body commands still accept explicit Galaxy source without conversion.",
  unitPlacementDefault:
    "Preplace known starting bases, resources, armies and permanent guards in Objects using Placement tools. Initialization binds to those identities; do not recreate them at startup. Runtime creation is for dynamic waves, reinforcements and summons.",
  ownershipDefault:
    "Hero abilities, native costs/cooldowns/buttons and XP/levels belong in Data. Triggers coordinate rounds, objectives, UI and Banks and issue native ability orders. When graphical organization is requested, use actual Triggers folders, not Galaxy directories. Explicit visible Custom Script blocks may contain complex Galaxy code; generate runtime from that same GUI source.",
  sections: {
    project: "organize/check/quality.plan",
    map: "status/check/preview/create/clone",
    document: "empty/status",
    terrain:
      "status/check/paint/blend/raise/lower/flatten/pathing/nav/decorate/cliff/cliff.repair/ramp/ramp.place/landscape/landscape.inspect/landscape.zone/catalog/style/compose/scene.plan/measure/palette_preview/prefab/assemble",
    objects: "status/check/unit/doodad/remove",
    data: "unit/unit.configure/spell/spell.configure/find/check/set/ability.instant/ability.target/ability.charges/hero.veterancy/hero.learn/actor.ability_animation",
    logic: "status/check/symbols/file/function/body (Galaxy)",
    gui: "status/check/plan (explicit)",
    ui: "status/timer/frame/property/anchor/remove/template",
    cutscene: "status/show/create/compose",
    text: "check/set",
    settings: "status/players/player/player.set",
    ai: "status/find/check/definition/wave",
    assets: "find/inspect/inspect_many/preview/measure",
    casc: "find",
    lighting: "status",
  },
  limits:
    "20 underlying MCP steps, 64 KiB source. Every command runs the original tool schema; unsupported aliases fail before any tool is called.",
};

const taskHelp = {
  campaign: {
    first: "world.plan_campaign",
    input: "A campaign mission design with ordered stages, objectives and routes.",
    example: "examples/mission-sdk/last-shift.campaign.json",
    check:
      "Review the planned stages. After world.build, use world.verify with the plan ID and revision.",
  },
  archive: {
    first: "map.archive.inspect",
    input: "A saved map or mod under the active workspace.",
    steps: [
      "Inspect the component inventory. Import components for Data, Text or GUI edits.",
      "Export the saved components and inspect the resulting archive before native tests.",
    ],
    guide: "docs/RUNTIME_AND_ARCHIVES.md",
  },
  mission: {
    input: "A saved map and its placed unit, point and camera IDs",
    steps: [
      "Define each stage, its activation event, win and loss conditions.",
      "Bind the script to placed IDs. Put shared functions in role-specific folders such as FUNCTIONS/RADIO so recovery can assign native labels.",
      "Use recovery.build for authored Galaxy or trigger.author for a typed GUI request.",
    ],
    example: "examples/authoring/factory-raid.json",
  },
  galaxy: {
    first: "recovery.status",
    setup:
      "If recovery.status is unavailable, follow README.md#build-your-first-mission-on-windows.",
    build:
      "Load example as JSON arguments for recovery.build and pass expectedRevision from recovery.status. Paths are relative to the workspace root.",
    check:
      "Read strictExact, typedComplete and folders.issues in the build receipt. If a candidate exists, open that path in the Editor and choose Module > Triggers. Keep review status until the requested native checks are complete.",
    example: "examples/authoring/factory-raid.json",
    source: "examples/authoring/factory-raid.galaxy",
  },
  heroes: {
    tool: "modkit.author",
    example: "examples/authoring/foundry-heroes.txt",
    playtest: "examples/authoring/foundry-playtest.json",
    usage:
      "Pass the example text as script. Preview with mode=plan, then use save. Adjacent unit and spell commands for one file share validation and save.",
    singleUnit:
      "data.unit.with_spells binds one derived unit to one to four spells in a single transaction.",
    check:
      "Inspect inherited presentation and free card slots. In SC2 issue each ability and match execution, damage and impact actor events.",
  },
  verification: {
    static: "trigger.validate and data.validate inspect saved components.",
    plan: "project.test.plan takes file or manifest and returns the map hash and required checks.",
    run: "project.test.run takes the plan ID. Read project.test.status and project.test.report for native compilation and game outcomes.",
  },
};
type CommandSection = keyof typeof authoringGuide.sections;
export const helpSections = [
  "all",
  "index",
  "live",
  "surface",
  ...(Object.keys(taskHelp) as (keyof typeof taskHelp)[]),
  ...(Object.keys(authoringGuide.sections) as CommandSection[]),
] as const;

export function helpFor(section?: (typeof helpSections)[number]) {
  switch (section) {
    case "index":
      return {
        workflows: Object.keys(taskHelp),
        commands: Object.keys(authoringGuide.sections),
        other: ["surface", "live"],
        modules: "docs/AUTHORING_MODULES.md",
      };
    case "archive":
    case "campaign":
    case "mission":
    case "galaxy":
    case "heroes":
    case "verification":
      return taskHelp[section];
    case "gui":
      return {
        command: "gui author file=TriggersPlan.json",
        direct: "trigger.author accepts request or file and mode=plan|stage|save",
        usage:
          "Use one ordered request array for related changes. Native compilation remains separate.",
      };
    case "text":
      return {
        set: 'text set key=Mission/Title value="Relay Signal"',
        command:
          "text style id=MissionTitle create=true template=StandardExtendedTemplate height=24",
        lookup: "text.context response=compact with the known styleFile",
        inspect: "text.inspect_styles reads up to 20 styles and skips consumer scans by default",
        usage: "Put styles from the same file together to share validation and save.",
      };
    case "surface":
      return {
        tool: "terrain.surface.sample",
        args: {
          samples: [
            { kind: "height", x: 10, y: 12 },
            { kind: "texture", x: 20, y: 24 },
          ],
        },
        select: ["engineValidated", "result"],
        usage:
          "Send up to 32 probes per directory. Height vertices and MASK pixels have different coordinate domains.",
      };
    case "live":
      return authoringGuide.liveQuickStart;
    case "data":
      return {
        format: authoringGuide.format,
        modes: authoringGuide.modes,
        ...authoringGuide.dataQuickStart,
        examples: authoringGuide.examples.filter((example) => /^data (unit |spell )/.test(example)),
      };
    default:
      if (section === undefined || section === "all") return authoringGuide;
      return {
        section,
        commands: authoringGuide.sections[section],
        examples: authoringGuide.examples.filter((line) => line.startsWith(section + " ")),
      };
  }
}
