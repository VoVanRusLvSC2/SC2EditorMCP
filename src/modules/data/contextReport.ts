import { DataContextQuery } from "./contextQuery.js";
import { flattenDataFields } from "./effectiveData.js";
import type { CatalogAccess } from "./catalogAccess.js";
export type ContextReportContext = {
  readonly actorIssues: CatalogAccess["actorIssues"];
  readonly contextPage: CatalogAccess["contextPage"];
  readonly crossReferences: CatalogAccess["crossReferences"];
  readonly references: CatalogAccess["references"];
  readonly schema: CatalogAccess["schema"];
  readonly validate: CatalogAccess["validate"];
};

export async function context(ctx: ContextReportContext, args: DataContextQuery = {}) {
  const {
    records,
    requested,
    all,
    filtered,
    ids,
    ctypes,
    domains,
    needles,
    linkReferences,
    objects,
    pagination,
  } = await ctx.contextPage(args);
  const selective = Boolean(
    requested ||
    ids.size ||
    ctypes.size ||
    domains.size ||
    needles.length ||
    args.text ||
    args.parent ||
    args.link,
  );
  const selectedRecordKeys = new Set(filtered.map((object) => object.recordKey));
  const selectedIds = new Set(
    filtered.flatMap((object) => (object.id ? [object.id.toLowerCase()] : [])),
  );
  const selectedObjects = new Set(
    filtered.map((object) => `${object.ctype}:${object.id ?? ""}`.toLowerCase()),
  );
  const cross = args.includeReferences === false ? undefined : await ctx.crossReferences();
  if (cross) cross.issues.push(...ctx.actorIssues(records));
  const allReferences =
    args.includeReferences === false
      ? undefined
      : [...(linkReferences ?? ctx.references(records)), ...(cross?.references ?? [])];
  const matchingReferences = allReferences?.filter(
    (reference) =>
      !selective ||
      (selectedIds.has(reference.value.toLowerCase()) &&
        (!domains.size ||
          !reference.targetDomain ||
          domains.has(reference.targetDomain.toLowerCase()))) ||
      selectedObjects.has(reference.object.toLowerCase()),
  );
  const references = matchingReferences?.slice(0, args.limit ?? 200);
  const visibleRecords = selective
    ? records.filter((record) => selectedRecordKeys.has(`${record.layer}:${record.absolute}`))
    : records;
  return {
    files: visibleRecords
      .filter((record) => args.includeDependencies !== false || record.layer === "workspace")
      .map((record) => ({
        file: record.file,
        layer: record.layer,
        provenance: record.provenance,
        objects: record.document.entries().length,
        sha256: record.document.sha256,
        engineActive: record.engineActive,
        activationMode: record.activationMode,
        activationWarnings: record.activationWarnings,
        dependencyAvailability: record.dependencyAvailability,
        declarationOrder: record.declarationOrder,
      })),
    corpusSummary: {
      files: records.length,
      objects: all.length,
      objectTypes: new Set(all.map((entry) => entry.ctype)).size,
    },
    objects,
    references,
    pagination,
    referencePagination: {
      total: matchingReferences?.length ?? 0,
      truncated: (matchingReferences?.length ?? 0) > (references?.length ?? 0),
      scope: "Loaded GameData XML; use data.references for complete paginated cross-domain queries",
    },
    coverageIssues: [...records.issues, ...(cross?.issues ?? [])].slice(0, 200),
    coveragePagination: {
      total: records.issues.length + (cross?.issues.length ?? 0),
      truncated: records.issues.length + (cross?.issues.length ?? 0) > 200,
      details: "data.references issueOffset/issueLimit",
    },
    diagnostics: requested
      ? (await ctx.validate(requested)).diagnostics.slice(0, args.limit ?? 200)
      : [],
    schema: {
      mode: "observed-bundled-plus-dynamic",
      activeObjectTypes: new Set(
        all.filter((entry) => entry.engineActive === true).map((entry) => entry.ctype),
      ).size,
      activeFieldPaths: new Set(
        all
          .filter((entry) => entry.engineActive === true)
          .flatMap((entry) =>
            flattenDataFields([entry]).map((field) => `${entry.ctype}.${field.path}`),
          ),
      ).size,
      coverage: ctx.schema.coverage(),
    },
    ...dataAuthoringGuide(),
  };
}

function dataAuthoringGuide() {
  return {
    operations: [
      "recipe.unitConfigure",
      "recipe.spellConfigure",
      "recipe.unitCopy",
      "recipe.spell",
      "object.create",
      "object.clone",
      "object.rename",
      "object.delete",
      "object.setParent",
      "object.setType",
      "object.setAttribute",
      "object.removeAttribute",
      "field.set",
      "field.setLink",
      "field.setAttribute",
      "field.removeAttribute",
      "field.remove",
      "array.append",
      "native.add",
      "recipe.weaponBurn",
      "recipe.unitTextureByVital",
      "recipe.unitActor",
      "recipe.effectModel",
      "recipe.instantAbility",
      "recipe.targetAbility",
      "recipe.abilityCharges",
      "recipe.projectileEffect",
      "recipe.veterancy",
      "recipe.xpSearch",
      "recipe.learn",
      "recipe.unitAbilityAnimation",
    ],
    recipes: {
      "recipe.unitConfigure": {
        tool: "data.unit.configure",
        updates: ["local Unit scalar fields", "optional local main Actor scale"],
        limits:
          "Explicit changes only; shared mechanics and animations preserved. Does not create missing units or Actors.",
      },
      "recipe.spellConfigure": {
        tool: "data.spell.configure",
        updates: ["compact spell damage/cost/cooldown/range", "burn timing"],
        limits:
          "Explicit local recipe graph and private cooldown required. Does not replace shape, targeting, cards or presentation.",
      },
      "recipe.unitCopy": {
        tool: "data.unit.copy",
        creates: ["derived CUnit", "independent main CActorUnit", "visual preloads"],
        limits:
          "Unique GenericUnit source profile only. Existing weapons/abilities/morphs remain shared. Creation-only; native playback untested.",
      },
      "recipe.spell": {
        tool: "data.spell",
        creates: [
          "native damage/pulse/line/ring/burn graph",
          "ability",
          "derived Button",
          "Model/Sound Actors",
          "preloads",
        ],
        limits:
          "Creation-only, exact active Model/Button IDs. Delay requires warningModel. Existing targeting/card/reference guards remain. Static validation is not native playback.",
      },
      "recipe.learn": {
        tool: "data.hero.learn",
        requires:
          "Bound explicit unparented CBehaviorVeterancy table, local instant/target abilities with explicit Levels, valid distinct learn cards",
        semantics:
          "Native CAbilLearn points and per-level gains, Learn1..Learn20 commands, minimum/skip rank gates; execution Data remains separate",
        limits:
          "No competing learn pool, unknown inherited veterancy or implicit rank count. Native point/rank/UI behavior needs gameplay testing",
      },
      "recipe.abilityCharges": {
        tool: "data.ability.charges",
        requires: "One unambiguous local CAbilEffectInstant/Target with direct indexed Cost[0]",
        semantics:
          "Own the native Charge subtree; preserve effects, energy, cooldown and command card. Explicit Abil/Unit/Player/Global scope, own/default link and optional natural recovery; max0 disables the charge gate",
        limits:
          "Direct level-zero execution abilities only; shared state and recovery require native gameplay checks; no Behavior/OffCost or unindexed local costs",
      },
      "recipe.projectileEffect": {
        tool: "data.effect.projectile",
        creates: ["CEffectLaunchMissile", "CActorAction", "merged Preload.xml dependencies"],
        requires:
          "Explicit matching GenericAttack launch/impact source tokens, one ActionDamage event, unique native ammo/Missile Actor/Model, impact Effect, Damage Effect and impact Model",
        semantics:
          "Retain native ammo/mover, rebind launch/impact/damage and pin missile/impact/sound presentation instead of implicit new-ID asset lookups",
        limits:
          "Observed GenericAttack/GenericAttackMissile profile only; body animation, visual/audio playback and mechanics require native checks; single-catalog only",
      },
      "recipe.unitAbilityAnimation": {
        tool: "data.actor.ability_animation",
        creates: ["Owned ability phase events on one existing local main CActorUnit"],
        requires:
          "Unique active unit/ability/main Actor and resolved effective Model; actual installed/imported M3 sequence metadata",
        semantics:
          "Cast/channel/finish phase bindings, stop/death/movement cleanup; unrelated native events remain intact. Saved plans pin observed asset revision.",
        limits:
          "Single catalog; conservative ownership/parent guards; sequence existence does not establish native playback or artistic suitability",
      },
      "recipe.xpSearch": {
        tool: "data.xp.search",
        creates: ["CGame:Dflt VeterancySearchRadius override"],
        requires: "Explicit radius; replace:true when changing an existing local radius",
        semantics:
          "Map-wide native kill-XP recipient search; radius0 disables nearby automatic recipients",
        limits:
          "Does not override behavior-level sharing or native XP eligibility; not a per-hero setting",
      },
      "recipe.veterancy": {
        tool: "data.hero.veterancy",
        creates: ["CBehaviorVeterancy", "local unit behavior binding and Hero flag"],
        requires:
          "Local unit with resolvable unambiguous parents and no other known veterancy; existing level Effect",
        semantics:
          "Native kill XP; cumulative XP thresholds become native per-transition costs; level entries start at0 for displayed level1; cumulative life and four damage-kind deltas",
        limits:
          "Per-behavior sharing disabled; map-wide CGame search remains inherited unless data.xp.search explicitly changes it. Presentation and actual native level/stat behavior require separate engine checks; single-catalog only",
      },
      "recipe.instantAbility": {
        tool: "data.ability.instant",
        creates: ["CAbilEffectInstant", "optional local-unit ability/card binding"],
        requires:
          "One active same-class native template; existing effect and button; explicit indexed card when binding a local unit",
        semantics:
          "Inherit native execution defaults, set energy and unit cooldown, neutralize inherited life/resource cost and optionally research requirements. Existing ability replacement is explicit.",
        limits:
          "Single catalog only; other inherited behavior, native execution and presentation still require target tests",
      },
      "recipe.targetAbility": {
        tool: "data.ability.target",
        creates: ["CAbilEffectTarget", "optional local-unit ability/card binding"],
        requires:
          "Explicit active same-class source template, existing effect/button, explicit indexed local unit/card when binding",
        semantics:
          "Native inherited target/filter/cursor semantics; optional range, energy, unit cooldown. Does not infer unit/point target behavior.",
        limits:
          "Single catalog only; valid/invalid targeting, execution and presentation require native tests",
      },
      "recipe.unitActor": {
        tool: "data.apply",
        creates: ["native-class unit Actor"],
        requires: "One native source Actor with a GenericUnit template; explicit unit and Model",
        semantics:
          "Copy authored presentation, rebind unit events, pin display/build/placement Model and retain the source native class. replace:true explicitly rebuilds an existing Actor.",
        limits: "Concrete source layer overlays and full native rendering are not simulated",
      },
      "recipe.effectModel": {
        tool: "data.apply",
        creates: ["CActorModel", "merged Preload.xml dependencies"],
        semantics:
          "Native Start/Stop event, Source/Caster/Target context, host/site operation, inherited scale and one-shot orphan policy are explicit. stopEffect/stopEvent close the bracket. Model/Actor/Effect and related sound preloads are committed atomically. replace:true rebuilds an existing Actor.",
        limits: "Model existence is checked; engine playback remains a separate test",
      },
      "recipe.weaponBurn": {
        creates: [
          "CEffectDamage",
          "CBehaviorBuff",
          "CEffectApplyBehavior",
          "CEffectSet",
          "CActorModel",
        ],
        patches: "carrierEffect.carrierPath",
        defaults: {
          carrierCtype: "CEffectCreatePersistent",
          carrierPath: "PeriodicEffectArray[0]",
          attachSite: "SOpAttachHead",
        },
      },
      "recipe.unitTextureByVital": {
        creates: ["2x CTexture per slot", "CValidatorUnitCompareVital", "CActorStateMonitor"],
        semantics:
          "fractional Life threshold with reversible healthy/damaged TextureSelectById states",
        defaults: { pollInterval: 0.5 },
        requires: "healthy and damaged DDS paths for every declared model material slot",
      },
    },
    recommendedWorkflow:
      "one data.context + one data.apply; data.apply includes validation, minimal diff, backup and atomic commit",
  };
}
