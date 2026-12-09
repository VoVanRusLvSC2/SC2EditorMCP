import * as z from "zod/v4";
import { documentTargetSchema, currentDocumentMatches } from "./documentIdentity.js";
import { currentArchive } from "./identity.js";
import { withEditorLease } from "./editorLease.js";
import { WindowsMemoryDesktop, type MemoryDesktop, NativeMemoryTimeout } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";

const timeMs = z.number().int().min(0).max(86_400_000);
export const cutscenePreviewSchema = z.union([
  documentTargetSchema.extend({ action: z.enum(["inspect", "open"]) }),
  documentTargetSchema.extend({
    action: z.enum(["next_frame", "previous_frame", "restart"]),
    expectedScene: z.string().min(1).max(127),
    expectedTimeMs: timeMs,
  }),
]);
const previewTree = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(z.object({ depth: z.number().int().nonnegative(), text: z.string(), selected: z.boolean() })).max(128),
}).nullable();
const sceneView = z.object({
  scene: z.string().min(1),
  camera: z.string().min(1),
  timeMs,
  sceneTree: previewTree,
  timeline: previewTree,
});

function mapCaption(window: EditorWindow) {
  return /^\w+ - \[(.+?)\] - StarCraft II Editor$/.exec(window.title)?.[1];
}

function sceneMapCaption(window: EditorWindow) {
  return /^Cutscenes - \[(.+?) > .+\] - StarCraft II Editor$/.exec(window.title)?.[1];
}

function captionId(value: string | undefined) {
  return value?.replace(/\*$/, "").replaceAll("\\", "/").toLowerCase();
}

function sceneForMap(windows: EditorWindow[], owner: EditorWindow) {
  const expected = captionId(mapCaption(owner));
  const matches = windows.filter(w => w.processId === owner.processId && w.processStart === owner.processStart &&
    expected && captionId(sceneMapCaption(w)) === expected);
  if (matches.length > 1) throw Error("LIVE_CUTSCENE_WINDOW_AMBIGUOUS");
  return matches[0];
}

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
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_CUTSCENE_BUSY");
    const result = this.perform(cutscenePreviewSchema.parse(input));
    this.task = result.catch(() => {});
    try { return await result; } finally { this.task = undefined; }
  }

  private async perform(args: z.infer<typeof cutscenePreviewSchema>) {
    const { archive, sha256 } = await currentArchive(this.root, args.archive);
    const windows = await this.desktop.windows();
    const source = windows.find(w => w.windowId === args.windowId);
    if (!source) throw Error("LIVE_CUTSCENE_SOURCE_UNAVAILABLE");
    const sourceCaption = captionId(sceneMapCaption(source) ?? mapCaption(source));
    const matchingTerrain = windows.filter(w => w.processId === source.processId && w.processStart === source.processStart &&
      w.title.startsWith("Terrain - [") && captionId(mapCaption(w)) === sourceCaption);
    if (matchingTerrain.length !== 1 || !await currentDocumentMatches(this.desktop, matchingTerrain[0], archive))
      throw Error("LIVE_CUTSCENE_MAP_CHANGED");
    const owner = matchingTerrain[0];
    return withEditorLease(owner, async () => {
      const current = async () => {
        const frames = await this.desktop.windows();
        const terrain = frames.find(w => w.windowId === owner.windowId && w.processId === owner.processId &&
          w.processStart === owner.processStart && captionId(mapCaption(w)) === captionId(mapCaption(owner)));
        if (!terrain) throw Error("LIVE_CUTSCENE_MAP_CHANGED");
        return sceneForMap(frames, terrain);
      };
      const receipt = { archive, sha256, mapMutation: false, saved: false, copiesCreated: 0, reopensMap: false,
        retryMutation: false, renderedVerified: false };
      const snapshot = async (window: EditorWindow) => sceneView.parse(await this.desktop.command(window, 50, { field: "cutscene_preview_read" }));
      const initial = await current();
      if (!initial && args.action === "open") {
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
              return { ...receipt, ...scene, windowId: opened.windowId, status: "opened" };
            } catch (error) {
              if (!(error instanceof Error) || error.message !== "LIVE_CUTSCENE_PREVIEW_VIEW_UNCONFIRMED") throw error;
            }
          }
          await this.pause(200);
        } while (performance.now() < deadline);
        return { ...receipt, status: "opening" };
      }
      if (!initial?.enabled) throw Error("LIVE_CUTSCENE_OPEN_OR_DIALOG_PENDING");
      const before = await snapshot(initial);
      const context = { ...receipt, windowId: initial.windowId };
      if (!("expectedScene" in args)) return { ...context, ...before, status: "read" };
      if (before.scene !== args.expectedScene || before.timeMs !== args.expectedTimeMs)
        throw Error("LIVE_CUTSCENE_PREVIEW_CHANGED");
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
    });
  }
}
