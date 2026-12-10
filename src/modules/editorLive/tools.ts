// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import { CallToolResultSchema } from "@modelcontextprotocol/core";
import * as z from "zod/v4";
import type { EditorLiveWorkspace } from "./workspace.js";
import { registerMemoryTools } from "./memoryTools.js";
import { triggerMemberCreateSchema, triggerMemberDeleteSchema, triggerMemberListSchema, triggerMemberVerifySchema } from "./triggerMembers.js";
import { triggerPatchRecoverSchema } from "./triggerPatch.js";
import { triggerGatherWorkersSchema, triggerPatchRequestSchema } from "./triggerPatchPlan.js";
import { triggerPatchHistorySchema } from "./triggerPatchHistory.js";
import {
  triggerDeclarationSchema,
  triggerDeclarationSetSchema,
  triggerNewDeclarationSchema,
  triggerDeclarationRenameSchema,
} from "./triggerDeclaration.js";
import { createPlacementGroup, placementGroupSchema } from "./placementGroup.js";
import { placementJobStartSchema } from "./placementJobs.js";
import {
  liveTerrainCliffSchema, liveTerrainFlattenSchema, liveTerrainLayerSchema, liveTerrainLowerSchema, liveTerrainPaintBatchSchema, liveTerrainPaintSchema, liveTerrainPathingBatchSchema, liveTerrainPathingSchema,
  liveTerrainPointSchema, liveTerrainRaiseBatchSchema, liveTerrainRaiseSchema, liveTerrainSeedGenerateSchema, liveTerrainSeedPlanSchema,
  liveTerrainVisibilityBatchSchema, liveTerrainVisibilitySchema, liveTerrainVisionBatchSchema, liveTerrainVisionSchema,
  liveTerrainWaterBatchSchema, liveTerrainWaterSchema,
  liveTerrainWorldPointSchema,
} from "./terrain.js";
import { documentAttachUnitAbilitySchema, documentCreateDamageEffectSchema, documentCreateDataUnitSchema, documentCreateTypedDataSchema, documentHistoryActionSchema, documentLightingAmbientSchema, documentLightingPresetsSchema, documentMapCameraSchema, documentMapCamerasSchema, documentMapOptionsSchema, documentMapPlayerSchema, documentMapVariantsSchema, documentRegionCircleSchema, documentRegionCreateSchema, documentRegionDiamondSchema, documentRegionListSchema, documentRegionRectangleSchema, documentRegionRenameSchema, documentRegionShapesSchema, documentRemoveDataUnitSchema, documentTargetSchema, documentSaveRecoverySchema, documentSaveSchema } from "./document.js";
import { refreshHistoryActionSchema, refreshHistoryTargetSchema } from "./refreshHistory.js";
import {
  placementWriteSchema,
  placementInspectSchema,
  placementPrepareSchema,
  placementCatalogSchema,
  placementCreateSchema,
  placementPointCreateSchema,
  placementDeleteSchema,
} from "./placement.js";
import { dataListSchema, dataReadSchema, dataAuthorSchema, dataAppendXmlSchema, dataGroupSchema, dataGroupRecoverSchema } from "./dataXml.js";
import { dataShortcutsSchema } from "./dataShortcuts.js";
import {
  triggerTargetSchema,
  triggerTreeSchema,
  triggerUsageLookupSchema,
  triggerStartupInspectSchema,
  triggerDeclarationDeleteSchema,
  triggerHintSchema,
  triggerHintSetSchema,
  triggerGrammarSchema,
  triggerGrammarSetSchema,
  triggerCustomScriptSchema,
  triggerCustomScriptSetSchema,
  triggerStateSchema,
  triggerStateSetSchema,
  triggerPrepareSchema,
  triggerCreateSchema,
  triggerVerifySchema,
  triggerRenameSchema,
  triggerAppendActionSchema,
  triggerAppendEventSchema,
  triggerAppendConditionSchema,
  triggerPickerSchema,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerGraphEditSchema,
  triggerMoveSchema,
  triggerMoveRecoverySchema,
  triggerDetailsSchema,
  triggerSetWaitSchema,
  triggerSetPeriodicSchema,
  triggerLocalizedTextKeySchema,
  triggerParametersSchema,
  triggerSetRealSchema,
  triggerSetIntegerSchema,
  triggerSetUnitSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
} from "./triggers.js";
import { uiReadSchema, uiAuthorSchema, uiRemoveSchema, uiRenameSchema } from "./ui.js";
import { appendNumericTrigger, triggerNumericAppendSchema } from "./triggerNumericAppend.js";
import { createPeriodicIncome, triggerIncomeSchema } from "./triggerIncome.js";
import { triggerCatalogSchema } from "./triggers.js";
import { configureTrigger, triggerConfigureSchema } from "./triggerConfigure.js";
import {
  appendConfiguredTrigger,
  triggerAppendConfiguredSchema,
} from "./triggerAppendConfigured.js";
import { textReadSchema, textAuthorSchema, textCreateSchema, textLocaleSchema, textRemoveSchema, textSetSchema, textStyleSchema, textStyleCreateSchema, textVerifySchema } from "./text.js";
import { cutsceneActorFlagSchema, cutsceneAddModelSchema, cutsceneAddNodeSchema, cutsceneAnimationLayerSchema, cutscenePropertyLayerSchema, cutsceneCurveOpenSchema, cutsceneCreateSchema, cutsceneExportSchema, cutscenePreviewSchema, cutsceneRenameSchema, cutsceneAddSoundSchema, cutsceneRemoveNodeSchema, cutsceneRotateNodeSchema, cutsceneMoveNodeSchema, cutsceneHeightOffsetSchema } from "./cutscenes.js";
import { importPrepareSchema, importApplySchema, importRemoveSchema, importVerifySchema } from "./imports.js";
import {
  refreshPrepareSchema,
  refreshSessionSchema,
  refreshChangesSchema,
  refreshAdoptSchema,
  refreshAuthorSchema,
  refreshApplySchema,
  refreshCallSchema,
  refreshRecoverSchema,
  refreshResumeSchema,
} from "./refresh.js";
import { refreshResourcesSchema } from "./refreshResources.js";
import { refreshBeginSchema } from "./refreshBegin.js";
const result = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
const forwardedResult = (value: unknown) =>
  value && typeof value === "object" && "content" in value
    ? CallToolResultSchema.parse(value)
    : result(value);
export function registerEditorLiveTools(
  server: McpServer,
  live: EditorLiveWorkspace,
  capabilities: () => unknown = () => live.capabilities(),
) {
  registerMemoryTools(server, live.memory);
  server.registerTool(
    "live.data.append_xml",
    {
      description:
        "Add 1–64 new Catalog XML entries to one live.data.read snapshot and optionally make one native XML commit. On Editor 98745, verifyModel=true checks native IDs before commit and reads back every new local object. Snapshots read by dataspace enable this check by default. A confirmed catalog file joins MCP Data history together with author and author_group. Uncommitted manual XML is preserved. Supports entries across catalogs, including Ability, Effect and Actor. Save separately. Native checks do not establish gameplay or visual playback.",
      inputSchema: dataAppendXmlSchema,
    },
    async (a) => result(await live.data.appendXml(a)),
  );
  server.registerTool(
    "live.trigger.catalog",
    {
      description:
        "Look up up to 32 exact domain/id Game Links in the current map's original Data lists, including committed unsaved objects and loaded dependencies. Accepts an AI/Terrain/Triggers/Data windowId and restores owned filters after each lookup. By default a missing ID fails the request. Set includeMissing=true to return confirmed missing IDs alongside the identified records and their sources. Pending edits, ambiguous IDs and incomplete native lists stop either mode. live.trigger.create requires every Game Link and rechecks before import.",
      inputSchema: triggerCatalogSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.catalog(a)),
  );
  server.registerTool(
    "live.trigger.create",
    {
      description:
        "Create a complete GUI trigger, reusable GUI definitions or both in a new native library in the current open map. Use trigger with name and its events, conditions and actions, and definitions for reusable Function, Condition, Action or Event bodies. Each entry in the trigger lists specifies function, typed args and optional children. Use plan for the full inline trigger.plan format. For a batch of edits to existing GUI use live.trigger.patch. Accepts AI/Terrain/Triggers windowId. Game Links verify exact IDs against the current Editor catalogs before import. Re-export verifies the new graph. Set groupHistory=true for one Ctrl+Z and Ctrl+Y in the current Trigger Editor session. Redo imports the exact verified library. No implicit Save, reopen or Custom Script. Never replay an uncertain import.",
      inputSchema: triggerCreateSchema,
    },
    async (a) => result(await (a.groupHistory ? live.triggerPatches.createWithHistory(a) : live.triggers.create(a))),
  );
  server.registerTool(
    "live.trigger.income",
    {
      description:
        "Create real GUI mineral income in the current open map: every seconds of game time adds amount minerals to player. Defaults: every=5, amount=100, player=1, folder=ECONOMY. Pass the current AI/Terrain/Triggers windowId; resolves the same native Trigger Editor automatically while the AI panel can remain open. Uses the existing typed GUI generator and native Import Library; no plan file, workspace reconfiguration, map copy, reopen or Custom Script. Existing unsaved edits are retained. Returns graph verification; no native compilation/gameplay claim and no automatic Save. Existing matching library names refuse; never repeat an uncertain import.",
      inputSchema: triggerIncomeSchema,
    },
    async (a) => result(await createPeriodicIncome(live.triggers, a)),
  );
  server.registerTool(
    "live.trigger.tree",
    {
      description:
        "Browse the current Trigger Editor tree or search row names with query. source=map reads local declarations (default); source=dependencies reads Built-In and dependent libraries. Search is case-insensitive, exact names first, then substring matches. Hits include the qualified path for live.trigger.usage, or null if unaddressable. tree.count is the tree size; tree.total counts matches. Use nextOffset with the same query, source and expectedFingerprint from the first page. Up to 8192 nodes.",
      inputSchema: triggerTreeSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.tree(a)),
  );
  server.registerTool(
    "live.trigger.rename",
    {
      description:
        "Rename one existing GUI folder or element directly in the open Trigger Editor through its original Rename command. path is exact slash-separated GUI labels, e.g. MAIN/My Trigger; each segment must be unique among siblings. Current tree, process and saved archive are guarded. Names with slash or asterisk are unsupported; 8192-node bound. Checks the native tree after submission; graph semantics and runtime compilation are not verified. Does not save, copy or reopen. Unknown outcomes are never replayed.",
      inputSchema: triggerRenameSchema,
    },
    async (a) => result(await live.triggers.rename(a)),
  );
  server.registerTool(
    "live.trigger.gather_workers",
    {
      description: "Append Liberty's Order Workers to Gather Nearby Resources to an existing GUI trigger in the open map. Defaults to player 1 and the entire map. Set regionName or groupPath to target a region or action branch. Set ifMissing=true to reuse a matching enabled order in this branch and preserve grouped history. Disabled or ambiguous matches require inspection. Groups unsaved edits by default. Patch scripts support the append form.",
      inputSchema: triggerGatherWorkersSchema,
    },
    async a => result(await live.triggerPatches.gatherWorkers(a)),
  );
  server.registerTool(
    "live.trigger.startup_inspect",
    {
      description: "Inspect GUI Map Initialization references and direct Run Trigger calls in the open English Trigger Editor. Set includeNested=true for calls inside If/Then/Else action branches, their groupPath and item index, enclosing conditions and enabled flags. Includes disabled or unresolved references. Page with nextOffset. Uses native View Usage, which can release grouped shortcuts.",
      inputSchema: triggerStartupInspectSchema,
      annotations: { readOnlyHint: true },
    },
    async a => result(await live.triggers.startupInspect(a)),
  );
  server.registerTool(
    "live.trigger.usage",
    {
      description:
        "Read the original Trigger Editor View Usage list by exact path or name query. A query resolves one exact name or one unique substring; inspect live.trigger.tree for ambiguous matches. Use source=dependencies for definitions such as Map Initialization. For a map-local member pass the owning path, member.view and member.name. Accepts expectedTreeHash from the same source of live.trigger.tree and member.expectedDetailHash from live.trigger.member_list. Returns the resolved path, native State, table columns, total and nextOffset. Opening the usage window can release an armed patch shortcut.",
      inputSchema: triggerUsageLookupSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.usage(a)),
  );
  server.registerTool(
    "live.trigger.declaration_delete",
    {
      description: "Remove one declaration in the original open Trigger Editor. Supply its exact path and fresh expectedTreeHash. The original View Usage list must be empty with State All. Returns in_use when the Editor reports callers. Supports leaves in the document tree. Reports needs_validation after removal so generated and script references can be reviewed. Save is separate.",
      inputSchema: triggerDeclarationDeleteSchema,
    },
    async (a) => result(await live.triggers.declarationDelete(a)),
  );
  server.registerTool(
    "live.trigger.hint",
    {
      description: "Read the Hint Text of a definition at an exact path in the current Trigger Editor. Return the native text and hintFingerprint for a guarded edit.",
      inputSchema: triggerHintSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.hint(a)),
  );
  server.registerTool(
    "live.trigger.hint_set",
    {
      description: "Replace the definition's current Hint Text in the open Trigger Editor. Pass expectedHintHash from live.trigger.hint and one line of text, up to 499 UTF-16 code units. An empty string clears the hint. Verifies the original control and trigger tree. Save is separate. Use hint_set inside live.trigger.patch for grouped keyboard history.",
      inputSchema: triggerHintSetSchema,
    },
    async (a) => result(await live.triggers.hintSet(a)),
  );
  server.registerTool(
    "live.trigger.grammar",
    {
      description: "Read the definition's original Grammar Text source, rendered tree label and Use Default Grammar Text setting. Returns grammarFingerprint for a guarded edit.",
      inputSchema: triggerGrammarSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.grammar(a)),
  );
  server.registerTool(
    "live.trigger.grammar_set",
    {
      description: "Change Grammar Text in the originally open Trigger Editor. Provide expectedGrammarHash from live.trigger.grammar. Set useDefault=true for the original generated grammar, or useDefault=false and supply one line of source text with every original ~parameter~ placeholder. Checks the original pane and leaves Save separate. Use grammar_set inside live.trigger.patch for grouped keyboard history.",
      inputSchema: triggerGrammarSetSchema,
    },
    async (a) => result(await live.triggers.grammarSet(a)),
  );
  server.registerTool(
    "live.trigger.custom_script",
    {
      description: "Read the Galaxy source and Custom Script setting of one definition in the open Trigger Editor. Returns the guarded scriptFingerprint and reports a pending native text buffer.",
      inputSchema: triggerCustomScriptSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.customScript(a)),
  );
  server.registerTool(
    "live.trigger.custom_script_set",
    {
      description: "Update the original definition's Galaxy code, Custom Script flag or both in the current Trigger Editor. Provide expectedScriptHash from live.trigger.custom_script. The enabled flag chooses the custom implementation in place of its GUI actions. Returns needs_validation for native compilation. Use custom_script_set inside live.trigger.patch for grouped keyboard history. A grouped code edit starts with the custom implementation active. Save is separate.",
      inputSchema: triggerCustomScriptSetSchema,
    },
    async (a) => result(await live.triggers.customScriptSet(a)),
  );
  server.registerTool(
    "live.trigger.append_action",
    {
      description:
        "Append a built-in or named custom GUI action to an existing trigger/definition through the original Action dialog. Optional groupPath (one-based child indexes, e.g. 3/1/2) appends inside an existing Actions/Then/Else body and requires expectedDetailHash. Compound built-ins are verified as one inserted subtree. action=skip_remaining takes no parameters; action=wait requires seconds (0–3600, up to four decimal places) in Game Time; action=builtin_default requires exact actionName and useDefaults=true, with optional exact category to disambiguate; action=definition_default also requires its exact native origin. Native defaults may be incomplete or invalid and are never considered verified; configure and validate the parameters. Custom Script is refused. path is exact slash-separated labels. Guards trees and verifies insertion last; wait also verifies its Real parameter. A partial result means an action already exists: inspect it, do not append again. Compile/runtime behavior requires separate verification. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerAppendActionSchema,
    },
    async (a) => result(await live.triggers.appendAction(a)),
  );
  server.registerTool(
    "live.trigger.append_event",
    {
      description:
        "Append a built-in or named custom GUI event to an existing trigger through the original Event dialog. event=periodic requires seconds 0.01–3600 with up to four decimal places and verifies the Game Time interval; event=builtin_default (default) requires exact eventName and useDefaults=true, with optional category to disambiguate. event=definition_default also requires the exact native origin. Generic defaults return needs_parameters and prevent automatic Save. Inspect/configure the inserted event without appending it again. Exact slash-separated path, guarded tree and insertion position; no save, copy or reopen. Compile/runtime behavior require separate verification.",
      inputSchema: triggerAppendEventSchema,
    },
    async (a) => result(await live.triggers.appendEvent(a)),
  );
  server.registerTool(
    "live.trigger.append_condition",
    {
      description:
        "Append an exact built-in or named custom GUI condition displayed by the original Configure Condition dialog. Supply conditionName and useDefaults=true, with optional category to disambiguate. Supply the exact native origin for a custom definition. Use live.trigger.bind for compatible variable, function, preset and value sources. Default section=conditions; use section=actions and groupPath for an existing If/Conditions branch. groupPath accepts one-based child indexes or a compact path such as 1/1 and requires expectedDetailHash. Verifies a single appended subtree and preserves existing order; returns needs_parameters for native defaults. Save and compilation are separate.",
      inputSchema: triggerAppendConditionSchema,
    },
    async (a) => result(await live.triggers.appendCondition(a)),
  );
  server.registerTool(
    "live.trigger.picker_choices",
    {
      description:
        "Read native choices available for an action, event or condition on an exact trigger path in the current document. Returns each displayed name, category and origin. Filter by query and page with nextOffset. Use groupPath and expectedDetailHash from live.trigger.details for a nested body; set section=actions for an If/Conditions branch. Opens and cancels the original chooser without selecting a row or editing the map. Opening the chooser is an Editor interaction and can release a previously armed patch shortcut.",
      inputSchema: triggerPickerSchema,
    },
    async (a) => result(await live.triggers.pickerChoices(a)),
  );
  server.registerTool(
    "live.trigger.append_numeric",
    {
      description:
        "Append one exact built-in GUI action or event and configure one direct literal numeric parameter in the current Trigger Editor. Provide kind, exact name, optional category, exact parameter name, numberType (integer or real) and value. Uses native dialogs and guarded fingerprints; no Custom Script, save, copy or reopen. If other parameters remain, returns needs_parameters and stops the batch before Save. If configuration fails, the item already exists: inspect it and never repeat insertion. Compile and gameplay are not verified.",
      inputSchema: triggerNumericAppendSchema,
    },
    async (a) => result(await appendNumericTrigger(live.triggers, a)),
  );
  server.registerTool(
    "live.trigger.append_configured",
    {
      description:
        "Append one built-in GUI action or event to an existing trigger and configure up to eight literal parameters in the open Trigger Editor. Use kind, exact name and edits such as integer:Count=6;unit:Type=Murloc Marine;point:Point=Spawn. All assignment syntax is checked before insertion. Each native edit is fingerprint guarded; remaining parameters are not assumed valid and return needs_parameters. A partial or unknown result may already have inserted the item: inspect and never replay insertion. No Custom Script, save, copy, reopen, compile or gameplay verification.",
      inputSchema: triggerAppendConfiguredSchema,
    },
    async (a) => result(await appendConfiguredTrigger(live.triggers, a)),
  );
  server.registerTool(
    "live.trigger.configure",
    {
      description:
        "Configure up to eight literal parameters of one existing GUI action, event or condition in the open Trigger Editor. groupPath selects a nested action branch; parameterPath selects an existing function parameter container, both as one-based child paths such as 1/2. Supply a guarded itemIndex/expectedDetailHash from live.trigger.details and edits such as integer:Count=7;unit:Type=Murloc Marine;point:Point=Spawn. Types: integer, real, unit, point. Unit and point names must be unique displayed entries. All syntax and parameter names are checked before edits; after each change verified native fingerprints guard the next. Other parameters return needs_parameters. A partial or unknown result must be inspected, never replayed. No save, copy, reopen, compile or gameplay verification.",
      inputSchema: triggerConfigureSchema,
    },
    async (a) => result(await configureTrigger(live.triggers, a)),
  );
  server.registerTool(
    "live.trigger.patch",
    {
      description: [
        "Apply 1–64 compact native GUI edit commands in the current document. Supply archive, windowId, default path, script and optional saveOnComplete.",
        "Alternatively supply startupTriggers instead of script: an ordered list of existing trigger paths. The path names the startup dispatcher, which can be new. This recipe moves Map Initialization from the listed triggers to the dispatcher and calls them in order using Run Trigger. It adds missing calls and reorders existing ones. The dispatcher must be Enabled and Initially On, and workers must be Enabled. The dispatcher event and its Run Trigger rows must also be enabled. Supply activateStartupTriggers=true to repair the declaration and row flags. Workers retain their Initially On setting. A matching dispatcher is left intact.",
        "Lines use bind, set_integer, set_real, set_unit, set_placed_unit, set_point, set_region, set_trigger, set_camera, set_game_link, set_wait, set_periodic, append_action, append_event, append_condition, edit, move, declaration_set, declaration_rename, declaration_delete, new_declaration, member_create, member_delete, state_set, hint_set, grammar_set, localized_text_set or custom_script_set with their existing arguments.",
        "Omit archive, windowId and expected hashes inside the script. MCP preflights static arguments, obtains fresh native guards, holds one process lease and journals each step before submission.",
        "Append aliases use as=Name, then itemIndex=@Name. itemIndex/actionIndex/eventIndex=last selects the last current sibling.",
        "Defaults and type/signature changes retain needs_validation and prevent automatic Save. Other verified edits can save once to the same file.",
        "Use groupHistory=true for one Ctrl+Z/Ctrl+Y per unsaved patch in this MCP session. Grouping supports insertion, direct literal and duration edits, current-type binds, sibling delete/reorder, single-paste moves, declaration creation/rename, unused declaration removal and member creation.",
        "Grouped function binds can also explicitly change an operand to type=Boolean with allowTypeReset=true.",
        "Grouping also supports global/local and record-field initializers, types and array bounds, global Constant and subtype, parameter types, options and defaults, preset value default flags, function return types, Enabled and Initially On, Hint Text, Grammar Text and Custom Script. Grouped parameter creation checks the original grammar and other watched bodies. Grouped localized_text_set accepts an existing saved Param/Value key used in the current Galaxy, a locale matching the active Editor locale, and a single-line text value.",
        "Keep patchId/pendingId to recover an interrupted sequence without repeating it.",
      ].join(" "),
      inputSchema: triggerPatchRequestSchema,
    },
    async ({ startupTriggers, script, ...target }) => result(startupTriggers
      ? await live.triggerPatches.startup({ ...target, startupTriggers })
      : await live.triggerPatches.start({ ...target, script: script! })),
  );
  server.registerTool(
    "live.trigger.patch_history",
    {
      description:
        "Inspect or stop the current MCP session's grouped native Trigger Editor shortcuts. Status includes the verified cursor and the last shortcut result. The binding ends on intervening editor input or an unverified native state.",
      inputSchema: triggerPatchHistorySchema,
    },
    async (a) => result(await live.triggerPatches.configureHistory(a)),
  );
  server.registerTool(
    "live.trigger.patch_recover",
    {
      description:
        "Inspect/continue/release a durable current-document GUI patch by patchId. Default inspect compares the complete retained visible graphs and saved revision. continue resumes after acknowledged steps with unchanged current state, or adopts an acknowledged append or scalar literal binding after verifying the exact current result and watched graphs. It never repeats an in-flight edit or unknown Save. release preserves history and releases the journal without undoing any map edits. An uncertain native operation requires its own original recovery/inspection, not another patch submission. No automatic dialog dismissal or map reload.",
      inputSchema: triggerPatchRecoverSchema,
    },
    async (a) => result(await live.triggerPatches.recover(a)),
  );
  server.registerTool(
    "live.trigger.declaration",
    {
      description:
        "Read a GUI declaration in the current document: view=variable for a global, return_type for a function, preset_type for a preset's Value Type, or local/parameter/preset_value/record_field with the member name and owning declaration path. Returns native choices, flags and declarationFingerprint. Exact labels or unique declaration names are accepted. Pending manual input is preserved; no Save/copy/reopen.",
      inputSchema: triggerDeclarationSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.declaration(a)),
  );
  server.registerTool(
    "live.trigger.state",
    {
      description: "Read the original Enabled and Initially On menu states of one trigger in the current open document. Returns both flags, command availability, and a fresh state fingerprint for a guarded edit.",
      inputSchema: triggerStateSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.triggerState(a)),
  );
  server.registerTool(
    "live.trigger.state_set",
    {
      description: "Change one trigger's Enabled or Initially On flag through the original Trigger Editor menu. Pass expectedStateHash from live.trigger.state. Checks the other flag and watched trigger structure. Changes retain needs_validation for dependent references and original compilation. No automatic Save.",
      inputSchema: triggerStateSetSchema,
    },
    async (a) => result(await live.triggers.triggerStateSet(a)),
  );
  server.registerTool(
    "live.trigger.declaration_set",
    {
      description:
        "Change an existing GUI declaration through original controls. Supply fresh expectedDeclarationHash, field/value and the declaration view. Local, parameter, preset_value and record_field also require member and its owner path. Type, subtype and preset base_type changes require allowTypeReset=true. A preset type's native type can be Integer, Bit Flag or Custom Script. On a preset value with an enabled original Script Value control, script_value sets its single-line value. Array, dimensions and size edits require allowShapeChange=true. dimension=1..4 selects a native array bound. initial supports numeric, Boolean and single-line String values. default_enabled controls the native default for a parameter or preset value; field=option requires an exact native option label and Boolean value. Option readback does not certify generated reference semantics. Type/shape/constant/default flag edits return needs_validation: inspect uses and compile before Save. Unknown outcomes never replay; no Save/copy/reopen.",
      inputSchema: triggerDeclarationSetSchema,
    },
    async (a) => result(await live.triggers.declarationSet(a)),
  );
  server.registerTool(
    "live.trigger.new_declaration",
    {
      description:
        "Create and name a native GUI variable, function, trigger, folder, event_definition, condition_definition, action_definition, preset_type or record. Use path=/ for the current map's top level or the exact path to a parent folder/library. expectedTreeHash comes from live.trigger.tree. Verifies one new sibling and preserves other nodes. Folders return applied; declarations with native default types/bodies return needs_parameters. Configure the declaration with the corresponding native tools or use live.trigger.patch to batch creation and configuration. No Custom Script, Save, copy or reopen.",
      inputSchema: triggerNewDeclarationSchema,
    },
    async (a) => result(await live.triggers.newDeclaration(a)),
  );
  server.registerTool(
    "live.trigger.declaration_rename",
    {
      description:
        "Rename a global, local, parameter, function, preset value or record field through original Rename while retaining its native identity. Uses declaration scope/member and a fresh expectedDeclarationHash; rejects same-scope name collisions and manual input. Verifies the new decorated label and topology/state images and reports changed display labels. Returns needs_validation: inspect affected uses and native compilation; GUI readback alone does not certify complete reference identity. Unknown outcomes never replay. No Save/copy/reopen.",
      inputSchema: triggerDeclarationRenameSchema,
    },
    async (a) => result(await live.triggers.declarationRename(a)),
  );
  server.registerTool(
    "live.trigger.member_list",
    {
      description: "Read the current GUI member names and detailFingerprint. Select kind=local, parameter, preset_value or record_field and the exact owning declaration path.",
      inputSchema: triggerMemberListSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.memberList(a)),
  );
  server.registerTool(
    "live.trigger.member_create",
    {
      description:
        "Create one GUI local, function parameter, custom preset value or record field. Supply kind=local|parameter|preset_value|record_field, the exact owner path, name and a fresh expectedDetailHash from member_list or the corresponding detail tree. Native defaults return needs_parameters. The pendingId survives reconnect; use member_verify to inspect the same operation. No Custom Script, Save/copy/reopen.",
      inputSchema: triggerMemberCreateSchema,
    },
    async (a) => result(await live.triggers.memberCreate(a)),
  );
  server.registerTool(
    "live.trigger.member_delete",
    {
      description: "Remove a local, parameter, preset value or record field by exact owner path, kind and name. Pass fresh expectedTreeHash and expectedDetailHash. Uses the original Clear command after verifying an empty native View Usage list with State All. Returns in_use for a reported use. A verified removal needs validation for generated or script references before Save.",
      inputSchema: triggerMemberDeleteSchema,
    },
    async (a) => result(await live.triggers.memberDelete(a)),
  );
  server.registerTool(
    "live.trigger.member_verify",
    {
      description:
        "Recover/verify one pending GUI local/parameter creation by its pendingId. Reads the original completion receipt and complete current graph against the shared before snapshot. Never invokes New or commits an unknown dialog. Source/document changes retain the pending record; no Save/copy/reopen.",
      inputSchema: triggerMemberVerifySchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.memberVerify(a)),
  );
  server.registerTool(
    "live.trigger.binding_options",
    {
      description:
        "Inspect native compatible variable, parameter, function or preset choices for an existing GUI parameter, including nested expressions. Requires the fresh detail and parameter fingerprints. Original source/type dialogs are cancelled without committing. Optional type asks the original type chooser only where enabled. Optional query filters compatible choices by displayed name, category or origin. Returns up to 32 exact names with origin; duplicate names require an origin when binding. Does not save, copy or reopen.",
      inputSchema: triggerBindingOptionsSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.bindingOptions(a)),
  );
  server.registerTool(
    "live.trigger.bind",
    {
      description:
        "Replace a GUI parameter source with a compatible variable, parameter, function, preset or literal through the original Editor. Preserve groupPath, parameterPath and both fresh fingerprints. Use an exact name and origin from binding_options, or source=value with value. String and localized Text values accept one line up to 127 UTF-16 code units. Pass literalType=Text for the original Text parameter editor. Functions return needs_parameters for their native children. Optional native type changes require allowTypeReset=true and can reset dependent parameters. The edit stays in the open document until the original Save.",
      inputSchema: triggerBindSchema,
    },
    async (a) => result(await live.triggers.bind(a)),
  );
  server.registerTool(
    "live.trigger.edit",
    {
      description:
        "Delete or reorder one existing GUI action/event/condition subtree through native Clear/Move Up/Down. Supply operation=delete|up|down, section, optional nested groupPath, itemIndex and expectedDetailHash. Protected structural groups refuse. Verifies the complete subtree and all other branches despite handle recycling. Use live.trigger.move for transfer to another branch. Boundary, incompatible destination or native confirmation can stop the command; inspect unknown outcomes instead of repeating. No Save, copy or reopen. Use operation=enable or disable on a direct row or a condition or action inside an If/Then/Else branch. For conditional branches set section=actions and use groupPath from the tree. Each edit verifies the other watched row flags.",
      inputSchema: triggerGraphEditSchema,
    },
    async (a) => result(await live.triggers.editGraph(a)),
  );
  server.registerTool(
    "live.trigger.move",
    {
      description:
        "Move one complete GUI subtree to another compatible branch of the same trigger through original Cut/Paste, without reopening. Source: section/groupPath/itemIndex plus fresh expectedDetailHash. Destination: destinationSection/destinationGroupPath; afterIndex=0 puts it first, omitted appends. Rejects cycles and action/condition/event kind mismatches before Cut. Native clipboard formats are backed up and restored; an unsupported/large/busy clipboard refuses before Cut. Verifies the complete expected graph and other branches after transfer. Unknown/partial outcomes never replay. No Save, copy or reopen.",
      inputSchema: triggerMoveSchema,
    },
    async (a) => result(await live.triggers.move(a)),
  );
  server.registerTool(
    "live.trigger.move_recover",
    {
      description:
        "Observe/finish one previously submitted native subtree transfer using its pendingId, without repeating Cut. action=cancel rolls back only a Cut whose entire native graph is still confirmed unchanged since that Cut. Manual edits or different state refuse. Clipboard restoration and the entire native transfer graph are checked independently. No Save or reopen.",
      inputSchema: triggerMoveRecoverySchema,
    },
    async (a) => result(await live.triggers.recoverMove(a)),
  );
  server.registerTool(
    "live.trigger.details",
    {
      description:
        "Select a uniquely named existing trigger in the current Trigger Editor and page its actions, events or conditions with 1-based indices for editing. Optional groupPath=1/2 walks child indexes into a nested branch; item indexes are relative to that branch. expectedDetailHash rejects stale nested selection. includeDetail=true also returns the native Events, Conditions and Actions tree. Use includeEnabled=true to read the original Enabled checkboxes of direct rows or rows inside an If/Then/Else branch. A nested groupPath follows the action index and branch index at each level (1=If, 2=Then, 3=Else). One nested read watches up to 64 direct and conditional rows in that trigger. Selection changes only the editor view. At most 8192 tree nodes. No Save or map mutation.",
      inputSchema: triggerDetailsSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.details(a)),
  );
  server.registerTool(
    "live.trigger.parameters",
    {
      description:
        "Select an existing action, event or condition and page its visible native GUI parameters with 1-based indices and a parameterFingerprint. Supply the itemIndex and exact detailFingerprint from live.trigger.details as expectedDetailHash. Optional groupPath selects a nested branch and parameterPath walks into an existing function parameter container, e.g. 1/2; hasChildren marks further containers. Selection changes only the editor view; no map edit or save. Tree sizes are bounded to 8192 nodes.",
      inputSchema: triggerParametersSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.parameters(a)),
  );
  server.registerTool(
    "live.trigger.localized_text_key",
    {
      description:
        "Read the external Param/Value key of an existing Text argument in the current Trigger Editor. Use the same path, section, item indexes and fingerprints as live.trigger.bind. groupPath and parameterPath reach nested branches and expression arguments. The original Raw Data view is restored before returning. A parameter without a direct external key returns null.",
      inputSchema: triggerLocalizedTextKeySchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.localizedTriggerTextKey(a)),
  );

  server.registerTool(
    "live.trigger.set_real",
    {
      description:
        "Set one existing literal Real parameter of an action, event or condition in the open Trigger Editor. Use live.trigger.details then live.trigger.parameters to obtain 1-based itemIndex/parameterIndex and detailFingerprint/parameterFingerprint; provide both as expectedDetailHash/expectedParameterHash. Requires an existing literal Real in its original Value dialog, including Any Compare when the selected type is Real. Accepts -3600–3600 with up to four decimal places. groupPath and parameterPath reach nested branches and existing expression leaves. Replacing expressions, variable references, Integer and other types refuses. Verifies the chosen value and other visible GUI nodes, not compilation or gameplay. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetRealSchema,
    },
    async (a) => result(await live.triggers.setReal(a)),
  );
  server.registerTool(
    "live.trigger.set_integer",
    {
      description:
        "Set one existing literal Integer parameter of an action, event or condition in the open Trigger Editor. Use live.trigger.details and live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. Requires a signed 32-bit integer in its original Value dialog, including Any Compare when the selected type is Integer. groupPath and parameterPath reach nested branches and existing expression leaves. Real values and replacing expressions or variable references refuse. The visible GUI trees are checked after submission. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetIntegerSchema,
    },
    async (a) => result(await live.triggers.setInteger(a)),
  );
  server.registerTool(
    "live.trigger.set_unit",
    {
      description:
        "Set one existing literal Unit Type parameter in an action, event or condition through the original Game Link - Unit dialog. Use live.trigger.details then live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. unitName is the exact display name in the Editor's current Unit Type list; missing or duplicate names refuse, and this does not verify a catalog ID. groupPath and parameterPath can select nested literal leaves; replacing variables/expressions and other dialog types refuses. Verifies the visible GUI tree only; no save, copy or reopen. Uncertain commits are never replayed.",
      inputSchema: triggerSetUnitSchema,
    },
    async (a) => result(await live.triggers.setUnit(a)),
  );
  server.registerTool(
    "live.trigger.set_placed_unit",
    {
      description:
        "Set a Unit argument to an existing placed unit in the current open map. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. Supply the original unitType, numeric owner, and x/y at the precision displayed in the original Unit Value list. Pass the exact placedName for a named unit. The original picker confirms a unique placement row before committing and the Trigger tree confirms the resulting argument.",
      inputSchema: triggerSetPlacedUnitSchema,
    },
    async (a) => result(await live.triggers.setPlacedUnit(a)),
  );
  server.registerTool(
    "live.trigger.set_point",
    {
      description:
        "Set one existing literal Point parameter in an action, event or condition to an existing uniquely named map point through the original Point dialog. Use live.trigger.details and live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. pointName must exactly match one listed point; missing or duplicate names refuse. This does not create a point or accept arbitrary coordinates. groupPath and parameterPath can select nested literal leaves; replacing variables/expressions and other dialogs refuses. Verifies visible GUI readback; no save, copy or reopen. Uncertain commits are never replayed.",
      inputSchema: triggerSetPointSchema,
    },
    async (a) => result(await live.triggers.setPoint(a)),
  );
  server.registerTool(
    "live.trigger.set_region",
    {
      description:
        "Set a Region parameter to an existing named map region in the original Trigger Editor. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. regionName must exactly match a unique native map region. The original Entire Map and Triggering Region defaults can switch to a literal region. Nested groupPath and parameterPath are supported. The operation changes the trigger argument and verifies GUI readback.",
      inputSchema: triggerSetRegionSchema,
    },
    async (a) => result(await live.triggers.setRegion(a)),
  );
  server.registerTool(
    "live.trigger.set_trigger",
    {
      description:
        "Set a Trigger argument such as Run Trigger to an existing trigger selected by its exact unique native display name. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. Nested groupPath and parameterPath are supported. The operation changes and verifies the argument in the current open map.",
      inputSchema: triggerSetTriggerSchema,
    },
    async (a) => result(await live.triggers.setTrigger(a)),
  );
  server.registerTool(
    "live.trigger.set_camera",
    {
      description:
        "Set a Camera Object argument to an existing uniquely named map camera through the original Trigger Editor dialog. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. The original Default Game Camera can switch to a literal camera. The operation changes and verifies the trigger argument in the current open map.",
      inputSchema: triggerSetCameraSchema,
    },
    async (a) => result(await live.triggers.setCamera(a)),
  );
  server.registerTool(
    "live.trigger.set_game_link",
    {
      description:
        "Set an existing literal argument that uses the original Game Link list in the current Trigger Editor. Use live.trigger.details and live.trigger.parameters for indexes and fingerprints. Pass the exact native domain label and a unique native gameLinkName. Nested groupPath and parameterPath are supported. The original picker verifies its domain, literal source, selected name and GUI readback. Missing, ambiguous or mismatched values stop before committing. The edit stays in the open Trigger document and leaves Data files intact.",
      inputSchema: triggerSetGameLinkSchema,
    },
    async (a) => result(await live.triggers.setGameLink(a)),
  );
  server.registerTool(
    "live.trigger.set_wait",
    {
      description:
        "Change the seconds of one existing literal Game Time Wait in the open Trigger Editor through the original Real parameter dialog. Use live.trigger.details first for the 1-based direct actionIndex and exact detailFingerprint as expectedDetailHash; stale trees refuse. Exact trigger path required. Supports 0–3600 with up to four decimal places. Checks native tree, parameter and other action preservation; variable/function or non-Game-Time waits refuse. No save, copy or reopen. Unknown commits are never replayed.",
      inputSchema: triggerSetWaitSchema,
    },
    async (a) => result(await live.triggers.setWait(a)),
  );
  server.registerTool(
    "live.trigger.set_periodic",
    {
      description:
        "Change one existing literal Game Time Periodic Event interval in the open Trigger Editor through the original Real dialog. Use live.trigger.details section=events first for the 1-based eventIndex and detailFingerprint as expectedDetailHash; stale trees refuse. Supports 0.01–3600 seconds with up to four decimal places. Preserves other nodes; variable/function or non-Game-Time intervals refuse. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetPeriodicSchema,
    },
    async (a) => result(await live.triggers.setPeriodic(a)),
  );
  server.registerTool(
    "live.terrain.inspect",
    {
      description:
        "Read the original Terrain viewport and visible brush controls in the exact current map. Requires the active Terrain layer. Returns a read-only panel snapshot.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.inspect(a)),
  );
  server.registerTool(
    "live.terrain.select_layer",
    {
      description: "Select the original Terrain or Pathing layer in the identified current Editor window on 5.0.17.98745, then read the selected layer back. This changes the editor toolbar and preserves the map and archive.",
      inputSchema: liveTerrainLayerSchema,
      annotations: { idempotentHint: true },
    },
    async (a) => result(await live.terrain.selectLayer(a)),
  );
  server.registerTool(
    "live.terrain.point",
    {
      description:
        "Resolve a client pixel in the current Terrain viewport to the original Editor's ground intersection. Pixel coordinates start at the upper left of the viewport returned by live.terrain.inspect. Requires the active Terrain or Pathing layer on qualified Editor 5.0.17.98745. Returns hit=false when the ray misses the terrain. Read-only and keeps the current camera and document.",
      inputSchema: liveTerrainPointSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.point(a)),
  );
  server.registerTool(
    "live.terrain.world_point",
    {
      description: "Read original terrain height at exact world coordinates on qualified Editor 5.0.17.98745. Works inside the loaded map even when the point is off screen. Returns hit=false outside native map bounds. Regional strokes accept coordinateSpace=world and the sampled expectedWorld.",
      inputSchema: liveTerrainWorldPointSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.worldPoint(a)),
  );
  server.registerTool(
    "live.terrain.raise_at",
    {
      description:
        "Apply one original Height > Raise stroke in a clean current map on qualified Editor 5.0.17.98745. Carry the archive SHA-256 and expectedWorld from live.terrain.point for a viewport pixel or live.terrain.world_point with coordinateSpace=world. Provide editable world-space bounds and five world units of clearance from protected areas. The stock brush uses Size 4.50 and Falloff 19. Save separately.",
      inputSchema: liveTerrainRaiseSchema,
    },
    async (a) => result(await live.terrain.raiseAt(a)),
  );
  server.registerTool(
    "live.terrain.seed_plan",
    {
      description: "Plan a seeded ridge or basin in the open terrain model. sampleCount selects four to sixteen world positions and defaults to four. The same seed, bounds and count reproduce the positions. Use strokeTool with its returned stroke arguments or pass the previous generation receipt to inspect an exact repeat or a changed plan.",
      inputSchema: liveTerrainSeedPlanSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.terrain.planSeed(a)),
  );
  server.registerTool(
    "live.terrain.seed_generate",
    {
      description: "Generate a seeded ridge (default) or basin with landform=basin using four to sixteen grouped native height strokes in the open 98745 map. sampleCount defaults to four. Supply the saved archive SHA-256, editable bounds and protected areas. With save=true, retain the native revision and the generation receipt for exact repeat checks. A different plan on that revision requires restoring its baseline separately. Never replay an unknown result.",
      inputSchema: liveTerrainSeedGenerateSchema,
    },
    async (a) => result(await live.terrain.generateSeed(a)),
  );
  server.registerTool(
    "live.terrain.lower",
    {
      description: "Lower terrain at one to sixteen native world samples in a clean open 98745 map. Use world_point observations, the current archive SHA-256 and editable/protected bounds. The original Height brush groups the samples into one Undo and reports each resulting height. Save separately.",
      inputSchema: liveTerrainLowerSchema,
    },
    async (a) => result(await live.terrain.lower(a)),
  );
  server.registerTool(
    "live.terrain.raise_batch",
    {
      description: "Apply two to sixteen original Raise strokes at exact world samples in one native Terrain Brush Undo group on qualified Editor 5.0.17.98745. Provide the common current archive SHA-256, editable bounds and protected areas. Every point is validated before the group applies. Save separately.",
      inputSchema: liveTerrainRaiseBatchSchema,
    },
    async (a) => result(await live.terrain.raiseBatch(a)),
  );
  server.registerTool(
    "live.terrain.paint_at",
    {
      description: "Blend one texture into a small region of the clean open Terrain document using the original Add Texture brush on qualified Editor 5.0.17.98745. Carry the pixel, world point and saved SHA from live.terrain.point. Select the current original texture set by its display name and provide an exact zero-based slot and material name. Requires stock Size 4.50, Increment 250 and Falloff 19, with five world units inside the supplied editable bounds and clear of protected areas. Returns the native Undo action and ground readback. Save separately to verify persisted texture weights.",
      inputSchema: liveTerrainPaintSchema,
    },
    async (a) => result(await live.terrain.paintAt(a)),
  );
  server.registerTool(
    "live.terrain.paint_batch",
    {
      description: "Blend the selected palette texture at two to sixteen native world samples in one original Terrain Brush Undo group. Supply the verified set, slot, displayed material, current archive SHA-256, editable bounds and protected areas. The clean open 98745 map stays open. Save separately to verify the texture mask.",
      inputSchema: liveTerrainPaintBatchSchema,
    },
    async (a) => result(await live.terrain.paintBatch(a)),
  );
  server.registerTool(
    "live.terrain.cliff_at",
    {
      description: "Apply one original Cliff brush operation in the clean current Terrain document on qualified Editor 5.0.17.98745. Supports Raise Cliff, Lower Cliff, Add Ramp and Remove Ramp at a guarded viewport point. Provide the exact displayed cliffType, stock Size 4.50 and editable bounds with five world units of clearance from protected areas. Returns original ground and native Undo readback. Save separately to verify terrain topology and native navigation.",
      inputSchema: liveTerrainCliffSchema,
    },
    async (a) => result(await live.terrain.cliffAt(a)),
  );
  server.registerTool(
    "live.terrain.vision_at",
    {
      description: "Apply one original local Vision brush operation in the clean current Terrain document on qualified Editor 5.0.17.98745. Use block, shrub, unrevealable or clear at a guarded viewport point. Requires the stock Size 4.50 preset and five world units inside editable bounds and clear of protected areas. Returns original ground and native Undo readback. Save separately to verify the persisted vision masks.",
      inputSchema: liveTerrainVisionSchema,
    },
    async (a) => result(await live.terrain.visionAt(a)),
  );
  server.registerTool(
    "live.terrain.vision_batch",
    {
      description: "Apply the original Block Vision, Shrub Vision, Unrevealable or Clear Vision brush at two to sixteen distinct world samples in one native Undo group on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point, the current archive SHA-256, editable bounds and protected areas. Uses stock Size 4.50 and five world units of clearance. Save separately to verify the vision masks.",
      inputSchema: liveTerrainVisionBatchSchema,
    },
    async (a) => result(await live.terrain.visionBatch(a)),
  );
  server.registerTool(
    "live.terrain.water_at",
    {
      description: "Add or remove water planes in a small region of the clean open Terrain document using the original Water brush on Editor 5.0.17.98745. Add uses the exact selected material name and height label in the original panel. Carry the expected native world point and saved SHA from live.terrain.point. The stroke requires seven world units of editable clearance to cover the brush and water grid alignment. Save separately to verify the water archive.",
      inputSchema: liveTerrainWaterSchema,
    },
    async (a) => result(await live.terrain.waterAt(a)),
  );
  server.registerTool(
    "live.terrain.water_batch",
    {
      description: "Apply the original Add Water or Remove Water brush at two to sixteen distinct world samples on the same clean open Terrain document in Editor 5.0.17.98745. Use live.terrain.world_point for each point and the current archive SHA-256. Add verifies the exact selected material and height. The group uses one native Undo entry. All samples require seven units of clearance from bounds and protected areas. Save separately and verify the resulting water planes in the archive.",
      inputSchema: liveTerrainWaterBatchSchema,
    },
    async (a) => result(await live.terrain.waterBatch(a)),
  );
  server.registerTool(
    "live.terrain.pathing_at",
    {
      description: "Use the original Painted Pathing Add or Remove brush in the active Pathing layer on Editor 5.0.17.98745. Select a pathing type, pass the point and saved SHA from live.terrain.point, and supply editable and protected bounds. Uses stock Size 1.00 and Native Undo. Save separately to verify the painted movement mask.",
      inputSchema: liveTerrainPathingSchema,
    },
    async (a) => result(await live.terrain.pathingAt(a)),
  );
  server.registerTool(
    "live.terrain.pathing_batch",
    {
      description: "Apply the original Painted Pathing Add or Remove brush at two to sixteen distinct world samples in the active Pathing layer on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point and the current archive SHA-256. Uses stock Size 1.00 and one native Undo entry. Save separately to verify the painted movement mask.",
      inputSchema: liveTerrainPathingBatchSchema,
    },
    async (a) => result(await live.terrain.pathingBatch(a)),
  );
  server.registerTool(
    "live.terrain.visibility_at",
    {
      description: "Use the original Hide Terrain Cells or Show Terrain Cells brush in the active Terrain layer on Editor 5.0.17.98745. Provide the expected world point, current saved SHA, editable bounds and any protected areas. Uses stock Size 4.50 and native history. Save separately to verify the visual terrain-cell flag.",
      inputSchema: liveTerrainVisibilitySchema,
    },
    async (a) => result(await live.terrain.visibilityAt(a)),
  );
  server.registerTool(
    "live.terrain.visibility_batch",
    {
      description: "Apply the original Hide Terrain Cells or Show Terrain Cells brush at two to sixteen distinct world samples in one native Undo group on Editor 5.0.17.98745. Supply native samples from live.terrain.world_point, the current archive SHA-256, editable bounds and protected areas. Uses stock Size 4.50 and five world units of clearance. A hidden point can return no ground readback. Save separately to verify the saved cell flags.",
      inputSchema: liveTerrainVisibilityBatchSchema,
    },
    async (a) => result(await live.terrain.visibilityBatch(a)),
  );
  server.registerTool(
    "live.terrain.flatten_all",
    {
      description:
        "Apply the original Modify Height Field dialog directly to the entire current open map at the supplied base height, with retain-existing and random-height disabled. This replaces height across the whole map, CANNOT BE UNDONE and CLEARS ALL existing Editor Undo history; it can affect cliffs, pathing and manual terrain. Call only when the user explicitly authorizes those consequences, with entireMap=true and clearUndo=true. A matching original warning is accepted once; other dialogs remain untouched. Native dialog closure is observed but terrain readback, gameplay and rendering are not verified. No save, copy or reopen. Unknown commits are never retried.",
      inputSchema: liveTerrainFlattenSchema,
    },
    async (a) => result(await live.terrain.flatten(a)),
  );
  server.registerTool(
    "live.refresh.begin",
    {
      description:
        "Begin explicitly accepted same_file_refresh for the current map. With saveIfDirty=true, use only when the user requested saving: native Save includes existing manual edits and runs once before preparation. Rechecks the same process, archive hash and clean related modules; pending dialogs/inline input and uncertain saves stop without replay. With saveIfDirty=false, dirty maps return save_required. A successful result has sessionId; prepare failures retain the Save receipt. Does not close or reopen the map yet.",
      inputSchema: refreshBeginSchema,
    },
    async (a) => result(await live.beginRefresh(a)),
  );
  server.registerTool(
    "live.refresh.resume",
    {
      description:
        "Resume preserved prepared components after an MCP reconnect or failed preparation. Requires their preparedDirectory, the same original source hash and a clean matching current Terrain document. A project-owner lease preserves another live MCP session's drafts. Does not repeat authoring, close, publication or opening. Pending native refreshes require recover instead.",
      inputSchema: refreshResumeSchema,
    },
    async (a) => result(await live.refresh.resume(a)),
  );
  server.registerTool(
    "live.refresh.prepare",
    {
      description:
        "Explicit same_file_refresh workflow: snapshot a clean current Terrain document into a component workspace for all existing authoring generators. Requires user acceptance of reloading the same file; no new working map. Pending native XML/inline edits refuse. Does not close/change the editor yet. Returns sessionId for repeated compact author or detailed call operations.",
      inputSchema: refreshPrepareSchema,
    },
    async (a) => result(await live.refresh.prepare(a)),
  );
  server.registerTool(
    "live.refresh.author",
    {
      description:
        "Run compact commands in the prepared same-file refresh workspace. Use mode=plan to preview or mode=save to commit private component groups. Use expectedPreparedSha256 to pin their starting state and includeChanges to return the resulting manifest digest and component changes. A separate refresh.apply updates the open document.",
      inputSchema: refreshAuthorSchema,
    },
    async (a) => result(await live.refresh.author(a)),
  );
  server.registerTool(
    "live.refresh.changes",
    {
      description:
        "Read the prepared component diff and staged groups while the current map stays open. Reports original archive drift and the committed preparedSha256 for a guarded refresh.apply.",
      inputSchema: refreshChangesSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.refresh.changes(a)),
  );
  server.registerTool(
    "live.refresh.call",
    {
      description:
        "Call an existing detailed component authoring/query tool in the prepared refresh workspace. No nested live/test workers or archive import/export. Save complete staged groups before live.refresh.apply. Does not modify the visible document yet.",
      inputSchema: refreshCallSchema,
    },
    async (a, context) => forwardedResult(await live.refresh.call(a, context)),
  );
  server.registerTool(
    "live.refresh.resources",
    {
      description:
        "Prepare one guarded group of up to 32 Assets resource additions, replacements or removals within an existing same-file refresh session. Supply each action, Assets/<folder>/path and workspace source for add/replace; optional expectedSha256 guards existing bytes. Up to 64 MiB per file and 128 MiB total input/original bytes. Resource source/executable exclusions apply. This changes prepared components only; references, editor rendering and gameplay still require separate validation. Apply the whole session once with live.refresh.apply.",
      inputSchema: refreshResourcesSchema,
    },
    async (a) => result(await live.refresh.resources(a)),
  );
  server.registerTool(
    "live.refresh.compile_snapshot",
    {
      description:
        "Create an internal, non-working test archive of the prepared session for native GUI compilation, including the exact changed Triggers and all other prepared components. This deliberately permits a stale MapScript only in the internal test snapshot; it does not close, publish to, or change the user's map. Requires a changed GUI graph and no unsaved component drafts. The snapshot hash and component manifest are retained for a later verified adoption step; compilation and adoption are separate operations.",
      inputSchema: refreshSessionSchema,
    },
    async (a) => result(await live.refresh.compileSnapshot(a)),
  );
  server.registerTool(
    "live.refresh.adopt_compiled",
    {
      description:
        "Adopt Galaxy from a successful unscoped editor.check compile job in this MCP process. Requires the exact current compile_snapshot archive and unchanged prepared component manifest; verifies source, job-owned artifact hash, size and encoding again before journalled workspace write. The visible map is unchanged until refresh.apply. Native compilation is not gameplay acceptance.",
      inputSchema: refreshAdoptSchema,
    },
    async (a) => result(await live.refresh.adoptCompiled(a)),
  );
  server.registerTool(
    "live.refresh.apply",
    {
      description:
        "Validate and pack prepared edits before native Close. Optionally pin the reviewed package with expectedPreparedSha256 from refresh.changes. Guard the source revision, process, clean buffers and frame. A changed GUI graph requires an updated runtime. Retain recovery and rollback, atomically publish to the same file, and reopen it in the same Editor. Resets native Undo. Recover an uncertain submission by pendingId. Native loading establishes persistence only.",
      inputSchema: refreshApplySchema,
    },
    async (a) => result(await live.refresh.apply(a)),
  );
  server.registerTool(
    "live.refresh.pending",
    {
      description:
        "Read the pending same-file recovery ID and archive revision for the exact original Terrain frame after an interrupted connection. Works while the frame is empty. Does not close, publish, open or clear the journal.",
      inputSchema: documentTargetSchema,
    },
    async (a) => result(await live.refresh.pendingStatus(a)),
  );
  server.registerTool(
    "live.refresh.recover",
    {
      description:
        "Inspect/recover a pending same-file refresh after a lost reply. Requires original Terrain frame/process, archive and pendingId. Never repeats close or publication. Opens the actual old/new archive only from its empty original frame and only once; subsequent calls observe the prior open. Conflicts/dialogs/manual drafts remain untouched. Preserves prepared components and internal rollback.",
      inputSchema: refreshRecoverSchema,
    },
    async (a) => result(await live.refresh.recover(a)),
  );
  server.registerTool(
    "live.refresh.release",
    {
      description:
        "Release an unused refresh session, retaining prepared component files. Does not modify the editor or clear a pending native recovery journal.",
      inputSchema: refreshSessionSchema,
    },
    async (a) => result(await live.refresh.release(a.sessionId)),
  );
  server.registerTool(
    "live.import.prepare",
    {
      description:
        "Stage up to 16 resource files for the current Import window. Supply workspace source paths, flat names and prefix=Assets/<folder>/. The default adds new paths. replaceExisting=true requires a clean map and each destination must match one exact saved file in the original Document Files tree. Up to 16 MiB per file and 64 MiB total.",
      inputSchema: importPrepareSchema,
    },
    async (a) => result(await live.imports.prepare(a)),
  );
  server.registerTool(
    "live.import.apply",
    {
      description:
        "Apply a fresh live.import.prepare snapshot once through original Import Files and folder picker. Native source handles pin the staged resources, prefix and checked files are guarded. In replacement mode the original warning must list exactly the requested destinations. Returns pendingId; request native same-file Save separately, then live.import.verify to compare exact bytes. Unknown submissions never replay. No archive replacement/copy/reopen/automatic save.",
      inputSchema: importApplySchema,
    },
    async (a) => result(await live.imports.apply(a)),
  );
  server.registerTool(
    "live.import.remove",
    {
      description:
        "Remove one exact saved Assets file with the original Import module. Pin the current archive SHA-256 and exact resource path. Request native Save, then verify the pending removal. Map references are left as authored.",
      inputSchema: importRemoveSchema,
    },
    async (a) => result(await live.imports.remove(a)),
  );
  server.registerTool(
    "live.import.verify",
    {
      description:
        "After native same-file Save, verify exact saved bytes of a pending resource import or the absence of a removed path. Requires pendingId and the same current Import window. Returns the result from the saved archive without replaying the edit.",
      inputSchema: importVerifySchema,
    },
    async (a) => result(await live.imports.verify(a)),
  );
  server.registerTool(
    "live.import.release",
    {
      description:
        "Release an unused resource-import snapshot; never clears a pending native submission.",
      inputSchema: importApplySchema,
    },
    async (a) => result(live.imports.release(a.snapshotId)),
  );
  server.registerTool(
    "live.cutscene.preview",
    {
      description:
        "Read the current scene, camera, preview time, playback speed and bounded scene and timeline trees in the original Cutscenes editor. Open or activate a scene from Document Files. Play and pause use expectedScene. Next frame, previous frame, restart and seek also use expectedTimeMs. Seek requires paused playback. For action=speed, pass expectedScene, expectedSha256, expectedSpeed and speedCommand (increase, decrease, slower, slow, normal, fast or faster). Inspect unknown results before continuing. Preview controls leave the map archive untouched.",
      inputSchema: cutscenePreviewSchema,
    },
    async (a) => result(await live.cutscenes.preview(a)),
  );
  server.registerTool(
    "live.cutscene.export",
    {
      description:
        "Read the current native XML of an active paused document scene, including unsaved edits and property keys. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Uses the original Export Cutscene dialog and a private copy of the scene file with the same basename. The map is kept open without Save.",
      inputSchema: cutsceneExportSchema,
    },
    async (a) => result(await live.cutscenes.exportScene(a)),
  );
  server.registerTool(
    "live.cutscene.actor_flag",
    {
      description:
        "Read or set enabled, locked or followTerrain on one exact model actor in the open Cutscenes document scene. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Omit value to read or pass a boolean to set. Lock inspection requires the visible Properties pane. Follow Terrain can require setting the previous value explicitly to restore it. Save is separate.",
      inputSchema: cutsceneActorFlagSchema,
    },
    async (a) => result(await live.cutscenes.actorFlag(a)),
  );
  server.registerTool(
    "live.cutscene.animation_layer_add",
    {
      description:
        "Create and name one animation layer under an exact top-level model actor in the open document scene. Use expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Verifies the new native tree branch. Save is separate. Inspect a layer_created or unknown result before another mutation.",
      inputSchema: cutsceneAnimationLayerSchema,
    },
    async (a) => result(await live.cutscenes.addAnimationLayer(a)),
  );
  server.registerTool(
    "live.cutscene.property_layer_add",
    {
      description:
        "Create a property track under an exact top-level model actor. Pass the original Add Property Layer menu label, such as Object - Blend To Terrain, as property, and the scene, timeline fingerprint and archive hash from live.cutscene.preview. Verifies the insertion. Save separately.",
      inputSchema: cutscenePropertyLayerSchema,
    },
    async (a) => result(await live.cutscenes.addPropertyLayer(a)),
  );
  server.registerTool(
    "live.cutscene.curve_open",
    {
      description:
        "Open the stock Curve Editor for an exact property track under a top-level actor in the active document scene. Pass actor, the displayed layer, and the scene, timeline fingerprint and archive hash from live.cutscene.preview. Keep the Properties pane visible so MCP can verify the track type. The tool selects the track and opens its graph without editing keys.",
      inputSchema: cutsceneCurveOpenSchema,
    },
    async (a) => result(await live.cutscenes.openCurve(a)),
  );
  server.registerTool(
    "live.cutscene.create",
    {
      description:
        "Create and name one empty document scene through the original Cutscenes editor. Pass expectedSceneTreeFingerprint and expectedSha256 from live.cutscene.preview. Activates the new timeline and leaves native Save separate. Inspect a draft_created or unknown result before issuing another command.",
      inputSchema: cutsceneCreateSchema,
    },
    async (a) => result(await live.cutscenes.create(a)),
  );
  server.registerTool(
    "live.cutscene.node_add",
    {
      description:
        "Add one stock node directly under the root of the active map-owned Cutscenes timeline. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview and a node kind. Uses the original Object > Add Node command and verifies the entire bounded timeline. Native Undo and Save are separate. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddNodeSchema,
    },
    async (a) => result(await live.cutscenes.addNode(a)),
  );
  server.registerTool(
    "live.cutscene.model_add",
    {
      description:
        "Insert one model from the original visible Models palette under the root of the active map-owned Cutscenes timeline. Pass model as the exact display label with expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Filters the palette by model and verifies the inserted subtree. If model_choices is returned, pass one of its exact catalogPaths as catalogPath on a new call. Save separately. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddModelSchema,
    },
    async (a) => result(await live.cutscenes.addModel(a)),
  );
  server.registerTool(
    "live.cutscene.sound_add",
    {
      description:
        "Insert one sound from the original Sounds palette at the root of the active map-owned Cutscenes timeline. Pass the exact sound label with expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Opens and filters the stock Sounds tab, then verifies one inserted timeline node. If sound_choices is returned, pass one of its exact catalogPaths as catalogPath on a new call. Save separately. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneAddSoundSchema,
    },
    async (a) => result(await live.cutscenes.addSound(a)),
  );
  server.registerTool(
    "live.cutscene.node_remove",
    {
      description:
        "Remove one uniquely named top-level node and its nested rows from an active map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Uses the original Object > Remove Object and verifies the remaining timeline. Native Undo and Save are separate. Inspect an unknown result before taking another action.",
      inputSchema: cutsceneRemoveNodeSchema,
    },
    async (a) => result(await live.cutscenes.removeNode(a)),
  );
  server.registerTool(
    "live.cutscene.node_rotate",
    {
      description:
        "Read or turn a uniquely named top-level model in the active map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Set direction to inspect for the native Facing display, or left/right for one native 45-degree step. The Properties pane must be visible. Save separately and inspect an unknown result before taking another action.",
      inputSchema: cutsceneRotateNodeSchema,
    },
    async (a) => result(await live.cutscenes.rotateNode(a)),
  );
  server.registerTool(
    "live.cutscene.node_height_offset",
    {
      description:
        "Read or adjust Height Offset of a uniquely named top-level model in the open map-owned Cutscenes timeline. Pass node, expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Set direction to inspect, raise or lower. Each native Raise or Lower changes the offset by 0.2 and creates two 0.1 native undo steps. The Properties pane must be visible. Save separately.",
      inputSchema: cutsceneHeightOffsetSchema,
    },
    async (a) => result(await live.cutscenes.heightOffset(a)),
  );

  server.registerTool(
    "live.cutscene.node_move",
    {
      description:
        "Move one uniquely named top-level node and its whole branch up or down by one position in an open map-owned Cutscenes timeline. Pass the exact expectedNeighbor and the expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview. Verifies the complete timeline after the original Object menu command. Native Undo and Save are separate.",
      inputSchema: cutsceneMoveNodeSchema,
    },
    async (a) => result(await live.cutscenes.moveNode(a)),
  );

  server.registerTool(
    "live.cutscene.rename",
    {
      description:
        "Rename one uniquely named non-root node in the active map-owned Cutscenes timeline under Document Files. Pass expectedScene, expectedTimelineFingerprint and expectedSha256 from live.cutscene.preview, plus the exact from and to labels. Uses the original inline editor, verifies the entire visible timeline and leaves native Undo and Save separate.",
      inputSchema: cutsceneRenameSchema,
    },
    async (a) => result(await live.cutscenes.rename(a)),
  );
  server.registerTool(
    "live.text.locale",
    {
      description:
        "Read the active and registered locales of the current open document from the native Text Editor. To switch the active locale, pass select={locale,expectedActive} from that read. Selection requires a clean map and uses the original Map > Locale command, with the same archive and window verified afterwards. No Save or reopen.",
      inputSchema: textLocaleSchema,
    },
    async (a) => result(await live.text.locale(a)),
  );
  server.registerTool(
    "live.text.read",
    {
      description:
        "Export one existing locale's current local text tables through the original Text window, including unsaved exportable text, GUI names and hotkeys. keys= returns bounded exact-key values. Returns a ten-minute snapshot, without map copy/save/reopen. Unreferenced strings absent from native export are outside this snapshot.",
      inputSchema: textReadSchema,
    },
    async (a) => result(await live.text.read(a)),
  );
  server.registerTool(
    "live.text.create",
    {
      description:
        "Create a map-local text entry with the original Text Editor's Add Text and Change Text ID controls. Use the clean current archive hash from live.document.status, the active locale, a new name such as Mission/Arrival without the DOCSTR_ prefix, and a single-line value. Returns the exact key and pendingId. With groupedHistory=true in the result, the current Text list supports one Ctrl+Z and Ctrl+Y for this creation while the row and editor context are retained. Request native File > Save and then live.text.verify. An uncertain submission never replays.",
      inputSchema: textCreateSchema,
    },
    async (a) => result(await live.text.create(a)),
  );
  server.registerTool(
    "live.text.set",
    {
      description:
        "Set one exact existing map-owned DOCSTR_ key in the active locale through the original Text Entry control. Provide the current clean archive hash and a single-line literal value. Native Undo and Redo remain available in the Text list. Use original Save followed by live.text.verify with the pendingId to confirm the new value and preservation of other locale files.",
      inputSchema: textSetSchema,
    },
    async (a) => result(await live.text.set(a)),
  );
  server.registerTool(
    "live.text.remove",
    {
      description:
        "Remove one existing exact map-owned DOCSTR_ value in the active locale with the original Text Editor's Remove Text command. Pass the clean current archive hash from live.document.status and the active locale. Other locales keep their values. Request native File > Save, then use live.text.verify with the pendingId to check the edited locale and compare saved text files in the other locales. Never replay an uncertain submission.",
      inputSchema: textRemoveSchema,
    },
    async (a) => result(await live.text.remove(a)),
  );
  server.registerTool(
    "live.text.style",
    {
      description:
        "Read or change one property of an existing map-local Font Style through the original Text Editor. Use a clean saved map and the exact style ID. Read the font and alignment choices, style flags, numeric fields and RGB swatches. Pass change={property,value,expectedSha256,expectedStyleHash}. Use an exact option for font or alignment, a boolean for a flag, and six hex digits for a color. Native Save is separate. Unknown writes never replay.",
      inputSchema: textStyleSchema,
    },
    async (a) => result(await live.text.style(a)),
  );
  server.registerTool(
    "live.text.style_create",
    {
      description:
        "Create one local Font Style in the open map through the original Text Editor's Add Style dialog. Pass a new exact id and expectedSha256 for a clean map. Omit template for the stock (None) selection or pass an exact template ID from the dialog. Native Undo and Save are separate. Inspect an unknown result before continuing.",
      inputSchema: textStyleCreateSchema,
    },
    async (a) => result(await live.text.createStyle(a)),
  );
  server.registerTool(
    "live.text.author",
    {
      description:
        "Reuse existing Text operations on live.text.read. Compact text set key=... value=... [table=GameStrings] defaults to the captured locale. apply=false prepares; apply=true imports once in the current document. Native exports stay stale until Save: import_submitted returns pendingId and a cross-session guard. Use native same-file live.document.save, then live.text.verify; never replay import. Removal, styles/assets and other locales refuse. No map copy/reopen/automatic save.",
      inputSchema: textAuthorSchema,
    },
    async (a) => result(await live.text.author(a)),
  );
  server.registerTool(
    "live.text.verify",
    {
      description:
        "Verify a previously submitted Text import after native same-file Save. Requires its pendingId and exact current Text window/locale. Re-exports the saved current model, compares expected text and releases the shared pending guard, retaining mismatches. No write/import/reopen/copy; never replays the mutation.",
      inputSchema: textVerifySchema,
    },
    async (a) => result(await live.text.verify(a)),
  );
  server.registerTool(
    "live.text.release",
    {
      description: "Release an unused current localized Text snapshot without changing the map.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.text.release(a.snapshotId)),
  );
  server.registerTool(
    "live.ui.create",
    {
      description:
        "Add one new map-local layout through original Add Layout in the current UI window, protecting deferred filename dialogs and pending manual XML. Unique ASCII name, original root readback; no map copy/reopen/save. Unknown creation never replays.",
      inputSchema: uiReadSchema,
    },
    async (a) => result(await live.ui.create(a)),
  );
  server.registerTool(
    "live.ui.remove",
    {
      description:
        "Remove one saved map-local layout through original Remove Layout in the current UI module. Requires a clean document and current archive SHA-256. Verifies the remaining layout roots. Save is separate. This original command has no native Undo/Redo; a later verified save revision supports same-file recovery.",
      inputSchema: uiRemoveSchema,
      annotations: { destructiveHint: true },
    },
    async (a) => result(await live.ui.remove(a)),
  );
  server.registerTool(
    "live.ui.rename",
    {
      description:
        "Rename one saved map-local layout through original Data > Rename Layout. Pass the current archive SHA-256, exact layout and unused name. Requires a clean document. Verifies the renamed native root and its XML. Save is separate. Whole-layout rename uses saved revision history for Undo and Redo.",
      inputSchema: uiRenameSchema,
    },
    async (a) => result(await live.ui.rename(a)),
  );
  server.registerTool(
    "live.ui.read",
    {
      description:
        "Snapshot one current map-local UI XML buffer including pending typed content. Selects the native map source/layout only when that preserves manual XML. Requires the exact UI window, archive and layout name. Returns a bounded 10-minute snapshot token; no map copy/save/reopen.",
      inputSchema: uiReadSchema,
    },
    async (a) => result(await live.ui.read(a)),
  );
  server.registerTool(
    "live.ui.author",
    {
      description:
        "Run existing compact typed UI operations on a live.ui.read snapshot. Commands ui frame/property/anchor/remove/template omit file=. Adjacent compatible operations group into one UI transaction. apply=false prepares; apply=true writes the current original XML buffer once with full stale guards and readback. One layout only; additional Text/import/style files refuse. Buffer acceptance is distinct from native model, same-file persistence and rendered/gameplay checks. No map copy/reopen/save.",
      inputSchema: uiAuthorSchema,
    },
    async (a) => result(await live.ui.author(a)),
  );
  server.registerTool(
    "live.ui.release",
    {
      description: "Release an unused current UI snapshot without changing the map.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.ui.release(a.snapshotId)),
  );
  server.registerTool(
    "live.trigger.inspect",
    {
      description:
        "Read bounded native trigger-library/map root labels from the exact current Triggers window. No map copy/save/reopen. Native handles are transient UI identities; this is not a full graph snapshot.",
      inputSchema: triggerTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.inspect(a)),
  );
  server.registerTool(
    "live.trigger.prepare",
    {
      description:
        "Reuse the existing typed GUI generator on either an inline plan or a saved workspace planFile (exactly one; one trigger.plan request or batch) to prepare one new self-contained native library. Includes real folders, events, variables, functions and actions; no Custom Script. Core references and embedded English names only; translated/non-name text and map-instance references refuse before import. Tool-owned component files only, no map copy. Returns a 10-minute single-use planId; does not apply or save.",
      inputSchema: triggerPrepareSchema,
    },
    async (a) => result(await live.triggers.prepare(a)),
  );
  server.registerTool(
    "live.trigger.apply",
    {
      description:
        "Import a prepared new GUI library once through original Import Library in the current document. Checks the same window/process, saved archive and root labels, then re-exports the selected new library for graph readback. Never overwrites existing map-root triggers or reopens/copies/saves the map. Unknown outcomes consume the plan and never replay. Native graph readback, compilation and gameplay are separate.",
      inputSchema: z.object({ planId: z.string().uuid() }).strict(),
    },
    async (a) => result(await live.triggers.apply(a.planId)),
  );
  server.registerTool(
    "live.trigger.release",
    {
      description:
        "Release an unused prepared GUI library without changing the current map; local preparation artifacts remain.",
      inputSchema: z.object({ planId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.triggers.release(a.planId)),
  );
  server.registerTool(
    "live.trigger.verify",
    {
      description:
        "Recover verification without replaying import: select the uniquely named current GUI library, export it with the original Editor and compare the complete graph with a saved expected SC2Lib component file. May change UI selection/open its owned export dialog, but no map content, archive copy, save or reopen. Returns graph readback separately from compilation/gameplay.",
      inputSchema: triggerVerifySchema,
    },
    async (a) => result(await live.triggers.verify(a)),
  );
  server.registerTool(
    "live.placement.catalog",
    {
      description:
        "Read a bounded page of the original catalog palette for a fresh placement snapshot. Selects List palette style; does not change map content. Returns exact display types/rows and a stale guard hash for live.placement.create. Current UI filters apply; this is not a complete dependency catalog.",
      inputSchema: placementCatalogSchema,
    },
    async (a) => result(await live.placement.catalog(a)),
  );
  server.registerTool(
    "live.placement.create",
    {
      description:
        "Create one new Doodad or Unit from the original palette in the current open document, without an existing instance of its type. Use a fresh inspect snapshot and exact catalog row/display type/hash. Optional expectedId checks the original brush's catalog ID before creation. Units require an explicit available owner. Native properties verify name/coordinates/owner; footprint/grid adjustments retain failed exact verification. Creation submits once; unknown/partial results never replay. No map copy/reopen/save. Current scene/group bounds apply.",
      inputSchema: placementCreateSchema,
    },
    async (a) => result(await live.placement.create(a)),
  );
  server.registerTool(
    "live.placement.create_point",
    {
      description: "Create one named Normal Point in the original current 98745 map at a half-unit position. Selects the Points layer, verifies native count, type, name and coordinates, and preserves an existing exact match. Use the current archive SHA-256. Save separately for a durable archive revision. An uncertain addition is never replayed.",
      inputSchema: placementPointCreateSchema,
    },
    async (a) => result(await live.placement.createPoint(a)),
  );
  server.registerTool(
    "live.placement.region_rectangle",
    {
      description: "Inspect one uniquely named map region with a single positive rectangle in original 98745 Region Properties. Apply patch.bounds with half-unit coordinates and the current clean archive SHA-256. Verifies the complete native rectangle before OK. Save separately for exact saved-revision Undo and Redo.",
      inputSchema: documentRegionRectangleSchema,
    },
    async (a) => result(await live.document.regionRectangle(a)),
  );
  server.registerTool("live.placement.region_circle", {
    description: "Inspect one uniquely named map region with a single positive circle in original 98745 Region Properties. Apply patch.geometry with half-unit x, y and radius and the current clean archive SHA-256. Verifies the original center and diameter before OK. Save separately for exact saved-revision Undo and Redo.",
    inputSchema: documentRegionCircleSchema,
  }, async (a) => result(await live.document.regionCircle(a)));
  server.registerTool("live.placement.region_diamond", {
    description: "Inspect one uniquely named map region with a single positive diamond in original 98745 Region Properties. Apply patch.geometry with half-unit x, y, width and height and the current clean archive SHA-256. Save separately.",
    inputSchema: documentRegionDiamondSchema,
  }, async (a) => result(await live.document.regionDiamond(a)));
  server.registerTool("live.placement.regions", {
    description: "Inspect the current 98745 Regions palette. Returns its names, visibility, archive SHA-256 and list fingerprint for a guarded native region creation.",
    inputSchema: documentRegionListSchema, annotations: { readOnlyHint: true },
  }, async (a) => result(await live.document.listRegions(a)));
  server.registerTool("live.placement.region_create", {
    description: "Create one positive circle, rectangle or diamond directly in the current 98745 document. Supply the archive hash and expectedFingerprint from live.placement.regions. The Editor chooses the name. The tool verifies a single addition and exact native geometry. The original Add and geometry edit can be two native history steps. Save separately for a single exact archived revision. Never replay an uncertain addition.",
    inputSchema: documentRegionCreateSchema,
  }, async (a) => result(await live.document.createRegion(a)));
  server.registerTool("live.placement.region_shapes", {
    description: "Inspect the ordered shapes of a named region in original 98745 Region Properties. All edits require the current archive SHA-256 and latest patch.expectedFingerprint. Add a circle, rectangle or diamond, or update a one-based index with its new polarity and optional geometry. Remove one positive shape or cutout with patch.action=remove and patch.index, leaving at least one shape. The original OK commits the verified draft once. Save separately.",
    inputSchema: documentRegionShapesSchema,
  }, async (a) => result(await live.document.regionShapes(a)));
  server.registerTool("live.placement.region_rename", {
    description: "Rename one uniquely named region through the original 98745 Region Properties General tab. Provide the current archive SHA-256, the fingerprint from live.placement.regions, the exact old name and the new name. Rejects duplicates and verifies the updated palette. Save separately.",
    inputSchema: documentRegionRenameSchema,
  }, async (a) => result(await live.document.renameRegion(a)));
  server.registerTool("live.data.create_unit", {
    description: "Create a regular map-local CUnit through original 98745 Data Add Unit. Supply a new ID, display name, playable race or Neutral and the current archive SHA-256. Checks All Data for a duplicate and verifies the new entry's native local source. Save separately. Never replay an uncertain addition.",
    inputSchema: documentCreateDataUnitSchema,
  }, async (a) => result(await live.document.addDataUnit(a)));
  server.registerTool("live.data.remove_unit", {
    description: "Remove one exact map-local Unit through original 98745 Remove Unit. Supply the Terrain window ID, Unit ID and current archive SHA-256. Verifies that the local entry was removed. Use the returned dataWindowId with mode=native for the original Edit history. Save separately. Never replay an uncertain removal.",
    inputSchema: documentRemoveDataUnitSchema,
  }, async (a) => result(await live.document.removeDataUnit(a)));
  server.registerTool("live.data.attach_unit_ability", {
    description: "Append a loaded Ability to an exact map-local Unit's ability list through original 98745 Modify Value. Preserves existing links and their order. Supply the Terrain window ID, current archive SHA-256, Unit ID and Ability ID. Save separately. Use dataWindowId with mode=native for Edit history.",
    inputSchema: documentAttachUnitAbilitySchema,
  }, async (a) => result(await live.document.changeUnitAbility(a, "attach")));
  server.registerTool("live.data.detach_unit_ability", {
    description: "Remove a single exact Ability ID from a map-local Unit's ability list through original 98745 Modify Value. Preserves the order of the remaining links. Supply the Terrain window ID, current archive SHA-256, Unit ID and Ability ID. Save separately. Use dataWindowId with mode=native for Edit history.",
    inputSchema: documentAttachUnitAbilitySchema,
  }, async (a) => result(await live.document.changeUnitAbility(a, "detach")));
  server.registerTool("live.data.create_damage_effect", {
    description: "Create a map-local CEffectDamage through original 98745 Data Add Effect. Supply a new ID, display name and the clean current archive SHA-256. Checks All Data for a duplicate and verifies the new entry's native local source. Save separately. Never replay an uncertain addition.",
    inputSchema: documentCreateDamageEffectSchema,
  }, async (a) => result(await live.document.addDamageEffect(a)));
  server.registerTool("live.data.create_entry", {
    description: "Use the original 98745 Add dialog to create a map-local CAbilEffectTarget or CActorModel, including the first entry in its catalog. Supply entry.type, entry.id, entry.name and the current archive SHA-256. Checks All Data for a duplicate and verifies the new local entry. Use dataWindowId for native history. unsavedAnchor=true allows author_group to use the new entry before Save.",
    inputSchema: documentCreateTypedDataSchema,
  }, async (a) => result(await live.document.addTypedData(a)));
  server.registerTool("live.placement.cameras", {
    description: "List cameras from the current 98745 map's original Cameras palette. Capture the current native view as one camera with patch.captureView=true, the returned expectedFingerprint and the archive SHA-256. Checks the complete palette before the original Create Camera action. Save separately.",
    inputSchema: documentMapCamerasSchema,
  }, async (a) => result(await live.document.mapCameras(a)));
  server.registerTool("live.placement.camera", {
    description: "Read one uniquely named camera's original 98745 target x/y, distance, pitch and yaw. Set includeOptics=true to also read field of view, roll, clipping, target Z offset, depth-of-field values, DoF Type and Bokeh controls. Patch supported fields using the current archive SHA-256. depthOfFieldType accepts native values 0 or 1. Save separately for exact saved-revision history.",
    inputSchema: documentMapCameraSchema,
  }, async (a) => result(await live.document.mapCamera(a)));
  server.registerTool(
    "live.placement.create_group",
    {
      description:
        "Place up to eight Doodads or Units directly in the current open map in one call, using exact palette display types and half-unit coordinates. Selects the layer and refreshes scene/palette guards for every object. Units require owner. Stops at the first ambiguous palette, failure, partial or unknown result and never replays placement. Earlier objects remain in the open document; no save, map copy or reopen. Uses the original editor controls and existing placement limits; visual appearance and pathing are not verified.",
      inputSchema: placementGroupSchema,
    },
    async (a) => result(await createPlacementGroup(live.placement, a)),
  );
  server.registerTool(
    "live.placement.job_start",
    {
      description:
        "Start one process-local background series of up to 50 direct native palette placements in the open map. Returns jobId immediately; poll job_status. Stops on first failure or uncertain outcome and never retries or reopens. saveOnComplete=true invokes native Save in the same file once, only after all placements succeed and the user requested saving; includes their other unsaved changes. Cancellation and MCP shutdown stop at the next object boundary. Other live edits are blocked during this job. Existing 8192-object scene and 64-per-type bounds still apply.",
      inputSchema: placementJobStartSchema,
    },
    async (a) => result(live.placementJobs.start(a)),
  );
  server.registerTool(
    "live.placement.job_status",
    {
      description:
        "Poll a process-local live placement job. Running, applied, stopped and cancelled are distinct; earlier completed objects remain in the open map. The job ID is invalid after MCP restart. Save separately after the job has stopped and the user requested it.",
      inputSchema: z.object({ jobId: z.string().uuid() }).strict(),
      annotations: { readOnlyHint: true },
    },
    async (a) => result(live.placementJobs.status(a.jobId)),
  );
  server.registerTool(
    "live.placement.job_cancel",
    {
      description:
        "Request cancellation at the next object boundary; the current submitted placement is allowed to finish and is never replayed. A native Save already submitted cannot be cancelled. Poll job_status until terminal. Does not undo earlier objects.",
      inputSchema: z.object({ jobId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.placementJobs.cancel(a.jobId)),
  );
  server.registerTool(
    "live.data.list",
    {
      description:
        "Discover map-local Data records by dataspace without knowing an object ID. English x64 Editor 98745. Reads the current committed XML including unsaved edits. May select the original map source and XML view. Optional text matches ID, XML type or parent. Use fingerprint as expectedFingerprint on a grouped edit. Continue with nextOffset as offset and catalogRevision as expectedRevision. Manual uncommitted input is protected.",
      inputSchema: dataListSchema,
    },
    async (a) => result(await live.data.list(a)),
  );
  server.registerTool(
    "live.data.read",
    {
      description:
        "Snapshot one map-local XML dataspace in the current document. Accepts its Terrain or Data window. Use unit for an existing local Unit, or domain and object for an existing local catalog anchor. To read a record found in another dataspace, pass dataspace from live.data.list with the record domain and object. This works before Save. Optional fields returns exact XML for up to 12 declared field paths in that record, including pending typed edits. A null XML value means the field is absent from the local declaration. Use indexed or [#ordinal] selectors for arrays. See live.capabilities for Data domains. Unit supports English x64 Editor 5.0.17.98310 and 5.0.17.98745. Other domains use 5.0.17.98745.",
      inputSchema: dataReadSchema,
    },
    async (a) => result(await live.data.read(a)),
  );
  server.registerTool(
    "live.data.author",
    {
      description:
        "Reuse existing compact MCP Data recipes against a live.data.read snapshot. All data commands target its current XML dataspace; omit file=. Stages a validated catalog in an internal component workspace; no map archive copy. apply=false previews, apply=true commits once through original Commit XML Changes and verifies full native XML. When a typed link needs native lookup, a clean buffer and the same exact domain, ID and source are required before commit. On 98745, verifyModel=true checks each changed identity and adds a confirmed catalog file to the same MCP Undo and Redo history as author_group. Snapshots read by dataspace enable this check by default. Other component changes, anchor removal, stale buffers and cross-document writes refuse. No native Save. Native XML verification alone does not prove animation/model playback.",
      inputSchema: dataAuthorSchema,
    },
    async (a) => result(await live.data.author(a)),
  );
  server.registerTool("live.data.author_group", {
    description: "Prepare or apply one group across distinct native XML dataspaces in the same open map. Use a local anchor plus a Data script or add-only Catalog XML. For a record returned by live.data.list, its domain/object identify the record and dataspace selects its XML file. Edits naming the same dataspace run in request order and commit that file once. Set expectedFingerprint per edit from the list, read or group preview to reject intervening changes. To create first entries, use catalog=true with add-only XML and omit object. See live.capabilities for firstEntryCatalogs. Supply unitAbility to attach an Ability created in the group. Supply createUnit with the same Unit ID, name and race to include native Unit creation in the group. One MCP Undo or Redo covers the entire group. Use group recovery after an uncertain commit. Save separately.",
    inputSchema: dataGroupSchema,
  }, async (a) => result(await live.data.authorGroup(a)));
  server.registerTool("live.data.group_recover", {
    description: "Recover an interrupted Live Data group in the exact original Data window. Supply its groupId and choose restore=before or after. Reads every current XML dataspace before submitting only the verified changes still needed. Unrecognized or pending manual XML refuses.",
    inputSchema: dataGroupRecoverSchema,
  }, async (a) => result(await live.data.groupRecover(a)));
  server.registerTool("live.data.shortcuts", {
    description: "Start, inspect, or stop Ctrl+Z and Ctrl+Y routing for verified MCP Data group history in this exact open Data window on 98745. Start requires an available MCP history step. Text fields, pending manual XML and other windows retain their original shortcuts. The binding requires this MCP connection and stops on a stale or uncertain history step. Save separately.",
    inputSchema: dataShortcutsSchema,
  }, async (a) => result(await live.dataShortcuts.configure(a)));
  server.registerTool(
    "live.data.release",
    {
      description:
        "Release an unused live Data snapshot without changing the open map; retained preparation artifacts remain available.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.data.release(a.snapshotId)),
  );
  server.registerTool(
    "live.placement.prepare",
    {
      description:
        "Select the original Terrain Doodads (default), Units or qualified 98745 Points layer in the exact current document before placement inspection. Changes only the active UI layer. Existing user dialogs are preserved.",
      inputSchema: placementPrepareSchema,
    },
    async (a) => result(await live.placement.prepare(a)),
  );
  server.registerTool(
    "live.placement.inspect",
    {
      description:
        "Inspect the active original Terrain layer and issue a 90-second snapshot with row keys. Use exact type or name to filter large scenes. Page the matches with offset and limit while expectedSceneHash pins the full scene. details=true reads native properties for up to 32 selected rows. Keys belong to the snapshot and expire after scene edits.",
      inputSchema: placementInspectSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.placement.inspect(a)),
  );
  server.registerTool(
    "live.placement.inspect_object",
    {
      description:
        "Read the native properties of one Doodad or Unit selected by objectKey from a fresh live.placement.inspect snapshot. Guards the full current scene before and after opening the original properties dialog; changes selection only. Returns coordinates, name and Unit owner. Does not consume the snapshot, mutate, save or reopen the map.",
      inputSchema: placementDeleteSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.placement.inspectObject(a)),
  );
  server.registerTool(
    "live.placement.delete",
    {
      description:
        "Delete exactly one current Doodad/Unit from a fresh scene snapshot through original Clear. This direct path does not inspect or guard GUI, Galaxy, Custom Script or other references, including unsaved triggers; list-view object keys are not persistent component IDs. At most 32 listed objects: visible native property fingerprints of every remaining instance must match despite row reindexing. Native selection, scene, archive and process guards apply. Unknown deletions consume the snapshot and never replay. No copy/reopen/save; confirmation dialogs stay untouched. Whole-document native Save can serialize other loaded object fields and needs separate comparison.",
      inputSchema: placementDeleteSchema,
    },
    async (a) => result(await live.placement.delete(a)),
  );
  server.registerTool(
    "live.placement.duplicate",
    {
      description:
        "On Editor 98310, duplicate one Doodad or Unit from a fresh live.placement.inspect snapshot using the original clipboard, then set exact half-unit x/y and optional name. Native instance/count/coordinate readback is required. Save separately. Unknown or partial creation never replays.",
      inputSchema: placementWriteSchema,
    },
    async (a) => result(await live.placement.duplicate(a)),
  );
  server.registerTool(
    "live.placement.move",
    {
      description:
        "Move one existing Doodad, Unit or named Normal Point in the current open Terrain document using a fresh live.placement.inspect snapshot and instance key. A Point keeps its name; Doodads and Units accept an optional new name. Exact native half-unit coordinate readback. No archive write/reopen/copy. Manual dialog edits are preserved; unknown commits never replay.",
      inputSchema: placementWriteSchema,
    },
    async (a) => result(await live.placement.move(a)),
  );
  const historyMode = { mode: z.enum(["native", "data_group"]).optional() };
  const historyAction = z.union([
    documentHistoryActionSchema.extend(historyMode), refreshHistoryActionSchema,
  ]);
  const stepHistory = async (direction: "undo" | "redo", a: z.infer<typeof historyAction>) => {
    if ("revisionId" in a) return live.refresh.stepHistory(direction, a);
    const { mode, ...target } = a;
    if (mode === "native") return live.document.stepHistory(direction, target);
    const group = await live.data.groupStep(direction, target);
    if (!group && mode === "data_group") throw Error("LIVE_DATA_GROUP_HISTORY_UNAVAILABLE");
    return group ?? await live.document.stepHistory(direction, target);
  };
  server.registerTool(
    "live.history",
    {
      description: "Inspect Undo and Redo for the current document on Editor 5.0.17.98745. The default prefers MCP Data groups when available. Use mode=data_group for MCP Data history only or mode=native for the original Edit menu. Pass the fresh historyId and mode to live.undo or live.redo.",
      inputSchema: documentTargetSchema.extend(historyMode),
      annotations: { readOnlyHint: true },
    },
    async ({ mode, ...target }) => {
      if (mode === "native") return result(await live.document.history(target));
      const group = await live.data.groupHistory(target);
      if (!group && mode === "data_group") throw Error("LIVE_DATA_GROUP_HISTORY_UNAVAILABLE");
      return result(group ?? await live.document.history(target));
    },
  );
  server.registerTool(
    "live.refresh.history",
    {
      description: "Inspect a confirmed same-file revisionId, or omit it to discover every retained revision matching the current saved archive. Reports which exact revisions can be undone or redone on the clean open map. Read-only.",
      inputSchema: refreshHistoryTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.refresh.history(a)),
  );
  server.registerTool(
    "live.undo",
    {
      description: "Undo one change with a fresh historyId from live.history. Pass mode=data_group for MCP Data history or mode=native for the original Edit menu. The native stack can include the user's own edits. For a confirmed same-file publication, supply mode=same_file_refresh and its revisionId to restore the earlier archive and reopen its path in the same Editor.",
      inputSchema: historyAction,
    },
    async (a) => result(await stepHistory("undo", a)),
  );
  server.registerTool(
    "live.redo",
    {
      description: "Redo one change with a fresh historyId from live.history. Pass mode=data_group for MCP Data history or mode=native for the original Edit menu. Save stays separate. For a confirmed same-file publication, supply mode=same_file_refresh and its revisionId to restore the published archive and reopen its path in the same Editor.",
      inputSchema: historyAction,
    },
    async (a) => result(await stepHistory("redo", a)),
  );
  server.registerTool(
    "live.document.status",
    {
      description:
        "Read the selected current Terrain document identity, dirty/dialog flags, stateComplete and saved archive SHA-256. No map copy, save, DLL load or checkpoint import. Use the returned hash for live.document.save.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.status(a)),
  );
  server.registerTool(
    "live.settings.options",
    {
      description: "Read or apply the original Game Options in the current 98745 map's Map Properties dialog. Omit patch to inspect. Apply a supported boolean patch with the current archive SHA-256 and a clean map. The original options model supplies the readback. Save by separate request.",
      inputSchema: documentMapOptionsSchema,
    },
    async (a) => result(await live.document.mapOptions(a)),
  );
  server.registerTool(
    "live.settings.player",
    {
      description: "Read a slot and its native choices in the original 98745 Player Properties. Patch control (User or Computer), color, race or startLocation for slots 1 through 14 with the current archive SHA-256 and a clean map. Use the exact labels returned in choices. Verifies the complete player table before committing. Save separately.",
      inputSchema: documentMapPlayerSchema,
    },
    async (a) => result(await live.document.mapPlayer(a)),
  );
  server.registerTool(
    "live.settings.variants",
    {
      description: "Read original Game Variants from the current 98745 map. Omit patch to inspect. With patch.addCustom=true, add the first stock Other - Custom variant with the original defaults when the map has no custom variants and uses the Other genre with default variants disabled. Use the clean current archive SHA-256 and Save separately.",
      inputSchema: documentMapVariantsSchema,
    },
    async (a) => result(await live.document.mapVariants(a)),
  );
  server.registerTool(
    "live.lighting.presets",
    {
      description: "List map-local presets and their available times from the original 98745 Lighting tool. Page with nextOffset and use the exact returned ID and time in live.lighting.ambient.",
      inputSchema: documentLightingPresetsSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.lightingPresets(a)),
  );
  server.registerTool(
    "live.lighting.ambient",
    {
      description: "Read or update one existing map-local Lighting preset and time of day through the original 98745 Lighting tool. Select the current Terrain frame and exact preset ID. Patch rgb uses original 0–255 channels. Use includeMultipliers to read specularMultiplier and emissiveMultiplier, or include them in the patch at 0.01 increments from 0 to 32. Apply with the current archive SHA-256 and a clean map. Save separately.",
      inputSchema: documentLightingAmbientSchema,
    },
    async (a) => result(await live.document.lightingAmbient(a)),
  );
  server.registerTool(
    "live.document.save",
    {
      description:
        "Save the selected open map through native File > Save. Requires the current SHA-256 from live.document.status and includes all pending edits. A verified changed archive returns a durable revisionId usable with live.refresh.history and live.undo/live.redo in same_file_refresh mode. The save keeps the same working map open. For new native trigger libraries, triggerArtifacts reports whether the saved Galaxy initializer and enUS library name are present.",
      inputSchema: documentSaveSchema,
    },
    async (a) => result(await live.document.save(a)),
  );
  server.registerTool(
    "live.document.history_pending",
    {
      description: "Find interrupted native Save revisions for this current map and Editor process after reconnecting without a Save reply. Reports the current archive hash and pending IDs. Read-only.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.historyPending(a)),
  );
  server.registerTool(
    "live.document.history_recover",
    {
      description: "Confirm the retained revision for an interrupted native Save. Supply its pendingRevisionId as revisionId and the inspected SHA-256 of the current clean archive. The operation reads the original process, frame and saved archive to recover the undo/redo revision.",
      inputSchema: documentSaveRecoverySchema,
    },
    async (a) => result(await live.document.recoverHistory(a)),
  );
  server.registerTool(
    "live.capabilities",
    {
      description:
        "Read-only API/version and application-route discovery; no save or live.connect required. Direct providers edit current placement/Data/UI/GUI/Text/import content within their declared bounds. Accepted same_file_refresh reuses existing component generators, then reloads the same file in the same Editor; requires clean buffers and resets Undo. No checkpoint substitution. Native, rendered and gameplay proof remain separate.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    async () => result(capabilities()),
  );
  server.registerTool(
    "live.windows",
    {
      description:
        "Read-only connectivity/window inspection, including unsaved documents; no save or live.connect required. Lists existing Editor window/process identities, titles and file-drop availability. For live.memory edits select the matching Data window, even if the panel belongs to Terrain. Does not start or inject Editor.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    async () => result(await live.windows()),
  );
}
