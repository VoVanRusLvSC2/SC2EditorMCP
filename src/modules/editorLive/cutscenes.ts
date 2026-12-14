// Control the original Cutscenes preview and timeline. Preview actions check the scene and
// clock, while timeline edits also check its fingerprint.

import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import { documentTargetSchema, currentDocumentMatches, cutsceneMapCaption, mapCaptionKey } from "./documentIdentity.js";
import { currentArchive } from "./identity.js";
import { withEditorLease } from "./editorLease.js";
import { WindowsMemoryDesktop, type MemoryDesktop, NativeMemoryTimeout } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";
import { readDocumentState } from "./documentState.js";
import { inspectArchive } from "../../archive/archiveAdapter.js";
import { ComponentTransfer } from "./componentTransfer.js";
import { CutsceneDocument } from "../cutscene/document.js";

import {cutscenePreviewSchema,timeMs,speedRead,speedPresets} from "./cutscenePlayback.js";
export {cutscenePreviewSchema} from "./cutscenePlayback.js";
const timelineTargetSchema = documentTargetSchema.extend({
  expectedScene: z.string().min(1).max(127),
  expectedTimelineFingerprint: z.string().regex(/^\d+$/),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const cutsceneExportSchema = timelineTargetSchema.extend({
  expectedScene: timelineTargetSchema.shape.expectedScene.refine(name =>
    // eslint-disable-next-line no-control-regex -- reject invalid Windows file-name characters
    !/[<>:"/\\|?*\x00-\x1f]|[.\s]$/u.test(name) &&
    !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9\u00b9\u00b2\u00b3])(?:\s*\.|$)/iu.test(name)),
});
const cutsceneNodeLabels = {
  director: "Director",
  game_camera: "Game Camera",
  target_camera: "Target Camera",
  path: "Path",
  fog: "Fog",
  halo_controller: "Halo Controller",
  sound_group: "Sound Group",
  text: "Text",
  folder: "New Folder",
  omni_light: "Omni Light",
  spot_light: "Spot Light",
  environment_light: "Environment Light",
  render_to_target: /^RTT Channel \d+$/,
} as const;
export const cutsceneAddNodeSchema = timelineTargetSchema.extend({
  kind: z.enum(Object.keys(cutsceneNodeLabels) as (keyof typeof cutsceneNodeLabels)[]),
});
const cutsceneActorTarget = timelineTargetSchema.extend({
  actor: z.string().min(1).max(127),
});
const cutsceneLabel = z.string().min(1).max(80).refine(label =>
  label.trim() === label && !Array.from(label).some(ch => ch.charCodeAt(0) < 32));
export const cutsceneAnimationLayerSchema = cutsceneActorTarget.extend({
  layerName: cutsceneLabel,
});
export const cutscenePropertyLayerSchema = cutsceneActorTarget.extend({
  property: cutsceneLabel.refine(label => label.indexOf(" - ") > 0),
});
export const cutsceneCurveOpenSchema = cutsceneActorTarget.extend({ layer: cutsceneLabel });

const paletteTargetSchema = timelineTargetSchema.extend({
  catalogPath: z.array(z.string().min(1).max(511)).min(1).max(17).optional(),
});
export const cutsceneAddModelSchema = paletteTargetSchema.extend({ model: cutsceneLabel });
export const cutsceneAddSoundSchema = paletteTargetSchema.extend({ sound: cutsceneLabel });

export const cutsceneRemoveNodeSchema = timelineTargetSchema.extend({ node: z.string().min(1).max(127) });
export const cutsceneRotateNodeSchema = cutsceneRemoveNodeSchema.extend({
  direction: z.enum(["inspect", "left", "right"]),
});
export const cutsceneHeightOffsetSchema = cutsceneRemoveNodeSchema.extend({
  direction: z.enum(["inspect", "raise", "lower"]),
});
export const cutsceneActorFlagSchema = cutsceneRemoveNodeSchema.extend({
  flag: z.enum(["enabled", "locked", "followTerrain"]),
  value: z.boolean().optional(),
});
export const cutsceneMoveNodeSchema = cutsceneRemoveNodeSchema.extend({
  direction: z.enum(["up", "down"]),
  expectedNeighbor: z.string().min(1).max(127),
});
export const cutsceneRenameSchema = timelineTargetSchema.extend({
  from: z.string().min(1).max(127),
  to: z.string().min(1).max(80).refine(name => name.trim() === name && !Array.from(name).some(c => c.charCodeAt(0) < 32)),
});
export const cutsceneCreateSchema = documentTargetSchema.extend({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_ -]{0,63}$/).refine(name =>
    name.trimEnd() === name && !/^(?:AUX|CON|NUL|PRN|COM[1-9]|LPT[1-9])$/i.test(name)),
  expectedSceneTreeFingerprint: z.string().regex(/^\d+$/),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const previewTree = z.object({
  total: z.number().int().nonnegative(),
  fingerprint: z.string().regex(/^\d+$/),
  items: z.array(z.object({ depth: z.number().int().nonnegative(), text: z.string(), selected: z.boolean() })).max(128),
}).nullable();
const previewClock = z.object({
  scene: z.string().min(1),
  camera: z.string().min(1),
  playing: z.boolean().nullable().optional(),
  timeMs,
});
const sceneView = previewClock.extend({
  playbackSpeed: z.number().nonnegative().nullable().optional(),
  selectedDocumentScene: z.string().nullable().optional(),
  sceneTree: previewTree,
  timeline: previewTree,
});
type Timeline = NonNullable<z.infer<typeof previewTree>>;
const paletteChoices = z.discriminatedUnion("ready", [
  z.object({ ready: z.literal(false) }),
  z.object({
    ready: z.literal(true),
    fingerprint: z.string().regex(/^\d+$/),
    totalMatches: z.number().int().nonnegative(),
    choices: z.array(z.object({
      ticket: z.string().regex(/^\d+:\d+$/).max(63),
      path: z.array(z.string()).min(1).max(17),
    })).max(16),
  }),
]);
const seekProgress = z.object({
  status: z.enum(["seeking", "applied", "unchanged", "partial", "unknown"]),
  timeMs,
  targetTimeMs: timeMs,
  framesMoved: z.number().int().min(0).max(150),
  toleranceMs: z.literal(20),
});
type PaletteCandidates = Extract<z.infer<typeof paletteChoices>, { ready: true }>;
type PaletteAssetKind = "model" | "sound";
type CutsceneAddModel = z.infer<typeof cutsceneAddModelSchema>;
type CutsceneAddSound = z.infer<typeof cutsceneAddSoundSchema>;
type CutsceneRemoveNode = z.infer<typeof cutsceneRemoveNodeSchema>;
type CutsceneRotateNode = z.infer<typeof cutsceneRotateNodeSchema>;
type CutsceneHeightOffset = z.infer<typeof cutsceneHeightOffsetSchema>;
type CutsceneModelAdjustment = (CutsceneRotateNode & { property: "facing" }) |
  (CutsceneHeightOffset & { property: "heightOffset" });
type CutsceneMoveNode = z.infer<typeof cutsceneMoveNodeSchema>;
type CutscenePreview = z.infer<typeof cutscenePreviewSchema>;
type CutsceneAddNode = z.infer<typeof cutsceneAddNodeSchema>;
type CutsceneRename = z.infer<typeof cutsceneRenameSchema>;
type CutsceneCreate = z.infer<typeof cutsceneCreateSchema>;
type CutsceneAnimationLayer = z.infer<typeof cutsceneAnimationLayerSchema>;
type CutscenePropertyLayer = z.infer<typeof cutscenePropertyLayerSchema>;
type CutsceneCurveOpen = z.infer<typeof cutsceneCurveOpenSchema>;
type CutsceneActorFlag = z.infer<typeof cutsceneActorFlagSchema>;
type CutsceneExport = z.infer<typeof cutsceneExportSchema> & { exportScene: true };
type CutsceneRequest = CutscenePreview | CutsceneRename | CutsceneCreate | CutsceneAddNode | CutsceneAddModel |
  CutsceneAddSound | CutsceneRemoveNode | CutsceneModelAdjustment | CutsceneMoveNode | CutsceneAnimationLayer |
  CutscenePropertyLayer | CutsceneActorFlag | CutsceneExport | CutsceneCurveOpen;

function documentSceneActive(view: z.infer<typeof sceneView>, scene: string) {
  const root = view.timeline?.items[0];
  return view.scene === scene && view.selectedDocumentScene === scene && root?.depth === 0 && root.text === scene;
}

function sameTimelineRows(actual: Timeline["items"], expected: { depth: number; text: string }[]) {
  return actual.length === expected.length &&
    actual.every((item, index) => item.depth === expected[index].depth && item.text === expected[index].text);
}

function addedTimelineNode(before: Timeline, after: Timeline, kind: CutsceneAddNode["kind"]) {
  if (after.total !== before.total + 1 || after.total !== after.items.length) return;
  const index = after.items.findIndex(item => item.depth === 1 && item.selected);
  if (index < 0) return;
  const node = after.items[index];
  const label = cutsceneNodeLabels[kind];
  if (typeof label === "string" ? node.text !== label : !label.test(node.text)) return;
  if (sameTimelineRows(after.items.filter((_, position) => position !== index), before.items)) return node;
}

function addedAssetNode(before: Timeline, after: Timeline, name: string) {
  const size = after.total - before.total;
  if (size < 1) return;
  for (const [index, node] of after.items.entries()) {
    if (node.depth !== 1 || node.text !== name) continue;
    const subtree = after.items.slice(index, index + size);
    if (!subtree.some(row => row.selected) || subtree.slice(1).some(row => row.depth <= 1) ||
        (after.items[index + size]?.depth ?? 0) > 1) continue;
    if (sameTimelineRows([...after.items.slice(0, index), ...after.items.slice(index + size)], before.items))
      return node;
  }
}

function removeTimelineBranch(timeline: Timeline, name: string) {
  const roots = timeline.items.flatMap((item, index) => item.depth === 1 && item.text === name ? [index] : []);
  if (roots.length !== 1) throw Error("LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS_OR_MISSING");
  const [start] = roots;
  let end = start + 1;
  while ((timeline.items[end]?.depth ?? 0) > 1) end++;
  return timeline.items.slice(0, start).concat(timeline.items.slice(end));
}

function actorLayerAdded(before: Timeline, after: Timeline, actor: string, layer: string, requireSelection: boolean) {
  if (after.total !== before.total + 1 || after.total !== after.items.length) return false;
  const parent = after.items.findIndex(item => item.depth === 1 && item.text === actor);
  if (parent < 0) return false;
  let end = parent + 1;
  while ((after.items[end]?.depth ?? 0) > 1) end++;
  const index = after.items.findIndex((item, index) => index > parent && index < end && item.depth === 2 &&
    (!requireSelection || item.selected) && item.text === layer);
  if (index < 0) return false;
  return sameTimelineRows([...after.items.slice(0, index), ...after.items.slice(index + 1)], before.items);
}

function moveTimelineBranch(timeline: Timeline, move: CutsceneMoveNode) {
  const rows = timeline.items;
  const starts = rows.flatMap((row, i) => row.depth === 1 ? [i] : []);
  const matches = starts.filter(start => rows[start].text === move.node);
  if (matches.length !== 1) throw Error("LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS_OR_MISSING");
  const current = starts.indexOf(matches[0]);
  const neighbor = current + (move.direction === "up" ? -1 : 1);
  if (rows[starts[neighbor]]?.text !== move.expectedNeighbor) throw Error("LIVE_CUTSCENE_NEIGHBOR_CHANGED");
  const first = Math.min(current, neighbor);
  const [left, right] = starts.slice(first, first + 2);
  const end = starts[first + 2] ?? rows.length;
  return [...rows.slice(0, left), ...rows.slice(right, end), ...rows.slice(left, right), ...rows.slice(end)];
}

function mapCaption(window: EditorWindow) {
  return /^\w+ - \[(.+?)\] - StarCraft II Editor$/.exec(window.title)?.[1];
}

function sceneForMap(windows: EditorWindow[], owner: EditorWindow) {
  const expected = mapCaptionKey(mapCaption(owner));
  const matches = windows.filter(w => w.processId === owner.processId && w.processStart === owner.processStart &&
    expected && mapCaptionKey(cutsceneMapCaption(w)) === expected);
  if (matches.length > 1) throw Error("LIVE_CUTSCENE_WINDOW_AMBIGUOUS");
  return matches[0];
}

/** Drives the native Cutscene Editor to inspect scenes and edit their nodes, layers and properties. */
export class LiveCutscenes {
  private task?: Promise<unknown>;
  private closed = false;
  constructor(
    private readonly root: string,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  ) {}

  get busy() { return this.task !== undefined; }
  async close() {
    this.closed = true;
    await this.task;
    await this.desktop.close?.();
  }

  async preview(input: z.infer<typeof cutscenePreviewSchema>) {
    return this.run(cutscenePreviewSchema.parse(input));
  }

  async exportScene(input: z.infer<typeof cutsceneExportSchema>) {
    return this.run({ ...cutsceneExportSchema.parse(input), exportScene: true });
  }

  async addNode(input: CutsceneAddNode) {
    return this.run(cutsceneAddNodeSchema.parse(input));
  }

  async addAnimationLayer(input: CutsceneAnimationLayer) {
    return this.run(cutsceneAnimationLayerSchema.parse(input));
  }

  async addPropertyLayer(input: CutscenePropertyLayer) {
    return this.run(cutscenePropertyLayerSchema.parse(input));
  }

  async openCurve(input: CutsceneCurveOpen) {
    return this.run(cutsceneCurveOpenSchema.parse(input));
  }

  async actorFlag(input: CutsceneActorFlag) {
    return this.run(cutsceneActorFlagSchema.parse(input));
  }

  async addModel(input: CutsceneAddModel) {
    return this.run(cutsceneAddModelSchema.parse(input));
  }

  async addSound(input: CutsceneAddSound) {
    return this.run(cutsceneAddSoundSchema.parse(input));
  }

  async removeNode(input: CutsceneRemoveNode) {
    return this.run(cutsceneRemoveNodeSchema.parse(input));
  }

  async rotateNode(input: CutsceneRotateNode) {
    return this.run({ ...cutsceneRotateNodeSchema.parse(input), property: "facing" });
  }

  async heightOffset(input: CutsceneHeightOffset) {
    return this.run({ ...cutsceneHeightOffsetSchema.parse(input), property: "heightOffset" });
  }

  async moveNode(input: CutsceneMoveNode) {
    return this.run(cutsceneMoveNodeSchema.parse(input));
  }

  async rename(input: z.infer<typeof cutsceneRenameSchema>) {
    return this.run(cutsceneRenameSchema.parse(input));
  }

  async create(input: CutsceneCreate) {
    return this.run(cutsceneCreateSchema.parse(input));
  }

  private async run(input: CutsceneRequest) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_CUTSCENE_BUSY");
    const result = this.perform(input);
    this.task = result.catch(() => {});
    try { return await result; } finally { this.task = undefined; }
  }

  private async findPaletteAssets(window: EditorWindow, args: CutsceneAddModel | CutsceneAddSound,
    asset: { kind: PaletteAssetKind; name: string }) {
    const target = { unit: args.expectedScene, value: asset.name, expected: args.expectedTimelineFingerprint };
    const { filterChanged } = z.object({ filterChanged: z.boolean() }).parse(await this.desktop.command(
      window, 50, { ...target, field: `cutscene_${asset.kind}_filter` }));
    if (filterChanged) await this.pause(750);
    const deadline = performance.now() + 5000;
    let previous: PaletteCandidates | undefined;
    do {
      const current = paletteChoices.parse(await this.desktop.command(window, 50, {
        ...target, field: `cutscene_${asset.kind}_candidates`,
      }));
      if (current.ready && current.fingerprint === previous?.fingerprint) return current;
      previous = current.ready ? current : undefined;
      await this.pause(180);
    } while (performance.now() < deadline);
    throw Error(`LIVE_CUTSCENE_${asset.kind.toUpperCase()}_CHOICES_NOT_READY`);
  }

  private async seekPausedPreview(window: EditorWindow, before: z.infer<typeof previewClock>, targetTimeMs: number) {
    if (before.playing !== false) throw Error("LIVE_CUTSCENE_SEEK_PAUSED_REQUIRED");
    const field = "cutscene_preview_command";
    const token = randomUUID();
    const command = { field, token, unit: before.scene };
    const deadline = performance.now() + 29000;
    let progress: z.infer<typeof seekProgress> | undefined;
    try {
      progress = seekProgress.parse(await this.desktop.command(window, 50, {
        ...command, value: `seek:${targetTimeMs}`, expected: String(before.timeMs),
      }));
    } catch (error) {
      if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
    }
    while ((!progress || progress.status === "seeking") && performance.now() < deadline) {
      await this.pause(150);
      try {
        progress = seekProgress.parse(await this.desktop.command(window, 50, { ...command, value: "seek_status" }));
      } catch (error) {
        if (!progress && String(error).includes("LIVE_CUTSCENE_SEEK_NOT_FOUND")) break;
        throw error;
      }
    }
    if (progress?.targetTimeMs === targetTimeMs && progress.status !== "seeking") return progress;
    return { targetTimeMs, timeMs: progress?.timeMs, status: "unknown" };
  }

  private async perform(args: CutsceneRequest) {
    const { archive, sha256 } = await currentArchive(this.root, args.archive);
    if ("expectedSha256" in args && args.expectedSha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
    const windows = await this.desktop.windows();
    const source = windows.find(w => w.windowId === args.windowId);
    if (!source) throw Error("LIVE_CUTSCENE_SOURCE_UNAVAILABLE");
    const sourceCaption = mapCaptionKey(cutsceneMapCaption(source) ?? mapCaption(source));
    const matchingTerrain = windows.filter(w => w.processId === source.processId && w.processStart === source.processStart &&
      w.title.startsWith("Terrain - [") && mapCaptionKey(mapCaption(w)) === sourceCaption);
    if (matchingTerrain.length !== 1 || !await currentDocumentMatches(this.desktop, matchingTerrain[0], archive))
      throw Error("LIVE_CUTSCENE_MAP_CHANGED");
    const owner = matchingTerrain[0];
    return withEditorLease(owner, async () => {
      const current = async () => {
        const frames = await this.desktop.windows();
        const terrain = frames.find(w => w.windowId === owner.windowId && w.processId === owner.processId &&
          w.processStart === owner.processStart && mapCaptionKey(mapCaption(w)) === mapCaptionKey(mapCaption(owner)));
        if (!terrain) throw Error("LIVE_CUTSCENE_MAP_CHANGED");
        return sceneForMap(frames, terrain);
      };
      const receipt = { archive, sha256, mapMutation: false, saved: false, copiesCreated: 0, reopensMap: false,
        retryMutation: false, renderedVerified: false };
      const snapshot = async (window: EditorWindow) => sceneView.parse(await this.desktop.command(window, 50, { field: "cutscene_preview_read" }));
      let initial = await current();
      let openingSnapshot: z.infer<typeof sceneView> | undefined;
      if (!initial && "action" in args && (args.action === "open" || args.action === "activate")) {
        const fresh = this.desktop.window ? await this.desktop.window(owner.windowId) :
          (await this.desktop.windows()).find(w => w.windowId === owner.windowId);
        if (!fresh?.enabled || fresh.processId !== owner.processId || fresh.processStart !== owner.processStart ||
            !await currentDocumentMatches(this.desktop, fresh, archive)) throw Error("LIVE_CUTSCENE_MAP_CHANGED");
        z.object({ moduleRequested: z.literal("Cutscenes") }).parse(await this.desktop.command(fresh, 31, { field: "module", unit: "Cutscenes" }));
        const deadline = performance.now() + 25000;
        do {
          const opened = await current();
          if (opened?.enabled) {
            try {
              const scene = await snapshot(opened);
              if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
              if (args.action === "open") return { ...receipt, ...scene, windowId: opened.windowId, status: "opened" };
              initial = opened;
              openingSnapshot = scene;
              break;
            } catch (error) {
              if (!(error instanceof Error) || !error.message.includes("LIVE_CUTSCENE_PREVIEW_VIEW_UNCONFIRMED")) throw error;
            }
          }
          await this.pause(200);
        } while (performance.now() < deadline);
        if (!initial) return { ...receipt, status: "opening" };
      }
      if (!initial?.enabled) throw Error("LIVE_CUTSCENE_OPEN_OR_DIALOG_PENDING");
      const before = openingSnapshot ?? await snapshot(initial);
      const context = { ...receipt, windowId: initial.windowId };
      return this.authorScene(args, { archive, sha256, owner, current, snapshot, initial, context, before });
    });
  }

  private async authorScene(args: CutsceneRequest, session: SceneSession) {
    const { archive, sha256, owner, current, snapshot, initial, context, before } = session;
      if ("exportScene" in args) {
        const timeline = before.timeline;
        if (!timeline || timeline.fingerprint !== args.expectedTimelineFingerprint || timeline.total !== timeline.items.length)
          throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        if (!documentSceneActive(before, args.expectedScene) || before.playing !== false)
          throw Error("LIVE_CUTSCENE_EXPORT_ACTIVE_PAUSED_SCENE_REQUIRED");
        const exported = await new ComponentTransfer(this.desktop, this.pause).cutscene(initial, args.expectedScene, timeline.fingerprint);
        const active = await current();
        if (!active?.enabled || active.windowId !== initial.windowId ||
            !await currentDocumentMatches(this.desktop, owner, archive) || (await currentArchive(this.root, archive)).sha256 !== sha256)
          throw Error("LIVE_CUTSCENE_EXPORT_CONTEXT_CHANGED");
        const after = await snapshot(active);
        if (!documentSceneActive(after, args.expectedScene) || after.timeline?.fingerprint !== timeline.fingerprint ||
            after.playing !== false || after.timeMs !== before.timeMs)
          throw Error("LIVE_CUTSCENE_EXPORT_CONTEXT_CHANGED");
        const document = new CutsceneDocument(exported.source);
        if (document.root().tag !== "CutsceneState" || document.diagnostics.some(item => item.severity === "error"))
          throw Error("LIVE_CUTSCENE_EXPORT_SOURCE_INVALID");
        return { ...context, ...exported, scene: after.scene, status: "exported" as const };
      }
      if ("layer" in args) {
        const timeline = before.timeline;
        if (!timeline || timeline.fingerprint !== args.expectedTimelineFingerprint || timeline.total !== timeline.items.length)
          throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        if (!documentSceneActive(before, args.expectedScene)) throw Error("LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED");
        const opened = z.union([
          z.object({ status: z.enum(["opened", "already_open"]), curveWindowId: z.string().regex(/^\d+$/) }),
          z.object({ status: z.literal("unknown") }),
        ]).parse(await this.desktop.command(initial, 50, {
          field: "cutscene_curve_open", unit: args.actor, token: args.layer, value: args.expectedScene,
          expected: timeline.fingerprint,
        }));
        const active = await current();
        if (!active?.enabled || active.windowId !== initial.windowId || (await currentArchive(this.root, archive)).sha256 !== sha256)
          throw Error("LIVE_CUTSCENE_CURVE_CONTEXT_CHANGED");
        const after = await snapshot(active);
        if (!documentSceneActive(after, args.expectedScene) || after.timeline?.fingerprint !== timeline.fingerprint)
          throw Error("LIVE_CUTSCENE_CURVE_CONTEXT_CHANGED");
        return { ...context, ...opened, scene: after.scene, actor: args.actor, layer: args.layer };
      }
      if ("actor" in args) {
        const timeline = before.timeline;
        if (!timeline || timeline.fingerprint !== args.expectedTimelineFingerprint || timeline.total !== timeline.items.length)
          throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        if (!documentSceneActive(before, args.expectedScene))
          throw Error("LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED");
        const propertyLayer = "property" in args;
        const field = propertyLayer ? "cutscene_property_layer_add" : "cutscene_animation_layer_add";
        const token = propertyLayer ? args.property : args.layerName;
        const layerName = propertyLayer ? `Property - ${token.slice(token.indexOf(" - ") + 3)}` : token;
        const target = { actor: args.actor, layerName, ...(propertyLayer && { property: args.property }) };
        try {
          const result = z.object({ status: z.enum(["submitted", "layer_created", "unknown"]) }).parse(
            await this.desktop.command(initial, 50, {
              field, unit: args.actor, value: args.expectedScene, expected: timeline.fingerprint, token,
            }));
          if (result.status !== "submitted") return {
            ...context, ...target, status: result.status, mapMutation: result.status === "layer_created" ? true : null,
          };
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 3000;
        do {
          const active = await current();
          if (active?.enabled && active.windowId === initial.windowId) {
            const after = await snapshot(active);
            if (!documentSceneActive(after, args.expectedScene)) break;
            if (after.timeline && actorLayerAdded(timeline, after.timeline, args.actor, layerName, !propertyLayer) &&
                (await currentArchive(this.root, archive)).sha256 === sha256) {
              return { ...context, ...after, ...target, status: "applied", mapMutation: true };
            }
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, ...target, status: "unknown", mapMutation: null };
      }
    return this.editSceneMetadata(args,session);
  }

  private async editSceneMetadata(args: MetadataRequest, session: SceneSession) {
    const { archive, sha256, owner, current, snapshot, initial, context, before } = session;
      if ("name" in args) {
        if (before.sceneTree?.fingerprint !== args.expectedSceneTreeFingerprint)
          throw Error("LIVE_CUTSCENE_SCENE_LIST_CHANGED");
        const state = await readDocumentState(this.desktop, owner, archive);
        if (!state.complete || state.dialogPresent || state.pendingInput || state.pendingXmlBuffers)
          throw Error("LIVE_CUTSCENE_CREATE_EDITOR_BUSY");
        const stem = `base.sc2data/cutscenes/${args.name.toLowerCase()}`;
        if ((await inspectArchive(archive)).entries.some(entry => {
          const file = entry.name.replaceAll("\\", "/").toLowerCase();
          return file === stem + ".sc2cutscene" || file === stem + ".stormcutscene";
        })) throw Error("LIVE_CUTSCENE_CREATE_NAME_UNAVAILABLE");
        const nativeCreation = z.union([
          z.object({ submitted: z.literal(true) }),
          z.object({ status: z.literal("draft_created"), draft: z.string() }),
          z.object({ status: z.literal("unknown") }),
        ]);
        try {
          const result = nativeCreation.parse(await this.desktop.command(initial, 50, {
            field: "cutscene_scene_create", unit: args.name, expected: before.sceneTree.fingerprint,
          }));
          if ("status" in result) return { ...context, ...result, mapMutation: result.status === "draft_created" ? true : null };
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== "cutscene_scene_create" || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 4000;
        do {
          try {
            const active = await current();
            if (active?.enabled && active.windowId === initial.windowId) {
              const after = await snapshot(active);
              if (documentSceneActive(after, args.name) && (await currentArchive(this.root, archive)).sha256 === sha256) {
                return { ...context, ...after, mapMutation: true, status: "created",
                  sceneFile: `Base.SC2Data/Cutscenes/${args.name}.SC2Cutscene` };
              }
            }
          } catch (error) {
            if (!/LIVE_(MEMORY_EXACT_DATA_WINDOW_REQUIRED|MODULE_CONTEXT_CHANGED|CUTSCENE_PREVIEW_VIEW_UNCONFIRMED)/.test(String(error)))
              return { ...context, mapMutation: null, status: "unknown", error: String(error) };
          }
          await this.pause(120);
        } while (performance.now() < deadline);
        return { ...context, mapMutation: null, status: "unknown" };
      }
      if ("flag" in args) {
        const timeline = before.timeline;
        if (!timeline || timeline.fingerprint !== args.expectedTimelineFingerprint || timeline.total !== timeline.items.length)
          throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        if (!documentSceneActive(before, args.expectedScene))
          throw Error("LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED");
        const field = "cutscene_actor_flag";
        const command = { field, unit: args.node, value: args.expectedScene };
        const target = { node: args.node, flag: args.flag };
        const actorFlagResult = z.object({ value: z.boolean(), submitted: z.boolean() });
        const invoke = async (window: EditorWindow, expected: string, operation: string) =>
          actorFlagResult.parse(await this.desktop.command(window, 50, {
            ...command, expected, token: `${args.flag}:${operation}`,
          }));
        const requested = args.value;
        let prior: z.infer<typeof actorFlagResult> | undefined;
        try {
          prior = await invoke(initial, timeline.fingerprint, requested === undefined ? "inspect" : `${!requested}:${requested}`);
        } catch (error) {
          if (requested === undefined || !(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1)
            throw error;
        }
        if (prior && !prior.submitted) {
          if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
          return { ...context, ...target, value: prior.value, status: requested === undefined ? "read" : "unchanged" };
        }
        const deadline = performance.now() + 3000;
        do {
          const active = await current();
          if (active?.enabled && active.windowId === initial.windowId) {
            const after = await snapshot(active);
            if (!documentSceneActive(after, args.expectedScene) || !after.timeline ||
                !sameTimelineRows(after.timeline.items, timeline.items)) break;
            const result = await invoke(active, after.timeline.fingerprint, "inspect");
            if (result.value === requested && (await currentArchive(this.root, archive)).sha256 === sha256) {
              return { ...context, ...after, ...target, previousValue: prior?.value ?? !requested,
                value: result.value, status: "applied", mapMutation: true };
            }
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, ...target, status: "unknown", mapMutation: null };
      }
    return this.editSceneProperty(args,session);
  }

  private async editSceneProperty(args: PropertyRequest, session: SceneSession) {
    const { archive, sha256, current, snapshot, initial, context, before } = session;
      if ("property" in args) {
        const timeline = before.timeline;
        if (before.scene !== args.expectedScene || !timeline || timeline.fingerprint !== args.expectedTimelineFingerprint ||
            timeline.total !== timeline.items.length) throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        if (!documentSceneActive(before, args.expectedScene)) throw Error("LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED");
        const rotation = args.property === "facing";
        const field = rotation ? "cutscene_node_rotate" : "cutscene_node_height_offset";
        const valueKey = rotation ? "facingText" : "heightOffsetText";
        const command = { field, unit: args.node, value: args.expectedScene, expected: timeline.fingerprint };
        const observeValue = async (window: EditorWindow, expected = timeline.fingerprint) => z.object({
          [valueKey]: z.string().regex(/^-?\d+\.\d+$/),
        }).parse(await this.desktop.command(window, 50, { ...command, expected, token: "inspect" }))[valueKey];
        const valueBefore = await observeValue(initial);
        if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
        if (args.direction === "inspect")
          return { ...context, ...before, node: args.node, [args.property]: Number(valueBefore), status: "read" };
        const step = rotation ? args.direction === "left" ? -45 : 45 : args.direction === "lower" ? -0.2 : 0.2;
        try {
          z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(initial, 50, {
            ...command, token: `${args.direction}:${valueBefore}`,
          }));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 3000;
        do {
          try {
            const active = await current();
            if (active?.enabled && active.windowId === initial.windowId) {
              const view = await snapshot(active);
              if (!documentSceneActive(view, args.expectedScene) || !view.timeline ||
                  view.timeline.total !== timeline.total || !sameTimelineRows(view.timeline.items, timeline.items)) break;
              const valueAfter = await observeValue(active, view.timeline.fingerprint);
              const deltaError = Number(valueAfter) - Number(valueBefore) - step;
              const observed = rotation ? Math.abs(deltaError - Math.round(deltaError / 360) * 360) <= 0.2 :
                Math.abs(deltaError) <= 0.01;
              if (observed &&
                  (await currentArchive(this.root, archive)).sha256 === sha256) {
                const change = rotation ? { stepDegrees: step, facingBefore: Number(valueBefore), facing: Number(valueAfter) } :
                  { step, heightOffsetBefore: Number(valueBefore), heightOffset: Number(valueAfter) };
                return { ...context, ...view, node: args.node, ...change, mapMutation: true, status: "applied" };
              }
            }
          } catch (error) {
            if (!/LIVE_(MEMORY_EXACT_DATA_WINDOW_REQUIRED|MODULE_CONTEXT_CHANGED|CUTSCENE_PREVIEW_VIEW_UNCONFIRMED)/.test(String(error)))
              return { ...context, node: args.node, mapMutation: null, status: "unknown", error: String(error) };
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, node: args.node, mapMutation: null, status: "unknown" };
      }
    return this.editSceneNodes(args,session);
  }

  private async editSceneNodes(args: Exclude<PropertyRequest, {property: unknown}>, session: SceneSession) {
    const { archive, sha256, current, snapshot, initial, context, before } = session;
      if ("from" in args || "kind" in args || "model" in args || "sound" in args || "node" in args) {
        const timeline = before.timeline;
        if (before.scene !== args.expectedScene || !timeline || timeline.fingerprint !== args.expectedTimelineFingerprint ||
            timeline.total !== timeline.items.length) throw Error("LIVE_CUTSCENE_TIMELINE_CHANGED");
        const branchMove = "expectedNeighbor" in args ? args : undefined;
        let expectedRows: { depth: number; text: string }[] | undefined;
        if ("from" in args) {
          const count = (name: string) => timeline.items.filter(item => item.depth > 0 && item.text === name).length;
          if (count(args.from) !== 1) throw Error("LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS_OR_MISSING");
          if (args.from === args.to) return { ...context, ...before, status: "unchanged" };
          if (count(args.to)) throw Error("LIVE_CUTSCENE_NODE_NAME_AMBIGUOUS_OR_MISSING");
          expectedRows = timeline.items.map(({ depth, text }) => ({ depth, text: depth > 0 && text === args.from ? args.to : text }));
        } else {
          if (!documentSceneActive(before, args.expectedScene)) throw Error("LIVE_CUTSCENE_DOCUMENT_SCENE_REQUIRED");
          if (branchMove) expectedRows = moveTimelineBranch(timeline, branchMove);
          else if ("node" in args) expectedRows = removeTimelineBranch(timeline, args.node);
          else if (timeline.total >= 128) throw Error("LIVE_CUTSCENE_TIMELINE_AT_LIMIT");
        }
        const asset = "model" in args ? { kind: "model" as const, name: args.model } :
          "sound" in args ? { kind: "sound" as const, name: args.sound } : undefined;
        let catalog: PaletteCandidates["choices"][number] | undefined;
        if (asset && ("model" in args || "sound" in args)) {
          const candidates = await this.findPaletteAssets(initial, args, asset);
          const requestedPath = args.catalogPath;
          const possible = requestedPath ? candidates.choices.filter(choice =>
            choice.path.length === requestedPath.length && choice.path.every((part, i) => part === requestedPath[i])) :
            candidates.choices;
          const exact = requestedPath ? possible.length === 1 && candidates.totalMatches === candidates.choices.length :
            candidates.totalMatches === 1 && possible.length === 1;
          if (!exact) return {
            ...context, ...before, status: candidates.totalMatches ? `${asset.kind}_choices` : `${asset.kind}_not_found`,
            [asset.kind]: asset.name, catalogPaths: candidates.choices.map(choice => choice.path),
            totalMatches: candidates.totalMatches,
          };
          if ((await currentArchive(this.root, archive)).sha256 !== sha256)
            throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
          catalog = possible[0];
        }
        const field = asset ? `cutscene_${asset.kind}_add` : branchMove ? "cutscene_node_move" :
          "node" in args ? "cutscene_node_remove" :
          "kind" in args ? "cutscene_node_add" : "cutscene_node_rename";
        const unit = "from" in args ? args.from : "node" in args ? args.node : args.expectedScene;
        const value = "from" in args ? args.to : "node" in args ? args.expectedScene : "kind" in args ? args.kind :
          "model" in args ? args.model : args.sound;
        try {
          z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(initial, 50, {
            field, unit, value, expected: timeline.fingerprint,
            token: branchMove?.direction ?? catalog?.ticket,
          }));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 3000;
        do {
          try {
            const active = await current();
            if (active?.enabled && active.windowId === initial.windowId) {
              const after = await snapshot(active);
              if (after.scene !== before.scene) break;
              const afterTimeline = after.timeline;
              if (afterTimeline && afterTimeline.total === afterTimeline.items.length) {
                const activeScene = documentSceneActive(after, args.expectedScene);
                const node = activeScene && "kind" in args ? addedTimelineNode(timeline, afterTimeline, args.kind) :
                  activeScene && asset ? addedAssetNode(timeline, afterTimeline, asset.name) : undefined;
                const existingEditVerified = expectedRows && sameTimelineRows(afterTimeline.items, expectedRows);
                const change = node && "kind" in args ? { kind: args.kind, node } :
                  node && asset && catalog ? { [asset.kind]: asset.name, catalogPath: catalog.path, node } :
                    existingEditVerified && "from" in args ? { from: args.from, to: args.to } :
                      existingEditVerified && activeScene && "node" in args ?
                        (branchMove ? { moved: args.node, direction: branchMove.direction, neighbor: branchMove.expectedNeighbor } :
                          { removed: args.node, removedRows: timeline.total - afterTimeline.total }) : undefined;
                if (change && (await currentArchive(this.root, archive)).sha256 === sha256) {
                  return { ...context, ...after, ...change, mapMutation: true, status: "applied" };
                }
              }
            }
          } catch (error) {
            if (!/LIVE_(MEMORY_EXACT_DATA_WINDOW_REQUIRED|MODULE_CONTEXT_CHANGED|CUTSCENE_PREVIEW_VIEW_UNCONFIRMED)/.test(String(error)))
              return { ...context, mapMutation: null, status: "unknown", error: String(error) };
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, mapMutation: null, status: "unknown" };
      }
    return this.controlPlayback(args,session);
  }

  private async controlPlayback(args: CutscenePreview, session: SceneSession) {
    const { archive, sha256, current, snapshot, initial, context, before } = session;
      if (args.action === "activate") {
        if (documentSceneActive(before, args.scene)) return { ...context, ...before, status: "already_active" };
        if (!before.sceneTree) throw Error("LIVE_CUTSCENE_SCENE_LIST_UNAVAILABLE");
        try {
          z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(initial, 50, {
            field: "cutscene_scene_activate", unit: args.scene, expected: before.sceneTree.fingerprint,
          }));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== "cutscene_scene_activate" || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 4000;
        do {
          const active = await current();
          if (active?.enabled && active.windowId === initial.windowId) {
            try {
              const view = await snapshot(active);
              if (documentSceneActive(view, args.scene)) {
                if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
                return { ...context, ...view, status: "activated" };
              }
            } catch (error) {
              if (!/LIVE_(MEMORY_EXACT_DATA_WINDOW_REQUIRED|MODULE_CONTEXT_CHANGED|CUTSCENE_PREVIEW_VIEW_UNCONFIRMED)/.test(String(error))) throw error;
            }
          }
          await this.pause(120);
        } while (performance.now() < deadline);
        return { ...context, status: "unknown", requestedScene: args.scene };
      }
      if (!("expectedScene" in args)) return { ...context, ...before, status: "read" };
      if (args.action === "speed") {
        if (before.scene !== args.expectedScene) throw Error("LIVE_CUTSCENE_PREVIEW_CHANGED");
        const field = "cutscene_preview_command";
        const command = { field, unit: before.scene };
        const readSpeed = async (w: EditorWindow) => speedRead.parse(
          await this.desktop.command(w, 50, { ...command, value: "speed:read" }));
        const observed = await readSpeed(initial);
        const expected = Math.round(args.expectedSpeed * 100);
        if (observed.speedHundredths !== expected) throw Error("LIVE_CUTSCENE_SPEED_CHANGED");
        if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
        const { speedCommand } = args;
        const preset = speedCommand === "increase" || speedCommand === "decrease" ? observed.speedPreset : speedCommand;
        const target = speedCommand === "increase" ? expected + 1 : speedCommand === "decrease" ? expected - 1 : speedPresets[preset];
        if (target < 0 || target > 10000) throw Error("LIVE_CUTSCENE_SPEED_OUT_OF_RANGE");
        if (target === expected && preset === observed.speedPreset)
          return { ...context, ...before, playbackSpeed: args.expectedSpeed, speedPreset: preset, status: "unchanged" };
        try {
          z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(initial, 50, {
            ...command, value: `speed:${speedCommand}`, expected: String(expected),
          }));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 3000;
        do {
          const active = await current();
          if (active?.enabled && active.windowId === initial.windowId) {
            const after = await snapshot(active);
            if (after.scene !== before.scene) break;
            const speed = await readSpeed(active);
            if (speed.speedHundredths === target && speed.speedPreset === preset) {
              if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
              return { ...context, ...after, playbackSpeed: target / 100,
                previousPlaybackSpeed: args.expectedSpeed, speedPreset: preset, status: "applied" };
            }
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, previousPlaybackSpeed: args.expectedSpeed, status: "unknown" };
      }
    return this.editPlayhead(args,session);
  }

  private async editPlayhead(args: Extract<CutscenePreview,{expectedScene:string}>, session: SceneSession) {
    const { archive, sha256, current, snapshot, initial, context, before } = session;
      if (!("expectedTimeMs" in args)) {
        if (before.scene !== args.expectedScene) throw Error("LIVE_CUTSCENE_PREVIEW_CHANGED");
        const shouldPlay = args.action === "play";
        let changed: boolean | undefined;
        try {
          ({ changed } = z.object({ submitted: z.literal(true), changed: z.boolean() }).parse(
            await this.desktop.command(initial, 50, {
              field: "cutscene_preview_command", unit: args.expectedScene, value: args.action,
            })));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== "cutscene_preview_command" || error.nativeState !== 1) throw error;
        }
        const deadline = performance.now() + 3000;
        do {
          const active = await current();
          if (active?.enabled && active.windowId === initial.windowId) {
            const after = await snapshot(active);
            if (after.scene !== before.scene) break;
            if (after.playing === shouldPlay && (await currentArchive(this.root, archive)).sha256 === sha256) {
              return { ...context, ...after, previousTimeMs: before.timeMs,
                status: changed === false ? "unchanged" : "applied" };
            }
          }
          await this.pause(90);
        } while (performance.now() < deadline);
        return { ...context, status: "unknown", previousTimeMs: before.timeMs };
      }
      if (before.scene !== args.expectedScene || before.timeMs !== args.expectedTimeMs)
        throw Error("LIVE_CUTSCENE_PREVIEW_CHANGED");
      if (args.action === "seek") {
        const seek = await this.seekPausedPreview(initial, before, args.targetTimeMs);
        const active = await current();
        if (active?.enabled && active.windowId === initial.windowId) {
          const after = await snapshot(active);
          if (after.scene === before.scene && after.playing === false && after.timeMs === seek.timeMs &&
              (await currentArchive(this.root, archive)).sha256 === sha256) {
            return { ...context, ...after, ...seek, previousTimeMs: before.timeMs };
          }
        }
        return { ...context, status: "unknown", targetTimeMs: args.targetTimeMs, previousTimeMs: before.timeMs };
      }
      if (before.timeMs === 0 && args.action !== "next_frame") return { ...context, ...before, status: "unchanged" };
      try {
        z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(initial, 50, {
          field: "cutscene_preview_command", unit: before.scene, value: args.action, expected: String(before.timeMs),
        }));
      } catch (error) {
        if (!(error instanceof NativeMemoryTimeout) || error.field !== "cutscene_preview_command" || error.nativeState !== 1) throw error;
      }
      const deadline = performance.now() + 3000;
      do {
        const active = await current();
        if (active?.enabled && active.windowId === initial.windowId) {
          const after = await snapshot(active);
          if (after.scene !== before.scene || after.camera !== before.camera) break;
          const moved = args.action === "restart" ? after.timeMs === 0 :
            args.action === "next_frame" ? after.timeMs > before.timeMs : after.timeMs < before.timeMs;
          if (moved) {
            if ((await currentArchive(this.root, archive)).sha256 !== sha256) throw Error("LIVE_CUTSCENE_ARCHIVE_CHANGED");
            return { ...context, ...after, previousTimeMs: before.timeMs, status: "applied" };
          }
        }
        await this.pause(90);
      } while (performance.now() < deadline);
      return { ...context, status: "unknown", previousTimeMs: before.timeMs };
  }
}

type MetadataRequest = Exclude<CutsceneRequest,{exportScene:unknown}|{layer:unknown}|{actor:unknown}>;
type PropertyRequest = Exclude<MetadataRequest,{name:unknown}|{flag:unknown}>;

interface SceneSession {
  archive: string;
  sha256: string;
  owner: EditorWindow;
  current: () => Promise<EditorWindow | undefined>;
  snapshot: (window: EditorWindow) => Promise<z.infer<typeof sceneView>>;
  initial: EditorWindow;
  context: { archive: string; sha256:string; mapMutation:boolean; saved:boolean; copiesCreated:number; reopensMap:boolean; retryMutation:boolean; renderedVerified:boolean; windowId:EditorWindow["windowId"] };
  before: z.infer<typeof sceneView>;
}
