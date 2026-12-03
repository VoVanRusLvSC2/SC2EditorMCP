import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as z from "zod/v4";
import { withEditorSequenceLease } from "./editorLease.js";
import { WindowsMemoryDesktop } from "./memoryDesktop.js";
import { declarationName } from "./triggerDeclaration.js";
import { graphSchema, type Graph } from "./triggerPatchGraph.js";
import { isGroupedVariableEdit, isTriggerDurationAppend, isTriggerDurationSet, isTriggerPatchNoOp, type Args, type Step } from "./triggerPatchPlan.js";
import { triggerHintSetSchema, triggerTargetSchema, type LiveTriggers } from "./triggers.js";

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
type Snapshot = Awaited<ReturnType<LiveTriggers["snapshot"]>>;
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
const fingerprint = (graph: Graph) => createHash("sha256").update(JSON.stringify(graph)).digest("hex");
const historyFingerprint = (graph: Graph, variables: ReadonlySet<string>) => fingerprint(projectVariables(graph, variables).graph);
function variablePath(path: string) {
  const start = path.lastIndexOf("/") + 1;
  return path.slice(0, start) + declarationName(path.slice(start));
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
  "Modify Elements" | "New Condition" | "New Event" | "New Action" |
  "Modify Parameters" | "Move Elements" | "Remove Elements" | "Paste Elements" | "Hint Text" | "Grammar Text";
const grammarState = z.object({ useDefault: z.boolean(), text: z.string().max(4094) });
type GrammarState = z.infer<typeof grammarState>;
const grammarHistory = z.object({
  modeChanged: z.boolean(), textChanged: z.boolean(),
  modeState: grammarState.optional(), modeGraph: graphSchema.optional(),
});
const sameGrammar = (a: GrammarState, b: GrammarState) => a.useDefault === b.useDefault && a.text === b.text;
const scriptState = z.object({ enabled: z.boolean(), code: z.string().max(8192) });
type ScriptState = z.infer<typeof scriptState>;
const scriptHistory = z.object({ previousCode: scriptState.shape.code, previousEnabled: z.boolean(), codeGraph: graphSchema.optional() });
const sameScript = (a: ScriptState, b: ScriptState) => a.enabled === b.enabled && a.code === b.code;
interface HistoryEntry {
  label: HistoryLabel;
  hint?: { path: string; before: string; after: string };
  grammar?: { path: string; before: GrammarState; after: GrammarState };
  script?: { path: string; before: ScriptState; after: ScriptState };
  variable?: { path: string; before: string; after: string };
}

/** A named declaration has separate native create and name entries. */
function historyTransitions(step: Step, before: Graph, after: Graph, receipt: Args): Array<HistoryEntry & { graph: Graph }> {
  if (isGroupedVariableEdit(step) && ["applied", "needs_validation"].includes(String(receipt.status)) &&
      receipt.nativeDeclarationVerified === true && typeof step.args.path === "string" && receipt.path === step.args.path &&
      receipt.field === step.args.field && receipt.value === step.args.value) {
    const previousModel = modelHash.parse(receipt.previousModelFingerprint);
    const currentModel = modelHash.parse(receipt.modelFingerprint);
    if (previousModel === currentModel) throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_UNCONFIRMED");
    return [{ label: step.args.field === "initial" ? "Modify Parameters" : "Modify Elements", graph: after,
      variable: { path: variablePath(step.args.path), before: previousModel, after: currentModel } }];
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
  if (step.command === "append_condition" && receipt.createdCondition === true && receipt.nativeTreeVerified === true)
    return [{ label: "New Condition", graph: after }];
  if (step.command === "append_event" && receipt.createdEvent === true && receipt.nativeTreeVerified === true)
    return [{ label: "New Event", graph: after }];
  if (step.command === "append_action" && receipt.nativeTreeVerified === true &&
      (receipt.createdAction === true || (step.args.action === "skip_remaining" && receipt.status === "applied")))
    return [{ label: "New Action", graph: after }];
  if (step.command === "edit" && receipt.status === "applied" && receipt.nativeTreeVerified === true &&
      receipt.operation === step.args.operation)
    return [{ label: receipt.operation === "delete" ? "Remove Elements" : "Move Elements", graph: after }];
  if (step.command === "move" && receipt.status === "applied" && receipt.nativeTreeVerified === true &&
      receipt.clipboardRestored === true && receipt.singlePaste === true)
    return [{ label: "Paste Elements", graph: after }];
  if (step.command === "bind" && receipt.source === step.args.source && receipt.nativeBindingVerified === true &&
      receipt.parameterGraphVerified === true && (receipt.status === "applied" || receipt.status === "needs_parameters"))
    return [{ label: "Modify Parameters", graph: after }];
  if (((step.command === "set_unit" && receipt.unitName === step.args.unitName) ||
       (step.command === "set_point" && receipt.pointName === step.args.pointName)) &&
      receipt.status === "applied" && receipt.parameterVerified === true && typeof receipt.previousValue === "string")
    return [{ label: receipt.previousValue === "(No Value)" ? "New Parameter" : "Modify Parameters", graph: after }];
  if ((isTriggerDurationSet(step.command) ||
       (["set_integer", "set_real"].includes(step.command) && receipt.value === step.args.value)) &&
      receipt.status === "applied" && receipt.parameterVerified === true)
    return [{ label: "Modify Parameters", graph: after }];
  if (step.command === "declaration_delete" && receipt.status === "needs_validation" &&
      receipt.nativeDeclarationVerified === true && receipt.nativeUseCount === 0 && receipt.path === step.args.path &&
      before.root.length === after.root.length + 1)
    return [{ label: "Remove Elements", graph: after }];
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
  throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
}

interface Binding {
  id: string;
  target: Target;
  window: Snapshot["window"];
  sha256: string;
  paths: string[];
  variablePaths: Set<string>;
  initialVariableModels: Map<string, string>;
  states: string[];
  entries: HistoryEntry[];
  recorded: number;
  cursor: number;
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

  async begin(id: string, target: Target, paths: string[], steps: Step[], before: Snapshot) {
    const variablePaths = new Set(steps.filter(isGroupedVariableEdit).map((step) => variablePath(String(step.args.path))));
    const binding: Binding = {
      id, target, paths, variablePaths, initialVariableModels: new Map(), window: before.window, sha256: before.sha256,
      states: [historyFingerprint(before.graph, variablePaths)], entries: [], recorded: 0, cursor: 0, status: "tracking",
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

  async record(id: string, step: Step, before: Graph, after: Graph, receipt: Args) {
    const binding = this.binding;
    if (binding?.id !== id || binding.status !== "tracking") return;
    try {
      const current = binding.states[binding.cursor];
      if (historyFingerprint(before, binding.variablePaths) !== current || (await this.command(binding, "poll")).status !== "tracking")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
      if (typeof receipt.status === "string" && isTriggerPatchNoOp(receipt.status)) {
        if (historyFingerprint(after, binding.variablePaths) !== current) throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
        if (isGroupedVariableEdit(step)) this.recordVariable(binding, variablePath(String(step.args.path)), modelHash.parse(receipt.modelFingerprint));
        binding.recorded++;
        return;
      }
      const transitions = historyTransitions(step, before, after, receipt);
      const latest = transitions[transitions.length - 1];
      const checkedLabel = latest.label === "Grammar Text" && transitions.length === 2 ? transitions[0].label : latest.label;
      if ((await this.command(binding, "check", "undo", checkedLabel)).status !== "checked")
        throw Error("LIVE_TRIGGER_PATCH_HISTORY_EDIT_UNCONFIRMED");
      for (const { graph, ...entry } of transitions) {
        const state = historyFingerprint(graph, binding.variablePaths);
        if (state === binding.states[binding.cursor] && !entry.grammar && !entry.script && !entry.variable)
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAPH_UNCHANGED");
        if (entry.variable) this.recordVariable(binding, entry.variable.path, entry.variable.before);
        binding.entries.push(entry);
        binding.states.push(state);
        binding.cursor++;
      }
      binding.recorded++;
    } catch (error) {
      await this.disable(binding, String(error));
    }
  }

  private recordVariable(binding: Binding, path: string, model: string) {
    if (!binding.initialVariableModels.has(path)) binding.initialVariableModels.set(path, model);
    if (this.variableModel(binding, path, binding.cursor) !== model)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_CHANGED");
  }

  private variableModel(binding: Binding, path: string, cursor: number) {
    for (let i = cursor - 1; i >= 0; i--) {
      const variable = binding.entries[i].variable;
      if (variable?.path === path) return variable.after;
    }
    return binding.initialVariableModels.get(path);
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
  }

  private status(binding: Binding) {
    return {
      status: binding.status, patchId: binding.id, triggerWindowId: binding.window.windowId,
      cursor: binding.cursor, total: binding.entries.length,
      ...(binding.last && { last: binding.last }), ...(binding.error && { error: binding.error }),
    };
  }

  async configure(target: Target, action: "status" | "stop") {
    const binding = this.binding;
    if (!binding) return { status: "inactive" };
    if (![binding.target.windowId, binding.window.windowId].includes(target.windowId) ||
        target.archive.toLowerCase() !== binding.target.archive.toLowerCase())
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    if (action === "stop") await this.stop();
    return this.status(binding);
  }

  private async observe(binding: Binding, cursor: number, verifyVariableModels = false) {
    const current = await this.triggers.snapshot({ ...binding.target, paths: binding.paths });
    if (current.sha256 !== binding.sha256 || current.window.windowId !== binding.window.windowId ||
        current.window.processId !== binding.window.processId ||
        current.window.processStart !== binding.window.processStart)
      throw Error("LIVE_TRIGGER_PATCH_HISTORY_CONTEXT_CHANGED");
    const observed = projectVariables(current.graph, binding.variablePaths);
    if (fingerprint(observed.graph) !== binding.states[cursor]) return false;
    if (verifyVariableModels) {
      for (const path of observed.found) {
        const expected = this.variableModel(binding, path, cursor);
        const panel = await this.triggers.declaration({ ...binding.target, path });
        if (panel.modelFingerprint !== expected) throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_CHANGED");
      }
    }
    return true;
  }

  private async move(binding: Binding, direction: Direction) {
    let completed = 0;
    binding.status = "moving";
    try {
      await this.run(() => withEditorSequenceLease(binding.window, async () => {
        const destination = direction === "undo" ? 0 : binding.states.length - 1;
        if (binding.cursor === destination || !await this.observe(binding, binding.cursor, true))
          throw Error("LIVE_TRIGGER_PATCH_HISTORY_GRAPH_CHANGED");
        while (binding.cursor !== destination) {
          if (binding.stopping) throw Error("LIVE_TRIGGER_PATCH_HISTORY_STOPPED");
          const next = binding.cursor + (direction === "undo" ? -1 : 1);
          const { label, hint, grammar, script, variable } = binding.entries[Math.min(binding.cursor, next)];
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
          const variableTarget = variable && { ...binding.target, path: variable.path };
          if (variable && variableTarget && (await this.triggers.declaration(variableTarget)).modelFingerprint !==
              (direction === "undo" ? variable.after : variable.before))
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_CHANGED");
          if ((await this.command(binding, "step", direction, label)).status !== "submitted")
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_STEP_UNCONFIRMED");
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
          if (variable && variableTarget && (await this.triggers.declaration(variableTarget)).modelFingerprint !==
              (direction === "undo" ? variable.before : variable.after))
            throw Error("LIVE_TRIGGER_PATCH_HISTORY_VARIABLE_UNVERIFIED");
          // A read may settle one GUI update. Never submit the native command again.
          if (!await this.observe(binding, next, next === destination)) {
            await delay(120);
            if (!await this.observe(binding, next, next === destination))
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
      await this.disable(binding, String(error));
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
      if (result.action) await this.move(binding, result.action);
    } catch (error) {
      await this.disable(binding, String(error));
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
