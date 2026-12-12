// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import {
  triggerMemberCreateSchema,
  triggerMemberDeleteSchema,
  triggerMemberListSchema,
  triggerMemberVerifySchema,
} from "./triggerMembers.js";
import {
  triggerDeclarationSchema,
  triggerDeclarationSetSchema,
  triggerNewDeclarationSchema,
  triggerDeclarationRenameSchema,
} from "./triggerDeclaration.js";
import {
  triggerStateSchema,
  triggerStateSetSchema,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerGraphEditSchema,
  triggerMoveSchema,
  triggerMoveRecoverySchema,
} from "./triggers.js";
import { result } from "./toolResult.js";
export function registerTriggerBindingsTools(server: McpServer, live: EditorLiveWorkspace) {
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
      description:
        "Read the original Enabled and Initially On menu states of one trigger in the current open document. Returns both flags, command availability, and a fresh state fingerprint for a guarded edit.",
      inputSchema: triggerStateSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.triggerState(a)),
  );
  server.registerTool(
    "live.trigger.state_set",
    {
      description:
        "Change one trigger's Enabled or Initially On flag through the original Trigger Editor menu. Pass expectedStateHash from live.trigger.state. Checks the other flag and watched trigger structure. Changes retain needs_validation for dependent references and original compilation. No automatic Save.",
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
      description:
        "Read the current GUI member names and detailFingerprint. Select kind=local, parameter, preset_value or record_field and the exact owning declaration path.",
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
      description:
        "Remove a local, parameter, preset value or record field by exact owner path, kind and name. Pass fresh expectedTreeHash and expectedDetailHash. Uses the original Clear command after verifying an empty native View Usage list with State All. Returns in_use for a reported use. A verified removal needs validation for generated or script references before Save.",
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
}
