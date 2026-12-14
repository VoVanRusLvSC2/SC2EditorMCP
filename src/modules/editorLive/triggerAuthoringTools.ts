// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import { triggerPatchRecoverSchema } from "./triggerPatch.js";
import { triggerGatherWorkersSchema, triggerPatchRequestSchema } from "./triggerPatchPlan.js";
import { triggerPatchHistorySchema } from "./triggerPatchHistory.js";
import {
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
  triggerCreateSchema,
  triggerRenameSchema,
  triggerAppendActionSchema,
  triggerAppendEventSchema,
  triggerAppendConditionSchema,
  triggerPickerSchema,
} from "./triggers.js";
import { appendNumericTrigger, triggerNumericAppendSchema } from "./triggerNumericAppend.js";
import { createPeriodicIncome, triggerIncomeSchema } from "./triggerIncome.js";
import { triggerCatalogSchema } from "./triggers.js";
import { configureTrigger, triggerConfigureSchema } from "./triggerConfigure.js";
import {
  appendConfiguredTrigger,
  triggerAppendConfiguredSchema,
} from "./triggerAppendConfigured.js";
import { result } from "./toolResult.js";
export function registerTriggerAuthoringTools(server: McpServer, live: EditorLiveWorkspace) {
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
    async (a) =>
      result(
        await (a.groupHistory ? live.triggerPatches.createWithHistory(a) : live.triggers.create(a)),
      ),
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
      description:
        "Append Liberty's Order Workers to Gather Nearby Resources to an existing GUI trigger in the open map. Defaults to player 1 and the entire map. Set regionName or groupPath to target a region or action branch. Set ifMissing=true to reuse a matching enabled order in this branch and preserve grouped history. Disabled or ambiguous matches require inspection. Groups unsaved edits by default. Patch scripts support the append form.",
      inputSchema: triggerGatherWorkersSchema,
    },
    async (a) => result(await live.triggerPatches.gatherWorkers(a)),
  );
  server.registerTool(
    "live.trigger.startup_inspect",
    {
      description:
        "Inspect GUI Map Initialization references and direct Run Trigger calls in the open English Trigger Editor. Set includeNested=true for calls inside If/Then/Else action branches, their groupPath and item index, enclosing conditions and enabled flags. Includes disabled or unresolved references. Page with nextOffset. Uses native View Usage, which can release grouped shortcuts.",
      inputSchema: triggerStartupInspectSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.startupInspect(a)),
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
      description:
        "Remove one declaration in the original open Trigger Editor. Supply its exact path and fresh expectedTreeHash. The original View Usage list must be empty with State All. Returns in_use when the Editor reports callers. Supports leaves in the document tree. Reports needs_validation after removal so generated and script references can be reviewed. Save is separate.",
      inputSchema: triggerDeclarationDeleteSchema,
    },
    async (a) => result(await live.triggers.declarationDelete(a)),
  );
  server.registerTool(
    "live.trigger.hint",
    {
      description:
        "Read the Hint Text of a definition at an exact path in the current Trigger Editor. Return the native text and hintFingerprint for a guarded edit.",
      inputSchema: triggerHintSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.hint(a)),
  );
  server.registerTool(
    "live.trigger.hint_set",
    {
      description:
        "Replace the definition's current Hint Text in the open Trigger Editor. Pass expectedHintHash from live.trigger.hint and one line of text, up to 499 UTF-16 code units. An empty string clears the hint. Verifies the original control and trigger tree. Save is separate. Use hint_set inside live.trigger.patch for grouped keyboard history.",
      inputSchema: triggerHintSetSchema,
    },
    async (a) => result(await live.triggers.hintSet(a)),
  );
  server.registerTool(
    "live.trigger.grammar",
    {
      description:
        "Read the definition's original Grammar Text source, rendered tree label and Use Default Grammar Text setting. Returns grammarFingerprint for a guarded edit.",
      inputSchema: triggerGrammarSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.grammar(a)),
  );
  server.registerTool(
    "live.trigger.grammar_set",
    {
      description:
        "Change Grammar Text in the originally open Trigger Editor. Provide expectedGrammarHash from live.trigger.grammar. Set useDefault=true for the original generated grammar, or useDefault=false and supply one line of source text with every original ~parameter~ placeholder. Checks the original pane and leaves Save separate. Use grammar_set inside live.trigger.patch for grouped keyboard history.",
      inputSchema: triggerGrammarSetSchema,
    },
    async (a) => result(await live.triggers.grammarSet(a)),
  );
  server.registerTool(
    "live.trigger.custom_script",
    {
      description:
        "Read the Galaxy source and Custom Script setting of one definition in the open Trigger Editor. Returns the guarded scriptFingerprint and reports a pending native text buffer.",
      inputSchema: triggerCustomScriptSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.customScript(a)),
  );
  server.registerTool(
    "live.trigger.custom_script_set",
    {
      description:
        "Update the original definition's Galaxy code, Custom Script flag or both in the current Trigger Editor. Provide expectedScriptHash from live.trigger.custom_script. The enabled flag chooses the custom implementation in place of its GUI actions. Returns needs_validation for native compilation. Use custom_script_set inside live.trigger.patch for grouped keyboard history. A grouped code edit starts with the custom implementation active. Save is separate.",
      inputSchema: triggerCustomScriptSetSchema,
    },
    async (a) => result(await live.triggers.customScriptSet(a)),
  );
  registerTriggerAppendAndPatch(server,live);
}

function registerTriggerAppendAndPatch(server: McpServer, live: EditorLiveWorkspace) {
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
    async ({ startupTriggers, script, ...target }) =>
      result(
        startupTriggers
          ? await live.triggerPatches.startup({ ...target, startupTriggers })
          : await live.triggerPatches.start({ ...target, script: script! }),
      ),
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
}
