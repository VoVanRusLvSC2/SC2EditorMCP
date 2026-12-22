// Operate on original Terrain placement controls. Row keys are valid only for the native scene
// snapshot that produced them.

import { currentDocumentMatches } from "./documentIdentity.js";
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { MapInfoDocument } from "../../core/mapInfo.js";
import { LiveDocument, documentTargetSchema } from "./document.js";
import { documentDirty, type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import { WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import {
  placementObjectSchema as objectSchema,
  placementSceneSchema as sceneSchema,
  readPlacementScenePages,
} from "./placementScene.js";

const propertiesSchema = z.object({
  fingerprint: z.string(),
  initial: z.string(),
  matches: z.boolean(),
  manualInput: z.boolean(),
  x: z.string().refine((v) => v.trim() !== "" && Number.isFinite(Number(v))),
  y: z.string().refine((v) => v.trim() !== "" && Number.isFinite(Number(v))),
  name: z.string(),
  owner: z.string().optional(),
});
type Scene = z.infer<typeof sceneSchema>;
type Item = z.infer<typeof objectSchema>;
export function stablePlacementRows(before: Scene, after: Scene, moved: string) {
  return before.layer === after.layer && before.count === after.count &&
    before.objects.length === after.objects.length && before.objects.every((item, i) => {
      const row = after.objects[i];
      return row.key === item.key && row.row === item.row && row.type === item.type &&
        (item.key === moved || row.name === item.name);
    });
}
type Target = z.infer<typeof documentTargetSchema>;
interface Snapshot {
  target: Target;
  window: EditorWindow;
  sha256: string;
  scene: Scene;
  expires: number;
}
export const placementNameSchema = z
  .string()
  .max(80)
  .refine(
    (name) => [...name].every((c) => c.charCodeAt(0) >= 32),
    "Name must not contain control characters",
  );
export const placementWriteSchema = z
  .object({
    snapshotId: z.string().uuid(),
    objectKey: z.string().regex(/^\d+$/),
    x: z.number().min(0).max(4096).multipleOf(0.5),
    y: z.number().min(0).max(4096).multipleOf(0.5),
    name: placementNameSchema.optional(),
  })
  .strict();
export const placementInspectSchema = documentTargetSchema
  .extend({
    details: z.boolean().default(false),
    offset: z.number().int().min(0).max(8192).default(0),
    limit: z.number().int().min(1).max(256).default(128),
    expectedSceneHash: z.string().regex(/^\d+$/).optional(),
    type: z.string().min(1).max(120).optional(),
    name: z.string().max(80).optional(),
  })
  .strict();
export const placementObjectKeySchema = placementWriteSchema
  .pick({ snapshotId: true, objectKey: true })
  .strict();
export const placementDeleteSchema = placementObjectKeySchema.extend({
  acknowledgeUncheckedReferences: z.boolean().optional(),
});
export const placementPrepareSchema = documentTargetSchema
  .extend({ layer: sceneSchema.shape.layer })
  .strict();
export const placementCatalogSchema = z
  .object({
    snapshotId: z.string().uuid(),
    query: z.string().max(80).default(""),
    offset: z.number().int().min(0).max(10000).default(0),
  })
  .strict();
export const placementCreateSchema = placementWriteSchema
  .omit({ objectKey: true })
  .extend({
    catalogRow: z.number().int().min(0).max(9999),
    catalogHash: z.string().regex(/^\d+$/),
    type: z.string().min(1).max(120),
    owner: z.number().int().min(0).max(15).optional(),
    expectedId: z.string().min(1).max(120).optional(),
  })
  .strict();
export const placementPointCreateSchema = documentTargetSchema.extend({
  x: placementWriteSchema.shape.x, y: placementWriteSchema.shape.y,
  name: placementNameSchema.refine(value => value.trim().length > 0),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const catalogSchema = z.object({
  layer: z.enum(["Doodads", "Units"]),
  catalogHash: z.string().regex(/^\d+$/),
  brush: z.string(),
  directWorldPlacement: z.boolean().optional(),
  total: z.number().int().min(0).max(10000),
  matches: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  owners: z
    .array(z.object({ id: z.number().int().min(0).max(16), label: z.string() }))
    .max(32)
    .optional(),
  rows: z.array(z.object({ row: z.number().int().nonnegative(), type: z.string() })).max(16),
});
type Write = z.infer<typeof placementWriteSchema>;

/** Original visible objects copy/place/properties, never a map archive writer. */
// Full native-property comparison is bounded to limit editor work per mutation.
const templateGroupLimit = 64;

/** Targets a specific Editor window for placement commands and verifies the active scene before editing. */
export class LivePlacement {
  busy = false;
  private closed = false;
  private current?: Promise<unknown>;
  private snapshots = new Map<string, Snapshot>();
  private document: LiveDocument;
  constructor(
    root: string,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked: () => boolean = () => false,
    private readonly pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {
    this.document = new LiveDocument(root, desktop);
  }

  capabilities() {
    return {
      backend: "original_terrain_controls",
      scope:
        "Create and move supported objects, and edit composite regions, region names and camera properties on 98745",
      tools: [
        "live.placement.prepare",
        "live.placement.inspect",
        "live.placement.inspect_object",
        "live.placement.catalog",
        "live.placement.create",
        "live.placement.create_point",
        "live.placement.region_rectangle",
        "live.placement.region_circle",
        "live.placement.region_diamond",
        "live.placement.regions",
        "live.placement.region_create",
        "live.placement.region_shapes",
        "live.placement.region_rename",
        "live.placement.cameras",
        "live.placement.camera",
        "live.placement.create_group",
        "live.placement.job_start",
        "live.placement.job_status",
        "live.placement.job_cancel",
        "live.placement.duplicate",
        "live.placement.move",
        "live.placement.delete",
      ],
      copiesCreated: 0,
      reopensMap: false,
      requiresConnect: false,
      requires:
        "Editor x64 with English Terrain controls; at most 8192 listed objects and 64 matching instances including a new object; half-unit coordinates",
      editorBuilds: {
        "5.0.17.98310": "Original bounded placement provider with clipboard duplication",
        "5.0.17.98745": "Original layer, scene, properties, object movement, explicit-world palette placement, Normal Points, regions and cameras",
      },
      unsupported: [
        "Types absent from the current filtered palette",
        "Deletion in layers with more than 32 objects",
        "Clipboard instance duplication on 98745",
        "Terrain",
        "GUI triggers",
      ],
      evidence:
        "Native instance/count/coordinate readback; rendered appearance and pathing need separate review",
      deletionReferenceSafety:
        "Saved GUI and Galaxy literals checked by matching position and type. Unresolved identity, dirty memory or dynamic references require manual review.",
      save: "live.document.status then live.document.save",
    };
  }
  async prepare(input: z.input<typeof placementPrepareSchema>) {
    return this.run(async () => {
      const { layer, ...target } = placementPrepareSchema.parse(input),
        status = await this.document.status(target);
      target.archive = status.archive;
      const window = await this.window(target);
      if (!window.enabled) throw Error("LIVE_PLACEMENT_USER_DIALOG_PRESENT");
      return withEditorLease(window, async () => {
        await this.desktop.command(window, 31, { unit: layer });
        return {
          layerRequested: layer,
          archive: target.archive,
          windowId: window.windowId,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  private async window(target: Target, previous?: EditorWindow) {
    const w = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((w) => w.windowId === target.windowId);
    if (
      !w ||
      !w.title.startsWith("Terrain - [") ||
      !(await currentDocumentMatches(this.desktop, w, target.archive)) ||
      (previous && (previous.processId !== w.processId || previous.processStart !== w.processStart))
    )
      throw Error("LIVE_PLACEMENT_WINDOW_CHANGED");
    return w;
  }
  private async guard(s: Snapshot, allowDialog = false) {
    const status = await this.document.status(s.target);
    const w = await this.window(s.target, s.window);
    if (status.sha256 !== s.sha256) throw Error("LIVE_PLACEMENT_ARCHIVE_CHANGED");
    if (!allowDialog && !w.enabled) throw Error("LIVE_PLACEMENT_USER_DIALOG_PRESENT");
    return w;
  }
  private async command(
    s: Snapshot,
    op: number,
    args: Parameters<MemoryDesktop["command"]>[2] = {},
    allowDialog = false,
  ) {
    // The helper checks exact HWND/PID/start/document on every call. Archive guards
    // bracket the workflow and precede actual writes; inventory is not polled per read.
    const write =
      op === 36 || op === 39 || op === 45 || (op === 34 && args?.field === "commitPreview");
    const result = await this.desktop.command(
      write ? await this.guard(s, allowDialog) : s.window,
      op,
      args,
    );
    const status = result as { status?: string; error?: string };
    if (status?.error || status?.status === "unknown")
      throw Error(status.error ?? "LIVE_PLACEMENT_NATIVE_UNKNOWN");
    return result;
  }
  // Remember the successful transport format only. Never reuse live objects or hashes.
  private pagedTarget?: string;

  private async scene(s: Snapshot, previous?: Scene) {
    const key = JSON.stringify([s.window.processId, s.window.processStart, s.window.windowId,
      s.target.archive, s.sha256]);
    const pages = () => readPlacementScenePages((offset, expected) =>
      this.command(s, 37, { field: "page", value: String(offset), expected }), previous,
    );
    let scene: Scene;
    if (this.pagedTarget === key) {
      scene = await pages();
      if (scene.count <= 128) this.pagedTarget = undefined;
    } else {
      try {
        scene = sceneSchema.parse(await this.command(s, 37));
      } catch (error) {
        if (
          !String(error).includes("LIVE_PLACEMENT_OBJECT_SCENE_BOUND") &&
          !String(error).includes("LIVE_MEMORY_RESULT_BOUND")
        )
          throw error;
        scene = await pages();
        this.pagedTarget = key;
      }
    }
    if (s.scene && scene.layer !== s.scene.layer) throw Error("LIVE_PLACEMENT_LAYER_CHANGED");
    if (
      scene.count !== scene.objects.length ||
      new Set(scene.objects.map((o) => o.key)).size !== scene.count
    )
      throw Error("LIVE_PLACEMENT_INSTANCE_IDENTITIES_INVALID");
    return scene;
  }
  private async run<T>(task: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_PLACEMENT_WORKFLOW_BUSY");
    this.busy = true;
    const pending = task();
    this.current = pending;
    try {
      return await pending;
    } finally {
      this.busy = false;
      this.current = undefined;
    }
  }
  async inspect(input: z.input<typeof placementInspectSchema>, expectedSha256?: string, keys?: ReadonlySet<string>) {
    return this.run(async () => {
      const parsed = placementInspectSchema.parse(input),
        target = { archive: parsed.archive, windowId: parsed.windowId },
        status = await this.document.status(target);
      if (expectedSha256 && expectedSha256 !== status.sha256) throw Error("LIVE_SEQUENCE_DOCUMENT_CHANGED");
      target.archive = status.archive;
      const window = await this.window(target);
      if (!window.enabled) throw Error("LIVE_PLACEMENT_USER_DIALOG_PRESENT");
      const s: Snapshot = {
        target,
        window,
        sha256: status.sha256,
        scene: undefined as unknown as Scene,
        expires: Date.now() + 90000,
      };
      return withEditorLease(window, async () => {
        s.scene = await this.scene(s);
        if (parsed.expectedSceneHash && parsed.expectedSceneHash !== s.scene.sceneHash)
          throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        const filtered = keys !== undefined || parsed.type !== undefined || parsed.name !== undefined;
        const matches = filtered ? s.scene.objects.filter(item =>
          (!keys || keys.has(item.key)) &&
          (parsed.type === undefined || item.type === parsed.type) &&
          (parsed.name === undefined || item.name === parsed.name)) : s.scene.objects;
        if (parsed.offset > matches.length) throw Error("LIVE_PLACEMENT_PAGE_INVALID");
        const page = matches.slice(parsed.offset, parsed.offset + parsed.limit);
        const details: Record<string, unknown> = {};
        if (parsed.details) {
          const inspected = filtered ? page : s.scene.objects;
          if (inspected.length > 32) throw Error("LIVE_PLACEMENT_DETAILS_BOUND");
          for (const item of inspected)
            details[item.key] = await this.readProperties(s, item);
          if ((await this.scene(s)).sceneHash !== s.scene.sceneHash)
            throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        }
        for (const [key, snapshot] of this.snapshots)
          if (snapshot.expires <= Date.now()) this.snapshots.delete(key);
        if (this.snapshots.size >= 32) this.snapshots.delete(this.snapshots.keys().next().value!);
        s.expires = Date.now() + 90000;
        const snapshotId = randomUUID();
        this.snapshots.set(snapshotId, s);
        return {
          snapshotId,
          expiresInSeconds: 90,
          ...s.scene,
          objects: page,
          ...(filtered ? { matchingCount: matches.length } : {}),
          offset: parsed.offset,
          nextOffset:
            parsed.offset + parsed.limit < matches.length ? parsed.offset + parsed.limit : null,
          ...(parsed.details ? { details } : {}),
          windowId: window.windowId,
          archive: target.archive,
          documentDirty: documentDirty(window),
          copiesCreated: 0,
          mutation: false,
          keyScope: "Current scene snapshot rows; not persistent map instance IDs",
        };
      });
    });
  }
  private consume(input: Pick<Write, "snapshotId" | "objectKey">) {
    const s = this.snapshots.get(input.snapshotId);
    this.snapshots.delete(input.snapshotId);
    if (!s || s.expires <= Date.now()) throw Error("LIVE_PLACEMENT_SNAPSHOT_EXPIRED_OR_CONSUMED");
    const object = s.scene.objects.find((o) => o.key === input.objectKey);
    if (!object) throw Error("LIVE_PLACEMENT_SOURCE_NOT_IN_SNAPSHOT");
    return { s, object };
  }
  private async select(s: Snapshot, item: Item) {
    const token = randomUUID();
    const reply = await this.command(s, 32, {
      unit: String(item.row),
      field: item.key,
      expected: item.type,
      token,
    }) as { selectionConfirmed?: boolean; selection?: number; type?: string } | undefined;
    // Older adapters post mouse messages. Only the synchronous list path verifies the selected row.
    if (reply?.selectionConfirmed !== true || reply.selection !== item.row || reply.type !== item.type)
      await this.pause(100);
    return (await this.window(s.target, s.window)).enabled ? undefined : token;
  }
  private async properties(s: Snapshot, item: Item) {
    let token = await this.select(s, item);
    if (!token) {
      token = randomUUID();
      await this.command(s, 35, { unit: item.key, expected: item.type, value: item.name, token });
    }
    return this.openedProperties(s, token);
  }
  private async openedProperties(s: Snapshot, token: string) {
    for (let i = 0; i < 30; i++) {
      try {
        const reply = (await this.command(s, 30, { token, field: "properties" }, true)) as { properties?: unknown };
        const p = propertiesSchema.parse(reply.properties);
        if (p.manualInput || p.fingerprint !== p.initial)
          throw Error("LIVE_PLACEMENT_MANUAL_PROPERTIES_CHANGED");
        if (!p.matches) {
          await this.command(s, 38, { token, expected: p.fingerprint }, true);
          await this.waitEnabled(s);
          throw Error("LIVE_PLACEMENT_SELECTED_OBJECT_MISMATCH");
        }
        return { token, ...p };
      } catch (error) {
        if (!String(error).includes("LIVE_PLACEMENT_PROPERTIES_NOT_READY")) throw error;
      }
      await this.pause(50);
    }
    throw Error("LIVE_PLACEMENT_PROPERTIES_UNCONFIRMED");
  }
  private async waitEnabled(s: Snapshot) {
    // Large maps can spend several seconds refreshing the native Terrain view
    // after a properties dialog closes. Observe the original window once; never
    // replay the submitted edit while the editor is still processing it.
    for (let i = 0; i < 200; i++) {
      if ((await this.window(s.target, s.window)).enabled) return;
      await this.pause(100);
    }
    throw Error("LIVE_PLACEMENT_DIALOG_OUTCOME_UNKNOWN");
  }
  private async readProperties(s: Snapshot, item: Item) {
    const p = await this.properties(s, item);
    await this.command(s, 38, { token: p.token, expected: p.fingerprint }, true);
    await this.waitEnabled(s);
    const owner = p.owner?.match(/^\((\d+)\)/)?.[1];
    return {
      fingerprint: p.fingerprint,
      x: Number(p.x),
      y: Number(p.y),
      name: p.name,
      ...(owner !== undefined ? { owner: Number(owner) } : {}),
    };
  }
  private async captureType(s: Snapshot, scene: Scene, type: string) {
    const objects = scene.objects.filter((o) => o.type === type);
    if (objects.length > templateGroupLimit) throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
    const records = [];
    for (const object of objects)
      records.push({ object, ...(await this.readProperties(s, object)) });
    if ((await this.scene(s)).sceneHash !== scene.sceneHash)
      throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
    return records;
  }
  private async waitForCountChange(s: Snapshot, beforeCount: number) {
    for (let i = 0; i < 100; i++) {
      const current = z
        .object({ layer: sceneSchema.shape.layer, count: z.number().int().min(0).max(8192) })
        .parse(await this.command(s, 37, { field: "count" }));
      if (current.layer !== s.scene.layer) throw Error("LIVE_PLACEMENT_LAYER_CHANGED");
      if (current.count !== beforeCount) break;
      await this.pause(100);
    }
    // A changed count is only a signal: reconstruct and verify the complete
    // guarded scene once before identifying or editing the new instance.
    return this.scene(s);
  }
  private async position(s: Snapshot, object: Item, input: Pick<Write, "x" | "y" | "name">, preservePointName = false, observe?: (scene: Scene) => void) {
    const before = await this.properties(s, object);
    const unchanged = preservePointName && Number(before.x) === input.x && Number(before.y) === input.y;
    await this.command(
      s,
      unchanged ? 38 : 36,
      {
        token: before.token,
        expected: before.fingerprint,
        unit: String(input.x),
        field: String(input.y),
        value: preservePointName ? "" : input.name === "" ? "\u001f" : (input.name ?? ""),
      },
      true,
    );
    await this.waitEnabled(s);
    let scene = await this.scene(s, s.scene),
      stable: string | undefined;
    for (let i = 0; ; i++) {
      const named =
        !input.name ||
        scene.objects.filter((o) => o.name === input.name && o.type === object.type).length === 1;
      const cleared =
        input.name !== "" || !before.name || !scene.objects.some((o) => o.name === before.name);
      if (named && cleared && stable === scene.sceneHash) break;
      if (i >= 30) throw Error("LIVE_PLACEMENT_SCENE_NOT_SETTLED");
      stable = scene.sceneHash;
      await this.pause(50);
      scene = await this.scene(s, scene);
    }
    const matches = scene.objects.filter((o) => o.name === input.name && o.type === object.type);
    let current: Item | undefined,
      after: Awaited<ReturnType<LivePlacement["readProperties"]>> | undefined;
    if (input.name && matches.length === 1) {
      current = matches[0];
      after = await this.readProperties(s, current);
    } else {
      const details = await this.captureType(s, scene, object.type);
      const candidates = details.filter(
        (d) => d.x === input.x && d.y === input.y && d.name === input.name,
      );
      if (candidates.length === 1) {
        current = candidates[0].object;
        after = candidates[0];
      }
    }
    if (!current || !after) throw Error("LIVE_PLACEMENT_COMMITTED_OBJECT_AMBIGUOUS");
    const verified =
      Number(after.x) === input.x && Number(after.y) === input.y && after.name === input.name;
    if (verified) observe?.(scene);
    return {
      verified,
      ...(unchanged ? { unchanged: true as const } : {}),
      before: { x: Number(before.x), y: Number(before.y), name: before.name },
      after: {
        x: Number(after.x),
        y: Number(after.y),
        name: after.name,
        ...(after.owner !== undefined ? { owner: after.owner } : {}),
      },
      objectKey: current.key,
      scene: {
        layer: scene.layer,
        count: scene.count,
        selectedKey: scene.selectedKey,
        sceneHash: scene.sceneHash,
      },
    };
  }
  async move(input: Write, chain?: (snapshotId: string) => void) {
    return this.write(placementWriteSchema.parse(input), false, chain);
  }
  async duplicate(input: Write) {
    return this.write(placementWriteSchema.parse(input), true);
  }
  async delete(input: z.infer<typeof placementDeleteSchema>) {
    return this.run(async () => {
      const args = placementDeleteSchema.parse(input),
        { s, object } = this.consume(args);
      if (s.scene.layer === "Points") throw Error("LIVE_POINT_DELETE_UNQUALIFIED");
      return withEditorLease(await this.guard(s), async () => {
        const before = await this.scene(s);
        if (before.sceneHash !== s.scene.sceneHash) throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        if (before.preview) throw Error("LIVE_PLACEMENT_EXISTING_PASTE_PREVIEW");
        if (before.count > 32)
          throw Error(
            "LIVE_PLACEMENT_DELETE_SCENE_BOUND: direct verification is limited to 32 objects. If same-file refresh is accepted, identify exact Objects component IDs and use objects remove ids=... in a refresh session. A live objectKey is not an Objects ID; trigger references are not rewritten.",
          );
        const originals: Array<
          { object: Item } & Awaited<ReturnType<LivePlacement["readProperties"]>>
        > = [];
        for (const item of before.objects)
          originals.push({ object: item, ...(await this.readProperties(s, item)) });
        if ((await this.scene(s)).sceneHash !== before.sceneHash)
          throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        const target = originals.find((o) => o.object.key === object.key)!;
        const current = await this.guard(s);
        const { guardPlacementDeletion } = await import("./placementDeleteGuard.js");
        const references = await guardPlacementDeletion(
          s.target.archive, { ...target, layer: s.scene.layer === "Units" ? "Units" : "Doodads", type: object.type },
          documentDirty(current), args.acknowledgeUncheckedReferences === true,
        );
        let attempted = false;
        try {
          const selected = await this.readProperties(s, object),
            ready = await this.scene(s);
          if (
            selected.fingerprint !== target.fingerprint ||
            ready.sceneHash !== before.sceneHash ||
            ready.selectedKey !== object.key
          )
            throw Error("LIVE_PLACEMENT_DELETE_SELECTION_CHANGED");
          if (documentDirty(await this.guard(s)) !== documentDirty(current))
            throw Error("LIVE_PLACEMENT_DOCUMENT_CHANGED");
          attempted = true;
          const native = await this.command(s, 39, {
            unit: object.key,
            field: object.type,
            value: object.name,
            expected: before.sceneHash,
          });
          z.object({ deleteRequested: z.literal(true) }).parse(native);
          let after = await this.scene(s);
          for (let i = 0; after.count === before.count && i < 30; i++) {
            await this.pause(50);
            after = await this.scene(s);
          }
          if (after.count !== before.count - 1)
            throw Error("LIVE_PLACEMENT_DELETE_COUNT_UNCONFIRMED");
          const remaining = [];
          for (const item of after.objects)
            remaining.push({ object: item, ...(await this.readProperties(s, item)) });
          if ((await this.scene(s)).sceneHash !== after.sceneHash)
            throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
          const identity = (entry: (typeof originals)[number]) =>
            entry.object.type + "\0" + entry.fingerprint;
          const expected = originals
              .filter((o) => o.object.key !== object.key)
              .map(identity)
              .sort(),
            actual = remaining.map(identity).sort();
          const preserved = JSON.stringify(expected) === JSON.stringify(actual),
            fresh = await this.guard(s);
          return {
            status: preserved ? "applied" : "verification_failed",
            verificationScope:
              "Selected deletion count and visible native properties of the active layer; whole-document serialization is separate",
            deleted: true,
            removed: {
              type: object.type,
              name: target.name,
              x: target.x,
              y: target.y,
              ...(target.owner === undefined ? {} : { owner: target.owner }),
            },
            countBefore: before.count,
            countAfter: after.count,
            layer: before.layer,
            remainingPropertiesPreserved: preserved,
            wholeDocumentPersistenceVerified: false,
            ...references,
            documentDirty: documentDirty(fresh),
            copiesCreated: 0,
            reopensMap: false,
            saved: false,
            retryMutation: false,
            native,
          };
        } catch (error) {
          const observed = attempted ? await this.document.status(s.target).catch(() => undefined) : undefined;
          const dialogPresent = observed?.processId === s.window.processId &&
            observed.processStart === s.window.processStart && observed.dialogPresent;
          return {
            status: attempted ? "unknown" : "failed",
            deleteAttempted: attempted,
            error: String(error),
            ...(dialogPresent ? { dialogPresent: true } : {}),
            ...references,
            copiesCreated: 0,
            reopensMap: false,
            saved: false,
            retryMutation: false,
            recovery: dialogPresent
              ? "A dialog is open in this document. Review it in the Editor, then inspect the remaining objects before saving. Do not replay deletion."
              : "Inspect the same current scene/dialog. Never repeat deletion or dismiss user/native confirmation dialogs automatically",
          };
        }
      });
    });
  }
  private snapshot(id: string, consume = false) {
    const s = this.snapshots.get(id);
    if (consume) this.snapshots.delete(id);
    if (!s || s.expires <= Date.now()) throw Error("LIVE_PLACEMENT_SNAPSHOT_EXPIRED_OR_CONSUMED");
    return s;
  }
  /** Preflight a group against one snapshot; each individual mutation still revalidates it. */
  checkGroupCapacity(snapshotId: string, objects: readonly { type: string; name?: string }[]) {
    const scene = this.snapshot(snapshotId).scene;
    if (scene.count + objects.length > 8192) throw Error("LIVE_PLACEMENT_SCENE_BOUND");
    const counts = new Map<string, number>(),
      names = new Set(scene.objects.map((object) => object.name).filter(Boolean));
    for (const object of scene.objects) counts.set(object.type, (counts.get(object.type) ?? 0) + 1);
    for (const { type, name } of objects) {
      const count = (counts.get(type) ?? 0) + 1;
      if (count > templateGroupLimit) throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
      counts.set(type, count);
      if (name) {
        if (names.has(name)) throw Error("LIVE_PLACEMENT_UNIQUE_NAME_REQUIRED");
        names.add(name);
      }
    }
  }
  async inspectObject(input: z.input<typeof placementObjectKeySchema>) {
    return this.run(async () => {
      const args = placementObjectKeySchema.parse(input),
        s = this.snapshot(args.snapshotId);
      return withEditorLease(await this.guard(s), async () => {
        const before = await this.scene(s);
        if (before.sceneHash !== s.scene.sceneHash) throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        const item = before.objects.find((object) => object.key === args.objectKey);
        if (!item) throw Error("LIVE_PLACEMENT_SOURCE_NOT_IN_SNAPSHOT");
        const properties = await this.readProperties(s, item);
        if ((await this.scene(s)).sceneHash !== before.sceneHash)
          throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        return {
          snapshotId: args.snapshotId,
          objectKey: item.key,
          type: item.type,
          layer: before.layer,
          sceneHash: before.sceneHash,
          ...properties,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  async catalog(input: z.input<typeof placementCatalogSchema>) {
    return this.run(async () => {
      const args = placementCatalogSchema.parse(input),
        s = this.snapshot(args.snapshotId);
      return withEditorLease(await this.guard(s), async () => {
        if ((await this.scene(s)).sceneHash !== s.scene.sceneHash)
          throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        await this.command(s, 43, { field: "list" });
        await this.pause(100);
        const result = catalogSchema.parse(
          await this.command(s, 43, { unit: args.query, value: String(args.offset) }),
        );
        if (result.layer !== s.scene.layer) throw Error("LIVE_PLACEMENT_LAYER_CHANGED");
        return {
          ...result,
          snapshotId: args.snapshotId,
          filteredPalette: true,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  async create(input: z.input<typeof placementCreateSchema>) {
    return this.run(async () => {
      const args = placementCreateSchema.parse(input),
        s = this.snapshot(args.snapshotId, true);
      if (s.scene.layer === "Points") throw Error("LIVE_POINT_CREATION_REQUIRES_CREATE_POINT");
      if (s.scene.layer === "Units" && args.owner === undefined)
        throw Error("LIVE_PLACEMENT_UNIT_OWNER_REQUIRED");
      if (s.scene.layer === "Doodads" && args.owner !== undefined)
        throw Error("LIVE_PLACEMENT_DOODAD_OWNER_UNSUPPORTED");
      return withEditorLease(await this.guard(s), async () => {
        const before = await this.scene(s);
        if (before.sceneHash !== s.scene.sceneHash) throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        if (before.preview) throw Error("LIVE_PLACEMENT_EXISTING_PASTE_PREVIEW");
        if (
          before.count >= 8192 ||
          before.objects.filter((o) => o.type === args.type).length >= templateGroupLimit
        )
          throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
        const name = args.name ?? `MCP ${args.type.slice(0, 40)} ${randomUUID().slice(0, 8)}`;
        if (!name) throw Error("LIVE_PLACEMENT_CREATE_UNIQUE_NAME_REQUIRED");
        if (before.objects.some((o) => o.name === name))
          throw Error("LIVE_PLACEMENT_UNIQUE_NAME_REQUIRED");
        const originals = await this.captureType(s, before, args.type);
        await this.command(s, 44, {
          unit: String(args.catalogRow),
          field: args.type,
          expected: args.catalogHash,
          value: args.owner === undefined ? "" : String(args.owner),
        });
        let catalog: z.infer<typeof catalogSchema> | undefined;
        for (let i = 0; i < 25; i++) {
          catalog = catalogSchema.parse(await this.command(s, 43, { unit: args.type }));
          if (
            catalog.brush.startsWith("Brush: " + args.type + " (") ||
            catalog.brush === "Brush: " + args.type
          )
            break;
          await this.pause(50);
        }
        if (
          !catalog ||
          catalog.catalogHash !== args.catalogHash ||
          !(
            catalog.brush.startsWith("Brush: " + args.type + " (") ||
            catalog.brush === "Brush: " + args.type
          )
        )
          throw Error("LIVE_PALETTE_BRUSH_UNCONFIRMED");
        const idPrefix = "Brush: " + args.type + " (";
        const nativeCatalogId = catalog.brush.startsWith(idPrefix)
          ? catalog.brush.slice(idPrefix.length).match(/^([^()]{1,120})\)/)?.[1]
          : undefined;
        if (args.expectedId !== undefined && nativeCatalogId !== args.expectedId)
          throw Error("LIVE_PALETTE_CATALOG_ID_MISMATCH");
        let createdKey: string | undefined;
        try {
          // Submitted once. A lost acknowledgement never replays placement.
          await this.command(s, 45, {
            unit: catalog.brush,
            expected: before.sceneHash,
            field: args.catalogHash,
            value: catalog.directWorldPlacement
              ? `${args.catalogRow}|${args.x}|${args.y}`
              : String(args.catalogRow),
            token: args.owner === undefined ? "" : String(args.owner),
          });
          const placed = await this.waitForCountChange(s, before.count);
          if (placed.count !== before.count + 1) throw Error("LIVE_PLACEMENT_CREATION_UNCONFIRMED");
          await this.command(s, 31, { field: "selection" });
          const created = await this.identifyNewInstance(s, placed, args.type, originals);
          const item = created.object;
          createdKey = item.key;
          if (args.owner !== undefined && created.owner !== args.owner)
            throw Error("LIVE_PLACEMENT_CREATED_OWNER_MISMATCH");
          const result = await this.position(s, item, {
            x: args.x,
            y: args.y,
            name,
          });
          const ownerVerified = args.owner === undefined || result.after.owner === args.owner;
          return {
            status: result.verified && ownerVerified ? "applied" : "verification_failed",
            ...result,
            ownerVerified,
            created: true,
            source: "native_catalog_palette",
            nativeCatalogId: nativeCatalogId ?? null,
            type: args.type,
            layer: s.scene.layer,
            countBefore: before.count,
            countAfter: result.scene.count,
            archive: s.target.archive,
            documentDirty: documentDirty(await this.guard(s)),
            copiesCreated: 0,
            reopensMap: false,
            retryMutation: false,
          };
        } catch (error) {
          return {
            status: createdKey ? "partial" : "unknown",
            objectKey: createdKey,
            error: String(error),
            archive: s.target.archive,
            copiesCreated: 0,
            reopensMap: false,
            retryMutation: false,
            recovery:
              "Inspect the same document; do not replay catalog placement, issue global Undo or replace the archive",
          };
        }
      });
    });
  }
  private async identifyNewInstance(s: Snapshot, scene: Scene, type: string, originals: Array<{ fingerprint: string }>) {
    const after = await this.captureType(s, scene, type);
    const counts = new Map<string, number>();
    for (const record of originals) counts.set(record.fingerprint, (counts.get(record.fingerprint) ?? 0) + 1);
    const extras: typeof after = [];
    for (const record of after) {
      const count = counts.get(record.fingerprint) ?? 0;
      if (count) counts.set(record.fingerprint, count - 1);
      else extras.push(record);
    }
    if (extras.length !== 1 || [...counts.values()].some(Boolean) ||
        after.filter(record => record.fingerprint === extras[0].fingerprint).length !== 1)
      throw Error("LIVE_PLACEMENT_NEW_INSTANCE_AMBIGUOUS");
    return extras[0];
  }
  async createPoint(input: z.infer<typeof placementPointCreateSchema>) {
    const args = placementPointCreateSchema.parse(input);
    return this.run(async () => {
      const source = await this.document.status({ archive: args.archive, windowId: args.windowId });
      if (source.sha256 !== args.expectedSha256) throw Error("LIVE_PLACEMENT_ARCHIVE_CHANGED");
      const target = { archive: source.archive, windowId: source.windowId };
      const window = await this.window(target);
      const s: Snapshot = { target, window, sha256: source.sha256, scene: undefined as unknown as Scene, expires: 0 };
      return withEditorLease(window, async () => {
        const status = await this.document.status(target);
        if (status.sha256 !== source.sha256 || status.processId !== source.processId || status.processStart !== source.processStart)
          throw Error("LIVE_PLACEMENT_ARCHIVE_CHANGED");
        if (status.dialogPresent || status.pendingInput || status.pendingXmlBuffers)
          throw Error("LIVE_POINT_PLACEMENT_REQUIRES_READY_DOCUMENT");
        await this.command(s, 31, { unit: "Points" });
        await this.command(s, 31, { field: "selection" });
        const before = await this.scene(s);
        s.scene = before;
        if (before.layer !== "Points" || before.preview || before.count >= 8192)
          throw Error("LIVE_POINT_PLACEMENT_SCENE_UNAVAILABLE");
        const originals = await this.captureType(s, before, "Normal");
        const named = before.objects.filter(point => point.name === args.name);
        if (named.length) {
          const point = named.length === 1 && originals.find(record => record.object.key === named[0].key);
          if (point && point.x === args.x && point.y === args.y)
            return { status: "unchanged" as const, ...target, point: { x: point.x, y: point.y, name: point.name },
              objectKey: point.object.key, mapMutation: false, copiesCreated: 0, reopensMap: false };
          throw Error("LIVE_POINT_NAME_CONFLICT");
        }
        if (originals.length >= templateGroupLimit) throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
        const brush = "Brush: Point (Normal)";
        const nativeTarget = { field: "normal_point", unit: brush, expected: before.sceneHash };
        z.object({ paletteSelectionRequested: z.literal(true) }).parse(await this.command(s, 44, nativeTarget));
        let ready = false;
        for (let attempt = 0; attempt < 12; ++attempt) {
          const current = z.object({ brush: z.string() }).parse(await this.command(s, 43, nativeTarget));
          if (current.brush === brush) { ready = true; break; }
          await this.pause(80);
        }
        if (!ready) throw Error("LIVE_POINT_BRUSH_UNCONFIRMED");
        let objectKey: string | undefined;
        try {
          const native = await this.command(s, 45, { ...nativeTarget, value: `${args.x}|${args.y}` });
          z.object({ placementRequested: z.literal(true) }).parse(native);
          const placed = await this.waitForCountChange(s, before.count);
          if (placed.count !== before.count + 1) throw Error("LIVE_PLACEMENT_CREATION_UNCONFIRMED");
          await this.command(s, 31, { field: "selection" });
          const added = await this.identifyNewInstance(s, placed, "Normal", originals);
          objectKey = added.object.key;
          const result = await this.position(s, added.object, args);
          return { status: result.verified ? "applied" as const : "verification_failed" as const,
            ...target, ...result, type: "Normal" as const, countBefore: before.count, countAfter: result.scene.count,
            documentDirty: documentDirty(await this.guard(s)), copiesCreated: 0, reopensMap: false, retryMutation: false };
        } catch (error) {
          return { status: objectKey ? "partial" as const : "unknown" as const, ...target, objectKey,
            error: String(error), copiesCreated: 0, reopensMap: false, retryMutation: false };
        }
      });
    });
  }
  private async write(input: Write, duplicate: boolean, chain?: (snapshotId: string) => void) {
    return this.run(async () => {
      const { s, object } = this.consume(input);
      const point = s.scene.layer === "Points";
      if (point && (duplicate || object.type !== "Normal" || !object.name ||
          (input.name !== undefined && input.name !== object.name)))
        throw Error("LIVE_POINT_MOVE_REQUIRES_EXISTING_NAMED_NORMAL_POINT");
      return withEditorLease(await this.guard(s), async () => {
        const before = await this.scene(s, s.scene);
        if (before.sceneHash !== s.scene.sceneHash) throw Error("LIVE_PLACEMENT_SCENE_CHANGED");
        if (before.preview) throw Error("LIVE_PLACEMENT_EXISTING_PASTE_PREVIEW");
        if (point) {
          const map = new MapInfoDocument(await readArchiveEntry(s.target.archive, "MapInfo"));
          if (input.x >= map.width || input.y >= map.height) throw Error("LIVE_POINT_OUTSIDE_MAP");
        }
        input = {
          ...input,
          name:
            input.name ??
            (duplicate
              ? `MCP ${object.type.slice(0, 40)} ${randomUUID().slice(0, 8)}`
              : object.name),
        };
        if (
          input.name &&
          before.objects.some((o) => o.name === input.name && (duplicate || o.key !== object.key))
        )
          throw Error("LIVE_PLACEMENT_UNIQUE_NAME_REQUIRED");
        const matchingCount = before.objects.filter((o) => o.type === object.type).length;
        if (duplicate && (before.count >= 8192 || matchingCount >= templateGroupLimit))
          throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
        if (!input.name && matchingCount > templateGroupLimit)
          throw Error("LIVE_PLACEMENT_TEMPLATE_GROUP_BOUND");
        let changed = false,
          createdKey: string | undefined;
        try {
          let item = object;
          if (duplicate) {
            const originals = await this.captureType(s, before, item.type);
            const opened = await this.select(s, item);
            if (opened) {
              const p = await this.openedProperties(s, opened);
              await this.command(s, 38, { token: opened, expected: p.fingerprint }, true);
              await this.waitEnabled(s);
            }
            await this.command(s, 33, { unit: item.key });
            await this.command(s, 34);
            let preview = await this.scene(s);
            for (let i = 0; !preview.preview && i < 20; i++) {
              await this.pause(50);
              preview = await this.scene(s);
            }
            if (
              preview.sceneHash !== before.sceneHash ||
              !preview.preview.startsWith("Pasting: " + (item.name || item.type) + " (")
            )
              throw Error("LIVE_PLACEMENT_PREVIEW_UNCONFIRMED");
            changed = true; // Once submitted, placement is never replayed, even after a lost reply.
            await this.command(s, 34, {
              field: "commitPreview",
              unit: preview.preview,
              expected: preview.sceneHash,
            });
            const placed = await this.waitForCountChange(s, before.count);
            if (placed.count !== before.count + 1)
              throw Error("LIVE_PLACEMENT_CREATION_UNCONFIRMED");
            await this.command(s, 31, { field: "selection" });
            // Terrain's owner-data list reindexes rows on insertion. Compare full native
            // properties instead of treating ListView row IDs as persistent map tags.
            const after = await this.captureType(s, placed, item.type);
            const counts = new Map<string, number>();
            for (const o of originals)
              counts.set(o.fingerprint, (counts.get(o.fingerprint) ?? 0) + 1);
            const extras: typeof after = [];
            for (const o of after) {
              const left = counts.get(o.fingerprint) ?? 0;
              if (left) counts.set(o.fingerprint, left - 1);
              else extras.push(o);
            }
            if (
              extras.length !== 1 ||
              [...counts.values()].some(Boolean) ||
              originals.some((o) => o.fingerprint === extras[0].fingerprint) ||
              after.filter((o) => o.fingerprint === extras[0].fingerprint).length !== 1
            )
              throw Error("LIVE_PLACEMENT_NEW_INSTANCE_AMBIGUOUS");
            item = extras[0].object;
            createdKey = item.key;
          }
          changed = true;
          let observed: Scene | undefined;
          const result = await this.position(s, item, input, point, (scene) => { observed = scene; });
          const final = await this.guard(s);
          if (chain && observed) {
            // Row keys are valid only while ordering and all unrelated names remain stable.
            if (result.objectKey !== item.key || !stablePlacementRows(before, observed, item.key))
              throw Error("LIVE_SEQUENCE_PLACEMENT_REORDERED");
            const id = randomUUID();
            this.snapshots.set(id, { ...s, scene: observed, expires: Date.now() + 90000 });
            chain(id);
          }
          return {
            status: !result.verified ? "verification_failed" : result.unchanged ? "unchanged" : "applied",
            ...result,
            created: duplicate,
            layer: s.scene.layer,
            countBefore: before.count,
            countAfter: result.scene.count,
            archive: s.target.archive,
            archiveUnchanged: true,
            documentDirty: documentDirty(final),
            windowId: final.windowId,
            copiesCreated: 0,
            reopensMap: false,
            retryMutation: false,
          };
        } catch (error) {
          if (!changed) throw error;
          return {
            status: createdKey ? "partial" : "unknown",
            objectKey: createdKey,
            archive: s.target.archive,
            copiesCreated: 0,
            reopensMap: false,
            retryMutation: false,
            error: String(error),
            recovery:
              "Inspect the same document and native dialogs; do not replay placement or overwrite the archive",
          };
        }
      });
    });
  }
  async close() {
    this.closed = true;
    await this.current;
    this.snapshots.clear();
    await this.desktop.close?.();
  }
}
