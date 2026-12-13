// Read document state and submit native Save, history and component commands. The saved
// archive identity and the Editor's pending input are checked separately.

import { currentDocumentMatches, cutsceneMapCaption, documentTargetSchema, mapCaptionKey } from "./documentIdentity.js";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { liveFileDigest } from "./identity.js";
import * as z from "zod/v4";
import { documentDirty, type EditorWindow } from "./desktop.js";
import { WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import { withEditorLease } from "./editorLease.js";
import { acknowledgeSavedUiBuffers } from "./savedUiBuffer.js";
import { acknowledgeSavedDataBuffers } from "./savedDataBuffer.js";
import { dataGroupJournal, liveDataAnchorId, rememberNativeDataAnchor, transitionGroup } from "./dataGroupJournal.js";
import { savedMidnightRgb } from "./savedLighting.js";
import { savedInventory, compareInventory, inspectLocales } from "./savedInventory.js";
import { savedTriggerLibraryIds, verifySavedTriggerArtifacts } from "./savedTriggerArtifacts.js";
import { readDocumentState } from "./documentState.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
import { beginSavedRevision, finishSavedRevision, pendingSavedRevisions, recoverSavedRevision } from "./refreshHistory.js";
import { ComponentTransfer, liveCameraPosePatch, liveCircleGeometry, liveCreateDamageEffect, liveCreateTypedData, liveCreateUnitData, liveDiamondGeometry, liveLightingPatch, liveMapOptionPatch, livePlayerPatch, liveRectangleBounds, liveRegionCreateShape, liveRegionShapePatch } from "./componentTransfer.js";
import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { MapInfoDocument } from "../../core/mapInfo.js";

export { documentTargetSchema } from "./documentIdentity.js";
export const documentSaveSchema = documentTargetSchema
  .extend({
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const documentHistoryActionSchema = documentTargetSchema.extend({ historyId: z.uuid() }).strict();
export const documentSaveRecoverySchema = documentSaveSchema.extend({ revisionId: z.uuid() }).strict();
export const documentMapOptionsSchema = documentTargetSchema.extend({
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: liveMapOptionPatch.optional(),
}).strict().refine((value) => !value.patch || !!value.expectedSha256, "Changing options requires the current archive SHA-256");
export const documentMapPlayerSchema = documentTargetSchema.extend({
  playerId: z.number().int().min(1).max(14),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: livePlayerPatch.optional(),
}).strict().refine((value) => !value.patch || !!value.expectedSha256, "Changing a player requires the current archive SHA-256");
export const documentMapVariantsSchema = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Game variants require the current map archive"),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: z.object({ addCustom: z.literal(true) }).strict().optional(),
}).strict().refine((value) => !value.patch || !!value.expectedSha256, "Adding a variant requires the current archive SHA-256");
export const documentRegionRectangleSchema = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Regions require the current map archive"),
  // eslint-disable-next-line no-control-regex -- reject control characters in user input
  name: z.string().min(1).max(80).refine(name => name.trim().length > 0 && !/[\x00-\x1f]/.test(name)),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: z.object({ bounds: liveRectangleBounds }).strict().optional(),
}).strict().refine((value) => !value.patch || !!value.expectedSha256, "Changing a region requires the current archive SHA-256");
export const documentRegionCircleSchema = documentTargetSchema.extend({
  archive: documentRegionRectangleSchema.shape.archive,
  name: documentRegionRectangleSchema.shape.name,
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: z.object({ geometry: liveCircleGeometry }).strict().optional(),
}).strict().refine(value => !value.patch || !!value.expectedSha256, "Changing a region requires the current archive SHA-256");
export const documentRegionDiamondSchema = documentTargetSchema.extend({
  archive: documentRegionRectangleSchema.shape.archive,
  name: documentRegionRectangleSchema.shape.name,
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: z.object({ geometry: liveDiamondGeometry }).strict().optional(),
}).strict().refine(value => !value.patch || !!value.expectedSha256, "Changing a region requires the current archive SHA-256");
export const documentRegionListSchema = documentTargetSchema.extend({ archive: documentRegionRectangleSchema.shape.archive }).strict();
export const documentRegionCreateSchema = documentRegionListSchema.extend({
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  expectedFingerprint: z.string().regex(/^\d+$/),
  shape: liveRegionCreateShape,
}).strict();
export const documentRegionShapesSchema = documentRegionListSchema.extend({
  name: documentRegionRectangleSchema.shape.name,
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  patch: liveRegionShapePatch.optional(),
}).strict().refine(value => !value.patch || !!value.expectedSha256, "Changing region shapes requires the current archive SHA-256");
export const documentRegionRenameSchema = documentRegionListSchema.extend({
  name: documentRegionRectangleSchema.shape.name,
  newName: documentRegionRectangleSchema.shape.name,
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  expectedFingerprint: documentRegionCreateSchema.shape.expectedFingerprint,
}).strict();
export const documentCreateDataUnitSchema = documentRegionListSchema.extend({
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  unit: liveCreateUnitData,
}).strict();
export const documentRemoveDataUnitSchema = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Unit removal requires the current map archive"),
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  id: liveDataAnchorId,
}).strict();
export const documentAttachUnitAbilitySchema = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Unit ability links require the current map archive"),
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  unit: liveDataAnchorId,
  ability: liveDataAnchorId,
}).strict();
export const documentCreateDamageEffectSchema = documentRegionListSchema.extend({
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  effect: liveCreateDamageEffect,
}).strict();
export const documentCreateTypedDataSchema = documentRegionListSchema.extend({
  expectedSha256: documentSaveSchema.shape.expectedSha256,
  entry: liveCreateTypedData,
}).strict();
const cameraDocumentTarget = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Cameras require the current map archive"),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
});
export const documentMapCamerasSchema = cameraDocumentTarget.extend({
  patch: z.object({ captureView: z.literal(true), expectedFingerprint: z.string().regex(/^\d+$/) }).strict().optional(),
}).strict().refine(value => !value.patch || !!value.expectedSha256, "Capturing a camera requires the current archive SHA-256");
export const documentMapCameraSchema = cameraDocumentTarget.extend({
  name: documentRegionRectangleSchema.shape.name,
  includeOptics: z.boolean().optional(),
  patch: liveCameraPosePatch.optional(),
}).strict().refine(value => !value.patch || !!value.expectedSha256, "Changing a camera requires the current archive SHA-256");
export const documentLightingPresetsSchema = documentTargetSchema.extend({
  offset: z.number().int().min(0).max(1024).default(0),
}).strict();
export const documentLightingAmbientSchema = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(value => /\.SC2Map$/i.test(value), "Lighting requires the current map archive"),
  preset: z.string().regex(/^[A-Za-z0-9_]{1,63}$/),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/).default("00:00:00"),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
  includeMultipliers: z.boolean().default(false),
  patch: liveLightingPatch.optional(),
}).strict().refine((value) => !value.patch || !!value.expectedSha256, "Changing lighting requires the current archive SHA-256");
const historyAction = z.object({ label: z.string().min(1), id: z.number().int().positive(), enabled: z.boolean() });
const nativeHistory = z.object({
  undo: historyAction.nullable(), redo: historyAction.nullable(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), blocked: z.boolean(), documentDirty: z.boolean(),
  modelFingerprint: z.string().regex(/^\d+$/).nullish(),
});
type HistoryTicket = { id: string; archive: string; sha256: string; window: EditorWindow; fingerprint: string };
type Target = z.infer<typeof documentTargetSchema>;
interface SavedBufferReceipt {
  savedUiBuffers?: Array<{ layout: string; status: string }>;
  savedUiBufferError?: string;
  savedDataBuffers?: Array<{ unit: string; status: string }>;
  savedDataBufferError?: string;
  refreshedModuleCaptions?: string[];
  recovery?: string;
}

/** Save the selected current document through native File > Save, never Save As. */
export class LiveDocument {
  busy = false;
  private closed = false;
  private current?: Promise<unknown>;
  private readonly historyTickets = new Map<string, HistoryTicket>();
  constructor(
    private readonly root: string,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked: () => boolean = () => false,
    private readonly pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {}
  private async archive(file: string) {
    const archive = path.resolve(this.root, file);
    if (!/\.(SC2Map|SC2Mod)$/i.test(archive) || archive.startsWith("\\\\"))
      throw Error("LIVE_DOCUMENT_LOCAL_ARCHIVE_REQUIRED");
    const stat = await fs.lstat(archive);
    const real = await fs.realpath(archive);
    const normalize = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > 1024 ** 3 ||
      normalize(path.resolve(real)) !== normalize(archive)
    )
      throw Error("LIVE_DOCUMENT_ARCHIVE_INVALID");
    const sha256 = await liveFileDigest(archive),
      after = await fs.lstat(archive);
    if (
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs ||
      after.ctimeMs !== stat.ctimeMs ||
      after.ino !== stat.ino ||
      after.dev !== stat.dev
    )
      throw Error("LIVE_FILE_CHANGED_DURING_HASH");
    return {
      archive,
      sha256,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  }
  private async window(target: Target, previous?: EditorWindow) {
    let w = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((w) => w.windowId === target.windowId);
    if (
      w &&
      !w.title.startsWith("Terrain - [") &&
      /^(AI Assistant|Triggers|Data|UI|Text|Import) - \[/.test(w.title)
    ) {
      w = await resolveEditorModuleContext(this.desktop, target, this.pause, "Terrain");
      target.windowId = w.windowId;
    }
    if (
      !w ||
      !w.title.startsWith("Terrain - [") ||
      !(await currentDocumentMatches(this.desktop, w, target.archive)) ||
      (previous && (previous.processId !== w.processId || previous.processStart !== w.processStart))
    )
      throw Error("LIVE_DOCUMENT_WINDOW_CHANGED");
    return w;
  }
  async status(input: Target) {
    const target = documentTargetSchema.parse(input);
    const archive = await this.archive(target.archive);
    const w = await this.window({ ...target, archive: archive.archive });
    const state = await readDocumentState(this.desktop, w, archive.archive);
    return {
      ...archive,
      windowId: w.windowId,
      processId: w.processId,
      processStart: w.processStart,
      localeRisk: await inspectLocales(archive.archive),
      documentDirty: state.needsSave,
      stateComplete: state.complete,
      pendingXmlBuffers: state.pendingXmlBuffers,
      pendingInput: state.pendingInput,
      dirtinessScope: state.scope,
      dialogPresent: state.dialogPresent,
      ...(state.dialogs?.length ? { dialogs: state.dialogs } : {}),
      workflow: "current_document",
      copiesCreated: 0,
      mutation: false,
    };
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_DOCUMENT_WORKFLOW_BUSY");
    this.busy = true;
    const task = work();
    this.current = task;
    try {
      return await task;
    } finally {
      this.current = undefined;
      this.busy = false;
    }
  }
  async save(input: z.infer<typeof documentSaveSchema>) {
    const parsed = documentSaveSchema.parse(input);
    return this.run(() => this.saveImpl(parsed));
  }
  async mapOptions(input: z.infer<typeof documentMapOptionsSchema>) {
    const args = documentMapOptionsSchema.parse(input);
    return this.componentEdit(args, (transfer, window, scope) => transfer.mapOptions(window, scope.guardArchive, args.patch));
  }
  async mapPlayer(input: z.infer<typeof documentMapPlayerSchema>) {
    const args = documentMapPlayerSchema.parse(input);
    return this.componentEdit(args, (transfer, window, scope) => transfer.mapPlayer(window, args.playerId, scope.guardArchive, args.patch));
  }
  async mapVariants(input: z.infer<typeof documentMapVariantsSchema>) {
    const args = documentMapVariantsSchema.parse(input);
    return this.componentEdit(args, (transfer, window, scope) => transfer.mapVariants(window, scope.guardArchive, args.patch?.addCustom));
  }
  async regionRectangle(input: z.infer<typeof documentRegionRectangleSchema>) {
    const args = documentRegionRectangleSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      const bounds = args.patch?.bounds;
      if (bounds) await this.guardRegionShape(scope.archive, { type: "rectangle", ...bounds });
      return { name: args.name, ...await transfer.regionRectangle(window, args.name, scope.guardArchive, bounds) };
    });
  }
  async regionCircle(input: z.infer<typeof documentRegionCircleSchema>) {
    const args = documentRegionCircleSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      const circle = args.patch?.geometry;
      if (circle) await this.guardRegionShape(scope.archive, { type: "circle", ...circle });
      return { name: args.name, ...await transfer.regionCircle(window, args.name, scope.guardArchive, circle) };
    });
  }
  async regionDiamond(input: z.infer<typeof documentRegionDiamondSchema>) {
    const args = documentRegionDiamondSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      const geometry = args.patch?.geometry;
      if (geometry) await this.guardRegionShape(scope.archive, { type: "diamond", ...geometry });
      return { name: args.name, ...await transfer.regionDiamond(window, args.name, scope.guardArchive, geometry) };
    });
  }
  async listRegions(input: z.infer<typeof documentRegionListSchema>) {
    const args = documentRegionListSchema.parse(input);
    return this.componentEdit(args, async (transfer, window) => ({
      status: "inspected" as const, ...await transfer.listRegions(window), mapMutation: false,
    }));
  }
  async createRegion(input: z.infer<typeof documentRegionCreateSchema>) {
    const args = documentRegionCreateSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.shape }, async (transfer, window, scope) => {
      await this.guardRegionShape(scope.archive, args.shape);
      return transfer.createRegion(window, scope.guardArchive, args.shape, args.expectedFingerprint);
    }, true);
  }
  async regionShapes(input: z.infer<typeof documentRegionShapesSchema>) {
    const args = documentRegionShapesSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      if (args.patch && args.patch.action !== "remove" && args.patch.shape) await this.guardRegionShape(scope.archive, args.patch.shape);
      return { name: args.name, ...await transfer.regionShapes(window, args.name, scope.guardArchive, args.patch) };
    }, true);
  }
  async renameRegion(input: z.infer<typeof documentRegionRenameSchema>) {
    const args = documentRegionRenameSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.newName }, (transfer, window, scope) =>
      transfer.renameRegion(window, args.name, args.newName, args.expectedFingerprint, scope.guardArchive), true);
  }
  async addDataUnit(input: z.infer<typeof documentCreateDataUnitSchema>) {
    const args = documentCreateDataUnitSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.unit }, async (transfer, window, scope) => {
      await this.requireSettledDataHistory(window, scope.archive);
      return this.trackDataAdd(await transfer.addDataUnit(window, path.basename(scope.archive), scope.guardArchive, args.unit),
        window, scope, args.expectedSha256, { object: args.unit.id, type: "CUnit" });
    }, true, "Data");
  }
  async removeDataUnit(input: z.infer<typeof documentRemoveDataUnitSchema>) {
    const args = documentRemoveDataUnitSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.id }, async (transfer, window, scope) => {
      await this.requireSettledDataHistory(window, scope.archive);
      return transfer.removeDataUnit(window, path.basename(scope.archive), scope.guardArchive, args.id);
    }, true, "Data");
  }
  async changeUnitAbility(input: z.infer<typeof documentAttachUnitAbilitySchema>, action: "attach" | "detach") {
    const args = documentAttachUnitAbilitySchema.parse(input);
    return this.componentEdit({ ...args, patch: args.ability }, async (transfer, window, scope) => {
      await this.requireSettledDataHistory(window, scope.archive);
      return transfer.changeUnitAbility(window, path.basename(scope.archive), scope.guardArchive, args.unit, args.ability, action);
    }, true, "Data");
  }
  private async requireSettledDataHistory(window: EditorWindow, archive: string) {
    const history = await dataGroupJournal.read(window, archive);
    if (history?.pending)
      throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED: " + transitionGroup(history, history.pending).id);
  }
  async addDamageEffect(input: z.infer<typeof documentCreateDamageEffectSchema>) {
    const args = documentCreateDamageEffectSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.effect }, async (transfer, window, scope) =>
      this.trackDataAdd(await transfer.addDamageEffect(window, path.basename(scope.archive), scope.guardArchive, args.effect),
        window, scope, args.expectedSha256, { object: args.effect.id, type: "CEffectDamage" }), false, "Data");
  }
  async addTypedData(input: z.infer<typeof documentCreateTypedDataSchema>) {
    const args = documentCreateTypedDataSchema.parse(input);
    return this.componentEdit({ ...args, patch: args.entry }, async (transfer, window, scope) =>
      this.trackDataAdd(await transfer.addTypedData(window, path.basename(scope.archive), scope.guardArchive, args.entry),
        window, scope, args.expectedSha256, { object: args.entry.id, type: args.entry.type }), true, "Data");
  }
  private async trackDataAdd<T extends { status: string }>(result: T, window: EditorWindow,
    scope: { archive: string; guardArchive: () => Promise<void> }, sha256: string,
    anchor: Parameters<typeof rememberNativeDataAnchor>[3]) {
    const receipt = { ...result, dataWindowId: window.windowId };
    if (result.status !== "applied") return receipt;
    try {
      await scope.guardArchive();
      await rememberNativeDataAnchor(window, scope.archive, sha256, anchor);
      return { ...receipt, unsavedAnchor: true };
    } catch (error) {
      return { ...receipt, unsavedAnchor: false, anchorError: String(error) };
    }
  }
  private async guardRegionShape(archive: string, shape: z.infer<typeof liveRegionCreateShape>) {
    const map = new MapInfoDocument(await readArchiveEntry(archive, "MapInfo"));
    if (shape.type === "rectangle") {
      if (shape.maxX > map.width || shape.maxY > map.height) throw Error("LIVE_REGION_OUTSIDE_MAP");
      return;
    }
    const extent = shape.type === "circle" ? shape.radius : Math.hypot(shape.width, shape.height) / 2;
    if (shape.x - extent < 0 || shape.y - extent < 0 || shape.x + extent > map.width || shape.y + extent > map.height)
      throw Error("LIVE_REGION_OUTSIDE_MAP");
  }
  async mapCameras(input: z.infer<typeof documentMapCamerasSchema>) {
    const args = documentMapCamerasSchema.parse(input);
    return this.componentEdit(args, (transfer, window, scope) =>
      transfer.mapCameras(window, scope.guardArchive, args.patch?.expectedFingerprint), true);
  }
  async mapCamera(input: z.infer<typeof documentMapCameraSchema>) {
    const args = documentMapCameraSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      const { x, y } = args.patch ?? {};
      if (x !== undefined || y !== undefined) {
        const map = new MapInfoDocument(await readArchiveEntry(scope.archive, "MapInfo"));
        if ((x !== undefined && x >= map.width) || (y !== undefined && y >= map.height))
          throw Error("LIVE_CAMERA_TARGET_OUTSIDE_MAP");
      }
      return { name: args.name, ...await transfer.mapCamera(window, args.name, scope.guardArchive, args.patch, args.includeOptics) };
    }, true);
  }
  async lightingAmbient(input: z.input<typeof documentLightingAmbientSchema>) {
    const args = documentLightingAmbientSchema.parse(input);
    return this.componentEdit(args, async (transfer, window, scope) => {
      const savedRgb = !scope.documentDirty && args.time === "00:00:00"
        ? await savedMidnightRgb(scope.archive, args.preset) : undefined;
      return transfer.lightingAmbient(window, args.preset, args.time, scope.guardArchive, args.patch, savedRgb, args.includeMultipliers);
    });
  }
  async lightingPresets(input: z.input<typeof documentLightingPresetsSchema>) {
    const args = documentLightingPresetsSchema.parse(input);
    return this.componentEdit(args, (transfer, window) => transfer.lightingPresets(window, args.offset), true);
  }
  private async componentEdit<R extends { status: "applied" | "unchanged" | "inspected" | "stopped" | "unknown"; mapMutation?: boolean }>(
    args: Target & { expectedSha256?: string; patch?: unknown },
    run: (transfer: ComponentTransfer, window: EditorWindow,
          scope: { archive: string; documentDirty: boolean; guardArchive: () => Promise<void> }) => Promise<R>,
    allowDirty = false,
    module?: "Data",
  ) {
    return this.run(async () => {
      const before = await this.archive(args.archive);
      const target = { archive: before.archive, windowId: args.windowId };
      if (args.expectedSha256 && args.expectedSha256 !== before.sha256) throw Error("LIVE_DOCUMENT_COMPONENT_STALE_ARCHIVE");
      const window = await this.window(target);
      const operationWindow = module ? await resolveEditorModuleContext(this.desktop, target, this.pause, module) : window;
      return withEditorLease(window, async () => {
        // Check pending user input only after claiming the lease, immediately before native work.
        const latest = await this.status(target);
        if (latest.sha256 !== before.sha256 || latest.processId !== window.processId || latest.processStart !== window.processStart)
          throw Error("LIVE_DOCUMENT_COMPONENT_STALE_ARCHIVE");
        if (latest.dialogPresent || latest.pendingInput || latest.pendingXmlBuffers || (args.patch && latest.documentDirty && !allowDirty))
          throw Error("LIVE_DOCUMENT_COMPONENT_REQUIRES_READY_DOCUMENT");
        const guardArchive = async () => {
          await this.window(target, window);
          if ((await this.archive(target.archive)).sha256 !== before.sha256)
            throw Error("LIVE_DOCUMENT_COMPONENT_STALE_ARCHIVE");
        };
        if (operationWindow.processId !== window.processId || operationWindow.processStart !== window.processStart ||
            (module && !(await currentDocumentMatches(this.desktop, operationWindow, target.archive))))
          throw Error("LIVE_DOCUMENT_COMPONENT_WINDOW_CHANGED");
        const receipt = await run(new ComponentTransfer(this.desktop, this.pause), operationWindow, { ...latest, guardArchive });
        const result = { ...target, ...receipt, sourceSha256: before.sha256, saved: false, copiesCreated: 0, reopensMap: false };
        if (receipt.status === "stopped" || receipt.status === "unknown") return result;
        try {
          const expectedDirty = !!receipt.mapMutation || latest.documentDirty;
          for (let attempt = 0; attempt < 8; ++attempt) {
            const currentWindow = await this.window(target, window);
            const current = await readDocumentState(this.desktop, currentWindow, target.archive);
            if (current.dialogPresent || current.pendingInput || current.pendingXmlBuffers)
              throw Error("LIVE_DOCUMENT_COMPONENT_READBACK_UNCERTAIN");
            if (current.needsSave === expectedDirty) {
              if ((await this.archive(target.archive)).sha256 !== before.sha256)
                throw Error("LIVE_DOCUMENT_COMPONENT_STALE_ARCHIVE");
              return { ...result, documentDirty: current.needsSave };
            }
            // Some original controls publish the dirty caption on a later GUI turn.
            await this.pause(125);
          }
          throw Error("LIVE_DOCUMENT_COMPONENT_READBACK_UNCERTAIN");
        } catch (error) {
          return { ...result, status: "unknown" as const, error: String(error) };
        }
      });
    });
  }
  async historyPending(input: Target) {
    return this.run(async () => {
      const current = await this.status(input);
      const target = { archive: current.archive, windowId: current.windowId };
      const window = await this.window(target);
      if (window.processId !== current.processId || window.processStart !== current.processStart)
        throw Error("LIVE_DOCUMENT_SAVE_REVISION_CONTEXT_CHANGED");
      return withEditorLease(window, async () => {
        const pending = await pendingSavedRevisions(this.root, current.archive, window);
        const latest = await this.status(target);
        if (latest.sha256 !== current.sha256 || latest.processId !== current.processId || latest.processStart !== current.processStart)
          throw Error("LIVE_DOCUMENT_SAVE_REVISION_CONTEXT_CHANGED");
        return { ...latest, pending };
      });
    });
  }
  async recoverHistory(input: z.infer<typeof documentSaveRecoverySchema>) {
    const args = documentSaveRecoverySchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      if (archive.sha256 !== args.expectedSha256) throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
      const target = { archive: archive.archive, windowId: args.windowId };
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const latest = await this.window(target, window);
        let state = await readDocumentState(this.desktop, latest, target.archive);
        if (latest.enabled && !state.dialogPresent && !state.pendingInput && state.pendingXmlBuffers) {
          await this.savedBuffers(latest, target.archive, archive.sha256);
          state = await readDocumentState(this.desktop, latest, target.archive);
        }
        if (!latest.enabled || state.needsSave || state.dialogPresent || state.pendingInput)
          throw Error("LIVE_DOCUMENT_SAVE_RECOVERY_REQUIRES_CLEAN_MAP");
        if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
        const id = await recoverSavedRevision(this.root, args.revisionId, target.archive, archive.sha256, latest);
        return { ...target, revisionId: args.revisionId, sha256: archive.sha256,
          status: id ? "revision_recovered" : "original_revision_current", mutation: false };
      });
    });
  }
  private async historyFrame(target: Target, previous?: EditorWindow) {
    const window = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((frame) => frame.windowId === target.windowId);
    if (!window || !/^.+ - \[.+\] - StarCraft II Editor$/.test(window.title) ||
        (previous && (previous.processId !== window.processId || previous.processStart !== window.processStart)))
      throw Error("LIVE_HISTORY_WINDOW_CHANGED");
    const cutsceneCaption = cutsceneMapCaption(window);
    let owner = window;
    if (cutsceneCaption !== undefined) {
      const terrain = (await this.desktop.windows()).filter(frame => frame.processId === window.processId &&
        frame.processStart === window.processStart && mapCaptionKey(cutsceneCaption) ===
        mapCaptionKey(/^Terrain - \[(.+)\] - StarCraft II Editor$/.exec(frame.title)?.[1]));
      if (terrain.length !== 1) throw Error("LIVE_HISTORY_WINDOW_CHANGED");
      owner = terrain[0];
    }
    if (!await currentDocumentMatches(this.desktop, owner, target.archive)) throw Error("LIVE_HISTORY_WINDOW_CHANGED");
    return window;
  }
  async history(input: Target) {
    const args = documentTargetSchema.parse(input);
    return this.run(async () => {
      const { archive, sha256 } = await this.archive(args.archive);
      const target = { archive, windowId: args.windowId };
      const window = await this.historyFrame(target);
      return withEditorLease(window, async () => {
        const fresh = await this.historyFrame(target, window);
        const state = nativeHistory.parse(await this.desktop.command(fresh, 97));
        if ((await this.archive(archive)).sha256 !== sha256) throw Error("LIVE_HISTORY_STALE");
        const historyId = randomUUID();
        if (this.historyTickets.size >= 32 && !this.historyTickets.has(window.windowId)) {
          const oldest = this.historyTickets.keys().next().value;
          if (oldest !== undefined) this.historyTickets.delete(oldest);
        }
        this.historyTickets.set(window.windowId, { id: historyId, archive, sha256, window: fresh, fingerprint: state.fingerprint });
        return { ...target, ...state, historyId, sha256, processId: window.processId, status: "inspected", mutation: false };
      });
    });
  }
  async stepHistory(direction: "undo" | "redo", input: z.infer<typeof documentHistoryActionSchema>) {
    const args = documentHistoryActionSchema.parse(input);
    return this.run(async () => {
      const ticket = this.historyTickets.get(args.windowId);
      if (!ticket || ticket.id !== args.historyId) throw Error("LIVE_HISTORY_INSPECT_REQUIRED");
      const { archive, sha256 } = await this.archive(args.archive);
      if (archive !== ticket.archive || sha256 !== ticket.sha256) throw Error("LIVE_HISTORY_STALE");
      const target = { archive, windowId: args.windowId };
      const window = await this.historyFrame(target, ticket.window);
      const opposite = direction === "undo" ? "redo" : "undo";
      return withEditorLease(window, async () => {
        if ((await this.archive(archive)).sha256 !== sha256) throw Error("LIVE_HISTORY_STALE");
        const current = await this.historyFrame(target, window);
        if (current.title.startsWith("Data - [")) await this.requireSettledDataHistory(current, archive);
        const before = nativeHistory.parse(await this.desktop.command(current, 97));
        if (before.blocked) throw Error("LIVE_HISTORY_EDITOR_BUSY");
        if (before.fingerprint !== ticket.fingerprint) throw Error("LIVE_HISTORY_STALE");
        const action = before[direction];
        if (!action?.enabled) throw Error("LIVE_HISTORY_ACTION_UNAVAILABLE");
        // Consume before submitting. A lost reply never authorizes another step.
        this.historyTickets.delete(window.windowId);
        const boundary = { ...target, direction, action: action.label, copiesCreated: 0, reopensMap: false,
          saved: false, retryMutation: false };
        try {
          const submitted = z.object({ submitted: z.literal(true), responded: z.boolean(), action: z.string(),
            modelXmlVerified: z.boolean().optional() }).parse(
            await this.desktop.command(current, direction === "undo" ? 98 : 99, { expected: before.fingerprint }),
          );
          if (submitted.action !== action.label) throw Error("LIVE_HISTORY_ACTION_UNCERTAIN");
          let editorBlocked = false;
          for (let attempt = 0; attempt < 12; ++attempt) {
            let after: z.infer<typeof nativeHistory>;
            try {
              const latest = await this.historyFrame(target, window);
              after = nativeHistory.parse(await this.desktop.command(latest, 97));
            } catch (error) {
              // Edit commands can update the modified caption after WM_COMMAND returns.
              if (!/LIVE_(HISTORY|MAP_IDENTITY)_WINDOW_CHANGED/.test(String(error))) throw error;
              await this.pause(80);
              continue;
            }
            editorBlocked = after.blocked;
            if (editorBlocked) {
              await this.pause(80);
              continue;
            }
            const expectedLabel = (opposite === "undo" ? "Undo" : "Redo") + action.label.slice(4);
            const timelineChanged = !!before.modelFingerprint && !!after.modelFingerprint &&
              before.modelFingerprint !== after.modelFingerprint;
            if (after[opposite]?.enabled && after[opposite]?.label === expectedLabel &&
                (after.undo?.label !== before.undo?.label || after.redo?.label !== before.redo?.label ||
                 after.undo?.enabled !== before.undo?.enabled || after.redo?.enabled !== before.redo?.enabled ||
                 after.documentDirty !== before.documentDirty || timelineChanged)) {
              if ((await this.archive(archive)).sha256 !== sha256) throw Error("LIVE_HISTORY_ARCHIVE_AFTER_SUBMISSION");
              return { ...boundary, before, after, sha256, processId: window.processId,
                status: direction === "undo" ? "undone" : "redone",
                verification: submitted.modelXmlVerified ? "native_xml_history_transition" :
                  timelineChanged ? "native_cutscene_timeline_transition" : "native_menu_transition" };
            }
            await this.pause(80);
          }
          throw Error(editorBlocked ? "LIVE_HISTORY_EDITOR_BUSY_AFTER_SUBMISSION" : "LIVE_HISTORY_TRANSITION_UNCERTAIN");
        } catch (error) {
          return { ...boundary, status: "unknown", error: error instanceof Error ? error.message : String(error),
            recovery: "Inspect the current native history and the affected map content before another step." };
        }
      });
    });
  }
  private async observeSaveState(target: Target, window: EditorWindow) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = attempt === 0 ? window : await this.window(target, window);
      const state = await readDocumentState(this.desktop, current, target.archive);
      if (state.dialogPresent) throw Error("LIVE_DOCUMENT_USER_DIALOG_PRESENT");
      if (state.pendingInput) throw Error("LIVE_DOCUMENT_PENDING_INLINE_INPUT");
      if (state.complete) return state;
      if (attempt < 3) await this.pause(200);
    }
    throw Error("LIVE_DOCUMENT_STATE_UNAVAILABLE");
  }

  private async saveImpl(input: z.infer<typeof documentSaveSchema>) {
    const before = await this.archive(input.archive);
    if (before.sha256 !== input.expectedSha256) throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
    const target = { ...input, archive: before.archive };
    const window = await this.window(target);
    if (!window.enabled) throw Error("LIVE_DOCUMENT_USER_DIALOG_PRESENT");
    return withEditorLease(window, async () => {
      if ((await this.archive(target.archive)).sha256 !== before.sha256)
        throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
      const latest = await this.window(target, window);
      if (!latest.enabled) throw Error("LIVE_DOCUMENT_USER_DIALOG_PRESENT");
      let state = await this.observeSaveState(target, latest);
      const receipt = {
        archive: target.archive,
        windowId: window.windowId,
        application: "current_document",
        copiesCreated: 0,
        reopensMap: false,
        retryMutation: false,
      };
      let bufferReceipt: SavedBufferReceipt = {};
      if (!state.documentDirty && state.pendingXmlBuffers > 0) {
        bufferReceipt = await this.savedBuffers(latest, target.archive, before.sha256);
        state = await this.observeSaveState(target, await this.window(target, latest));
      }
      if (!state.needsSave)
        return {
          ...receipt,
          status: "already_clean" as const,
          saved: false,
          sha256: before.sha256,
          documentDirty: false,
          dirtinessScope: state.scope,
          ...bufferReceipt,
        };
      const watchTriggerArtifacts = state.documentDirty && (await this.desktop.windows()).some((frame) =>
        frame.processId === latest.processId && frame.processStart === latest.processStart &&
        frame.title.startsWith("Triggers - [") && documentDirty(frame) &&
        frame.title.slice("Triggers - ".length).replace("*]", "]") === latest.title.slice("Terrain - ".length).replace("*]", "]"));
      const priorTriggerIds = watchTriggerArtifacts
        ? await savedTriggerLibraryIds(target.archive).catch(() => undefined)
        : undefined;
      const inventory = await savedInventory(target.archive);
      if (inventory?.risk.multiple) {
        return {...receipt, status:"stopped" as const, saved:false,
          localeRisk: inventory.risk, error:"LIVE_SAVE_MULTIPLE_LOCALES",
          recovery:"Keep the document open. Review all affected locales before saving. Native Save can drop inactive translations."};
      }
      const revision = await beginSavedRevision(this.root, target.archive, before.sha256, latest);
      if ((await this.archive(target.archive)).sha256 !== before.sha256)
        throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
      const ready = await this.window(target, latest);
      if (!ready.enabled)
        throw Error("LIVE_DOCUMENT_WINDOW_CHANGED");
      const confirmed = await this.observeSaveState(target,ready);
      if (confirmed.documentDirty !== state.documentDirty || confirmed.pendingXmlBuffers !== state.pendingXmlBuffers)
        throw Error("LIVE_DOCUMENT_STATE_CHANGED_BEFORE_SAVE");
      if ((await this.archive(target.archive)).sha256 !== before.sha256)
        throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
      // From this point a lost reply must never replay File > Save automatically.
      let requested: unknown;
      try {
        requested = await this.desktop.command(ready, 24);
        const ack = z
          .object({ saveRequested: z.literal(true) })
          .passthrough()
          .safeParse(requested);
        if (!ack.success) throw Error("LIVE_DOCUMENT_SAVE_ACK_UNCERTAIN");
        let stable: string | undefined;
        let reconciledStamp: string | undefined;
        let captionStamp: string | undefined;
        for (let i = 0; i < 100; i++) {
          await this.pause(300);
          let w: EditorWindow;
          try {
            w = await this.window(target, window);
          } catch (error) {
            // Native atomic Save briefly releases the archive handle. A short
            // caption then cannot establish archive ownership. Observe the same
            // frame again; never repeat Save or accept a title as final proof.
            const candidate = this.desktop.window
              ? await this.desktop.window(window.windowId)
              : (await this.desktop.windows()).find((w) => w.windowId === window.windowId);
            if (
              !(error instanceof Error) ||
              error.message !== "LIVE_DOCUMENT_WINDOW_CHANGED" ||
              !candidate ||
              candidate.processId !== window.processId ||
              candidate.processStart !== window.processStart ||
              candidate.title.replace("*]", "]") !== window.title.replace("*]", "]")
            )
              throw error;
            stable = undefined;
            reconciledStamp = undefined;
            continue;
          }
          if (!w.enabled) {
            stable = undefined;
            continue;
          }
          let after: Awaited<ReturnType<LiveDocument["archive"]>>;
          try {
            after = await this.archive(target.archive);
          } catch (error) {
            // Native Save can still be writing while its first read begins.
            // Retry only the read, never the submitted Save, and require two
            // subsequent matching snapshots before claiming persistence.
            const transientReplace =
              error instanceof Error && "code" in error && error.code === "ENOENT";
            if (
              !(error instanceof Error) ||
              (error.message !== "LIVE_FILE_CHANGED_DURING_HASH" && !transientReplace)
            )
              throw error;
            stable = undefined;
            reconciledStamp = undefined;
            continue;
          }
          const diskChanged = after.sha256 !== before.sha256 || after.mtimeMs !== before.mtimeMs;
          const stamp = `${after.sha256}:${after.mtimeMs}:${after.size}`;
          if (diskChanged && stamp === stable) {
            let current = await readDocumentState(this.desktop, w, target.archive);
            if (!current.complete) continue;
            if (reconciledStamp !== stamp) {
              if (current.pendingXmlBuffers) {
                bufferReceipt = await this.savedBuffers(w, target.archive, after.sha256);
                current = await readDocumentState(this.desktop, w, target.archive);
              }
              reconciledStamp = stamp;
            }
            if (current.complete && captionStamp !== stamp && !documentDirty(w) && current.documentDirty && !current.dialogPresent &&
                !current.pendingInput && !current.pendingXmlBuffers && this.desktop.refreshDocumentModule) {
              captionStamp = stamp;
              const refreshed = [];
              for (const related of await this.desktop.windows()) {
                if (related.enabled && related.processId === w.processId && related.processStart === w.processStart &&
                    /^(Triggers|Data|UI|Text|Import) - \[/.test(related.title) && documentDirty(related) &&
                    await currentDocumentMatches(this.desktop, related, target.archive) &&
                    await this.desktop.refreshDocumentModule(related).catch(() => false))
                  refreshed.push(related.windowId);
              }
              if (refreshed.length) {
                bufferReceipt.refreshedModuleCaptions = refreshed;
                current = await readDocumentState(this.desktop, await this.window(target, w), target.archive);
              }
            }
            if (current.complete && !current.needsSave && !current.dialogPresent && !current.pendingInput) {
              const unavailable = { status: "unavailable" as const };
              const triggerArtifacts = priorTriggerIds
                ? await verifySavedTriggerArtifacts(target.archive, priorTriggerIds).catch(() => unavailable)
                : watchTriggerArtifacts ? unavailable : undefined;
              const componentInventory = compareInventory(inventory?.rows, inventory ? (await savedInventory(target.archive))?.rows : undefined);
              if ((inventory || watchTriggerArtifacts || bufferReceipt.refreshedModuleCaptions?.length) &&
                  (await this.archive(target.archive)).sha256 !== after.sha256)
                throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED_AFTER_NATIVE_SAVE");
              const retained = await finishSavedRevision(revision, after.sha256)
                .then((id) => id ? { revisionId: id } : {})
                .catch((error: unknown) => ({ pendingRevisionId: revision.id, revisionError: String(error) }));
              return {
                ...receipt,
                componentInventory,
                status: "saved" as const,
                saved: true,
                documentDirty: false,
                sha256: after.sha256,
                verification: "related_native_modules_clean_and_stable_same_archive",
                dirtinessScope: current.scope,
                gameplayVerified: false,
                ...bufferReceipt,
                ...retained,
                ...(triggerArtifacts && { triggerArtifacts }),
              };
            }
          }
          stable = stamp;
        }
        throw Error("LIVE_DOCUMENT_SAVE_NOT_CONFIRMED");
      } catch (error) {
        return {
          ...receipt,
          status: "unknown" as const,
          saved: false,
          pendingRevisionId: revision.id,
          recoverySteps: ["live.document.status", "live.document.history_recover", "live.history", "live.undo"],
          error: String(error),
          recovery:
            "Inspect live.document.status and native dialogs; do not automatically repeat Save",
        };
      }
    });
  }
  async close() {
    this.closed = true;
    await this.current?.catch(() => {});
    await this.desktop.close?.();
  }
  private async savedBuffers(
    window: EditorWindow,
    archive: string,
    sha256: string,
  ): Promise<SavedBufferReceipt> {
    const receipt: SavedBufferReceipt = {};
    try {
      receipt.savedUiBuffers = await acknowledgeSavedUiBuffers(this.desktop, window, archive, sha256);
    } catch (error) {
      receipt.savedUiBufferError = String(error);
    }
    try {
      const data = await acknowledgeSavedDataBuffers(this.desktop, window, archive, sha256);
      if (data.length) receipt.savedDataBuffers = data;
    } catch (error) {
      receipt.savedDataBufferError = String(error);
    }
    if (receipt.savedUiBufferError || receipt.savedDataBufferError)
      receipt.recovery = "Saved archive is retained; inspect the original buffer before another edit or Save.";
    return receipt;
  }
}
