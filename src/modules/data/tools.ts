import { registerOptimizerTools } from "../optimizer/tools.js";
import { spellRecipeSchema } from './spellRecipe.js';
import { unitCopySchema } from './unitCopyRecipe.js';
import { unitConfigureSchema, spellConfigureSchema } from "./configureRecipes.js";
import {checkEffectPresentation,presentationSchema} from './presentation.js';
import {checkUnitPresentation,unitPresentationSchema} from './unitPresentation.js';
import {inspectCatalog} from "./encounterCatalog.js";
import {reviewPulse} from "./pulseReview.js";
import {isolationSchema,isolationReview} from "./isolation.js";
import {compactDataBatch,compactDataValidation,DataResponseStore} from './responseStore.js';
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { DataWorkspace } from "./workspace.js";
import {DataAuthoringError} from "./authoringValidation.js";
import {DataCardBindingError,cardReviewSummary} from './cardBindings.js';
import type { DataNativeFieldSpec, DataObjectSelector, DataOperation } from "./types.js";

const scalar = z.union([z.string(), z.number(), z.boolean()]);
const dataId = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const animationSequence=z.string().regex(/^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/).max(128);
const unitAnimationSchema=z.object({id:dataId,actor:dataId,unit:dataId,ability:dataId,cast:animationSequence.optional(),channel:animationSequence.optional(),finish:animationSequence.optional(),loopCast:z.boolean().default(false),clearFinishOnMove:z.boolean().default(true),clearFinishOnStop:z.boolean().default(false),replace:z.boolean().default(false),expectedAssetRevision:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
const instantAbilitySchema=z.object({id:dataId,sourceAbility:dataId.default('Stimpack'),effect:dataId,button:dataId,energy:z.number().nonnegative().lt(524288).default(0),cooldown:z.number().nonnegative().lt(524288).default(0),clearRequirements:z.boolean().default(true),replace:z.boolean().default(false),unit:dataId.optional(),card:z.object({page:z.number().int().min(0).max(7).default(0),slot:z.number().int().min(0).max(199),row:z.number().int().min(0).max(2),column:z.number().int().min(0).max(4),conflictReason:z.string().trim().min(1).max(160).optional()}).strict().optional()}).strict();
const timedInstantAbilitySchema=instantAbilitySchema.extend({castIntroTime:z.number().nonnegative().lt(524288).optional(),castOutroTime:z.number().nonnegative().lt(524288).optional(),finishTime:z.number().nonnegative().lt(524288).optional()}).strict();
const targetAbilitySchema=timedInstantAbilitySchema.extend({sourceAbility:dataId,range:z.number().nonnegative().lt(524288).optional()}).strict();
const projectileSchema=z.object({id:dataId,sourceEffect:dataId,sourceActor:dataId,impactEffect:dataId,damageEffect:dataId,impactModel:dataId,actor:dataId.optional(),replace:z.boolean().default(false)}).strict();
const abilityChargesSchema=z.object({id:dataId,max:z.number().int().min(0).max(1000),start:z.number().int().min(0).max(1000).optional(),use:z.number().int().min(0).max(1000).optional(),regen:z.number().nonnegative().lt(524288).default(0),location:z.enum(['Abil','Unit','Player','Global']).default('Unit'),link:z.string().regex(/^[A-Za-z_][A-Za-z0-9_/.:-]{0,127}$/).optional(),queue:z.boolean().default(true)}).strict();
const veterancySchema=z.object({id:dataId,unit:dataId,levelEffect:dataId,levels:z.array(z.object({xp:z.number().nonnegative().lt(524288),lifeDelta:z.number().nonnegative().lt(524288).default(0),damageDelta:z.number().nonnegative().lt(524288).default(0)}).strict()).min(1).max(100),xpFraction:z.number().min(0).max(10).default(1),replace:z.boolean().default(false)}).strict();
const xpSearchSchema=z.object({radius:z.number().nonnegative().lt(524288),replace:z.boolean().default(false)}).strict();
const learnSchema=z.object({id:dataId,unit:dataId,veterancy:dataId,points:z.number().int().min(0).max(10000).default(0),pointsPerLevel:z.number().int().min(0).max(10000).default(1),replace:z.boolean().default(false),entries:z.array(z.object({command:z.number().int().min(1).max(20),ability:dataId,button:dataId,minLevel:z.number().int().min(1).max(100).default(1),levelSkip:z.number().int().min(0).max(100).default(1),card:instantAbilitySchema.shape.card.unwrap()}).strict()).min(1).max(20)}).strict();
const selector: z.ZodType<DataObjectSelector> = z.union([z.string().min(1), z.object({ id: z.string().min(1), ctype: z.string().min(2).optional(), domain: z.string().min(1).optional() })]);
const nativeField: z.ZodType<DataNativeFieldSpec> = z.lazy(() => z.object({
  name: z.string().min(1), index: z.union([z.string(), z.number()]).optional(), value: scalar.optional(), link: z.string().optional(),
  attrs: z.record(z.string(), scalar).optional(), children: z.array(nativeField).optional(),
}));
const operation = z.discriminatedUnion("op", [
  unitConfigureSchema.safeExtend({ op: z.literal("recipe.unitConfigure") }),
  spellConfigureSchema.safeExtend({ op: z.literal("recipe.spellConfigure") }),
  spellRecipeSchema.safeExtend({ op: z.literal("recipe.spell") }),
  unitCopySchema.extend({ op: z.literal("recipe.unitCopy") }),
  unitAnimationSchema.extend({ op: z.literal("recipe.unitAbilityAnimation") }),
  veterancySchema.extend({ op: z.literal("recipe.veterancy") }),
  xpSearchSchema.extend({ op: z.literal("recipe.xpSearch") }),
  learnSchema.extend({ op: z.literal("recipe.learn") }),
  timedInstantAbilitySchema.extend({ op: z.literal("recipe.instantAbility") }),
  targetAbilitySchema.extend({ op: z.literal("recipe.targetAbility") }),
  projectileSchema.extend({ op: z.literal("recipe.projectileEffect") }),
  abilityChargesSchema.extend({ op: z.literal("recipe.abilityCharges") }),
  z.object({
    op: z.literal("recipe.unitActor"),
    id: dataId,
    unit: dataId,
    sourceActor: dataId,
    model: dataId,
    replace: z.boolean().default(false),
    scale: z.number().positive().max(20).optional(),
  }),
  z.object({
    op: z.literal("recipe.effectModel"),
    id: dataId,
    effect: dataId,
    model: dataId,
    at: z.enum(["Caster", "Target", "Effect", "Source"]).optional(),
    event: z.enum(["Start", "Stop"]).optional(),
    stopEffect: dataId.optional(),
    stopEvent: z.enum(["Start", "Stop"]).optional(),
    orphanPolicy: z.enum(["keep", "stop"]).optional(),
    host: z.literal("_Selectable").optional(),
    inheritScale: z.boolean().optional(),
    scale: z.number().positive().max(20).optional(),
    siteOp: dataId.optional(),
    replace: z.boolean().default(false),
  }),
  z.object({
    op: z.literal("object.create"),
    as: z.string().optional(),
    ctype: z.string().regex(/^C[A-Z]/),
    id: z.string().min(1),
    parent: z.string().optional(),
    attrs: z.record(z.string(), scalar).optional(),
    fields: z.array(nativeField).optional(),
  }),
  z.object({
    op: z.literal("object.clone"),
    as: z.string().optional(),
    object: selector,
    id: z.string().min(1),
    parent: z.string().optional(),
  }),
  z.object({
    op: z.literal("object.rename"),
    object: selector,
    newId: z.string().min(1),
    updateReferences: z.boolean().optional(),
  }),
  z.object({ op: z.literal("object.delete"), object: selector, force: z.boolean().optional() }),
  z.object({ op: z.literal("object.setParent"), object: selector, parent: z.string().optional() }),
  z.object({
    op: z.literal("object.setType"),
    object: selector,
    ctype: z.string().regex(/^C[A-Z][A-Za-z0-9_]*$/),
  }),
  z.object({
    op: z.literal("object.setAttribute"),
    object: selector,
    attribute: z.string().min(1),
    value: scalar,
  }),
  z.object({
    op: z.literal("object.removeAttribute"),
    object: selector,
    attribute: z.string().min(1),
  }),
  z.object({
    op: z.literal("field.set"),
    object: selector,
    path: z.string().min(1),
    value: scalar,
  }),
  z.object({
    op: z.literal("field.setLink"),
    object: selector,
    path: z.string().min(1),
    link: z.string().min(1),
  }),
  z.object({
    op: z.literal("field.setAttribute"),
    object: selector,
    path: z.string().min(1),
    attribute: z.string().min(1),
    value: scalar,
  }),
  z.object({
    op: z.literal("field.removeAttribute"),
    object: selector,
    path: z.string().min(1),
    attribute: z.string().min(1),
  }),
  z.object({ op: z.literal("field.remove"), object: selector, path: z.string().min(1) }),
  z.object({
    op: z.literal("array.append"),
    object: selector,
    path: z.string().min(1),
    value: scalar.optional(),
    link: z.string().optional(),
    attrs: z.record(z.string(), scalar).optional(),
  }),
  z.object({
    op: z.literal("native.add"),
    object: selector,
    parentPath: z.string().optional(),
    field: nativeField,
  }),
  z.object({
    op: z.literal("recipe.weaponBurn"),
    as: z.string().optional(),
    id: dataId,
    carrierEffect: dataId,
    carrierCtype: z
      .string()
      .regex(/^CEffect[A-Za-z0-9_]*$/)
      .default("CEffectCreatePersistent"),
    carrierPath: z.string().min(1).default("PeriodicEffectArray[0]"),
    impactEffect: dataId,
    duration: z.number().positive(),
    period: z.number().positive(),
    periodicDamage: z.number().nonnegative(),
    visualModel: dataId,
    attachSite: dataId.default("SOpAttachHead"),
    damageKind: z.string().min(1).optional(),
    alignment: z.string().min(1).optional(),
    editorCategories: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal("recipe.unitTextureByVital"),
    as: z.string().optional(),
    id: dataId,
    unit: dataId,
    threshold: z.number().positive().max(1),
    pollInterval: z.number().positive().default(0.5),
    textures: z
      .array(
        z.object({
          slot: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*$/),
          healthyFile: z.string().min(1),
          damagedFile: z.string().min(1),
        }),
      )
      .min(1)
      .max(8),
  }),
]);

function textResult(value: unknown) { return { content: [{ type: "text" as const, text: JSON.stringify(value) }] }; }
async function authorResult<T>(work:Promise<T>){try{return textResult(await work);}catch(error){if(error instanceof DataAuthoringError)return {isError:true,...textResult({accepted:false,authoring:error.verdict,error:{code:error.code,message:error.message}})};if(error instanceof DataCardBindingError)return {isError:true,...textResult({accepted:false,cardReview:cardReviewSummary(error.review),error:{code:error.code,message:error.message}})};if(error instanceof Error&&/^UNIT_ANIMATION_[A-Z_]+(?::|$)/.test(error.message))return {isError:true,...textResult({accepted:false,nativePlayback:'not_checked',error:{code:error.message.split(':')[0],message:error.message.slice(0,1000)}})};throw error;}}

export interface DataToolContext { workspace: DataWorkspace }

export function registerDataTools(server: McpServer, context: DataToolContext): void {
  const data = context.workspace;
  registerOptimizerTools(server, data.workspace);
  server.registerTool('data.unit.presentation',{description:'Bounded declared presentation repair shortlist for one unit: explicit primary Actor/Model, inherited WeaponArray, WeaponStart animation selectors, weapon Effect links and common effect graph visual bindings. Reports ambiguity, parent/default/macro limits and traversal truncation. Read-only; no asset/sequence, sound playback or native visual acceptance is inferred. Use selected effect/Actor tools for exact repairs.',inputSchema:unitPresentationSchema,annotations:{readOnlyHint:true}},async a=>textResult(await checkUnitPresentation(data,a)));
  server.registerTool('data.actor.ability_animation',{description:'Plan/stage cast/channel/finish animation events on one existing local main CActorUnit. Resolves its effective Model and reads actual M3/declared supplemental assets in declared dependency order; no user-provided animation inventory. Preserves unrelated native events and guards ownership/unknown parents. Phases use real sequence names; channel loops, cast looping and finish-stop cleanup are explicit. Data plans pin asset revision. Model names/bindings do not prove native visual playback or artistic suitability. Dry-run by default; save the full Data group.',inputSchema:unitAnimationSchema.extend({file:z.string().default('Base.SC2Data/GameData/ActorData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.unitAbilityAnimation',...recipe}]})));
  server.registerTool('data.card.check',{description:'Read-only bounded review of known inherited Unit command cards. Detects occupied cells and shared Button faces for different commands. Retains unknown/layered card semantics; static findings do not establish native conditional visibility or actual hotkeys. Ability recipes run this guard before binding.',inputSchema:z.object({unit:dataId,offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(50).default(25)}).strict()},async({unit,offset,limit})=>textResult(await data.cardCheck(unit,offset,limit)));
  server.registerTool('data.presentation.check',{description:'Audit 1–16 effect IDs for declared Start/Stop Actor events, Create/ActionDamage messages, explicit GenericAttack effect selectors, direct/impact Models and one named Missile/Beam parent Model. Reports host/site operations and sound-only gaps. Invisible exceptions require a reason. Read-only, bounded and declared-only; remaining inheritance/macros, asset resolution and native playback are separate checks.',inputSchema:presentationSchema,annotations:{readOnlyHint:true}},async a=>textResult(await checkEffectPresentation(data,a)));
  const reports=new DataResponseStore(data.workspace.root);
  const snapshot=async(value:unknown)=>{try{return await reports.save(value);}catch(error){return {reportUnavailable:error instanceof Error?error.message:String(error)};}};
  const bundleLifecycle = {file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)};
  const bundleResult=async(request:Parameters<DataWorkspace['apply']>[0])=>{
    const result=await data.apply(request);
    return {...compactDataBatch(result),authoring:result.authoring,efficiency:result.efficiency,
      nativePlayback:'not_checked',...await snapshot(result)};
  };
  server.registerTool(
  "data.unit.configure",
  {
    description:
      "Tune explicit scalar fields of one local Unit: life/shields/energy max and start, speed, heroic and optional primary Actor scale. Keeps unknown fields, inherited mechanics and Actor animations. No replacement or graph duplication; dry-run by default.",
    inputSchema: unitConfigureSchema.safeExtend(bundleLifecycle),
  },
  async ({ file, dryRun, stage, backup, ...recipe }) =>
    authorResult(
      bundleResult({
        file,
        dryRun,
        stage,
        backup,
        operations: [{ op: "recipe.unitConfigure", ...recipe }],
      }),
    ),
);
  server.registerTool(
  "data.spell.configure",
  {
    description:
      "Tune an existing compact data.spell graph using id and only changed scalar parameters: damage, energy, cooldown, target range, burn duration/period. Requires explicit local recipe identities and timing; preserves shape, cards, Actors, targeting and manual fields. No silent replacement; dry-run by default.",
    inputSchema: spellConfigureSchema.safeExtend(bundleLifecycle),
  },
  async ({ file, dryRun, stage, backup, ...recipe }) =>
    authorResult(
      bundleResult({
        file,
        dryRun,
        stage,
        backup,
        operations: [{ op: "recipe.spellConfigure", ...recipe }],
      }),
    ),
);
  server.registerTool('data.unit.copy',{
    description:'Create a derived Unit and one independent main Actor from a unique active source. Few scalar parameters: id/from and optional life/shields/energy/speed/scale/heroic. Auto-selects the source main Actor and pins its Model and identity-dependent presentation, retaining movement/attack/death fields. Native weapons/abilities/morphs remain shared; this is not a recursive graph clone. Ambiguous/layered concrete Actors and existing IDs reject. Atomic Data/preload group, dry-run by default; save the whole group. Static validity does not prove playback.',
    inputSchema:unitCopySchema.extend(bundleLifecycle),
  },async({file,dryRun,stage,backup,...recipe})=>authorResult(bundleResult({file,dryRun,stage,backup,operations:[{op:'recipe.unitCopy',...recipe}]})));
  server.registerTool("data.unit.with_spells", {
    description: "Create a derived Unit, an independent main Actor and one to four native spells in one guarded transaction. Supply exact assets and free command-card cells. The source Unit and intentionally shared native links stay intact. Defaults to dry run.",
    inputSchema: z.object({
      unit: unitCopySchema,
      spells: z.array(z.object(spellRecipeSchema.shape).omit({ unit: true })
        .extend({ slot: z.number().int().min(0).max(14) }).strict()).min(1).max(4),
      ...bundleLifecycle,
    }).strict().superRefine(({unit,spells},ctx)=>{
      const ids=new Set<string>(),cells=new Set<string>();
      for(const [index,spell] of spells.entries()){
        const cell=spell.page+":"+spell.slot;
        if(ids.has(spell.id)||cells.has(cell))
          ctx.addIssue({code:"custom",path:["spells",index],message:"Duplicate spell ID or command-card cell"});
        const parsed=spellRecipeSchema.safeParse({...spell,unit:unit.id});
        for(const issue of parsed.error?.issues??[])
          ctx.addIssue({code:"custom",path:["spells",index,...issue.path],message:issue.message});
        ids.add(spell.id);
        cells.add(cell);
      }
    }),
  },async({unit,spells,...lifecycle})=>authorResult(bundleResult({
    ...lifecycle,
    operations:[{op:"recipe.unitCopy",...unit},...spells.map(spell=>({op:"recipe.spell" as const,...spell,unit:unit.id}))],
  })));
  server.registerTool('data.spell',{
    description:'One complete native spell graph: damage, pulse, line, ring, burn or projectile. Required id/kind/damage/model/face use exact catalog IDs; scalar options tune mechanics. Projectile requires sourceEffect+sourceActor from a supported native missile/GenericAttack profile, retaining ammo/mover/travel and sounds. Optional unit+slot binds a guarded 3x5 card; cast/channel/finish add verified real sequences to that unit main Actor in the same transaction (optional actor selects it, loopCast defaults false). Delay requires warningModel; model is impact feedback, sound optional. Area hits enemy ground units with an overlap lock; burn damage is per tick. Templates: pulse Stimpack, line/ring EMP, others Snipe; sourceAbility changes inherited targeting. Localization remains separate. Creation only, no silent overwrite. Atomic, dry-run by default; native playback/balance unverified.',
    inputSchema:spellRecipeSchema.safeExtend(bundleLifecycle),
  },async({file,dryRun,stage,backup,...recipe})=>authorResult(bundleResult({file,dryRun,stage,backup,operations:[{op:'recipe.spell',...recipe}]})));
  server.registerTool('data.peek',{description:'Cheap bounded Data lookup: ids/types and only requested effective fields. No raw XML, span trees or cross-reference scan. Map declarations by default; dependencies explicit. Pagination/provenance/unknown inheritance retained.',inputSchema:z.object({text:z.string().max(128).optional(),ids:z.array(z.string().max(128)).max(8).optional(),domain:z.string().max(128).optional(),fields:z.array(z.string().max(256)).max(12).default([]),includeDependencies:z.boolean().default(false),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(20).default(8)}).strict()},async ({domain,...args})=>({content:[{type:'text' as const,text:JSON.stringify(await data.peek({...args,domains:domain?[domain]:undefined}))}]}));
  server.registerTool("data.entity_card",{description:"Assemble an optional ModKit entity card from staged GameData and declared available dependencies. Includes relations, vitals, abilities and producers where available. Use data.context if unavailable.",inputSchema:z.object({domain:z.string().min(1).max(64),id:z.string().min(1).max(256),locale:z.string().regex(/^[a-z]{2}[A-Z]{2}$/).default("enUS")}).strict(),annotations:{readOnlyHint:true}},async a=>textResult(await inspectCatalog(data,a.domain,a.id,"card",undefined,a.locale)));
  server.registerTool("data.pulse_check",{description:"Audit one local generated delayed pulse from the unit to damage, warning actor and cooldown. Static, includes staged XML. No game launch.",inputSchema:z.object({unit:dataId,id:dataId,file:z.string().min(1).default("Base.SC2Data/GameData/UnitData.xml")}).strict(),annotations:{readOnlyHint:true}},async a=>textResult(reviewPulse((await data.workspace.readRaw(a.file)).text,a.unit,a.id)));
  server.registerTool("data.references",{description:"Paged typed XML references with domains, spans and explicit coverage limits.",inputSchema:z.object({id:z.string().optional(),domain:z.string().optional(),direction:z.enum(["incoming","outgoing","both"]).default("both"),issueOffset:z.number().int().min(0).default(0),issueLimit:z.number().int().min(1).max(500).default(100),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(500).default(100)}).strict()},async args=>textResult(await data.referenceQuery(args)));
  server.registerTool("data.resolve",{description:"Selective available-parent effective fields and provenance; runtime layer equivalence is not claimed.",inputSchema:z.object({id:z.string().min(1),domain:z.string().min(1),fields:z.array(z.string()).max(200).optional()}).strict()},async args=>textResult(await data.resolveFields(args)));
  server.registerTool("data.explain_usage",{
    description:"Explain incoming references. Use reviewIsolation or an exact owner (object/path/file from data.references) to distinguish shared catalog links from GUI and placement uses. Partial coverage cannot authorize in-place edits.",
    inputSchema:isolationSchema,annotations:{readOnlyHint:true}
  },async args=>{
    const snapshot=await data.catalog();
    const report=await data.referenceQuery({id:args.id,domain:args.domain,direction:"incoming"},snapshot);
    const isolation=args.reviewIsolation||args.owner?isolationReview(report,args):undefined;
    return textResult({...report,status:report.total?"used":"unknown",reason:report.total?"Known typed incoming reference":"No known XML reference; external/dynamic consumers are not proven absent",
      ...(isolation?{isolation:{...isolation,modkit:await inspectCatalog(data,args.domain,args.id,"graph",isolation.selected,"enUS",snapshot)}}:{})});
  });
  server.registerTool("data.context", {
    description: "Selective one-call context for SC2 Data Editor Catalog objects, inheritance, fields, references, dependencies and diagnostics.",
    inputSchema: z.object({ text:z.string().optional(),parent:z.string().optional(),link:z.string().optional(),file: z.string().optional(), ids: z.array(z.string()).max(500).optional(), ctypes: z.array(z.string()).max(200).optional(), domains: z.array(z.string()).max(200).optional(), fields: z.array(z.string()).max(200).optional(), activeOnly:z.boolean().default(false), offset:z.number().int().min(0).default(0), includeRaw: z.boolean().default(false), includeInherited: z.boolean().default(true), includeDependencies: z.boolean().default(true), includeReferences: z.boolean().default(true), limit: z.number().int().min(1).max(5000).default(200) }).strict(),
  }, async (args) => textResult(await data.context(args)));

  server.registerTool("data.query", {
    description: "Batch-search catalog objects by id/type/domain/field/parent/Link and return invalid or missing references.",
    inputSchema: z.object({ text: z.string().optional(), ids: z.array(z.string()).max(500).optional(), ctypes: z.array(z.string()).max(200).optional(), domains: z.array(z.string()).max(200).optional(), field: z.string().optional(), link: z.string().optional(), parent: z.string().optional(), invalidOnly: z.boolean().default(false), offset:z.number().int().min(0).default(0),includeDependencies: z.boolean().default(true), limit: z.number().int().min(1).max(5000).default(200) }).strict(),
  }, async (args) => textResult(await data.query(args)));

  server.registerTool("data.describe_type", {
    description: "Describe an observed Data Editor C* type, its field paths, carriers, indexes and examples. The registry is generated from the current dependency corpus.",
    inputSchema: z.object({ ctype: z.string().optional() }),
  }, async ({ ctype }) => textResult(await data.describeType(ctype)));

  const dataApplySchema = z.object({ file: z.string().default("Base.SC2Data/GameData/UnitData.xml"), componentListFile: z.string().default("ComponentList.SC2Components"), gameDataIndexFile: z.string().default("Base.SC2Data/GameData.xml"), referenceFiles: z.array(z.string()).max(61).optional(), operations: z.array(operation).min(1).max(500), dryRun: z.boolean().default(true), stage: z.boolean().default(true), backup: z.boolean().default(true), validate: z.boolean().default(true), allowInvalid: z.boolean().default(false), authoringPolicy:z.enum(["strict","compatibility"]).default("strict"), expectedSha256: z.record(z.string(), z.string()).optional() });
  server.registerTool('data.ability.instant',{description:'Plan/stage an instant Data ability from a verified same-class native template (default Stimpack), with explicit effect/button, energy cost and unit-scoped cooldown. Optional castIntroTime/castOutroTime/finishTime override native timing index0; they do not construct a channeled effect. Neutralizes inherited life/resource costs and optionally research requirements. Optional local unit+card checks known inherited conflicts. Presentation remains separate; test actual execution. Dry-run by default; save the full Data group.',inputSchema:timedInstantAbilitySchema.extend({file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.instantAbility',...recipe}]})));
  server.registerTool('data.ability.target',{description:'Plan/stage a targeted Data ability from an explicitly selected active CAbilEffectTarget template. Retains its unit/point target filters, validators, cursor and other native behavior; does not infer targeting from an effect. Sets effect/button, energy, unit cooldown, optional range and indexed castIntroTime/castOutroTime/finishTime. Timing alone does not construct a channeled effect. Same indexed local unit/card and replacement guards as instant abilities. Presentation is separate; verify legal/illegal targets and actual execution. Dry-run by default; save the full Data group.',inputSchema:targetAbilitySchema.extend({file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.targetAbility',...recipe}]})));
  server.registerTool('data.hero.veterancy',{description:'Plan/stage one native kill-XP CBehaviorVeterancy and bind it to a local Hero unit. Levels begin at1: first cumulative xp threshold must be0, later thresholds strictly increase; lifeDelta and damageDelta accumulate across levels. Damage applies to Melee/Ranged/Splash/Spell. Behavior-level sharing disabled; map-wide CGame nearby recipient search is separate (data.xp.search). Excludes friendly/neutral/hallucination kill targets. Requires an existing levelEffect for feedback; inspect its models/sound separately. Rejects conflicting veterancy and unresolved/layered Unit parents. Native XP, level/stat changes and UI require engine testing. Single-catalog, dry-run by default.',inputSchema:veterancySchema.extend({file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.veterancy',...recipe}]})));
  server.registerTool('data.xp.search',{description:'Explicitly plan/stage the map-wide CGame Dflt VeterancySearchRadius. Radius0 disables the automatic nearby kill-XP recipient search; it does not change per-behavior SharedXP fields. Nonzero radius searches nearby recipients under existing native filters. Preserves unrelated gameplay fields. Changing an existing local radius requires replace:true. Applies to the whole map, not one hero; native recipient/point behavior still needs gameplay checks. Dry-run by default; save the complete Data group.',inputSchema:xpSearchSchema.extend({file:z.string().default('Base.SC2Data/GameData/GameData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.xpSearch',...recipe}]})));
  server.registerTool('data.hero.learn',{description:'Plan/stage one native CAbilLearn point pool and Learn1..Learn20 command-card bindings on a local hero. Requires its bound explicit unparented CBehaviorVeterancy table and local instant/target execution abilities with explicit Levels. Rank effects/costs and visuals remain separately authored Data. Sets native starting points, points per level and each entry minimum/skip; no trigger counters or duplicate Dialog ability buttons. Rejects unreachable ranks, competing pools, ambiguous references and card conflicts. Explicit replace owns this Learn object and its same-unit Learn command bindings. Native starting-point/rank/UI semantics need gameplay checks. Single catalog; dry-run by default.',inputSchema:learnSchema.extend({file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.learn',...recipe}]})));
  server.registerTool('data.effect.projectile',{description:'Create a native launch-missile Effect and matching Action Actor from explicit active sourceEffect/sourceActor templates. Supports the observed GenericAttack/GenericAttackMissile profile with one ActionDamage event. Retains native ammo/mover and pins its Missile Actor/Model, explicit impact Model and inherited sounds; rebinds launch/impact/damage events and merges preloads atomically. Rejects ambiguous or unsupported templates and implicit replacement. No second main unit Actor. Use data.ability.target to expose it; native mechanics, body animation and visible playback still require tests. Single catalog, dry-run by default.',inputSchema:projectileSchema.extend({file:z.string().default('Base.SC2Data/GameData/EffectData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.projectileEffect',...recipe}]})));
  server.registerTool('data.ability.charges',{description:'Configure native charges on one unambiguous local CAbilEffectInstant/Target, direct Cost[0] only. Owns Charge while retaining effects, energy, cooldown, command card and presentation. max/start/use are available counts; regen is recovery seconds, zero means finite stock. Positive recovery also sets the initial timer; partial/empty finite stocks use the native no-initial-refill timer sentinel. Explicit Abil/Unit/Player/Global scope and own/default link avoid inherited sharing. max=0 disables the charge gate. Normal gameplay/shared state require native tests; no trigger counters or forced resets. Unsupported/unindexed local costs reject. Single catalog, dry-run by default.',inputSchema:abilityChargesSchema.extend({file:z.string().default('Base.SC2Data/GameData/UnitData.xml'),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true)}).strict()},async({file,dryRun,stage,backup,...recipe})=>authorResult(data.apply({file,dryRun,stage,backup,operations:[{op:'recipe.abilityCharges',...recipe}]})));
  server.registerTool("data.apply", {
    description: "Atomically edit Data catalogs. Strict by default: declared XSD fields and typed references validate before staging. Known incompatible parent classes are errors in both policies. object.clone copies one object only: explicitly remap references and actor events for duplicated weapons, abilities, effects and upgrades; preserve intentionally shared dependencies. Verify effective links and animations in the game. object.setType repairs the XML class within the same catalog domain without deleting the ID or fields. Compatibility mode reports an unverified verdict. Defaults to dry-run.",
    inputSchema: dataApplySchema,
  }, async (args) => authorResult(data.apply({ ...args, operations: args.operations as DataOperation[] })));

  server.registerTool("data.batch",{description:"Strict atomic multi-catalog Data batch. An explicit preserveExistingErrors reason permits only identical baseline errors on untouched catalogs, retaining the failed global validation report. New or edited-catalog errors still reject. Compact response by default; full report is stored locally and paged with data.report.page. Set response=full for legacy output.",inputSchema:z.object({changes:z.array(z.object({file:z.string().min(1),operations:z.array(operation).min(1).max(500)}).strict()).min(1).max(48),componentListFile:z.string().optional(),gameDataIndexFile:z.string().optional(),dryRun:z.boolean().default(true),stage:z.boolean().default(true),backup:z.boolean().default(true),expectedSha256:z.record(z.string(),z.string()).optional(),preserveExistingErrors:z.object({reason:z.string().trim().min(10).max(1000)}).strict().optional(),response:z.enum(['summary','full']).default('summary')}).strict()},async args=>authorResult((async()=>{const {response,...request}=args;const result=await data.batch({...request,changes:request.changes.map(c=>({...c,operations:c.operations as DataOperation[]}))});return response==='full'?result:{...compactDataBatch(result),...await snapshot(result)};})()));
  server.registerTool("data.plan", {description:"Preview and store an immutable strict Data batch with final-graph validation and a stale source fingerprint.",inputSchema:dataApplySchema},async args=>authorResult(data.plan({...args,operations:args.operations as DataOperation[]})));
  server.registerTool("data.apply_plan", {description:"Apply a previously previewed strict Data batch if catalogs, consumers, dependencies and schema evidence are unchanged. Defaults to dry-run.",inputSchema:z.object({planId:z.string().min(1),dryRun:z.boolean().default(true),stage:z.boolean().default(true)}).strict()},async args=>authorResult(data.applyPlan(args.planId,args.dryRun,args.stage)));

  server.registerTool("data.validate", {
    description: "Validate Data catalogs at L1–L4. Returns counts and first 8 diagnostics by default, with a compressed local snapshot for data.report.page. Set response=full for legacy output. L5/L6 remain explicit.",
    inputSchema: z.object({ file: z.string().default("Base.SC2Data/GameData/UnitData.xml"),response:z.enum(['summary','full']).default('summary') }).strict(),
  }, async ({ file,response }) => {const result=await data.validate(file);return textResult(response==='full'?result:{...compactDataValidation(result),...await snapshot(result)});});
  server.registerTool('data.report.page',{description:'Read one bounded page from a prior data.validate or data.batch report snapshot; no catalog revalidation. Oversized individual items are summarized.',inputSchema:z.object({reportId:z.string().regex(/^[0-9a-f]{64}$/),section:z.enum(['diagnostics','validation.diagnostics','files','applied','authoring']),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(50).default(10)}).strict()},async args=>textResult(await reports.page(args.reportId,args.section,args.offset,args.limit)));
}
