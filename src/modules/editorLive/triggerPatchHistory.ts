// Track the native Edit entries that belong to one logical trigger patch. Stop intercepting
// shortcuts when readback no longer matches the tracked cursor.

import type { RowFlagScope } from "./triggerPaths.js";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as z from "zod/v4";
import { withEditorSequenceLease } from "./editorLease.js";
import { NativeMemoryTimeout, WindowsMemoryDesktop } from "./memoryDesktop.js";
import { declarationName, triggerDeclarationSchema, triggerMemberPanes } from "./triggerDeclaration.js";
import { changedOwnerDirtyRoot, graphSchema, projectDirtyRoots, type Graph } from "./triggerPatchGraph.js";
import { isGroupedDeclarationEdit, isTriggerDurationAppend, isTriggerDurationSet, isTriggerPatchNoOp, type Args, type Step } from "./triggerPatchPlan.js";
import { triggerHintSetSchema, triggerLocalizedTextSetSchema, triggerTargetSchema, type LiveTriggers, type TriggerLibraryHistoryCapture } from "./triggers.js";

export const triggerPatchHistorySchema = triggerTargetSchema.extend({
  action: z.enum(["status", "stop"]).default("status"),
}).strict();

const directionSchema = z.enum(["undo", "redo"]);
const response = z.object({
  status: z.enum(["tracking", "armed", "inactive", "submitted", "checked"]),
  action: directionSchema.optional(),
});
type Direction = z.infer<typeof directionSchema>;
type Target = z.infer<typeof triggerTargetSchema>;
type Snapshot = Omit<Awaited<ReturnType<LiveTriggers["snapshot"]>>, "startupStates">;
function projectVariables(graph: Graph, variables: ReadonlySet<string>) {
  const found = new Set<string>();
  if (!variables.size) return { graph, found };
  const parents: string[] = [];
  const root = graph.root.map((row) => {
    const parent = row.parent < 0 ? "" : `${parents[row.parent]}/`;
    parents.push(parent + row.text);
    const name = declarationName(row.text);
    const path = parent + name;
    if (!variables.has(path)) return row;
    if (found.has(path)) throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_PATH_AMBIGUOUS");
    found.add(path);
    // The global variable's cached tree caption can lag behind native Undo/Redo.
    return { ...row, text: name };
  });
  return { graph: { ...graph, root }, found };
}
const fingerprint = (graph: Graph & { libraryPresent?: boolean }) =>
  createHash("sha256").update(JSON.stringify(graph)).digest("hex");

// Build 98745 can redo an appended root trigger at the first row.
export function rootTriggerRedoGraph(graph: Graph, index: number): Graph | undefined {
  const created = graph.root[index];
  if (index <= 0 || index !== graph.root.length - 1 || created?.parent !== -1) return;
  const existing = graph.root.slice(0, index);
  if (existing.some(row => row.parent === -1 && row.text === created.text)) return;
  const root = [created, ...existing.map(row => row.parent < 0 ? row : { ...row, parent: row.parent + 1 })];
  return { ...graph, root };
}

function fingerprintLibraryHistory(graph: Graph, name?: string) {
  if (name === undefined) return fingerprint(graph);
  // Import verifies the complete new library by re-export. In the GUI tree its
  // selected and expanded rows can differ on every import. Verify presence and
  // the complete surrounding tree without treating those captions as identity.
  let libraryPresent = false, inLibrary = false;
  const pathIndexes = new Map<number, number>();
  const root: Graph["root"] = [];
  graph.root.forEach((row, index) => {
    if (row.depth === 0) {
      inLibrary = row.text.replace(/\*$/, "") === name;
      if (inLibrary && libraryPresent) throw Error("LIVE_TRIGGER_LIBRARY_HISTORY_ROOT_AMBIGUOUS");
      libraryPresent ||= inLibrary;
    }
    if (inLibrary) return;
    pathIndexes.set(index, root.length);
    root.push({ ...row, parent: pathIndexes.get(row.parent) ?? -1 });
  });
  return fingerprint({ ...graph, root, libraryPresent });
}

const historyFingerprint = (graph: Graph, binding: Pick<Binding, "variablePaths" | "dirtyRoots" | "libraryName">) =>
  fingerprintLibraryHistory(projectVariables(projectDirtyRoots(graph, binding.dirtyRoots), binding.variablePaths).graph, binding.libraryName);
const declarationScope = triggerDeclarationSchema.pick({ path: true, view: true, member: true });
type DeclarationScope = z.infer<typeof declarationScope>;
function declarationTarget(step: Step) {
  const scope = declarationScope.parse({ path: step.args.path, view: step.args.view, member: step.args.member });
  if (scope.view === "variable") {
    const start = scope.path.lastIndexOf("/") + 1;
    scope.path = scope.path.slice(0, start) + declarationName(scope.path.slice(start));
  }
  return scope;
}
const declarationKey = (scope: DeclarationScope) => JSON.stringify([scope.view, scope.path, scope.member]);
function hasDeclaration(graph: Graph, variables: ReadonlySet<string>, scope: DeclarationScope) {
  const { view, path, member } = scope;
  if (view === "variable") return variables.has(path);
  const body = graph.bodies.find(item => item.path === path);
  if (!body) return false;
  if (view === "return_type" || view === "preset_type") return true;
  const group = body.items.findIndex(row => row.depth === 1 && row.text === triggerMemberPanes[view].group);
  return group >= 0 && body.items.some(row => row.parent === group && declarationName(row.text) === member);
}
const modelHash = z.string().regex(/^[0-9a-f]{64}$/);
const createdLabels = z.object({
  initialLabel: z.string().min(1).max(511),
  finalLabel: z.string().min(1).max(511),
});
const declarationCreation = createdLabels.extend({ rootIndex: z.number().int().nonnegative() });
const createdDetail = createdLabels.extend({ detailIndex: z.number().int().nonnegative() });
const memberCreation = createdDetail.extend({ grammar: createdDetail.optional() });
const declarationHistoryLabel = {
  folder: "New Folder",
  trigger: "New Trigger",
  variable: "New Variable",
  function: "New Function",
  action_definition: "New Function",
  condition_definition: "New Function",
  event_definition: "New Function",
  preset_type: "New Preset Type",
  record: "New Record",
} as const;
const memberHistoryLabel = {
  local: "New Variable",
  parameter: "New Parameter",
  preset_value: "New Preset Value",
  record_field: "New Variable",
} as const;
type HistoryLabel = (typeof declarationHistoryLabel)[keyof typeof declarationHistoryLabel] |
  (typeof memberHistoryLabel)[keyof typeof memberHistoryLabel] |
  "Modify Elements" | "New Library" | "New Condition" | "New Event" | "New Action" |
  "Modify Parameters" | "Move Elements" | "Remove Elements" | "Paste Elements" | "Hint Text" | "Grammar Text" | "Localized Text";
const grammarState = z.object({ useDefault: z.boolean(), text: z.string().max(4094) });
type GrammarState = z.infer<typeof grammarState>;
const grammarHistory = z.object({
  modeChanged: z.boolean(), textChanged: z.boolean(),
  modeState: grammarState.optional(), modeGraph: graphSchema.optional(),
});
const sameGrammar = (a: GrammarState, b: GrammarState) => a.useDefault === b.useDefault && a.text === b.text;
const scriptState = z.object({ enabled: z.boolean(), code: z.string().max(8192) });
type ScriptState = z.infer<typeof scriptState>;
const scriptCaller = z.object({ owner: z.string().min(1).max(512), caption: z.string().min(1).max(512) });
const scriptHistory = z.object({
  previousCode: scriptState.shape.code, previousEnabled: z.boolean(), codeGraph: graphSchema.optional(),
  previousCallers: z.array(scriptCaller).max(16).default([]), currentCallers: z.array(scriptCaller).max(16).default([]),
});
interface ScriptCallerLabels {
  definition: string;
  bodyPath: string;
  owner: string;
  before: string;
  after: string;
}
function alternateScriptCaller(graph: Graph, caller: ScriptCallerLabels) {
  const body = graph.bodies.find(row => row.path === caller.bodyPath);
  if (!body) return;
  const matches = body.items.flatMap((row, index) => row.depth === 2 &&
    ["Actions", "Events", "Conditions"].includes(body.items[row.parent]?.text) &&
    (row.text === caller.before || row.text === caller.after) ? [index] : []);
  if (matches.length !== 1) return;
  const items = body.items.map((row, i) => i === matches[0]
    ? { ...row, text: row.text === caller.before ? caller.after : caller.before } : row);
  return { ...graph, bodies: graph.bodies.map(row => row === body ? { ...row, items } : row) };
}
const sameScript = (a: ScriptState, b: ScriptState) => a.enabled === b.enabled && a.code === b.code;
const triggerFlags = z.object({ enabled: z.boolean(), initiallyOn: z.boolean() });
type TriggerFlags = z.infer<typeof triggerFlags>;
const sameTriggerFlags = (a: TriggerFlags, b: TriggerFlags) => a.enabled === b.enabled && a.initiallyOn === b.initiallyOn;
interface LocalizedTextHistory {
  path: string;
  key: string;
  locale: string;
  before: string;
  after: string;
}
interface HistoryEntry {
  label: HistoryLabel;
  localizedText?: LocalizedTextHistory;
  hint?: { path: string; before: string; after: string };
  grammar?: { path: string; before: GrammarState; after: GrammarState };
  script?: { path: string; before: ScriptState; after: ScriptState };
  declaration?: { scope: DeclarationScope; before: string; after: string };
  triggerState?: { path: string; before: TriggerFlags; after: TriggerFlags };
}

/** A named declaration has separate native create and name entries. */
function historyTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> {
  const entries =
    stateTransitions(step,before,after,receipt) ??
    scriptTransitions(step,before,after,receipt) ??
    graphTransitions(step,before,after,receipt) ??
    deletionTransitions(step,before,after,receipt) ??
    declarationTransitions(step,before,after,receipt);
  if (entries) return entries;
  throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
}

interface Binding {
  id: string;
  target: Target;
  window: Snapshot["window"];
  sha256: string;
  paths: string[];
  rowStatePaths: RowFlagScope[];
  variablePaths: Set<string>;
  dirtyRoots: Set<string>;
  initialDeclarationModels: Map<string, { scope: DeclarationScope; model: string }>;
  scriptCallers: ScriptCallerLabels[];
  restoreLibrary?: TriggerLibraryHistoryCapture["restore"];
  libraryName?: string;
  sourceWindowId?: string;
  rootTriggerRedo?: { firstRowHashes: Map<number, string>; observed: boolean };
  states: string[];
  entries: HistoryEntry[];
  recorded: number;
  cursor: number;
  lastPoll: number;
  status: "tracking" | "armed" | "moving" | "inactive";
  stopping?: boolean;
  error?: string;
  last?: { direction: Direction; status: "verified" | "stopped"; completedSteps: number };
}

/** Couples the original Trigger shortcuts to a verified sequence of native history entries. */
export class TriggerPatchHistory {
  private readonly desktop = new WindowsMemoryDesktop();
  private binding?: Binding;
  private timer?: ReturnType<typeof setTimeout>;
  private task?: Promise<void>;

  constructor(private readonly triggers: LiveTriggers,
    private readonly run: <T>(fn: () => Promise<T>) => Promise<T>) {}

  private async command(binding: Binding, field: string, value = "", label?: HistoryLabel) {
    return response.parse(await this.desktop.command(binding.window, 113, {
      field, token: binding.id, value, unit: label,
    }));
  }

  async begin(id: string, target: Target, paths: string[], steps: Step[], before: Snapshot, rowStatePaths: RowFlagScope[] = []) {
    const variablePaths = new Set(steps.filter(step => isGroupedDeclarationEdit(step) && step.args.view === "variable")
      .map(step => declarationTarget(step).path));
    const dirtyRoots = new Set<string>();
    const rootTrigger = steps.length === 1 && steps[0].command === "new_declaration" &&
      steps[0].args.kind === "trigger" && steps[0].args.path === "/";
    const binding: Binding = {
      ...(rootTrigger && { rootTriggerRedo: { firstRowHashes: new Map<number, string>(), observed: false } }),
      id, target, paths, rowStatePaths, variablePaths, dirtyRoots, initialDeclarationModels: new Map(), scriptCallers: [], window: before.window, sha256: before.sha256,
      states: [historyFingerprint(before.graph, { variablePaths, dirtyRoots })], entries: [], recorded: 0, cursor: 0, lastPoll: 0, status: "tracking",
    };
    this.binding = binding;
    try {
      if ((await this.command(binding, "track")).status !== "tracking")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRACK_UNCONFIRMED");
    } catch (error) {
      await this.disable(binding, String(error));
      throw error;
    }
  }

  async trackLibrary(id: string, sourceWindowId: string, entry: TriggerLibraryHistoryCapture) {
    const { target, window, sha256, before, after, name, restore } = entry;
    return withEditorSequenceLease(window, async () => {
      await this.begin(id, target, [], [], { archive: target.archive, sha256, window, graph: before, mapMutation: false });
      const binding = this.binding!;
      binding.sourceWindowId = sourceWindowId;
      binding.libraryName = name;
      binding.restoreLibrary = restore;
      binding.states = [historyFingerprint(before, binding), historyFingerprint(after, binding)];
      binding.entries.push({ label: "New Library" });
      binding.cursor = 1;
      binding.recorded = 1;
      try {
        if (!await this.observe(binding, 1))
          throw Error("LIVE_TRIGGER_LIBRARY_HISTORY_CAPTURE_CHANGED");
      } catch (error) {
        await this.disable(binding, String(error));
      }
      return this.finish(id, 1);
    });
  }

  async record(id: string, step: Step, before: Graph, after: Graph, receipt: Args) {
    const binding = this.binding;
    if (binding?.id !== id || binding.status !== "tracking") return;
    try {
      const current = binding.states[binding.cursor];
      if (historyFingerprint(before, binding) !== current || (await this.command(binding, "poll")).status !== "tracking")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
      if (typeof receipt.status === "string" && isTriggerPatchNoOp(receipt.status)) {
        if (historyFingerprint(after, binding) !== current) throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
        if (isGroupedDeclarationEdit(step))
          this.recordDeclaration(binding, declarationTarget(step), modelHash.parse(receipt.modelFingerprint));
        binding.recorded++;
        return;
      }
      const dirtyRoot = changedOwnerDirtyRoot(before, after, step.args.path);
      if (dirtyRoot) binding.dirtyRoots.add(dirtyRoot);
      const transitions = historyTransitions(step, before, after, receipt);
      if (step.command === "custom_script_set" && typeof step.args.path === "string") {
        const { previousCallers, currentCallers } = scriptHistory.parse(receipt.scriptHistory);
        for (const previous of previousCallers) {
          const current = currentCallers.filter(row => row.owner === previous.owner);
          const bodies = before.bodies.filter(row => row.path.split("/").at(-1) === previous.owner);
          if (current.length !== 1 || previousCallers.filter(row => row.owner === previous.owner).length !== 1 ||
              bodies.length !== 1 || before.root.filter(row => row.text === previous.owner).length !== 1 ||
              previous.caption === current[0].caption ||
              ![previous.caption, current[0].caption].includes("Custom Script: (None)")) continue;
          const caller = { definition: step.args.path, bodyPath: bodies[0].path, owner: previous.owner,
            before: previous.caption, after: current[0].caption };
          if (alternateScriptCaller(before, caller) && alternateScriptCaller(after, caller)) binding.scriptCallers.push(caller);
        }
      }
      const latest = transitions[transitions.length - 1];
      const checkedLabel = latest.label === "Grammar Text" && transitions.length === 2 ? transitions[0].label : latest.label;
      if ((await this.command(binding, "check", "undo", checkedLabel)).status !== "checked")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
      for (const { graph, ...entry } of transitions) {
        const state = historyFingerprint(graph, binding);
        if (state === binding.states[binding.cursor] &&
            !entry.localizedText && !entry.grammar && !entry.script && !entry.declaration && !entry.triggerState)
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAPH_UNCHANGED");
        if (entry.declaration) this.recordDeclaration(binding, entry.declaration.scope, entry.declaration.before);
        binding.entries.push(entry);
        binding.states.push(state);
        binding.cursor++;
        if (binding.rootTriggerRedo) {
          const index = declarationCreation.parse(receipt.nativeCreation).rootIndex;
          const first = rootTriggerRedoGraph(graph, index);
          if (first) binding.rootTriggerRedo.firstRowHashes.set(binding.cursor, historyFingerprint(first, binding));
        }
      }
      binding.recorded++;
    } catch (error) {
      await this.disable(binding, String(error));
    }
  }

  private recordDeclaration(binding: Binding, scope: DeclarationScope, model: string) {
    const key = declarationKey(scope);
    if (!binding.initialDeclarationModels.has(key)) binding.initialDeclarationModels.set(key, { scope, model });
    if (this.declarationModel(binding, key, binding.cursor) !== model)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_CHANGED");
  }

  private declarationModel(binding: Binding, key: string, cursor: number) {
    for (let i = cursor - 1; i >= 0; i--) {
      const declaration = binding.entries[i].declaration;
      if (declaration && declarationKey(declaration.scope) === key) return declaration.after;
    }
    return binding.initialDeclarationModels.get(key)?.model;
  }

  async finish(id: string, count: number) {
    const binding = this.binding;
    if (binding?.id !== id) return;
    if (binding.status === "tracking") {
      try {
        if (binding.recorded !== count) throw Error("LIVE_TRIGGER_PATCH_HISTORY_INCOMPLETE");
        if (!binding.entries.length) {
          await this.disable(binding);
          return this.status(binding);
        }
        await this.arm(binding);
        this.schedule(binding);
      } catch (error) {
        await this.disable(binding, String(error));
      }
    }
    return this.status(binding);
  }

  private async arm(binding: Binding) {
    const direction = binding.cursor ? "undo" : "redo";
    const { label } = binding.entries[binding.cursor ? binding.cursor - 1 : 0];
    if ((await this.command(binding, "arm", direction, label)).status !== "armed")
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_ARM_UNCONFIRMED");
    binding.status = "armed";
    binding.lastPoll = performance.now();
  }

  private status(binding: Binding) {
    return {
      status: binding.status, patchId: binding.id, triggerWindowId: binding.window.windowId,
      cursor: binding.cursor, total: binding.entries.length,
      ...(binding.rootTriggerRedo?.observed && { redoRootPosition: "first" }),
      ...(binding.last && { last: binding.last }), ...(binding.error && { error: binding.error }),
    };
  }

  async configure(target: Target, action: "status" | "stop") {
    const binding = this.binding;
    if (!binding) return { status: "inactive" };
    if (![binding.target.windowId, binding.window.windowId, binding.sourceWindowId].includes(target.windowId) ||
        target.archive.toLowerCase() !== binding.target.archive.toLowerCase())
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    if (action === "stop") await this.stop();
    return this.status(binding);
  }

  private async observe(binding: Binding, cursor: number, verifyModels = false, afterRedo = false) {
    const read = () => this.triggers.snapshot({ ...binding.target, paths: binding.paths }, false, binding.rowStatePaths);
    const current = await read().catch(async (error: unknown) => {
      if (!(error instanceof NativeMemoryTimeout)) throw error;
      await delay(200);
      return read();
    });
    if (current.sha256 !== binding.sha256 || current.window.windowId !== binding.window.windowId ||
        current.window.processId !== binding.window.processId ||
        current.window.processStart !== binding.window.processStart)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    const observed = projectVariables(projectDirtyRoots(current.graph, binding.dirtyRoots), binding.variablePaths);
    const expectedGraph = binding.states[cursor];
    const observedHash = fingerprintLibraryHistory(observed.graph, binding.libraryName);
    if (afterRedo && binding.rootTriggerRedo?.firstRowHashes.get(cursor) === observedHash) {
      binding.states[cursor] = observedHash;
      binding.rootTriggerRedo.observed = true;
    } else if (observedHash !== expectedGraph) {
      // The action tree can retain a caller caption from the other Custom Script mode.
      const caller = binding.scriptCallers.find(candidate => {
        const alternate = alternateScriptCaller(observed.graph, candidate);
        return alternate && fingerprint(alternate) === expectedGraph;
      });
      if (!caller) return false;
      const usage = await this.triggers.usage({ ...binding.target, path: caller.definition }, binding.id);
      const rows = usage.rows.filter(([, owner]) => owner === caller.owner);
      if (usage.state !== "All" || usage.nextOffset !== null || usage.headers.join("|") !== "Type|Name|Local|State|Count" ||
          rows.length !== 1 || !["Trigger", "Function"].includes(rows[0][0]) || rows[0][4] !== "1" ||
          ![caller.before, caller.after].includes(rows[0][2])) return false;
    }
    if (verifyModels) {
      for (const [key, { scope }] of binding.initialDeclarationModels) {
        if (!hasDeclaration(observed.graph, observed.found, scope)) continue;
        const expected = this.declarationModel(binding, key, cursor);
        const panel = await this.triggers.declaration({ ...binding.target, ...scope });
        if (panel.modelFingerprint !== expected) throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_CHANGED");
      }
      const localizedValues = new Map<string, { change: LocalizedTextHistory; text: string }>();
      for (const [index, { localizedText }] of binding.entries.entries()) {
        if (!localizedText) continue;
        const key = localizedText.locale + ":" + localizedText.key;
        if (index < cursor) localizedValues.set(key, { change: localizedText, text: localizedText.after });
        else if (!localizedValues.has(key)) localizedValues.set(key, { change: localizedText, text: localizedText.before });
      }
      for (const { change, text } of localizedValues.values()) {
        const { path, key, locale } = change;
        const current = await this.triggers.localizedTriggerText({ ...binding.target, path, key, locale });
        if (current.text !== text) throw Error("LIVE_TRIGGER_PATCH_HISTORY_LOCALIZED_TEXT_CHANGED");
      }
      const expectedFlags = new Map<string, TriggerFlags>();
      for (const [index, { triggerState }] of binding.entries.entries()) {
        if (!triggerState) continue;
        if (index < cursor) expectedFlags.set(triggerState.path, triggerState.after);
        else if (!expectedFlags.has(triggerState.path)) expectedFlags.set(triggerState.path, triggerState.before);
      }
      for (const [path, expected] of expectedFlags) {
        if (!observed.graph.bodies.some(body => body.path === path)) continue;
        if (!sameTriggerFlags(await this.triggers.triggerState({ ...binding.target, path }), expected))
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRIGGER_STATE_CHANGED");
      }
    }
    return true;
  }

  private async inspectHistoryStep(binding: Binding, next: number, direction: "undo" | "redo") {
    const { localizedText, hint, grammar, script, declaration, triggerState } =
      binding.entries[Math.min(binding.cursor, next)];
    const localizedTarget = localizedText && {
      ...binding.target, path: localizedText.path, key: localizedText.key, locale: localizedText.locale,
    };
    const currentText = localizedTarget && await this.triggers.localizedTriggerText(localizedTarget);
    if (localizedText && currentText?.text !== (direction === "undo" ? localizedText.after : localizedText.before))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_LOCALIZED_TEXT_CHANGED");
    const hintTarget = hint && { ...binding.target, path: hint.path };
    const currentHint = hintTarget && await this.triggers.hint(hintTarget);
    if (hint && currentHint?.text !== (direction === "undo" ? hint.after : hint.before))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_HINT_CHANGED");
    const grammarTarget = grammar && { ...binding.target, path: grammar.path };
    const currentGrammar = grammarTarget && await this.triggers.grammar(grammarTarget);
    if (grammar && (!currentGrammar || !sameGrammar(currentGrammar, direction === "undo" ? grammar.after : grammar.before)))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_CHANGED");
    const scriptTarget = script && { ...binding.target, path: script.path };
    if (script && scriptTarget &&
        !sameScript(await this.triggers.customScript(scriptTarget), direction === "undo" ? script.after : script.before))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_SCRIPT_CHANGED");
    const declarationInput = declaration && { ...binding.target, ...declaration.scope };
    if (declaration && declarationInput && (await this.triggers.declaration(declarationInput)).modelFingerprint !==
        (direction === "undo" ? declaration.after : declaration.before))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_CHANGED");
    const triggerInput = triggerState && { ...binding.target, path: triggerState.path };
    if (triggerState && triggerInput && !sameTriggerFlags(await this.triggers.triggerState(triggerInput),
        direction === "undo" ? triggerState.after : triggerState.before))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRIGGER_STATE_CHANGED");
    return { localizedTarget, currentText, hintTarget, currentHint, grammarTarget, currentGrammar, scriptTarget, declarationInput, triggerInput };
  }

  private async move(binding: Binding, direction: Direction) {
    let completed = 0;
    binding.status = "moving";
    try {
      await this.run(() => withEditorSequenceLease(binding.window, async () => {
        const destination = direction === "undo" ? 0 : binding.states.length - 1;
        const nativeLibraryUndo = direction === "undo" && !!binding.restoreLibrary;
        if (binding.cursor === destination || (!nativeLibraryUndo && !await this.observe(binding, binding.cursor, true)))
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAPH_CHANGED");
        while (binding.cursor !== destination) {
          if (binding.stopping) throw Error("LIVE_TRIGGER_PATCH_HISTORY_STOPPED");
          const next = binding.cursor + (direction === "undo" ? -1 : 1);
          const { label, localizedText, hint, grammar, script, declaration, triggerState } =
            binding.entries[Math.min(binding.cursor, next)];
          const { localizedTarget, currentText, hintTarget, currentHint, grammarTarget, currentGrammar, scriptTarget, declarationInput, triggerInput } = await this.inspectHistoryStep(binding,next,direction);
          if (direction === "redo" && binding.restoreLibrary) {
            await binding.restoreLibrary(binding.id);
          } else if (!nativeLibraryUndo && (await this.command(binding, "step", direction, label)).status !== "submitted") {
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_STEP_UNCONFIRMED");
          }
          if (localizedText && localizedTarget && currentText) {
            const text = direction === "undo" ? localizedText.before : localizedText.after;
            const restored = await this.triggers.localizedTriggerTextSet({
              ...localizedTarget, text, expectedLocalizedTextHash: currentText.textFingerprint,
            }, binding.id);
            if (restored.status !== "applied" || restored.nativeLocalizedTextVerified !== true || restored.text !== text)
              throw Error("LIVE_TRIGGER_PATCH_HISTORY_LOCALIZED_TEXT_UNVERIFIED");
          }
          if (hint && hintTarget && currentHint) {
            const restored = await this.triggers.hintSet({
              ...hintTarget, expectedHintHash: currentHint.hintFingerprint,
              text: direction === "undo" ? hint.before : hint.after,
            }, binding.id);
            if (restored.status !== "applied" || !("nativeHintVerified" in restored) || restored.nativeHintVerified !== true)
              throw Error("LIVE_TRIGGER_PATCH_HISTORY_HINT_UNVERIFIED");
          }
          if (grammar && grammarTarget && currentGrammar) {
            const expected = direction === "undo" ? grammar.before : grammar.after;
            if (label === "Grammar Text") {
              const restored = await this.triggers.grammarSet({
                ...grammarTarget, expectedGrammarHash: currentGrammar.grammarFingerprint, useDefault: false, text: expected.text,
              }, { token: binding.id });
              if (restored.status !== "applied" || !("nativeGrammarVerified" in restored) || restored.nativeGrammarVerified !== true)
                throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_UNVERIFIED");
            }
            if (!sameGrammar(await this.triggers.grammar(grammarTarget), expected))
              throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_UNVERIFIED");
          }
          if (script && scriptTarget &&
              !sameScript(await this.triggers.customScript(scriptTarget), direction === "undo" ? script.before : script.after))
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_SCRIPT_UNVERIFIED");
          if (declaration && declarationInput && (await this.triggers.declaration(declarationInput)).modelFingerprint !==
              (direction === "undo" ? declaration.before : declaration.after))
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_UNVERIFIED");
          if (triggerState && triggerInput && !sameTriggerFlags(await this.triggers.triggerState(triggerInput),
              direction === "undo" ? triggerState.before : triggerState.after))
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRIGGER_STATE_UNVERIFIED");
          // A read may settle one GUI update. Never submit the native command again.
          if (!await this.observe(binding, next, next === destination, direction === "redo")) {
            await delay(120);
            if (!await this.observe(binding, next, next === destination, direction === "redo"))
              throw Error("LIVE_TRIGGER_PATCH_HISTORY_STEP_UNVERIFIED");
          }
          binding.cursor = next;
          completed++;
        }
        if (!binding.stopping) await this.arm(binding);
      }));
      binding.last = { direction, status: "verified", completedSteps: completed };
    } catch (error) {
      binding.last = { direction, status: "stopped", completedSteps: completed };
      const diagnostic = error instanceof NativeMemoryTimeout ? " " + JSON.stringify(error.diagnostic) : "";
      await this.disable(binding, String(error) + diagnostic);
    }
  }

  private schedule(binding: Binding) {
    if (binding.status !== "armed") return;
    this.timer = setTimeout(() => {
      this.task = this.poll(binding).finally(() => {
        this.task = undefined;
        this.schedule(binding);
      });
    }, 500);
    this.timer.unref();
  }

  private async poll(binding: Binding) {
    try {
      const result = await this.command(binding, "poll");
      if (binding.status !== "armed") return;
      if (result.status !== "armed") throw Error("LIVE_TRIGGER_PATCH_HISTORY_LEASE_LOST");
      binding.lastPoll = performance.now();
      if (result.action) await this.move(binding, result.action);
    } catch (error) {
      // A request which never started did not consume a queued shortcut.
      const pollWait = binding.restoreLibrary ? 120000 : 30000;
      if (binding.status === "armed" && error instanceof NativeMemoryTimeout && error.operation === 113 &&
          error.field === "poll" && error.nativeState === 0 && performance.now() - binding.lastPoll < pollWait)
        return;
      const diagnostic = error instanceof NativeMemoryTimeout ? " " + JSON.stringify(error.diagnostic) : "";
      await this.disable(binding, String(error) + diagnostic);
    }
  }

  private async disable(binding: Binding, error?: string) {
    binding.status = "inactive";
    binding.error = error;
    clearTimeout(this.timer);
    await this.command(binding, "release").catch(() => undefined);
  }

  async stop() {
    clearTimeout(this.timer);
    const binding = this.binding;
    if (!binding || binding.status === "inactive") return;
    binding.stopping = true;
    if (binding.status === "armed") binding.status = "inactive";
    await this.task;
    await this.disable(binding, binding.error);
  }

  async close() {
    await this.stop();
    await this.desktop.close();
  }
}


function stateTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> | undefined {
  if (step.command === "state_set" && receipt.status === "needs_validation" && receipt.nativeStateVerified === true &&
      typeof step.args.path === "string" && receipt.path === step.args.path && receipt.field === step.args.field &&
      typeof step.args.value === "boolean" && receipt.value === step.args.value) {
    const previous = triggerFlags.parse(receipt.previousState), current = triggerFlags.parse(receipt);
    const field = step.args.field === "enabled" ? "enabled" : "initiallyOn";
    if (sameTriggerFlags(previous, current) || !sameTriggerFlags({ ...previous, [field]: step.args.value }, current))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_TRIGGER_STATE_UNCONFIRMED");
    return [{ label: "Modify Elements", graph: after, triggerState: { path: step.args.path, before: previous, after: current } }];
  }
  if (isGroupedDeclarationEdit(step) && ["applied", "needs_validation"].includes(String(receipt.status)) &&
      receipt.nativeDeclarationVerified === true && typeof step.args.path === "string" && receipt.path === step.args.path &&
      receipt.member === step.args.member && receipt.field === step.args.field && receipt.value === step.args.value) {
    const previousModel = modelHash.parse(receipt.previousModelFingerprint);
    const currentModel = modelHash.parse(receipt.modelFingerprint);
    if (previousModel === currentModel) throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_UNCONFIRMED");
    return [{ label: step.args.field === "initial" ? "Modify Parameters" : "Modify Elements", graph: after,
      declaration: { scope: declarationTarget(step), before: previousModel, after: currentModel } }];
  }
  if (step.command === "localized_text_set" && receipt.status === "applied" &&
      receipt.nativeLocalizedTextVerified === true && receipt.nativeHistoryUnchanged === true &&
      typeof step.args.path === "string" && receipt.path === step.args.path &&
      receipt.key === step.args.key && receipt.locale === step.args.locale && receipt.text === step.args.text) {
    const { key, locale, text } = triggerLocalizedTextSetSchema.shape;
    return [{ label: "Localized Text", graph: after, localizedText: {
      path: step.args.path, key: key.parse(receipt.key), locale: locale.parse(receipt.locale),
      before: text.parse(receipt.previousText), after: text.parse(receipt.text),
    } }];
  }
  if (step.command === "hint_set" && receipt.status === "applied" &&
      receipt.nativeHintVerified === true && receipt.nativeHistoryUnchanged === true &&
      typeof step.args.path === "string" && receipt.path === step.args.path && receipt.text === step.args.text) {
    const text = triggerHintSetSchema.shape.text;
    return [{ label: "Hint Text", graph: after, hint: {
      path: step.args.path, before: text.parse(receipt.previousText), after: text.parse(receipt.text),
    } }];
  }
  if (step.command === "grammar_set" && receipt.status === "applied" && receipt.nativeGrammarVerified === true &&
      typeof step.args.path === "string" && receipt.path === step.args.path && receipt.useDefault === step.args.useDefault &&
      (receipt.useDefault || receipt.text === step.args.text)) {
    const path = step.args.path;
    const initial = grammarState.parse({ text: receipt.previousText, useDefault: receipt.previousUseDefault });
    const final = grammarState.parse(receipt);
    const { modeChanged, textChanged, modeState, modeGraph } = grammarHistory.parse(receipt.grammarHistory);
    if (modeChanged !== (initial.useDefault !== final.useDefault) ||
        (modeChanged && textChanged && (!modeState || !modeGraph)) ||
        (textChanged && final.useDefault) || (!modeChanged && !textChanged))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_UNCONFIRMED");
    const transitions: Array<HistoryEntry & { graph: Graph }> = [];
    if (modeChanged) {
      const mode = modeState ?? final;
      if (mode.useDefault !== final.useDefault) throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_UNCONFIRMED");
      transitions.push({ label: "Modify Elements", graph: modeGraph ?? after, grammar: { path, before: initial, after: mode } });
    }
    if (textChanged) {
      const previous = modeState ?? initial;
      if (previous.useDefault || previous.text === final.text)
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAMMAR_UNCONFIRMED");
      transitions.push({ label: "Grammar Text", graph: after, grammar: { path, before: previous, after: final } });
    }
    return transitions;
  }
}

function scriptTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> | undefined {
  if (step.command === "custom_script_set" && receipt.status === "needs_validation" && receipt.nativeScriptVerified === true &&
      typeof step.args.path === "string" && receipt.path === step.args.path) {
    const path = step.args.path;
    const { previousCode, previousEnabled, codeGraph } = scriptHistory.parse(receipt.scriptHistory);
    const initial = { code: previousCode, enabled: previousEnabled };
    const final = scriptState.parse(receipt);
    if (final.enabled !== (step.args.enabled ?? previousEnabled) || final.code !== (step.args.code ?? previousCode) ||
        sameScript(initial, final))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_SCRIPT_UNCONFIRMED");
    const codeChanged = initial.code !== final.code;
    const modeChanged = initial.enabled !== final.enabled;
    if (codeChanged && modeChanged && !codeGraph) throw Error("LIVE_TRIGGER_PATCH_HISTORY_SCRIPT_UNCONFIRMED");
    const entries: Array<HistoryEntry & { graph: Graph }> = [];
    const append = (graph: Graph, previous: ScriptState, current: ScriptState) =>
      entries.push({ label: "Modify Elements", graph, script: { path, before: previous, after: current } });
    const withCode = { ...initial, code: final.code };
    if (codeChanged) {
      // The original editor records deleting old Scintilla text and inserting new text separately.
      const empty = { ...initial, code: "" };
      if (initial.code && final.code) {
        append(codeGraph ?? after, initial, empty);
        append(codeGraph ?? after, empty, withCode);
      } else {
        append(codeGraph ?? after, initial, withCode);
      }
    }
    if (modeChanged) append(after, withCode, final);
    return entries;
  }
  if (isTriggerDurationAppend(step) && receipt.status === "applied" && receipt.nativeTreeVerified === true &&
      receipt.parameterVerified === true && receipt.seconds === step.args.seconds) {
    const label = step.command === "append_event" ? "New Event" : "New Action";
    const { initialLabel, finalLabel, detailIndex } = createdDetail.parse(receipt.nativeCreation);
    const previous = before.bodies.find((body) => body.path === step.args.path);
    const current = after.bodies.find((body) => body.path === step.args.path);
    if (!previous || !current || current.items.length !== previous.items.length + 1 ||
        current.items[detailIndex]?.text !== finalLabel ||
        receipt.durationChanged !== (initialLabel !== finalLabel))
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_DURATION_CREATION_UNCONFIRMED");
    if (initialLabel === finalLabel) return [{ label, graph: after }];
    const items = current.items.map((row, index) => index === detailIndex ? { ...row, text: initialLabel } : row);
    const bodies = after.bodies.map((body) => body === current ? { ...body, items } : body);
    return [{ label, graph: { ...after, bodies } }, { label: "Modify Parameters", graph: after }];
  }
}

function graphTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> | undefined {
  if (step.command === "append_condition" && receipt.createdCondition === true && receipt.nativeTreeVerified === true)
    return [{ label: "New Condition", graph: after }];
  if (step.command === "append_event" && receipt.createdEvent === true && receipt.nativeTreeVerified === true)
    return [{ label: "New Event", graph: after }];
  if (step.command === "append_action" && receipt.nativeTreeVerified === true &&
      (receipt.createdAction === true || (step.args.action === "skip_remaining" && receipt.status === "applied")))
    return [{ label: "New Action", graph: after }];
  if (step.command === "edit" && receipt.status === "applied" && receipt.nativeTreeVerified === true &&
      receipt.operation === step.args.operation)
    return [{ label: receipt.operation === "delete" ? "Remove Elements" :
      receipt.operation === "enable" || receipt.operation === "disable" ? "Modify Elements" : "Move Elements", graph: after }];
  if (step.command === "move" && receipt.status === "applied" && receipt.nativeTreeVerified === true &&
      receipt.clipboardRestored === true && receipt.singlePaste === true)
    return [{ label: "Paste Elements", graph: after }];
  if (step.command === "bind" && receipt.source === step.args.source && receipt.nativeBindingVerified === true &&
      receipt.parameterGraphVerified === true && typeof receipt.previousValue === "string" &&
      (receipt.status === "applied" || receipt.status === "needs_parameters"))
    return [{ label: receipt.previousValue.endsWith(": (No Value)") ? "New Parameter" : "Modify Parameters", graph: after }];
  if (((step.command === "set_unit" && receipt.unitName === step.args.unitName) ||
       (step.command === "set_placed_unit" && receipt.unitType === step.args.unitType &&
         receipt.placedName === step.args.placedName && receipt.owner === step.args.owner &&
         receipt.x === step.args.x && receipt.y === step.args.y) ||
       (step.command === "set_point" && receipt.pointName === step.args.pointName) ||
       (step.command === "set_region" && receipt.regionName === step.args.regionName) ||
       (step.command === "set_trigger" && receipt.triggerName === step.args.triggerName) ||
       (step.command === "set_camera" && receipt.cameraName === step.args.cameraName) ||
       (step.command === "set_game_link" && receipt.domain === step.args.domain && receipt.gameLinkName === step.args.gameLinkName)) &&
      receipt.status === "applied" && receipt.parameterVerified === true && typeof receipt.previousValue === "string")
    return [{ label: receipt.previousValue === "(No Value)" ? "New Parameter" : "Modify Parameters", graph: after }];
  if ((isTriggerDurationSet(step.command) ||
       (["set_integer", "set_real"].includes(step.command) && receipt.value === step.args.value)) &&
      receipt.status === "applied" && receipt.parameterVerified === true)
    return [{ label: "Modify Parameters", graph: after }];
}

function deletionTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> | undefined {
  if (step.command === "declaration_delete" && receipt.status === "needs_validation" &&
      receipt.nativeDeclarationVerified === true && receipt.nativeUseCount === 0 && receipt.path === step.args.path &&
      before.root.length === after.root.length + 1)
    return [{ label: "Remove Elements", graph: after }];
  if (step.command === "member_delete" && receipt.status === "needs_validation" &&
      receipt.nativeDeclarationVerified === true && receipt.nativeUseCount === 0 && receipt.path === step.args.path &&
      receipt.kind === step.args.kind && receipt.name === step.args.name) {
    const pane = triggerMemberPanes[step.args.kind as keyof typeof triggerMemberPanes];
    const previous = before.bodies.find(body => body.path === step.args.path);
    const current = after.bodies.find(body => body.path === step.args.path);
    const matching = (body: typeof previous) => {
      const group = body?.items.findIndex(row => row.depth === 1 && row.text === pane?.group) ?? -1;
      return group >= 0 ? body!.items.filter(row => row.parent === group && row.text === receipt.nativeLabel).length : 0;
    };
    if (!previous || !current || current.items.length !== previous.items.length - 1 ||
        matching(previous) !== 1 || matching(current) !== 0)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_MEMBER_REMOVAL_UNCONFIRMED");
    return [{ label: "Remove Elements", graph: after }];
  }
}

function declarationTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> | undefined {
  if (step.command === "declaration_rename" && receipt.nativeRenameVerified === true && receipt.topologyPreserved === true)
    return [{ label: "Modify Elements", graph: after }];
  if (step.command === "new_declaration" && receipt.nativeTreeVerified === true) {
    const label = declarationHistoryLabel[step.args.kind as keyof typeof declarationHistoryLabel];
    const { initialLabel, finalLabel, rootIndex } = declarationCreation.parse(receipt.nativeCreation);
    const row = after.root[rootIndex];
    if (!label || receipt.name !== step.args.name || row?.text !== finalLabel ||
        after.root.length !== before.root.length + 1)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_DECLARATION_CREATION_UNCONFIRMED");
    if (initialLabel === finalLabel) return [{ label, graph: after }];
    const root = after.root.map((item, index) => index === rootIndex ? { ...item, text: initialLabel } : item);
    return [{ label, graph: { ...before, root } }, { label: "Modify Elements", graph: after }];
  }
  if (step.command === "member_create" && receipt.nativeTreeVerified === true) {
    const label = memberHistoryLabel[step.args.kind as keyof typeof memberHistoryLabel];
    const { initialLabel, finalLabel, detailIndex, grammar } = memberCreation.parse(receipt.nativeCreation);
    const previous = before.bodies.find((body) => body.path === step.args.path);
    const current = after.bodies.find((body) => body.path === step.args.path);
    if (!label || !previous || !current || receipt.member !== step.args.name || current.items[detailIndex]?.text !== finalLabel ||
        current.items.length !== previous.items.length + 1)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_MEMBER_CREATION_UNCONFIRMED");
    if (step.args.kind === "parameter") {
      const peerBodies = (graph: Graph) => graph.bodies.filter((body) => body.path !== step.args.path);
      if (!grammar || grammar.detailIndex === detailIndex || current.items[grammar.detailIndex]?.text !== grammar.finalLabel ||
          JSON.stringify(peerBodies(before)) !== JSON.stringify(peerBodies(after)))
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_PARAMETER_TRANSITION_UNCONFIRMED");
    }
    if (initialLabel === finalLabel && (!grammar || grammar.initialLabel === grammar.finalLabel)) return [{ label, graph: after }];
    const initialText = new Map([[detailIndex, initialLabel]]);
    if (grammar) initialText.set(grammar.detailIndex, grammar.initialLabel);
    const items = current.items.map((row, index) => {
      const text = initialText.get(index);
      return text === undefined ? row : { ...row, text };
    });
    const bodies = after.bodies.map((body) => body === current ? { ...body, items } : body);
    return [{ label, graph: { ...after, bodies } }, { label: "Modify Elements", graph: after }];
  }
}
