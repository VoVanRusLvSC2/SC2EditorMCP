// Execute an ordered set of guarded edits against the open GUI graph. Journal the next native
// submission before dispatch and reconcile it from readback.

import * as z from "zod/v4";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import type { EditorWindow } from "./desktop.js";
import {
  triggerCustomScriptSetSchema, triggerGrammarSetSchema, triggerHintSetSchema, triggerLocalizedTextSchema,
  triggerLocalizedTextSetSchema, triggerParametersSchema, triggerCreateSchema, type LiveTriggers, type TriggerLibraryHistoryCapture,
} from "./triggers.js";
import type { LiveDocument } from "./document.js";
import { withEditorSequenceLease } from "./editorLease.js";
import {
  commands,
  section,
  triggerPatchSchema,
  triggerStartupSchema,
  triggerGatherWorkersSchema, compilePatchCommands,
  triggerPatchRecoverSchema,
  compileTriggerPatch,
  editedRowStatePaths,
  isTriggerPatchNoOp,
  type Step,
  type Args,
} from "./triggerPatchPlan.js";
import { planTriggerStartup } from "./triggerStartup.js";
import { journal, history, readHistory, type PatchRecord } from "./triggerPatchJournal.js";
import { TriggerPatchHistory, triggerPatchHistorySchema } from "./triggerPatchHistory.js";
import {
  verifyUnrelated,
  observeAcknowledgedInsertion,
  preservesBindingScope,
  receiptIndex,
} from "./triggerPatchGraph.js";
export {
  triggerPatchSchema,
  triggerPatchRecoverSchema,
  compileTriggerPatch,
} from "./triggerPatchPlan.js";
export { observeAcknowledgedInsertion } from "./triggerPatchGraph.js";
const flags = { copiesCreated: 0, reopensMap: false, retryMutation: false, atomicUndo: false };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function summary(r: PatchRecord, pending = true) {
  const active = r.inflight && r.receipts.find((x) => x.step === r.inflight!.index + 1);
  const raw =
    active?.result && typeof active.result === "object" && !Array.isArray(active.result)
      ? (active.result as Args)
      : undefined;
  const operationResult: Args | undefined = raw ? {} : undefined;
  if (raw && operationResult) {
    for (const key of [
      "status",
      "pendingId",
      "phase",
      "recovery",
      "createdAction",
      "createdEvent",
      "createdCondition",
      "nativeLabel",
      "placeholderInserted",
      "nativeTreeVerified",
      "nativeBindingVerified",
      "parameterGraphVerified",
      "parameterVerified",
      "itemIndex",
    ]) {
      const v = raw[key];
      if (typeof v === "string") operationResult[key] = v.slice(0, 2000);
      else if (typeof v === "boolean" || typeof v === "number") operationResult[key] = v;
    }
    if (typeof raw.error === "string") {
      const code = /^(?:Error: )*(?:\{"error":")?(LIVE_[A-Z0-9_]{1,120})(?=$|[" :])/.exec(raw.error)?.[1];
      if (code) operationResult.errorCode = code;
    }
  }
  return {
    status: r.status,
    patchId: r.id,
    ...(pending ? { pendingId: r.id } : {}),
    completed: r.next,
    total: r.steps.length,
    ...(r.inflight ? { inflightStep: r.inflight.index + 1, inflightKind: r.inflight.kind } : {}),
    ...(operationResult ? { operationResult } : {}),
    ...(typeof operationResult?.pendingId === "string"
      ? { nativePendingId: operationResult.pendingId }
      : {}),
    receipts: r.receipts.map((x) => ({ step: x.step, command: x.command, status: x.status })),
    validationRequired: r.validation,
    ...(r.error ? { error: r.error } : {}),
    ...(r.save ? { save: r.save } : {}),
    saved: !!r.save && typeof r.save === "object" && "saved" in r.save ? r.save.saved : false,
    ...flags,
  };
}

/** One process lease, guarded native primitives and a durable cursor; never replay an in-flight step. */
export class LiveTriggerPatches {
  busy = false;
  private closed = false;
  private active?: Promise<unknown>;
  private readonly patchHistory: TriggerPatchHistory;
  constructor(
    private readonly root: string,
    private readonly triggers: LiveTriggers,
    private readonly document: Pick<LiveDocument, "status" | "save" | "listRegions">,
    private readonly enter: <T>(fn: () => Promise<T>) => Promise<T>,
    private readonly blocked: () => boolean,
  ) {
    this.patchHistory = new TriggerPatchHistory(triggers, (work) => this.run(work));
  }
  private async run<T>(fn: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_TRIGGER_PATCH_BUSY");
    this.busy = true;
    const task = Promise.resolve().then(() => this.enter(fn));
    this.active = task;
    try {
      return await task;
    } finally {
      this.busy = false;
      this.active = undefined;
    }
  }
  private target(a: { archive: string; windowId: string }) {
    return { archive: path.resolve(this.root, a.archive), windowId: a.windowId };
  }
  private async checkpoint(r: PatchRecord, w: EditorWindow) {
    await journal.update(w, r);
  }
  private async finish(r: PatchRecord, w: EditorWindow) {
    await history(r);
    await journal.release(w, r.archive, r.id);
    return summary(r, false);
  }
  private rememberAlias(r: PatchRecord, step: Step, args: Args, index: number) {
    if (step.alias)
      r.aliases[step.alias] = {
        path: String(args.path),
        section: section(step),
        group: JSON.stringify(args.groupPath ?? []),
        index,
      };
  }
  createWithHistory(input: z.input<typeof triggerCreateSchema>) {
    return this.run(async () => {
      await this.patchHistory.stop();
      let entry: TriggerLibraryHistoryCapture | undefined;
      const result = await this.triggers.create(input, (capture) => { entry = capture; });
      if (!entry || result.status !== "applied") return result;
      const groupedHistory = await this.patchHistory.trackLibrary(result.planId, input.windowId, entry)
        .catch((error: unknown) => ({ status: "inactive" as const, error: String(error) }));
      return { ...result, groupedHistory };
    });
  }

  async start(input: z.input<typeof triggerPatchSchema>, expectedGraph?: string, expectedSha256?: string) {
    const a = triggerPatchSchema.parse(input);
    return this.startPlan(a, compileTriggerPatch(a), undefined, expectedGraph, expectedSha256);
  }

  gatherWorkers(input: z.input<typeof triggerGatherWorkersSchema>) {
    const { player, regionName, groupPath, ifMissing, ...target } = triggerGatherWorkersSchema.parse(input);
    const a = { ...target, groupHistory: target.groupHistory ?? !target.saveOnComplete };
    const plan = compilePatchCommands(a, [{ tool: "live.trigger.gather_workers", args: { player, regionName, groupPath } }]);
    return this.startPlan(a, plan, ifMissing ? { path: a.path, player, regionName, groupPath } : undefined);
  }

  private startPlan(a: Omit<z.output<typeof triggerPatchSchema>, "script">, plan: ReturnType<typeof compileTriggerPatch>,
    worker?: Parameters<LiveTriggers["findWorkerOrder"]>[1], expectedGraph?: string, expectedSha256?: string) {
    return this.run(async () => {
      if (!worker) await this.patchHistory.stop();
      const target = this.target(a);
      if (worker) {
        // A verified match has no patch to run. Check the journal even on this fast path.
        const found = await this.triggers.findWorkerOrder(target, worker, async window => {
          if (await journal.read(window, target.archive))
            throw Error("LIVE_TRIGGER_PATCH_PENDING_RECOVERY_REQUIRED");
        });
        if (found) return this.currentWorkerOrder(worker, found);
      }
      // When the order is absent, applyPlan checks again under the mutation lease.
      const before = await this.triggers.snapshot({ ...target, paths: plan.paths }, false, editedRowStatePaths(plan.steps));
      if (expectedSha256 && expectedSha256 !== before.sha256) throw Error("LIVE_SEQUENCE_DOCUMENT_CHANGED");
      if (expectedGraph && createHash("sha256").update(JSON.stringify(before.graph)).digest("hex") !== expectedGraph)
        throw Error("LIVE_TRIGGER_PATCH_PREPARATION_CHANGED");
      return this.applyPlan(a, plan, before, { worker });
    });
  }

  private currentWorkerOrder(worker: Parameters<LiveTriggers["findWorkerOrder"]>[1],
    found: NonNullable<Awaited<ReturnType<LiveTriggers["findWorkerOrder"]>>>) {
    return { status: "already_current" as const, ...worker, ...found,
      mapMutation: false, saved: false, parametersVerified: true } as const;
  }

  async startup(input: z.input<typeof triggerStartupSchema>) {
    const a = triggerStartupSchema.parse({ ...input, groupHistory: input.groupHistory ?? !input.saveOnComplete });
    return this.run(async () => {
      const target = this.target(a);
      const before = await this.triggers.snapshot({ ...target, paths: [a.path, ...a.startupTriggers] }, true, [a.path]);
      if (await journal.read(before.window, target.archive))
        throw Error("LIVE_TRIGGER_PATCH_PENDING_RECOVERY_REQUIRED");
      const plan = planTriggerStartup(a, before.graph, before.startupStates);
      if (!plan) return { status: "already_current" as const, path: a.path, startupTriggers: a.startupTriggers,
        startupVerified: true, mapMutation: false, saved: false };
      await this.patchHistory.stop();
      return this.applyPlan(a, plan, before, { startup: a });
    });
  }

  private applyPlan(a: Omit<z.output<typeof triggerPatchSchema>, "script">, plan: ReturnType<typeof compileTriggerPatch>,
    before: Awaited<ReturnType<LiveTriggers["snapshot"]>>, { startup, worker }: {
      startup?: z.output<typeof triggerStartupSchema>; worker?: Parameters<LiveTriggers["findWorkerOrder"]>[1];
    }) {
    const target = this.target(a);
    return withEditorSequenceLease(before.window, async () => {
      if (await journal.read(before.window, target.archive))
        throw Error("LIVE_TRIGGER_PATCH_PENDING_RECOVERY_REQUIRED");
      const rowStatePaths = startup ? [startup.path] : editedRowStatePaths(plan.steps);
      // Reading the Terrain region palette releases the Trigger window's grouped shortcuts.
      // An existing order already exposes its bound region in the native parameter pane.
      const found = worker ? await this.triggers.findWorkerOrder(target, worker) : undefined;
      if (!found && plan.requiredRegions?.length) {
        const regions = await this.document.listRegions(target);
        if (regions.status !== "inspected" || regions.sourceSha256 !== before.sha256 ||
            regions.table.count !== regions.table.rows.length || regions.table.headers[0] !== "Name")
          throw Error("LIVE_TRIGGER_WORKER_REGIONS_UNCONFIRMED");
        for (const name of plan.requiredRegions)
          if (regions.table.rows.filter(row => row[0] === name).length !== 1)
            throw Error("LIVE_TRIGGER_WORKER_REGION_NOT_UNIQUE_OR_MISSING: " + name);
      }
      const fresh = await this.triggers.snapshot({ ...target, paths: plan.paths }, !!startup, rowStatePaths);
      if (fresh.sha256 !== before.sha256 || !same(fresh.graph, before.graph) || (startup && !same(fresh.startupStates, before.startupStates)))
        throw Error("LIVE_TRIGGER_PATCH_PREPARATION_CHANGED");
      if (fresh.graph.missing.some((p) => !plan.future.includes(p)))
        throw Error("LIVE_TRIGGER_PATCH_OWNER_MISSING");
      if (worker) {
        if (found) return this.currentWorkerOrder(worker, found);
        await this.patchHistory.stop();
      }
      if (a.groupHistory && plan.steps.some(step => step.command === "bind" && step.args.literalType === "Text")) {
        const { active, registered } = await this.triggers.mapLocales(target);
        // On the English Editor, stock Undo can replace a translated literal with the English value.
        if (registered.length > 1 && active !== "enUS")
          throw Error("LIVE_TRIGGER_PATCH_LOCALIZED_TEXT_HISTORY_REQUIRES_ENGLISH_OR_SINGLE_LOCALE");
      }
      if (a.groupHistory) {
        for (const step of plan.steps) {
          if (step.command === "localized_text_set") {
            const { path, key, locale } = step.args;
            await this.triggers.prepareLocalizedTriggerText(triggerLocalizedTextSchema.parse({ ...target, path, key, locale }));
          }
        }
      }
      const r: PatchRecord = {
        id: randomUUID(),
        archive: target.archive,
        sha256: fresh.sha256,
        processId: fresh.window.processId,
        processStart: fresh.window.processStart,
        path: a.path,
        paths: plan.paths,
        rowStatePaths,
        steps: plan.steps,
        next: 0,
        saveOnComplete: a.saveOnComplete,
        graph: fresh.graph,
        aliases: {},
        receipts: [],
        validation: [],
        status: "prepared",
      };
      try {
        if (a.groupHistory) await this.patchHistory.begin(r.id, target, r.paths, r.steps, fresh, rowStatePaths);
        await journal.reserve(fresh.window, r);
        const result = await this.execute(target, r, fresh.window, a.groupHistory);
        let startupCheck: { startupVerified?: boolean; startupVerificationError?: string; status?: "needs_validation" } = {};
        if (startup && r.next === r.steps.length && !r.inflight) {
          try {
            const checked = await this.triggers.snapshot({ ...target, paths: r.paths }, true, r.rowStatePaths);
            startupCheck = { startupVerified: !planTriggerStartup(startup, checked.graph, checked.startupStates) };
          }
          catch (error) { startupCheck = { startupVerified: false, startupVerificationError: String(error) }; }
          if (!startupCheck.startupVerified && result.status === "applied") startupCheck.status = "needs_validation";
        }
        if (a.groupHistory && r.next === r.steps.length && !r.inflight &&
            (r.status === "applied" || r.status === "needs_validation")) {
          const groupedHistory = await this.patchHistory.finish(r.id, r.steps.length);
          return { ...result, ...startupCheck, groupedHistory };
        }
        if (a.groupHistory) await this.patchHistory.stop();
        return { ...result, ...startupCheck };
      } catch (error) {
        if (a.groupHistory) await this.patchHistory.stop();
        throw error;
      }
    });
  }
  private async arguments(target: { archive: string; windowId: string }, r: PatchRecord, s: Step, groupHistory: boolean, detailHash?: string) {
    const spec = commands[s.command],
      args: Args = { ...s.args, ...target };
    if (spec.tree) {
      const page = await this.triggers.tree(target);
      args.expectedTreeHash = page.tree.fingerprint;
    }
    if (s.command === "localized_text_set") {
      const textTarget = triggerLocalizedTextSchema.parse({ ...target, path: args.path, key: args.key, locale: args.locale });
      const current = groupHistory ? await this.triggers.localizedTriggerText(textTarget)
        : await this.triggers.prepareLocalizedTriggerText(textTarget);
      args.expectedLocalizedTextHash = current.textFingerprint;
    }
    if (spec.hint) {
      const hintTarget = { ...target, path: String(args.path) };
      const current = await this.triggers.hint(hintTarget);
      args.expectedHintHash = current.hintFingerprint;
      if (groupHistory && current.text !== args.text) {
        const canRestore = triggerHintSetSchema.shape.text.safeParse(current.text).success;
        const sameLabel = (current.text || "(None)") === (args.text || "(None)");
        if (!canRestore || sameLabel) throw Error("LIVE_TRIGGER_PATCH_HINT_HISTORY_VALUE_UNSUPPORTED");
      }
    }
    if (spec.grammar) {
      const current = await this.triggers.grammar({ ...target, path: String(args.path) });
      args.expectedGrammarHash = current.grammarFingerprint;
    }
    if (spec.sourceCode) {
      const current = await this.triggers.customScript({ ...target, path: String(args.path) });
      args.expectedScriptHash = current.scriptFingerprint;
    }
    if (spec.triggerState) {
      const current = await this.triggers.triggerState({ ...target, path: String(args.path) });
      args.expectedStateHash = current.stateFingerprint;
    }
    if (spec.declaration) {
      const a = {
        ...target,
        path: String(args.path),
        ...(args.view ? { view: args.view } : {}),
        ...(args.member ? { member: args.member } : {}),
      };
      const panel = await this.triggers.declaration(
        a as Parameters<LiveTriggers["declaration"]>[0],
      );
      if (groupHistory && s.command === "declaration_set" && args.view === "parameter" && args.field === "subtype") {
        const type = panel.controls.find(control => control.id === 500)?.text;
        const subtype = panel.controls.find(control => control.id === (type === "- Game Link" ? 502 : 501));
        const defaultValue = panel.controls.find(control => control.id === 531 && control.type === "Button");
        if (subtype?.text !== String(args.value).trim() && defaultValue?.checkState !== 0)
          throw Error("LIVE_TRIGGER_PATCH_PARAMETER_SUBTYPE_REQUIRES_DEFAULT_OFF");
      }
      args.expectedDeclarationHash = panel.declarationFingerprint;
    }
    if (s.command === "member_delete" ||
        (s.command === "member_create" && (args.kind === "preset_value" || args.kind === "record_field"))) {
      const members = await this.triggers.memberList({
        ...target, path: String(args.path), kind: args.kind as Parameters<LiveTriggers["memberList"]>[0]["kind"],
      });
      args.expectedDetailHash = members.detailFingerprint;
    } else if (spec.detail && spec.parameter && !s.indexRef && detailHash) {
      // Parameters reselects the exact path and validates this step's snapshot before opening a dialog.
      args.expectedDetailHash = detailHash;
    } else if (spec.detail || s.indexRef) {
      const body = await this.triggers.details({
        ...target,
        path: String(args.path),
        section: section(s) as "actions" | "events" | "conditions",
        ...(args.groupPath ? { groupPath: args.groupPath as number[] } : {}),
        limit: 32,
      });
      if (spec.detail) args.expectedDetailHash = body.detailFingerprint;
      if (s.indexRef) {
        if (s.indexRef.name === "last")
          args[s.indexRef.field] =
            "totalActions" in body
              ? body.totalActions
              : "totalEvents" in body
                ? body.totalEvents
                : body.totalConditions;
        else {
          const alias = r.aliases[s.indexRef.name];
          if (
            !alias ||
            alias.path !== args.path ||
            alias.section !== section(s) ||
            alias.group !== JSON.stringify(args.groupPath ?? [])
          )
            throw Error("LIVE_TRIGGER_PATCH_ALIAS_SCOPE_CHANGED");
          args[s.indexRef.field] = alias.index;
        }
      }
    }
    if (spec.parameter) {
      const p = await this.triggers.parameters({
        archive: target.archive,
        windowId: target.windowId,
        path: args.path,
        section: args.section,
        itemIndex: args.itemIndex,
        ...(args.groupPath ? { groupPath: args.groupPath } : {}),
        ...(args.parameterPath ? { parameterPath: args.parameterPath } : {}),
        expectedDetailHash: args.expectedDetailHash,
        offset: 0,
        limit: 32,
      } as Parameters<LiveTriggers["parameters"]>[0]);
      args.expectedParameterHash = p.parameterFingerprint;
      if (groupHistory && s.command === "bind" && args.type === "Boolean" && args.source === "function") {
        const choices = await this.triggers.bindingOptions({
          ...target, path: p.path, section: p.section, itemIndex: p.itemIndex,
          groupPath: args.groupPath as number[] | undefined,
          parameterPath: args.parameterPath as number[] | undefined,
          parameterIndex: Number(args.parameterIndex),
          expectedDetailHash: p.detailFingerprint,
          expectedParameterHash: p.parameterFingerprint,
          type: "Boolean", source: "function", query: String(args.name),
        });
        if (choices.status !== "inspected" || !("items" in choices)) {
          throw Error("LIVE_TRIGGER_PATCH_BOOLEAN_FUNCTION_CHOICES_UNAVAILABLE: " +
            ("error" in choices ? String(choices.error) : choices.status));
        }
        const matches = choices.items.filter(({ name, origin }) =>
          name === args.name && (args.origin === undefined || origin === args.origin));
        if (matches.length !== 1 || choices.nextOffset !== null)
          throw Error("LIVE_TRIGGER_PATCH_BOOLEAN_FUNCTION_CHOICE_UNCONFIRMED");
      }
    }
    return spec.schema.parse(args) as Args;
  }
  private async execute(
    target: { archive: string; windowId: string },
    r: PatchRecord,
    w: EditorWindow,
    groupHistory = false,
  ) {
    try {
      for (; r.next < r.steps.length;) {
        const hashes = new Map<string, string>();
        const current = await this.triggers.snapshot({ ...target, paths: r.paths }, false, r.rowStatePaths, hashes);
        if (current.sha256 !== r.sha256 || !same(current.graph, r.graph))
          throw Error("LIVE_TRIGGER_PATCH_CURRENT_GRAPH_CHANGED");
        const step = r.steps[r.next],
          args = await this.arguments(target, r, step, groupHistory, hashes.get(String(step.args.path)));
        r.status = "running";
        r.inflight = { index: r.next, args, kind: "mutation" };
        await this.checkpoint(r, w);
        let result: unknown;
        if (groupHistory && step.command === "hint_set")
          result = await this.triggers.hintSet(triggerHintSetSchema.parse(args), r.id);
        else if (step.command === "localized_text_set")
          result = await this.triggers.localizedTriggerTextSet(triggerLocalizedTextSetSchema.parse(args), groupHistory ? r.id : undefined);
        else if (groupHistory && step.command === "grammar_set")
          result = await this.triggers.grammarSet(triggerGrammarSetSchema.parse(args), { token: r.id, paths: r.paths });
        else if (groupHistory && step.command === "custom_script_set")
          result = await this.triggers.customScriptSet(triggerCustomScriptSetSchema.parse(args), r.paths);
        else
          result = await (this.triggers[commands[step.command].method] as (a: unknown) => Promise<unknown>).call(this.triggers, args);
        const receipt = z.object({ status: z.string() }).passthrough().parse(result);
        const { grammarHistory, scriptHistory, ...resultWithoutHistory } = receipt;
        r.receipts.push({
          step: r.next + 1,
          command: step.command,
          status: receipt.status,
          result: grammarHistory || scriptHistory ? resultWithoutHistory : result,
        });
        const noOp = isTriggerPatchNoOp(receipt.status);
        if (!noOp && !["applied", "needs_parameters", "needs_validation"].includes(receipt.status)) {
          r.status =
            receipt.status === "unknown" || receipt.status === "pending_native"
              ? "unknown"
              : "stopped";
          const stoppedMove = step.command === "move" && receipt.phase === "paste_unavailable" &&
            receipt.nativeTreeVerified === true && receipt.clipboardRestored === true;
          const stoppedCreate = step.command === "new_declaration" && receipt.submitted === false && receipt.mapMutation === false;
          if (receipt.status === "stopped" && (stoppedMove || stoppedCreate)) {
            await this.checkpoint(r, w);
            const fresh = await this.triggers.snapshot({ ...target, paths: r.paths }, false, r.rowStatePaths);
            if (fresh.sha256 === r.sha256 && same(fresh.graph, r.graph)) {
              r.inflight = undefined;
              r.error = stoppedMove ? "LIVE_TRIGGER_TRANSFER_PASTE_UNAVAILABLE" : String(receipt.reason);
              await this.checkpoint(r, w);
              return this.finish(r, w);
            }
          }
          await this.checkpoint(r, w);
          return summary(r);
        }
        // Persist the native acknowledgment before making another editor call.
        await this.checkpoint(r, w);
        const after = await this.triggers.snapshot({ ...target, paths: r.paths }, false, r.rowStatePaths);
        if (after.sha256 !== r.sha256) throw Error("LIVE_TRIGGER_PATCH_ARCHIVE_CHANGED");
        if (noOp && !same(r.graph, after.graph)) throw Error("LIVE_TRIGGER_PATCH_NO_OP_GRAPH_CHANGED");
        verifyUnrelated(r.graph, after.graph, step);
        if (step.alias) {
          const index =
            receiptIndex(receipt) ??
            observeAcknowledgedInsertion(r.graph, after.graph, step, args, receipt)?.index;
          if (index === undefined) throw Error("LIVE_TRIGGER_PATCH_INSERT_INDEX_UNCONFIRMED");
          this.rememberAlias(r, step, args, index);
        }
        if (["needs_parameters", "needs_validation"].includes(receipt.status))
          r.validation.push(r.next + 1);
        if (["edit", "move"].includes(step.command)) r.aliases = {};
        const prior = r.graph;
        r.graph = after.graph;
        r.next++;
        r.inflight = undefined;
        await this.checkpoint(r, w);
        if (groupHistory) await this.patchHistory.record(r.id, step, prior, r.graph, receipt);
      }
      if (r.validation.length) {
        r.status = "needs_validation";
        await this.checkpoint(r, w);
        return this.finish(r, w);
      }
      if (r.saveOnComplete) {
        const before = await this.document.status(target);
        if (before.sha256 !== r.sha256) throw Error("LIVE_TRIGGER_PATCH_ARCHIVE_CHANGED");
        r.inflight = { index: r.next, args: { expectedSha256: before.sha256 }, kind: "save" };
        await this.checkpoint(r, w);
        r.save = await this.document.save({ ...target, expectedSha256: before.sha256 });
        const saved = z.object({ status: z.string() }).passthrough().parse(r.save);
        if (!["saved", "already_clean"].includes(saved.status)) {
          r.status = "unknown";
          await this.checkpoint(r, w);
          return summary(r);
        }
        r.inflight = undefined;
      }
      r.status = "applied";
      await this.checkpoint(r, w);
      return this.finish(r, w);
    } catch (error) {
      r.status = r.inflight ? "unknown" : "stopped";
      r.error = String(error);
      await this.checkpoint(r, w);
      return summary(r);
    }
  }
  private async observeAcknowledgedLiteralBinding(
    target: { archive: string; windowId: string },
    args: Args,
    receipt: Args,
  ) {
    // Match exact scalar labels. Text previews and named references can hide differences.
    if (
      args.source !== "value" ||
      (typeof args.value !== "number" && typeof args.value !== "boolean") ||
      receipt.status !== "applied" ||
      receipt.nativeBindingVerified !== true || receipt.parameterGraphVerified !== true ||
      receipt.path !== args.path || receipt.section !== args.section || receipt.source !== args.source ||
      receipt.itemIndex !== args.itemIndex || receipt.parameterIndex !== args.parameterIndex ||
      !same(receipt.groupPath ?? [], args.groupPath ?? []) ||
      !same(receipt.parameterPath ?? [], args.parameterPath ?? []) ||
      typeof receipt.nativeLabel !== "string" || receipt.nativeLabel === receipt.previousValue ||
      typeof receipt.parameterFingerprint !== "string" || receipt.parameterFingerprint === args.expectedParameterHash
    )
      return;
    const index = Number(args.parameterIndex);
    const query = triggerParametersSchema.safeParse({
      ...target, path: args.path, section: args.section, itemIndex: args.itemIndex,
      groupPath: args.groupPath, parameterPath: args.parameterPath,
      expectedDetailHash: receipt.detailFingerprint, offset: index - 1, limit: 1,
    });
    if (!query.success) return;

    try {
      const current = await this.triggers.parameters(query.data);
      const parameter = current.parameters[0];
      if (current.detailFingerprint === receipt.detailFingerprint &&
          current.parameterFingerprint === receipt.parameterFingerprint &&
          parameter?.index === index && !parameter.hasChildren && parameter.text === receipt.nativeLabel)
        return { kind: "acknowledged_literal_binding", index };
    } catch {
      // The original edit already ran. An unavailable observation leaves it pending.
    }
  }
  async recover(input: z.input<typeof triggerPatchRecoverSchema>) {
    const a = triggerPatchRecoverSchema.parse(input);
    return this.run(async () => {
      const target = this.target(a),
        before = await this.triggers.snapshot({ ...target, paths: [] });
      return withEditorSequenceLease(before.window, async () => {
        const active = await journal.read(before.window, target.archive),
          r = active?.id === a.patchId ? active : await readHistory(a.patchId);
        if (
          r.archive.toLowerCase() !== target.archive.toLowerCase() ||
          r.processId !== before.window.processId ||
          r.processStart !== before.window.processStart
        )
          throw Error("LIVE_TRIGGER_PATCH_CONTEXT_CHANGED");
        if (active?.id !== r.id) return { ...summary(r, false), history: true };
        if (!r.inflight && ["applied", "needs_validation"].includes(r.status))
          return this.finish(r, before.window);
        const observed = await this.triggers.snapshot({ ...target, paths: r.paths }, false, r.rowStatePaths),
          unchanged = observed.sha256 === r.sha256 && same(observed.graph, r.graph);
        if (a.action === "inspect")
          return { ...summary(r), currentGraphMatches: unchanged, replayAllowed: false };
        if (a.action === "release") {
          await history(r);
          await journal.release(before.window, r.archive, r.id);
          return { ...summary(r, false), released: true, unresolvedMutation: !!r.inflight };
        }
        if (
          r.inflight?.kind === "mutation" &&
          r.inflight.index === r.next &&
          observed.sha256 === r.sha256
        ) {
          const ack = r.receipts.at(-1),
            step = r.steps[r.next];
          if (
            ack?.step === r.next + 1 &&
            ack.command === step.command &&
            ack.result &&
            typeof ack.result === "object" &&
            !Array.isArray(ack.result)
          ) {
            const args = r.inflight.args, receipt = ack.result as Args;
            const insertion = observeAcknowledgedInsertion(r.graph, observed.graph, step, args, receipt);
            const binding = step.command === "bind" && preservesBindingScope(r.graph, observed.graph, args)
              ? await this.observeAcknowledgedLiteralBinding(target, args, receipt)
              : undefined;
            if (binding) {
              const confirmed = await this.triggers.snapshot({ ...target, paths: r.paths }, false, r.rowStatePaths);
              if (confirmed.sha256 !== r.sha256 || !same(confirmed.graph, observed.graph))
                throw Error("LIVE_TRIGGER_PATCH_CURRENT_GRAPH_CHANGED");
            }
            if (insertion || binding) {
              if (insertion) this.rememberAlias(r, step, args, insertion.index);
              ack.result = {
                ...receipt,
                recoveryObservation: insertion ? { kind: "acknowledged_insertion", ...insertion } : binding,
              };
              if (ack.status === "needs_parameters" && !r.validation.includes(r.next + 1))
                r.validation.push(r.next + 1);
              r.graph = observed.graph;
              r.next++;
              r.inflight = undefined;
              r.error = undefined;
              await this.checkpoint(r, before.window);
              return this.execute(target, r, before.window);
            }
          }
        }
        if (r.inflight)
          return {
            ...summary(r),
            currentGraphMatches: unchanged,
            recovery:
              "An in-flight native edit is retained. Inspect/recover that original operation; it will never be repeated by this patch.",
            replayAllowed: false,
          };
        if (!unchanged) throw Error("LIVE_TRIGGER_PATCH_CURRENT_GRAPH_CHANGED");
        r.error = undefined;
        return this.execute(target, r, before.window);
      });
    });
  }
  async close() {
    this.closed = true;
    try { await this.active; }
    finally { await this.patchHistory.close(); }
  }
  configureHistory(input: z.input<typeof triggerPatchHistorySchema>) {
    const a = triggerPatchHistorySchema.parse(input);
    return this.patchHistory.configure(this.target(a), a.action);
  }
}
