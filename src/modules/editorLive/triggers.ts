// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { ComponentTransfer } from "./componentTransfer.js";
import { type EditorWindow } from "./desktop.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { withEditorLease } from "./editorLease.js";
import { liveFileDigest } from "./identity.js";
import { WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import type { LiveRuntimeFactory } from "./runtime.js";
import { type ChoiceDialogRequest, type TriggerChoiceKind } from "./triggerChoice.js";
import { resolveTriggerContext } from "./triggerContext.js";
import {
  FullTree,
  PreparedLibrary,
  Target,
  TriggerLibraryHistoryCapture,
  TriggerPickerKind,
  WorkerOrder,
  triggerAppendActionSchema,
  triggerAppendConditionSchema,
  triggerAppendEventSchema,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerCatalogSchema,
  triggerCreateSchema,
  triggerCustomScriptSchema,
  triggerCustomScriptSetSchema,
  triggerDeclarationDeleteSchema,
  triggerDetailsSchema,
  triggerGrammarSchema,
  triggerGrammarSetSchema,
  triggerGraphEditSchema,
  triggerHintSchema,
  triggerHintSetSchema,
  triggerLocalizedTextKeySchema,
  triggerLocalizedTextSchema,
  triggerLocalizedTextSetSchema,
  triggerMoveRecoverySchema,
  triggerMoveSchema,
  triggerParametersSchema,
  triggerPickerSchema,
  triggerPrepareSchema,
  triggerRenameSchema,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
  triggerSetIntegerSchema,
  triggerSetPeriodicSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRealSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetUnitSchema,
  triggerSetWaitSchema,
  triggerStartupInspectSchema,
  triggerStateSchema,
  triggerStateSetSchema,
  triggerTargetSchema,
  triggerTreeSchema,
  triggerUsageLookupSchema,
  triggerUsageSchema,
  triggerVerifySchema,
  workerActionName,
  workerCaptionMatches,
  workerParametersMatch,
} from "./triggerContracts.js";
import {
  triggerDeclarationRenameSchema,
  triggerDeclarationSchema,
  triggerDeclarationSetSchema,
  triggerNewDeclarationSchema,
  type DeclarationContext,
} from "./triggerDeclaration.js";
import {
  triggerMemberCreateSchema,
  triggerMemberDeleteSchema,
  triggerMemberListSchema,
  triggerMemberVerifySchema,
} from "./triggerMembers.js";
import type { Graph } from "./triggerPatchGraph.js";
import {
  triggerChildren,
  triggerNestedFields,
  triggerSectionLabel,
  verifyGraphEdit,
  type RowFlagScope,
} from "./triggerPaths.js";
import type { StartupTriggerFlags } from "./triggerStartup.js";
import {
  readTriggerTreePage,
  readTriggerTreePages,
  searchTriggerTree,
} from "./triggerTreePages.js";
export {
  TriggerLibraryHistoryCapture,
  triggerAppendActionSchema,
  triggerAppendConditionSchema,
  triggerAppendEventSchema,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerCatalogSchema,
  triggerCreateSchema,
  triggerCustomScriptSchema,
  triggerCustomScriptSetSchema,
  triggerDeclarationDeleteSchema,
  triggerDetailsSchema,
  triggerGrammarSchema,
  triggerGrammarSetSchema,
  triggerGraphEditSchema,
  triggerHintSchema,
  triggerHintSetSchema,
  triggerLocalizedTextKeySchema,
  triggerLocalizedTextSchema,
  triggerLocalizedTextSetSchema,
  triggerMoveRecoverySchema,
  triggerMoveSchema,
  triggerParametersSchema,
  triggerPickerSchema,
  triggerPrepareSchema,
  triggerRenameSchema,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
  triggerSetIntegerSchema,
  triggerSetPeriodicSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRealSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetUnitSchema,
  triggerSetWaitSchema,
  triggerStartupInspectSchema,
  triggerStateSchema,
  triggerStateSetSchema,
  triggerTargetSchema,
  triggerTreeSchema,
  triggerUsageLookupSchema,
  triggerUsageSchema,
  triggerVerifySchema,
} from "./triggerContracts.js";

/** Add a self-contained GUI library through the current document's original importer.
 * Existing map graphs are never exported to another map or replaced offline.
 */
import * as triggerDefinitions from "./triggerDefinitions.js";
import type * as triggerGraphEdits from "./triggerGraphEdits.js";
import type * as triggerInsertion from "./triggerInsertion.js";
import * as triggerInspection from "./triggerInspection.js";
import * as triggerLibraryImport from "./triggerLibraryImport.js";
import type * as triggerParameterEdits from "./triggerParameterEdits.js";
export class LiveTriggers {
  private triggerParameterEditsContext(): triggerParameterEdits.TriggerParameterEditsContext {
    return {
      archive: this.archive.bind(this),
      desktop: this.desktop,
      moduleTree: this.moduleTree.bind(this),
      pause: this.pause,
      run: this.run.bind(this),
      selectItemParameters: this.selectItemParameters.bind(this),
      selectTrigger: this.selectTrigger.bind(this),
      window: this.window.bind(this),
    };
  }
  private triggerGraphEditsContext(): triggerGraphEdits.TriggerGraphEditsContext {
    return {
      archive: this.archive.bind(this),
      bindingImpl: this.bindingImpl.bind(this),
      desktop: this.desktop,
      fullTree: this.fullTree.bind(this),
      moduleTree: this.moduleTree.bind(this),
      pause: this.pause,
      run: this.run.bind(this),
      selectItemParameters: this.selectItemParameters.bind(this),
      selectTrigger: this.selectTrigger.bind(this),
      window: this.window.bind(this),
    };
  }
  private triggerInsertionContext(): triggerInsertion.TriggerInsertionContext {
    return {
      archive: this.archive.bind(this),
      desktop: this.desktop,
      fullTree: this.fullTree.bind(this),
      moduleTree: this.moduleTree.bind(this),
      pause: this.pause,
      prepareTriggerPicker: this.prepareTriggerPicker.bind(this),
      run: this.run.bind(this),
      selectItemParameters: this.selectItemParameters.bind(this),
      selectTrigger: this.selectTrigger.bind(this),
      window: this.window.bind(this),
    };
  }
  private triggerLibraryImportContext(): triggerLibraryImport.TriggerLibraryImportContext {
    return {
      applyImpl: this.applyImpl.bind(this),
      archive: this.archive.bind(this),
      desktop: this.desktop,
      factory: this.factory,
      nativeGraph: this.nativeGraph.bind(this),
      pause: this.pause,
      plans: this.plans,
      prepareImpl: this.prepareImpl.bind(this),
      readImportedLibrary: this.readImportedLibrary.bind(this),
      restoreImportedLibrary: this.restoreImportedLibrary.bind(this),
      roots: this.roots.bind(this),
      run: this.run.bind(this),
      window: this.window.bind(this),
      workspace: this.workspace,
    };
  }
  private triggerInspectionContext(): triggerInspection.TriggerInspectionContext {
    return {
      archive: this.archive.bind(this),
      dependencyTree: this.dependencyTree,
      desktop: this.desktop,
      fullTree: this.fullTree.bind(this),
      moduleTree: this.moduleTree.bind(this),
      nativeGraph: this.nativeGraph.bind(this),
      pause: this.pause,
      run: this.run.bind(this),
      selectItemParameters: this.selectItemParameters.bind(this),
      selectTrigger: this.selectTrigger.bind(this),
      selectTriggerFromTree: this.selectTriggerFromTree.bind(this),
      selectedTriggerState: this.selectedTriggerState.bind(this),
      triggerRowsWithFlags: this.triggerRowsWithFlags.bind(this),
      window: this.window.bind(this),
    };
  }
  private triggerDefinitionsContext(): triggerDefinitions.TriggerDefinitionsContext {
    return {
      archive: this.archive.bind(this),
      declarationOperation: this.declarationOperation.bind(this),
      definitionField: this.definitionField.bind(this),
      dependencyDefinitions: this.dependencyDefinitions.bind(this),
      desktop: this.desktop,
      fullTree: this.fullTree.bind(this),
      nativeGrammar: this.nativeGrammar.bind(this),
      nativeGraph: this.nativeGraph.bind(this),
      nativeHint: this.nativeHint.bind(this),
      nativeLocalizedTriggerText: this.nativeLocalizedTriggerText.bind(this),
      nativeUsage: this.nativeUsage.bind(this),
      pause: this.pause,
      readScript: this.readScript.bind(this),
      readScriptCode: this.readScriptCode.bind(this),
      readScriptMode: this.readScriptMode.bind(this),
      readTriggerState: this.readTriggerState.bind(this),
      run: this.run.bind(this),
      selectTrigger: this.selectTrigger.bind(this),
      selectedTriggerState: this.selectedTriggerState.bind(this),
      window: this.window.bind(this),
    };
  }

  busy = false;
  private closed = false;
  private pending?: Promise<unknown>;
  private readonly plans = new Map<string, PreparedLibrary>();
  private readonly dependencyTree: { current?: { window: EditorWindow; tree: FullTree } } = {};
  constructor(
    private readonly workspace: Workspace,
    private readonly factory: () => LiveRuntimeFactory | undefined,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {}
  capabilities() {
    return {
      backend: "original_trigger_library_import",
      tools: [
        "live.trigger.inspect",
        "live.trigger.prepare",
        "live.trigger.create",
        "live.trigger.income",
        "live.trigger.catalog",
        "live.trigger.apply",
        "live.trigger.verify",
        "live.trigger.release",
        "live.trigger.tree",
        "live.trigger.usage",
        "live.trigger.state",
        "live.trigger.state_set",
        "live.trigger.declaration_delete",
        "live.trigger.hint",
        "live.trigger.hint_set",
        "live.trigger.grammar",
        "live.trigger.grammar_set",
        "live.trigger.custom_script",
        "live.trigger.custom_script_set",
        "live.trigger.rename",
        "live.trigger.append_action",
        "live.trigger.details",
        "live.trigger.set_wait",
        "live.trigger.append_event",
        "live.trigger.append_condition",
        "live.trigger.picker_choices",
        "live.trigger.binding_options",
        "live.trigger.bind",
        "live.trigger.edit",
        "live.trigger.move",
        "live.trigger.move_recover",
        "live.trigger.declaration",
        "live.trigger.declaration_set",
        "live.trigger.new_declaration",
        "live.trigger.declaration_rename",
        "live.trigger.member_create",
        "live.trigger.member_list",
        "live.trigger.member_verify",
        "live.trigger.append_numeric",
        "live.trigger.append_configured",
        "live.trigger.configure",
        "live.trigger.set_periodic",
        "live.trigger.localized_text_key",
        "live.trigger.parameters",
        "live.trigger.set_real",
        "live.trigger.set_integer",
        "live.trigger.set_unit",
        "live.trigger.set_point",
        "live.trigger.set_region",
        "live.trigger.set_game_link",
      ],
      scope:
        "Create self-contained GUI libraries, ordinary declarations/triggers and local/function parameters; edit compatible declaration fields, custom function bodies and nested actions/events/conditions; bind native compatible sources and delete/reorder/transfer same-trigger subtrees",
      copiesCreated: 0,
      reopensMap: false,
      savesMap: false,
      limits:
        "1 MiB; Core GUI references; up to 32 exact live Game Links; English embedded names; 4 prepared libraries for 10 minutes",
      unsupported: [
        "Atomic whole map-root/library replacement, comprehensive reference/use migration and callback signatures; parameter source/type/option choices are limited to compatible enabled original controls; reference semantics require generated-code verification",
        "Custom Script",
        "Map-instance references",
        "Non-name localization and translated strings",
      ],
      evidence:
        "Original re-export verifies the new library separately from native compile, runtime and gameplay",
    };
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_TRIGGER_WORKFLOW_BUSY");
    this.busy = true;
    const task = work();
    this.pending = task;
    try {
      return await task;
    } finally {
      this.pending = undefined;
      this.busy = false;
    }
  }
  private async archive(file: string) {
    const archive = path.resolve(this.workspace.root, file),
      stat = await fs.lstat(archive);
    if (
      !/\.(SC2Map|SC2Mod)$/i.test(archive) ||
      archive.startsWith("\\\\") ||
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > 1024 ** 3 ||
      path.resolve(await fs.realpath(archive)).toLowerCase() !== archive.toLowerCase()
    )
      throw Error("LIVE_TRIGGER_LOCAL_ARCHIVE_REQUIRED");
    return { archive, sha256: await liveFileDigest(archive) };
  }
  private async window(target: Target, previous?: EditorWindow) {
    let w = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((w) => w.windowId === target.windowId);
    if (w && !previous && !w.title.startsWith("Triggers - [")) {
      w = await resolveTriggerContext(this.desktop, target, this.pause);
      // Subsequent readback stays on this exact module. Never reopen a
      // disappeared native module while recovering an uncertain submission.
      target.windowId = w.windowId;
    }
    if (
      !w ||
      !w.enabled ||
      !w.title.startsWith("Triggers - [") ||
      !(await currentDocumentMatches(this.desktop, w, target.archive)) ||
      (previous && (w.processId !== previous.processId || w.processStart !== previous.processStart))
    )
      throw Error("LIVE_TRIGGER_EXACT_WINDOW_REQUIRED");
    return w;
  }
  private async roots(w: EditorWindow) {
    return triggerInspection.roots(this.triggerInspectionContext(), w);
  }
  private async moduleTree(w: EditorWindow, id: number, additionalIds: readonly number[] = []) {
    return triggerInspection.moduleTree(this.triggerInspectionContext(), w, id, additionalIds);
  }
  private fullTree(w: EditorWindow) {
    return triggerInspection.fullTree(this.triggerInspectionContext(), w);
  }
  private async dependencyDefinitions(window: EditorWindow, expected?: string) {
    return triggerInspection.dependencyDefinitions(
      this.triggerInspectionContext(),
      window,
      expected,
    );
  }
  private async triggerRowsWithFlags(
    window: EditorWindow,
    detail: FullTree,
    nested = false,
    groupIndex?: number,
  ) {
    return triggerInspection.triggerRowsWithFlags(
      this.triggerInspectionContext(),
      window,
      detail,
      nested,
      groupIndex,
    );
  }
  private async nativeGraph(
    window: EditorWindow,
    paths: readonly string[],
    startupStates?: StartupTriggerFlags[],
    rowStatePaths: readonly RowFlagScope[] = [],
    detailHashes?: Map<string, string>,
  ): Promise<Graph> {
    return triggerInspection.nativeGraph(
      this.triggerInspectionContext(),
      window,
      paths,
      startupStates,
      rowStatePaths,
      detailHashes,
    );
  }
  /** Complete visible GUI graphs for a journalled current-document operation. */
  snapshot(
    input: Target & { paths: string[] },
    readStartupStates = false,
    rowStatePaths: readonly RowFlagScope[] = [],
    detailHashes?: Map<string, string>,
  ) {
    return triggerInspection.snapshot(
      this.triggerInspectionContext(),
      input,
      readStartupStates,
      rowStatePaths,
      detailHashes,
    );
  }
  private async selectTrigger(
    w: EditorWindow,
    path: string,
    groupName: "Actions" | "Events" | "Conditions" | null = "Actions",
    groupPath: readonly number[] = [],
    expectedDetailHash?: string,
  ) {
    return triggerInspection.selectTrigger(
      this.triggerInspectionContext(),
      w,
      path,
      groupName,
      groupPath,
      expectedDetailHash,
    );
  }
  private async selectTriggerFromTree(
    w: EditorWindow,
    left: FullTree,
    path: string,
    groupName: "Actions" | "Events" | "Conditions" | null,
    groupPath: readonly number[] = [],
    expectedDetailHash?: string,
  ) {
    return triggerInspection.selectTriggerFromTree(
      this.triggerInspectionContext(),
      w,
      left,
      path,
      groupName,
      groupPath,
      expectedDetailHash,
    );
  }
  async findWorkerOrder(
    target: Target,
    order: WorkerOrder,
    guard?: (window: EditorWindow) => Promise<void>,
  ) {
    return this.run(async () => {
      const archive = await this.archive(target.archive);
      const w = await this.window({ ...target, archive: archive.archive });
      return withEditorLease(w, async () => {
        await guard?.(w);
        const selected = await this.selectTrigger(w, order.path, "Actions", order.groupPath);
        const { detail, group } = selected;
        const matches = triggerChildren(detail.items, group).filter((row) =>
          workerCaptionMatches(row.text, order.player, order.regionName),
        );
        if (!matches.length) return;
        if (matches.length > 1) throw Error("LIVE_TRIGGER_WORKER_ORDER_MULTIPLE_MATCHES");
        const row = matches[0];
        const panel = await this.selectItemParameters(
          w,
          triggerParametersSchema.parse({
            ...target,
            path: order.path,
            groupPath: order.groupPath,
            section: "actions",
            itemIndex: row.index,
            expectedDetailHash: detail.fingerprint,
          }),
          selected,
        );
        const parameters = triggerChildren(panel.parameters.items, panel.parameterGroup);
        if (
          panel.item.text !== row.text ||
          !workerParametersMatch(panel.root.text, parameters, order.player, order.regionName)
        )
          throw Error("LIVE_TRIGGER_WORKER_ORDER_PARAMETERS_UNCONFIRMED");
        const groupIndex = panel.detail.items.indexOf(panel.group);
        const flags = await this.triggerRowsWithFlags(
          w,
          panel.detail,
          !!order.groupPath?.length,
          groupIndex,
        );
        if (!flags[panel.detail.items.indexOf(panel.item)]?.enabled)
          throw Error("LIVE_TRIGGER_WORKER_ORDER_DISABLED");
        if ((await this.archive(archive.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return { itemIndex: row.index, nativeLabel: row.text };
      });
    });
  }
  async details(input: z.input<typeof triggerDetailsSchema>) {
    return triggerInspection.details(this.triggerInspectionContext(), input);
  }
  private async selectItemParameters(
    w: EditorWindow,
    args: z.infer<typeof triggerParametersSchema>,
    selection?: Awaited<ReturnType<LiveTriggers["selectTrigger"]>>,
  ) {
    return triggerInspection.selectItemParameters(
      this.triggerInspectionContext(),
      w,
      args,
      selection,
    );
  }
  async parameters(input: z.input<typeof triggerParametersSchema>) {
    return triggerInspection.parameters(this.triggerInspectionContext(), input);
  }
  async setReal(input: z.input<typeof triggerSetRealSchema>) {
    return this.setNumber(triggerSetRealSchema.parse(input), "real");
  }
  async setInteger(input: z.input<typeof triggerSetIntegerSchema>) {
    return this.setNumber(triggerSetIntegerSchema.parse(input), "integer");
  }
  private async setNumber(args: z.infer<typeof triggerSetRealSchema>, field: "real" | "integer") {
    return (await import("./triggerParameterEdits.js")).setNumber(this.triggerParameterEditsContext(), args, field);
  }
  async setUnit(input: z.input<typeof triggerSetUnitSchema>) {
    const args = triggerSetUnitSchema.parse(input);
    return this.setChoice(args, "unit", args.unitName);
  }
  async setPoint(input: z.input<typeof triggerSetPointSchema>) {
    const args = triggerSetPointSchema.parse(input);
    return this.setChoice(args, "point", args.pointName);
  }
  async setRegion(input: z.input<typeof triggerSetRegionSchema>) {
    const args = triggerSetRegionSchema.parse(input);
    return this.setChoice(args, "region", args.regionName);
  }
  async setTrigger(input: z.input<typeof triggerSetTriggerSchema>) {
    const args = triggerSetTriggerSchema.parse(input);
    return this.setChoice(args, "trigger", args.triggerName);
  }
  async setCamera(input: z.input<typeof triggerSetCameraSchema>) {
    const args = triggerSetCameraSchema.parse(input);
    return this.setChoice(args, "camera", args.cameraName);
  }
  async setPlacedUnit(input: z.input<typeof triggerSetPlacedUnitSchema>) {
    const args = triggerSetPlacedUnitSchema.parse(input);
    const { unitType, placedName, owner, x, y } = args;
    const position = `[${x.toFixed(2)}, ${y.toFixed(2)}]`;
    const label = `${placedName || unitType} ${position}`;
    const result = await this.setChoice(args, "placed_unit", label, {
      unitType,
      placedName,
      owner,
      position,
    });
    return { ...result, unitType, placedName, owner, x, y };
  }
  async setGameLink(input: z.input<typeof triggerSetGameLinkSchema>) {
    const args = triggerSetGameLinkSchema.parse(input);
    return this.setChoice(args, { domain: args.domain }, args.gameLinkName);
  }
  private async setChoice(
    args:
      | z.infer<typeof triggerSetUnitSchema>
      | z.infer<typeof triggerSetPointSchema>
      | z.infer<typeof triggerSetRegionSchema>
      | z.infer<typeof triggerSetGameLinkSchema>
      | z.infer<typeof triggerSetTriggerSchema>
      | z.infer<typeof triggerSetCameraSchema>
      | z.infer<typeof triggerSetPlacedUnitSchema>,
    kind: TriggerChoiceKind,
    name: string,
    placedUnit?: ChoiceDialogRequest["placedUnit"],
  ) {
    return (await import("./triggerParameterEdits.js")).setChoice(
      this.triggerParameterEditsContext(),
      args,
      kind,
      name,
      placedUnit,
    );
  }
  async setWait(input: z.infer<typeof triggerSetWaitSchema>) {
    return this.setDuration({ kind: "wait", args: triggerSetWaitSchema.parse(input) });
  }
  async setPeriodic(input: z.infer<typeof triggerSetPeriodicSchema>) {
    return this.setDuration({ kind: "periodic", args: triggerSetPeriodicSchema.parse(input) });
  }
  private async setDuration(
    input:
      | { kind: "wait"; args: z.infer<typeof triggerSetWaitSchema> }
      | { kind: "periodic"; args: z.infer<typeof triggerSetPeriodicSchema> },
  ) {
    return (await import("./triggerParameterEdits.js")).setDuration(this.triggerParameterEditsContext(), input);
  }
  async tree(input: z.input<typeof triggerTreeSchema>) {
    return this.run(async () => {
      const args = triggerTreeSchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const id = args.source === "dependencies" ? 18 : 28;
        let page;
        if (args.query) {
          const tree =
            id === 18
              ? await this.dependencyDefinitions(w, args.expectedFingerprint)
              : await readTriggerTreePages(this.desktop, w, id, args.expectedFingerprint);
          page = {
            ...tree,
            offset: args.offset,
            ...searchTriggerTree(tree.items, args.query, args.offset, args.limit),
          };
        } else {
          page = await readTriggerTreePage(
            this.desktop,
            w,
            id,
            args.offset,
            args.expectedFingerprint,
          );
        }
        const items = page.items.slice(0, args.limit);
        return {
          tree: { ...page, items, truncated: items.length !== page.total },
          source: args.source ?? "map",
          offset: args.offset,
          nextOffset: args.offset + items.length < page.total ? args.offset + items.length : null,
          archive: target.archive,
          windowId: w.windowId,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  private async declarationOperation<T>(
    input: Target,
    operation: (context: DeclarationContext) => Promise<T>,
  ) {
    return this.run(async () => {
      const archive = await this.archive(input.archive),
        target = { archive: archive.archive, windowId: input.windowId };
      const window = await this.window(target);
      return withEditorLease(window, () =>
        operation({
          archive: archive.archive,
          archiveSha256: archive.sha256,
          desktop: this.desktop,
          window,
          pause: this.pause,
          guardArchive: async () => {
            if ((await this.archive(target.archive)).sha256 !== archive.sha256)
              throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          },
          currentWindow: () => this.window(target, window),
        }),
      );
    });
  }
  mapLocales(input: z.input<typeof triggerTargetSchema>) {
    const target = triggerTargetSchema.parse(input);
    return this.declarationOperation(target, async ({ desktop, window, guardArchive }) => {
      const code = z.string().regex(/^[a-z]{2}[A-Z]{2}$/);
      const locales = z
        .object({ active: code, registered: z.array(code).min(1).max(32) })
        .refine(
          ({ active, registered }) =>
            registered.includes(active) && new Set(registered).size === registered.length,
        )
        .parse(await desktop.command(window, 50, { field: "trigger_locale_menu" }));
      await guardArchive();
      return locales;
    });
  }

  localizedTriggerTextKey(input: z.input<typeof triggerLocalizedTextKeySchema>) {
    const args = triggerLocalizedTextKeySchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId };
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const { left, detail, parameters, parameterGroup } = await this.selectItemParameters(
          window,
          args,
        );
        if (parameters.fingerprint !== args.expectedParameterHash)
          throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
        const rows = parameters.items.filter((row) => row.parent === parameterGroup.handle);
        const parameter = rows[args.parameterIndex - 1];
        if (!parameter) throw Error("LIVE_TRIGGER_PARAMETER_INDEX_OUT_OF_RANGE");
        z.object({ selectionRequested: z.literal(true) }).parse(
          await this.desktop.command(window, 55, {
            unit: "468",
            field: parameter.handle,
            expected: parameters.fingerprint,
          }),
        );
        const result = z
          .object({
            key: triggerLocalizedTextSchema.shape.key.nullable(),
            mapMutation: z.literal(false),
          })
          .parse(
            await this.desktop.command(window, 50, {
              field: "trigger_localized_text_key",
              unit: parameter.handle,
              expected: [left.fingerprint, detail.fingerprint, parameters.fingerprint].join(":"),
            }),
          );
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return {
          ...result,
          path: args.path,
          section: args.section,
          itemIndex: args.itemIndex,
          parameterIndex: args.parameterIndex,
          ...triggerNestedFields(args),
          windowId: window.windowId,
        };
      });
    });
  }

  private async nativeLocalizedTriggerText(
    window: EditorWindow,
    args: z.infer<typeof triggerLocalizedTextSchema>,
    change?: { text: string; expectedLocalizedTextHash: string; token?: string },
  ) {
    return triggerDefinitions.nativeLocalizedTriggerText(
      this.triggerDefinitionsContext(),
      window,
      args,
      change,
    );
  }

  prepareLocalizedTriggerText(input: z.input<typeof triggerLocalizedTextSchema>) {
    return triggerDefinitions.prepareLocalizedTriggerText(this.triggerDefinitionsContext(), input);
  }

  localizedTriggerText(input: z.input<typeof triggerLocalizedTextSchema>) {
    return triggerDefinitions.localizedTriggerText(this.triggerDefinitionsContext(), input);
  }

  localizedTriggerTextSet(input: z.input<typeof triggerLocalizedTextSetSchema>, token?: string) {
    return triggerDefinitions.localizedTriggerTextSet(
      this.triggerDefinitionsContext(),
      input,
      token,
    );
  }

  private async selectedTriggerState(
    window: EditorWindow,
    selection: Awaited<ReturnType<LiveTriggers["selectTrigger"]>>,
  ) {
    return triggerDefinitions.selectedTriggerState(
      this.triggerDefinitionsContext(),
      window,
      selection,
    );
  }

  private async readTriggerState(window: EditorWindow, path: string) {
    return triggerDefinitions.readTriggerState(this.triggerDefinitionsContext(), window, path);
  }

  triggerState(input: z.input<typeof triggerStateSchema>) {
    return triggerDefinitions.triggerState(this.triggerDefinitionsContext(), input);
  }

  triggerStateSet(input: z.input<typeof triggerStateSetSchema>) {
    return triggerDefinitions.triggerStateSet(this.triggerDefinitionsContext(), input);
  }

  private async nativeUsage(
    context: DeclarationContext,
    args: z.output<typeof triggerUsageSchema> & { source?: "map" | "dependencies" },
    leafOnly = false,
    historyToken?: string,
  ) {
    return triggerDefinitions.nativeUsage(
      this.triggerDefinitionsContext(),
      context,
      args,
      leafOnly,
      historyToken,
    );
  }
  usage(input: z.input<typeof triggerUsageLookupSchema>, historyToken?: string) {
    return triggerDefinitions.usage(this.triggerDefinitionsContext(), input, historyToken);
  }
  startupInspect(input: z.input<typeof triggerStartupInspectSchema>) {
    return triggerDefinitions.startupInspect(this.triggerDefinitionsContext(), input);
  }
  memberDelete(input: z.input<typeof triggerMemberDeleteSchema>) {
    return triggerDefinitions.memberDelete(this.triggerDefinitionsContext(), input);
  }
  declarationDelete(input: z.input<typeof triggerDeclarationDeleteSchema>) {
    return triggerDefinitions.declarationDelete(this.triggerDefinitionsContext(), input);
  }
  private async definitionField(
    window: EditorWindow,
    path: string,
    field: "Hint Text" | "Grammar Text" | "Options" | "Custom Script Code",
  ) {
    return triggerDefinitions.definitionField(
      this.triggerDefinitionsContext(),
      window,
      path,
      field,
    );
  }
  private async nativeHint(window: EditorWindow, path: string) {
    return triggerDefinitions.nativeHint(this.triggerDefinitionsContext(), window, path);
  }
  private async nativeGrammar(window: EditorWindow, path: string) {
    return triggerDefinitions.nativeGrammar(this.triggerDefinitionsContext(), window, path);
  }
  hint(input: z.input<typeof triggerHintSchema>) {
    return triggerDefinitions.hint(this.triggerDefinitionsContext(), input);
  }
  hintSet(input: z.input<typeof triggerHintSetSchema>, historyToken?: string) {
    return triggerDefinitions.hintSet(this.triggerDefinitionsContext(), input, historyToken);
  }
  grammar(input: z.input<typeof triggerGrammarSchema>) {
    return triggerDefinitions.grammar(this.triggerDefinitionsContext(), input);
  }
  grammarSet(
    input: z.input<typeof triggerGrammarSetSchema>,
    history?: { token: string; paths?: readonly string[] },
  ) {
    return triggerDefinitions.grammarSet(this.triggerDefinitionsContext(), input, history);
  }
  private async readScriptMode(window: EditorWindow, path: string) {
    return triggerDefinitions.readScriptMode(this.triggerDefinitionsContext(), window, path);
  }
  private async readScriptCode(window: EditorWindow, path: string) {
    return triggerDefinitions.readScriptCode(this.triggerDefinitionsContext(), window, path);
  }
  private async readScript(window: EditorWindow, path: string) {
    return triggerDefinitions.readScript(this.triggerDefinitionsContext(), window, path);
  }
  customScript(input: z.input<typeof triggerCustomScriptSchema>) {
    return triggerDefinitions.customScript(this.triggerDefinitionsContext(), input);
  }
  customScriptSet(
    input: z.input<typeof triggerCustomScriptSetSchema>,
    historyPaths?: readonly string[],
  ) {
    return triggerDefinitions.customScriptSet(
      this.triggerDefinitionsContext(),
      input,
      historyPaths,
    );
  }
  declaration(input: z.input<typeof triggerDeclarationSchema>) {
    return triggerDefinitions.declaration(this.triggerDefinitionsContext(), input);
  }
  declarationSet(input: z.input<typeof triggerDeclarationSetSchema>) {
    return triggerDefinitions.declarationSet(this.triggerDefinitionsContext(), input);
  }
  newDeclaration(input: z.input<typeof triggerNewDeclarationSchema>) {
    return triggerDefinitions.executeNewDeclaration(this.triggerDefinitionsContext(), input);
  }
  memberCreate(input: z.input<typeof triggerMemberCreateSchema>) {
    return triggerDefinitions.memberCreate(this.triggerDefinitionsContext(), input);
  }
  memberList(input: z.input<typeof triggerMemberListSchema>) {
    return triggerDefinitions.memberList(this.triggerDefinitionsContext(), input);
  }
  declarationRename(input: z.input<typeof triggerDeclarationRenameSchema>) {
    return triggerDefinitions.declarationRename(this.triggerDefinitionsContext(), input);
  }
  memberVerify(input: z.input<typeof triggerMemberVerifySchema>) {
    return triggerDefinitions.memberVerify(this.triggerDefinitionsContext(), input);
  }
  async rename(input: z.infer<typeof triggerRenameSchema>) {
    return (await import("./triggerGraphEdits.js")).rename(this.triggerGraphEditsContext(), input);
  }
  async bindingOptions(input: z.input<typeof triggerBindingOptionsSchema>) {
    return (await import("./triggerGraphEdits.js")).bindingOptions(this.triggerGraphEditsContext(), input);
  }
  async bind(input: z.input<typeof triggerBindSchema>) {
    return (await import("./triggerGraphEdits.js")).bind(this.triggerGraphEditsContext(), input);
  }
  private async bindingImpl(
    args: z.infer<typeof triggerBindSchema> | z.infer<typeof triggerBindingOptionsSchema>,
    listOnly: boolean,
  ) {
    return (await import("./triggerGraphEdits.js")).bindingImpl(this.triggerGraphEditsContext(), args, listOnly);
  }
  async move(input: z.input<typeof triggerMoveSchema>) {
    return (await import("./triggerGraphEdits.js")).move(this.triggerGraphEditsContext(), input);
  }
  async recoverMove(input: z.input<typeof triggerMoveRecoverySchema>) {
    return (await import("./triggerGraphEdits.js")).recoverMove(this.triggerGraphEditsContext(), input);
  }
  async editGraph(input: z.input<typeof triggerGraphEditSchema>) {
    const args = triggerGraphEditSchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive),
        target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectTrigger(
          w,
          args.path,
          triggerSectionLabel[args.section],
          args.groupPath,
          args.expectedDetailHash,
        );
        const children = selected.detail.items.filter(
            (row) => row.parent === selected.group.handle,
          ),
          item = children[args.itemIndex - 1];
        if (!item) throw Error("LIVE_TRIGGER_ITEM_INDEX_OUT_OF_RANGE");
        if (
          ["Events", "Conditions", "Local Variables", "Actions", "If", "Then", "Else"].includes(
            item.text,
          )
        )
          throw Error("LIVE_TRIGGER_PROTECTED_GROUP");
        if (
          (args.operation === "up" && args.itemIndex === 1) ||
          (args.operation === "down" && args.itemIndex === children.length)
        )
          throw Error("LIVE_TRIGGER_MOVE_BOUNDARY");
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        if (args.operation === "enable" || args.operation === "disable") {
          const nested = !!args.groupPath?.length;
          const before = await this.triggerRowsWithFlags(w, selected.detail, nested);
          const index = selected.detail.items.indexOf(item),
            enabled = args.operation === "enable";
          if (before[index].enabled === undefined) throw Error("LIVE_TRIGGER_FLAG_BRANCH_REQUIRED");
          const meta = {
            path: args.path,
            operation: args.operation,
            section: args.section,
            ...triggerNestedFields(args),
            itemIndex: args.itemIndex,
            saved: false,
            retryMutation: false,
          };
          if (before[index].enabled === enabled)
            return { ...meta, status: "unchanged", enabled, mapMutation: false };
          try {
            z.object({ submitted: z.literal(true) }).parse(
              await this.desktop.command(w, 67, {
                unit: "134",
                field: item.handle,
                expected: selected.detail.fingerprint,
                value: args.operation,
              }),
            );
            const after = await this.triggerRowsWithFlags(w, await this.moduleTree(w, 134), nested);
            const expected = before.map((row, i) => (i === index ? { ...row, enabled } : row));
            if (JSON.stringify(after) !== JSON.stringify(expected))
              throw Error("LIVE_TRIGGER_ROW_STATE_UNCONFIRMED");
            return { ...meta, status: "applied", enabled, nativeTreeVerified: true };
          } catch (error) {
            return { ...meta, status: "unknown", error: String(error) };
          }
        }
        let submitted = false;
        try {
          submitted = true;
          z.object({ submitted: z.literal(true) }).parse(
            await this.desktop.command(w, 67, {
              unit: "134",
              field: item.handle,
              expected: selected.detail.fingerprint,
              value: args.operation,
            }),
          );
          let after: FullTree | undefined;
          for (let i = 0; i < 50; i++) {
            const current = await this.window(target, w);
            if (!current.enabled) throw Error("LIVE_TRIGGER_GRAPH_DIALOG_PRESENT");
            after = await this.moduleTree(current, 134);
            if (after.fingerprint !== selected.detail.fingerprint) break;
            await this.pause(100);
          }
          if (!after) throw Error("LIVE_TRIGGER_GRAPH_COMPLETION_UNKNOWN");
          const verification = verifyGraphEdit(
            selected.detail.items,
            after.items,
            item.handle,
            args.operation,
          );
          return {
            status: verification.verified ? "applied" : "verification_failed",
            path: args.path,
            operation: args.operation,
            ...triggerNestedFields(args),
            itemIndex: args.itemIndex,
            movedPath: "movedPath" in verification ? verification.movedPath : undefined,
            nativeTreeVerified: verification.verified,
            detailFingerprint: after.fingerprint,
            copiesCreated: 0,
            reopensMap: false,
            saved: false,
            retryMutation: false,
          };
        } catch (error) {
          return {
            status: submitted ? "unknown" : "stopped",
            path: args.path,
            error: String(error),
            saved: false,
            retryMutation: false,
            recovery:
              "Inspect this document and any native confirmation. Do not repeat an uncertain block edit.",
          };
        }
      });
    });
  }
  async appendAction(input: z.infer<typeof triggerAppendActionSchema>) {
    const args = triggerAppendActionSchema.parse(input);
    if (args.action === "gather_workers")
      return this.appendGuiItem({
        kind: "action",
        verifyWorkerDefaults: true,
        args: {
          ...args,
          action: "definition_default",
          actionName: workerActionName,
          category: "Unit",
          origin: "Liberty",
          useDefaults: true,
        },
      });
    return this.appendGuiItem({ kind: "action", args });
  }
  async appendEvent(input: z.input<typeof triggerAppendEventSchema>) {
    return this.appendGuiItem({ kind: "event", args: triggerAppendEventSchema.parse(input) });
  }
  async appendCondition(input: z.input<typeof triggerAppendConditionSchema>) {
    return this.appendGuiItem({
      kind: "condition",
      args: triggerAppendConditionSchema.parse(input),
    });
  }
  private async prepareTriggerPicker(
    w: EditorWindow,
    archive: { archive: string; sha256: string },
    args: {
      path: string;
      kind: TriggerPickerKind;
      section?: "actions" | "conditions";
      groupPath?: number[];
      expectedDetailHash?: string;
    },
  ) {
    return (await import("./triggerInsertion.js")).prepareTriggerPicker(this.triggerInsertionContext(), w, archive, args);
  }
  async pickerChoices(input: z.input<typeof triggerPickerSchema>) {
    return (await import("./triggerInsertion.js")).pickerChoices(this.triggerInsertionContext(), input);
  }
  private async appendGuiItem(
    input:
      | {
          kind: "action";
          args: z.infer<typeof triggerAppendActionSchema>;
          verifyWorkerDefaults?: true;
        }
      | { kind: "event"; args: z.infer<typeof triggerAppendEventSchema> }
      | { kind: "condition"; args: z.infer<typeof triggerAppendConditionSchema> },
  ) {
    return (await import("./triggerInsertion.js")).appendGuiItem(this.triggerInsertionContext(), input);
  }
  async inspect(input: Target) {
    return this.run(async () => {
      const target = triggerTargetSchema.parse(input),
        archive = await this.archive(target.archive);
      target.archive = archive.archive;
      const w = await this.window(target);
      return withEditorLease(w, async () => ({
        roots: await this.roots(w),
        archiveSha256: archive.sha256,
        windowId: w.windowId,
        copiesCreated: 0,
        mapMutation: false,
      }));
    });
  }
  async create(
    input: z.input<typeof triggerCreateSchema>,
    captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
  ) {
    return triggerLibraryImport.create(this.triggerLibraryImportContext(), input, captureHistory);
  }
  async catalog(input: z.input<typeof triggerCatalogSchema>) {
    return triggerLibraryImport.catalog(this.triggerLibraryImportContext(), input);
  }
  async prepare(input: z.input<typeof triggerPrepareSchema>) {
    return triggerLibraryImport.prepare(this.triggerLibraryImportContext(), input);
  }
  private async prepareImpl(
    input: z.input<typeof triggerPrepareSchema>,
    bound?: { archive: { archive: string; sha256: string }; window: EditorWindow },
  ) {
    return triggerLibraryImport.prepareImpl(this.triggerLibraryImportContext(), input, bound);
  }
  async apply(planId: string) {
    return triggerLibraryImport.apply(this.triggerLibraryImportContext(), planId);
  }
  private async applyImpl(
    planId: string,
    captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
  ) {
    return triggerLibraryImport.applyImpl(
      this.triggerLibraryImportContext(),
      planId,
      captureHistory,
    );
  }
  private async readImportedLibrary(
    plan: PreparedLibrary,
    window: EditorWindow,
    transfer: ComponentTransfer,
    token?: string,
  ) {
    return triggerLibraryImport.readImportedLibrary(
      this.triggerLibraryImportContext(),
      plan,
      window,
      transfer,
      token,
    );
  }

  private restoreImportedLibrary(plan: PreparedLibrary, token: string) {
    return triggerLibraryImport.restoreImportedLibrary(
      this.triggerLibraryImportContext(),
      plan,
      token,
    );
  }

  async verify(input: z.infer<typeof triggerVerifySchema>) {
    return triggerLibraryImport.verify(this.triggerLibraryImportContext(), input);
  }
  release(id: string) {
    return triggerLibraryImport.release(this.triggerLibraryImportContext(), id);
  }
  async close() {
    this.closed = true;
    await this.pending;
    this.plans.clear();
    await this.desktop.close?.();
  }
}
