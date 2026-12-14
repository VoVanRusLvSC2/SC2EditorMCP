// Validate and expand patch commands before editing. Internal aliases refer to the exact
// inserted row even when other actions have the same caption.

import { triggerChildPath, type RowFlagScope } from "./triggerPaths.js";
import * as z from "zod/v4";
import { compileAuthorScript } from "../../app/authoringScript.js";
import {
  triggerTargetSchema,
  triggerBindSchema,
  triggerSetIntegerSchema,
  triggerSetRealSchema,
  triggerSetUnitSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
  triggerSetWaitSchema,
  triggerSetPeriodicSchema,
  triggerAppendActionSchema,
  triggerAppendEventSchema,
  triggerAppendConditionSchema,
  triggerGraphEditSchema,
  triggerMoveSchema,
  triggerHintSetSchema,
  triggerLocalizedTextSetSchema,
  triggerGrammarSetSchema,
  triggerDeclarationDeleteSchema,
  triggerCustomScriptSetSchema,
  triggerStateSetSchema,
} from "./triggerContracts.js";
import {
  triggerDeclarationSetSchema,
  triggerDeclarationRenameSchema,
  triggerNewDeclarationSchema,
  newDeclarationPath,
} from "./triggerDeclaration.js";
import { triggerMemberCreateSchema, triggerMemberDeleteSchema } from "./triggerMembers.js";

export const patchId = z.string().uuid();
export const triggerPatchSchema = triggerTargetSchema
  .extend({
    path: z.string().min(1).max(1024),
    script: z.string().min(1).max(16384),
    saveOnComplete: z.boolean().default(false),
    groupHistory: z.boolean().default(false),
  })
  .strict();
export const triggerStartupSchema = triggerPatchSchema.omit({ script: true }).extend({
  startupTriggers: z.array(triggerPatchSchema.shape.path).min(1).max(15),
  activateStartupTriggers: z.boolean().optional(),
});
const gatherWorkerFields = {
  player: z.number().int().min(1).max(15).default(1),
  regionName: triggerSetRegionSchema.shape.regionName.optional(),
  groupPath: triggerChildPath.optional(),
};
export const triggerGatherWorkersSchema = triggerPatchSchema.omit({ script: true }).extend({
  ...gatherWorkerFields, groupHistory: z.boolean().optional(), ifMissing: z.boolean().default(false),
});
const gatherWorkersStep = z.object({
  ...gatherWorkerFields, path: triggerPatchSchema.shape.path.optional(), as: z.string().regex(/^[A-Za-z_]\w{0,47}$/).optional(),
}).strict();
export const triggerPatchRequestSchema = triggerPatchSchema.partial({ script: true }).extend({
  groupHistory: z.boolean().optional(),
  startupTriggers: triggerStartupSchema.shape.startupTriggers.optional(),
  activateStartupTriggers: triggerStartupSchema.shape.activateStartupTriggers,
}).refine(value => (value.script !== undefined) !== (value.startupTriggers !== undefined),
  "Supply either script or startupTriggers.").refine(value => value.activateStartupTriggers === undefined || value.startupTriggers !== undefined,
  "activateStartupTriggers requires startupTriggers.");
export const triggerPatchRecoverSchema = triggerTargetSchema
  .extend({
    patchId,
    action: z.enum(["inspect", "continue", "release"]).default("inspect"),
  })
  .strict();

export type Args = Record<string, unknown>;
type Method =
  | "bind"
  | "setInteger"
  | "setReal"
  | "setUnit"
  | "setPlacedUnit"
  | "setPoint"
  | "setRegion"
  | "setTrigger"
  | "setCamera"
  | "setGameLink"
  | "setWait"
  | "setPeriodic"
  | "appendAction"
  | "appendEvent"
  | "appendCondition"
  | "editGraph"
  | "move"
  | "declarationSet"
  | "declarationRename"
  | "declarationDelete"
  | "newDeclaration"
  | "memberCreate"
  | "memberDelete"
  | "hintSet"
  | "localizedTriggerTextSet"
  | "grammarSet"
  | "triggerStateSet"
  | "customScriptSet";
interface Command {
  schema: z.ZodType;
  method: Method;
  detail?: boolean;
  parameter?: boolean;
  declaration?: boolean;
  hint?: boolean;
  grammar?: boolean;
  sourceCode?: boolean;
  triggerState?: boolean;
  tree?: boolean;
  append?: string;
  owner?: boolean;
}
export const commands: Record<string, Command> = {
  bind: { schema: triggerBindSchema, method: "bind", detail: true, parameter: true, owner: true },
  set_integer: {
    schema: triggerSetIntegerSchema,
    method: "setInteger",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_real: {
    schema: triggerSetRealSchema,
    method: "setReal",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_unit: {
    schema: triggerSetUnitSchema,
    method: "setUnit",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_placed_unit: {
    schema: triggerSetPlacedUnitSchema,
    method: "setPlacedUnit",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_point: {
    schema: triggerSetPointSchema,
    method: "setPoint",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_region: {
    schema: triggerSetRegionSchema,
    method: "setRegion",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_trigger: {
    schema: triggerSetTriggerSchema,
    method: "setTrigger",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_camera: {
    schema: triggerSetCameraSchema,
    method: "setCamera",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_game_link: {
    schema: triggerSetGameLinkSchema,
    method: "setGameLink",
    detail: true,
    parameter: true,
    owner: true,
  },
  set_wait: { schema: triggerSetWaitSchema, method: "setWait", detail: true, owner: true },
  set_periodic: {
    schema: triggerSetPeriodicSchema,
    method: "setPeriodic",
    detail: true,
    owner: true,
  },
  append_action: {
    schema: triggerAppendActionSchema,
    method: "appendAction",
    detail: true,
    append: "actions",
    owner: true,
  },
  append_event: {
    schema: triggerAppendEventSchema,
    method: "appendEvent",
    append: "events",
    owner: true,
  },
  append_condition: {
    schema: triggerAppendConditionSchema,
    method: "appendCondition",
    detail: true,
    append: "conditions",
    owner: true,
  },
  hint_set: { schema: triggerHintSetSchema, method: "hintSet", hint: true, owner: true },
  localized_text_set: { schema: triggerLocalizedTextSetSchema, method: "localizedTriggerTextSet", owner: true },
  grammar_set: { schema: triggerGrammarSetSchema, method: "grammarSet", grammar: true, owner: true },
  custom_script_set: { schema: triggerCustomScriptSetSchema, method: "customScriptSet", sourceCode: true, owner: true },
  state_set: { schema: triggerStateSetSchema, method: "triggerStateSet", triggerState: true, owner: true },
  edit: { schema: triggerGraphEditSchema, method: "editGraph", detail: true, owner: true },
  move: { schema: triggerMoveSchema, method: "move", detail: true, owner: true },
  declaration_set: {
    schema: triggerDeclarationSetSchema,
    method: "declarationSet",
    declaration: true,
  },
  declaration_rename: {
    schema: triggerDeclarationRenameSchema,
    method: "declarationRename",
    declaration: true,
  },
  declaration_delete: { schema: triggerDeclarationDeleteSchema, method: "declarationDelete", tree: true },
  new_declaration: { schema: triggerNewDeclarationSchema, method: "newDeclaration", tree: true },
  member_create: {
    schema: triggerMemberCreateSchema,
    method: "memberCreate",
    detail: true,
    owner: true,
  },
  member_delete: {
    schema: triggerMemberDeleteSchema,
    method: "memberDelete",
    detail: true,
    tree: true,
    owner: true,
  },
};
export const stepSchema = z.object({
  command: z.enum(Object.keys(commands) as [string, ...string[]]),
  args: z.record(z.string(), z.unknown()),
  alias: z.string().optional(),
  indexRef: z
    .object({ field: z.enum(["itemIndex", "actionIndex", "eventIndex"]), name: z.string() })
    .optional(),
});
export type Step = z.infer<typeof stepSchema>;
export const section = (s: Step): string =>
  (s.args.section ??
    commands[s.command].append ??
    (s.command === "set_periodic" ? "events" : "actions")) as string;
export const isTriggerDurationSet = (command: string) =>
  command === "set_wait" || command === "set_periodic";
export const isTriggerDurationAppend = (step: Step) =>
  (step.command === "append_action" && step.args.action === "wait") ||
  (step.command === "append_event" && step.args.event === "periodic");
export function editedRowStatePaths(steps: Step[]): RowFlagScope[] {
  const owners = new Map<string, RowFlagScope>();
  for (const { command, args } of steps) {
    if (command !== "edit" || (args.operation !== "enable" && args.operation !== "disable")) continue;
    const path = String(args.path);
    if (Array.isArray(args.groupPath) && args.groupPath.length) owners.set(path, { path, nested: true });
    else if (!owners.has(path)) owners.set(path, path);
  }
  return [...owners.values()];
}
export const isTriggerPatchNoOp = (status: string) =>
  status === "unchanged" || status === "already_current" || status === "already_applied";
export function isGroupedDeclarationEdit(step: Step) {
  if (step.command !== "declaration_set") return false;
  const { view, field } = step.args;
  return ((view === "variable" || view === "local" || view === "record_field") &&
      ["initial", "type", "array", "dimensions", "size"].includes(String(field))) ||
    (view === "variable" && (field === "constant" || field === "subtype")) ||
    (view === "preset_value" && (field === "default_enabled" || field === "script_value")) ||
    (view === "preset_type" && (field === "type" || field === "base_type")) ||
    (view === "parameter" && ["type", "subtype", "initial", "option", "default_enabled"].includes(String(field))) ||
    (view === "return_type" && field === "type");
}
export function supportsTriggerGroupHistory(step: Step) {
  return step.command === "append_condition" ||
    step.command === "edit" || step.command === "move" ||
    isTriggerDurationSet(step.command) || step.command === "set_integer" || step.command === "set_real" ||
    step.command === "set_unit" || step.command === "set_placed_unit" ||
    step.command === "set_point" || step.command === "set_region" ||
    step.command === "set_trigger" || step.command === "set_camera" || step.command === "set_game_link" ||
    step.command === "append_event" || step.command === "append_action" ||
    step.command === "new_declaration" ||
    step.command === "member_create" || step.command === "member_delete" ||
    isGroupedDeclarationEdit(step) ||
    step.command === "declaration_rename" || step.command === "declaration_delete" ||
    step.command === "hint_set" || step.command === "localized_text_set" || step.command === "grammar_set" || step.command === "custom_script_set" ||
    step.command === "state_set" ||
    (step.command === "bind" && (step.args.type === undefined ||
      (step.args.type === "Boolean" && step.args.source === "function" && step.args.allowTypeReset === true)));
}
const owner = (s: Step) =>
  commands[s.command].owner || ["local", "parameter", "return_type", "preset_type", "preset_value", "record_field"].includes(String(s.args.view));

/** The existing compact lexer supplies quoting/scalars; every native schema is checked before mutation. */
export function compileTriggerPatch(input: z.input<typeof triggerPatchSchema>): {
  steps: Step[];
  paths: string[];
  future: string[];
  requiredRegions?: string[];
} {
  const a = triggerPatchSchema.parse(input);
  const source = a.script
    .split(/\r?\n/)
    .map((line) => {
      const raw = line.trim();
      return !raw || raw.startsWith("#")
        ? raw
        : raw.startsWith("live ") || raw.startsWith("live.")
          ? raw
          : "live trigger." + raw;
    })
    .join("\n");
  const parsed = source
      .split("\n")
      .filter((line) => line.trim() && !line.trim().startsWith("#"))
      .flatMap((line) => compileAuthorScript(line, "stage"));
  return compilePatchCommands(a, parsed);
}

export function compilePatchCommands(a: Omit<z.output<typeof triggerPatchSchema>, "script">,
  parsed: { tool: string; args: Args }[]) {
  const labels = new Set<string>(), steps: Step[] = [],
    paths = new Set<string>(),
    future = new Set<string>();
  if (!parsed.length || parsed.length > 64) throw Error("LIVE_TRIGGER_PATCH_STEP_BOUND");
  const expanded: typeof parsed = [], requiredRegions = new Set<string>();
  const reserved = new Set(parsed.flatMap(({ args }) =>
    [args.as, ...[args.itemIndex, args.actionIndex, args.eventIndex]
      .filter((value): value is string => typeof value === "string" && value.startsWith("@"))
      .map(value => value.slice(1))]));
  let serial = 0;
  for (const line of parsed) {
    if (line.tool !== "live.trigger.gather_workers") { expanded.push(line); continue; }
    const { path, groupPath, as, player, regionName } = gatherWorkersStep.parse(line.args);
    const location = { ...(path && { path }), ...(groupPath && { groupPath }) };
    let alias = as;
    if (!alias && (player !== 1 || regionName)) {
      do { alias = "_workerOrder" + (++serial); } while (reserved.has(alias));
    }
    expanded.push({ tool: "live.trigger.append_action", args: {
      ...location, ...(alias && { as: alias }), action: "gather_workers",
    } });
    if (!alias) continue;
    const binding = { ...location, itemIndex: "@" + alias };
    if (regionName) {
      requiredRegions.add(regionName);
      expanded.push({ tool: "live.trigger.set_region", args: { ...binding, parameterIndex: 1, regionName } });
    }
    if (player !== 1)
      expanded.push({ tool: "live.trigger.set_integer", args: { ...binding, parameterIndex: 2, value: player } });
  }
  if (expanded.length > 64) throw Error("LIVE_TRIGGER_PATCH_STEP_BOUND");
  for (const line of expanded) {
    const command = line.tool.replace(/^live\.trigger\./, ""),
      spec = commands[command];
    if (!line.tool.startsWith("live.trigger.") || !spec)
      throw Error("LIVE_TRIGGER_PATCH_COMMAND_NOT_SUPPORTED: " + line.tool);
    const args = { ...line.args },
      step: Step = { command, args };
    for (const key of Object.keys(args))
      if (["archive", "windowId", "pendingId"].includes(key) || key.startsWith("expected"))
        throw Error("LIVE_TRIGGER_PATCH_OWNS_TARGET_AND_GUARDS");
    if (args.as !== undefined) {
      if (
        typeof args.as !== "string" ||
        !/^[A-Za-z_]\w{0,47}$/.test(args.as) ||
        labels.has(args.as) ||
        !spec.append
      )
        throw Error("LIVE_TRIGGER_PATCH_ALIAS_INVALID");
      step.alias = args.as;
      delete args.as;
    }
    for (const field of ["itemIndex", "actionIndex", "eventIndex"] as const) {
      const value = args[field];
      if (typeof value === "string" && (value === "last" || value.startsWith("@"))) {
        const name = value === "last" ? value : value.slice(1);
        if (step.indexRef || (name !== "last" && !labels.has(name)))
          throw Error("LIVE_TRIGGER_PATCH_INDEX_REFERENCE_INVALID");
        step.indexRef = { field, name };
        args[field] = 1;
      }
    }
    args.path ??= a.path;
    if (spec.parameter || command === "edit" || command === "move") args.section ??= "actions";
    if (spec.sourceCode && args.codeLines !== undefined) {
      if (args.code !== undefined) throw Error("LIVE_TRIGGER_PATCH_SCRIPT_CODE_DUPLICATE");
      args.code = z.array(z.string()).max(8192).parse(args.codeLines).join("\n");
      delete args.codeLines;
    }
    const placeholder = {
      ...args,
      archive: a.archive,
      windowId: a.windowId,
      ...(spec.detail ? { expectedDetailHash: "1" } : {}),
      ...(spec.parameter ? { expectedParameterHash: "1" } : {}),
      ...(spec.declaration ? { expectedDeclarationHash: "1" } : {}),
      ...(spec.tree ? { expectedTreeHash: "1" } : {}),
      ...(spec.hint ? { expectedHintHash: "1" } : {}),
      ...(command === "localized_text_set" ? { expectedLocalizedTextHash: "1" } : {}),
      ...(spec.grammar ? { expectedGrammarHash: "1" } : {}),
      ...(spec.sourceCode ? { expectedScriptHash: "1:1" } : {}),
      ...(spec.triggerState ? { expectedStateHash: "1" } : {}),
    };
    const normalized = spec.schema.parse(placeholder) as Args;
    for (const key of Object.keys(args)) delete args[key];
    for (const [key, value] of Object.entries(normalized))
      if (!["archive", "windowId"].includes(key) && !key.startsWith("expected")) args[key] = value;
    if (step.alias) labels.add(step.alias);
    if (owner(step)) paths.add(String(args.path));
    if (
      command === "new_declaration" &&
      ["trigger", "function", "action_definition", "condition_definition", "event_definition", "preset_type", "record"].includes(String(args.kind))
    )
      future.add(newDeclarationPath(String(args.path), String(args.name)));
    if (command === "declaration_rename" && (args.view === "return_type" || args.view === "preset_type")) {
      const renamed = String(args.path).split("/").slice(0, -1).concat(String(args.name)).join("/");
      future.add(renamed);
      if (a.groupHistory) paths.add(renamed);
    }
    steps.push(step);
  }
  if (paths.size > 16) throw Error("LIVE_TRIGGER_PATCH_OWNER_BOUND");
  if (a.groupHistory) {
    if (a.saveOnComplete || steps.some((step) => !supportsTriggerGroupHistory(step)))
      throw Error("LIVE_TRIGGER_PATCH_GROUP_HISTORY_REQUIRES_SUPPORTED_UNSAVED_EDITS");
    const edits = steps.filter(step => step.command === "declaration_set" && step.args.view === "parameter");
    if (edits.some(subtype => subtype.args.field === "subtype" && edits.some(other =>
      other !== subtype && other.args.path === subtype.args.path && other.args.member === subtype.args.member)))
      throw Error("LIVE_TRIGGER_PATCH_PARAMETER_SUBTYPE_REQUIRES_SEPARATE_EDIT");
  }
  return { steps, paths: [...paths].sort(), future: [...future],
    ...(requiredRegions.size > 0 && { requiredRegions: [...requiredRegions] }) };
}
