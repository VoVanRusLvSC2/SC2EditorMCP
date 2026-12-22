// Apply qualified terrain operations in the current viewport or at exact world coordinates.
// Native readback and history determine which changes count as applied.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { EditorWindow } from "./desktop.js";
import { documentTargetSchema, LiveDocument } from "./document.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { liveDigest, liveFileDigest } from "./identity.js";
import { withEditorLease, withEditorSequenceLease } from "./editorLease.js";
import { WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import { valueNoise } from "../../core/geometry.js";
import { loadRefreshRevision } from "./refreshHistory.js";

export const liveTerrainFlattenSchema = documentTargetSchema
  .extend({
    entireMap: z.literal(true),
    clearUndo: z.literal(true),
    height: z.number().min(0).max(16),
  })
  .strict();
export const liveTerrainPointSchema = documentTargetSchema.extend({
  x: z.number().int().min(0).max(32767),
  y: z.number().int().min(0).max(32767),
}).strict();
const worldCoordinate = z.number().min(-65536).max(65536);
export const liveTerrainWorldPointSchema = documentTargetSchema.extend({ x: worldCoordinate, y: worldCoordinate }).strict();
export const liveTerrainLayerSchema = documentTargetSchema.extend({ layer: z.enum(["Terrain", "Pathing"]) }).strict();
const worldPointSchema = z.object({ x: z.number(), y: z.number(), z: z.number() });
type StrokePoint = z.infer<typeof worldPointSchema>;
function matchesStrokePoint(actual: StrokePoint, expected: StrokePoint) {
  // Same world-space tolerance as TerrainSampleInput in the native brush bridge.
  return Math.abs(actual.x - expected.x) <= 0.00005 &&
    Math.abs(actual.y - expected.y) <= 0.00005 &&
    Math.abs(actual.z - expected.z) <= 0.00005;
}
const pointReadback = z.discriminatedUnion("hit", [
  z.object({ hit: z.literal(true), world: worldPointSchema }),
  z.object({ hit: z.literal(false), world: z.null() }),
]);
const terrainBoundsSchema = z.object({
  minX: z.number(), minY: z.number(), maxX: z.number(), maxY: z.number(),
}).strict().refine((b) => b.minX < b.maxX && b.minY < b.maxY, "Expected nonempty terrain bounds");
export const liveTerrainRaiseSchema = liveTerrainPointSchema.extend({
  x: worldCoordinate,
  y: worldCoordinate,
  coordinateSpace: z.enum(["viewport", "world"]).optional(),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  expectedWorld: worldPointSchema.strict(),
  editableArea: terrainBoundsSchema,
  protectedAreas: z.array(terrainBoundsSchema).max(64).default([]),
}).strict();
const terrainBatchPointLimit = 16;
const terrainBatchPayloadLimit = 2048;
const strokePoints = (minimum: 1 | 2) => z.array(worldPointSchema.strict()).min(minimum).max(terrainBatchPointLimit)
  .refine((points) => new Set(points.map(({ x, y }) => `${x},${y}`)).size === points.length, "Stroke points must be distinct");
export const liveTerrainRaiseBatchSchema = liveTerrainRaiseSchema.omit({
  x: true, y: true, expectedWorld: true, coordinateSpace: true,
}).extend({
  points: strokePoints(2),
}).strict();
export const liveTerrainLowerSchema = liveTerrainRaiseBatchSchema.extend({
  points: strokePoints(1),
});
export const liveTerrainSeedPlanSchema = documentTargetSchema.extend({
  seed: z.number().int().min(0).max(0xffffffff),
  landform: z.enum(["ridge", "basin"]).optional(),
  sampleCount: z.number().int().min(4).max(terrainBatchPointLimit).optional(),
  editableArea: terrainBoundsSchema,
  protectedAreas: z.array(terrainBoundsSchema).max(64).default([]),
  generation: z.object({
    revisionId: z.uuid(),
    intentSha256: z.string().regex(/^[a-f0-9]{64}$/),
    points: z.array(worldPointSchema.strict()).min(4).max(terrainBatchPointLimit),
  }).strict().optional(),
}).strict();
export const liveTerrainSeedGenerateSchema = liveTerrainSeedPlanSchema.extend({
  expectedSha256: liveTerrainRaiseSchema.shape.expectedSha256,
  save: z.boolean().default(false),
}).strict();
const textureLabel = z.string().min(1).max(62).regex(/^[^|\r\n\0]+$/);
const waterBrushFields = {
  action: z.enum(["add", "remove"]),
  material: z.object({ name: textureLabel, heightLabel: z.string().regex(/^-?\d{1,2}\.\d{2}$/) }).strict().optional(),
};
const waterMaterialMatchesAction = ({ action, material }: { action: string; material?: unknown }) =>
  (action === "add") === (material !== undefined);
const waterMaterialMessage = "Provide the displayed material and height for Add Water and omit material for Remove Water";
export const liveTerrainPaintSchema = liveTerrainRaiseSchema.extend({
  texture: z.object({ set: textureLabel, slot: z.number().int().min(0).max(7), name: textureLabel }).strict(),
}).strict();
export const liveTerrainPaintBatchSchema = liveTerrainRaiseBatchSchema.extend({ texture: liveTerrainPaintSchema.shape.texture });
export const liveTerrainCliffSchema = liveTerrainRaiseSchema.extend({
  action: z.enum(["raise", "lower", "add_ramp", "remove_ramp"]),
  cliffType: textureLabel,
}).strict();
export const liveTerrainVisionSchema = liveTerrainRaiseSchema.extend({
  action: z.enum(["block", "shrub", "unrevealable", "clear"]),
}).strict();
export const liveTerrainVisionBatchSchema = liveTerrainRaiseBatchSchema.extend({ action: liveTerrainVisionSchema.shape.action });
export const liveTerrainWaterSchema = liveTerrainRaiseSchema.extend(waterBrushFields)
  .refine(waterMaterialMatchesAction, waterMaterialMessage);
export const liveTerrainWaterBatchSchema = liveTerrainRaiseBatchSchema.safeExtend(waterBrushFields)
  .refine(waterMaterialMatchesAction, waterMaterialMessage);
const pathingBrushFields = {
  action: z.enum(["add", "remove"]),
  type: z.enum(["No Pathing", "Ground", "No Building", "No Burrowing", "Cliff Blocking", "Shallow Water", "Deep Water"]),
};
export const liveTerrainPathingSchema = liveTerrainRaiseSchema.extend(pathingBrushFields);
export const liveTerrainPathingBatchSchema = liveTerrainRaiseBatchSchema.safeExtend(pathingBrushFields);
export const liveTerrainVisibilitySchema = liveTerrainRaiseSchema.extend({ action: z.enum(["hide", "show"]) }).strict();
export const liveTerrainVisibilityBatchSchema = liveTerrainRaiseBatchSchema.extend({ action: liveTerrainVisibilitySchema.shape.action });
const raiseReadback = z.object({
  status: z.literal("raised"), before: worldPointSchema, after: worldPointSchema, undoAvailable: z.literal(true),
  undoAction: z.enum(["Undo", "Undo Terrain Brush"]).default("Undo Terrain Brush"),
});
const batchPointsReadback = z.array(z.object({ before: worldPointSchema, after: worldPointSchema })).min(2).max(terrainBatchPointLimit);
const raiseBatchReadback = raiseReadback.extend({ points: batchPointsReadback });
const lowerReadback = z.discriminatedUnion("status", [
  raiseReadback.extend({ status: z.literal("lowered") }),
  raiseReadback.omit({ undoAction: true }).extend({ status: z.literal("unchanged"), undoAvailable: z.literal(false) }),
]);
const lowerBatchReadback = z.discriminatedUnion("status", [
  lowerReadback.options[0].extend({ points: batchPointsReadback }),
  lowerReadback.options[1].extend({ points: batchPointsReadback }),
]);
const paintReadback = z.discriminatedUnion("status", [
  raiseReadback.extend({ status: z.literal("painted") }),
  raiseReadback.omit({ undoAction: true }).extend({ status: z.literal("unchanged"), undoAvailable: z.literal(false) }),
]);
const paintBatchReadback = z.discriminatedUnion("status", [
  paintReadback.options[0].extend({ points: batchPointsReadback }),
  paintReadback.options[1].extend({ points: batchPointsReadback }),
]);
const cliffReadback = z.discriminatedUnion("status", [
  raiseReadback.extend({
    status: z.literal("sculpted"),
    levelBefore: z.number().int().min(0).max(15).optional(),
    levelAfter: z.number().int().min(0).max(15).optional(),
  }),
  raiseReadback.omit({ undoAction: true }).extend({ status: z.literal("unchanged"), undoAvailable: z.literal(false) }),
]);
const waterReadback = z.discriminatedUnion("status", [
  raiseReadback.extend({ status: z.literal("water_edited") }),
  raiseReadback.omit({ undoAction: true }).extend({ status: z.literal("unchanged"), undoAvailable: z.literal(false) }),
]);
const waterBatchReadback = z.discriminatedUnion("status", [
  waterReadback.options[0].extend({ points: batchPointsReadback }),
  waterReadback.options[1].extend({ points: batchPointsReadback }),
]);
const visibilityReadback = z.discriminatedUnion("status", [
  raiseReadback.extend({ status: z.literal("visibility_edited"), after: worldPointSchema.nullable() }),
  raiseReadback.omit({ undoAction: true }).extend({
    status: z.literal("unchanged"), undoAvailable: z.literal(false), after: worldPointSchema.nullable(),
  }),
]);
const visibilityBatchPointsReadback = z.array(batchPointsReadback.element.extend({ after: worldPointSchema.nullable() }))
  .min(2).max(terrainBatchPointLimit);
const visibilityBatchReadback = z.discriminatedUnion("status", [
  visibilityReadback.options[0].extend({ points: visibilityBatchPointsReadback }),
  visibilityReadback.options[1].extend({ points: visibilityBatchPointsReadback }),
]);

const stockStrokeGuard = 5;
const waterStrokeGuard = 7;
type Bounds = z.infer<typeof terrainBoundsSchema>;
function strokeFits(point: { x: number; y: number }, editable: Bounds, protectedAreas: Bounds[], guard: number) {
  const left = point.x - guard, right = point.x + guard;
  const bottom = point.y - guard, top = point.y + guard;
  return left >= editable.minX && right <= editable.maxX && bottom >= editable.minY && top <= editable.maxY &&
    protectedAreas.every((area) => left > area.maxX || right < area.minX || bottom > area.maxY || top < area.minY);
}

// Keep old adapters on single-point reads. Never replay a malformed batch.
export async function sampleRelief(desktop:Pick<MemoryDesktop,"command">,window:EditorWindow,
  centers:readonly {x:number;y:number}[]) {
  const result:Array<z.infer<typeof worldPointSchema>>=[];
  let grouped=false;
  while(result.length<centers.length){
    const first=result.length;
    const {x,y}=centers[first];
    if(!grouped){
      const raw=await desktop.command(window,95,{unit:"@"+x,field:String(y)});
      const point=pointReadback.parse(raw);
      if(!point.hit)throw Error("LIVE_TERRAIN_SEED_OUTSIDE_NATIVE_MAP");
      result.push(point.world);
      grouped=first===0 && (raw as {sampleBatch?:unknown}).sampleBatch===true;
      continue;
    }
    let count=0,field="";
    for(const point of centers.slice(first,first+terrainBatchPointLimit)){
      const next=field+(field?";":"")+point.x+","+point.y;
      if(next.length>=128)break;
      field=next;
      count++;
    }
    if(!count)throw Error("LIVE_TERRAIN_BATCH_COORDINATE_PAYLOAD_TOO_LONG");
    const {samples}=z.object({samples:z.array(worldPointSchema).length(count),mapMutation:z.literal(false)})
      .parse(await desktop.command(window,95,{unit:"@samples",field}));
    for(const point of samples){
      const expected=centers[result.length];
      if(point.x!==expected.x || point.y!==expected.y)throw Error("LIVE_TERRAIN_SAMPLE_ORDER_CHANGED");
      result.push(point);
    }
  }
  return result;
}

function reliefCenters(seed: number, area: Bounds, protectedAreas: Bounds[], sampleCount: number) {
  const halfWidth = (area.maxX - area.minX) / 2 - stockStrokeGuard;
  const halfHeight = (area.maxY - area.minY) / 2 - stockStrokeGuard;
  const available = Math.min(halfWidth, halfHeight);
  if (available < 2.5) throw Error("LIVE_TERRAIN_SEED_AREA_TOO_SMALL");
  const halfSamples = sampleCount / 2;
  const spacing = Math.min(2.4, available / (halfSamples + 0.2));
  const centerX = (area.minX + area.maxX) / 2, centerY = (area.minY + area.maxY) / 2;
  const snap = (value: number) => Math.round(value * 4) / 4;
  for (let attempt = 0; attempt < 12; ++attempt) {
    const angle = Math.PI * valueNoise(attempt, 1, seed);
    const offsetX = (halfWidth - halfSamples * spacing) * valueNoise(attempt, 2, seed);
    const offsetY = (halfHeight - halfSamples * spacing) * valueNoise(attempt, 3, seed);
    const centers = Array.from({ length: sampleCount }, (_, index) => {
      const step = index - (sampleCount - 1) / 2;
      const bend = 0.5 * valueNoise(attempt, 4 + index, seed);
      return {
        x: snap(centerX + offsetX + step * spacing * Math.cos(angle) - bend * Math.sin(angle)),
        y: snap(centerY + offsetY + step * spacing * Math.sin(angle) + bend * Math.cos(angle)),
      };
    });
    if (new Set(centers.map(({ x, y }) => `${x},${y}`)).size === sampleCount &&
        centers.every((center) => strokeFits(center, area, protectedAreas, stockStrokeGuard)))
      return centers;
  }
  throw Error("LIVE_TERRAIN_SEED_PROTECTED_AREA_OVERLAP");
}
function nativeTerrainError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith("{")) {
    try {
      const envelope = z.object({ error: z.string() }).safeParse(JSON.parse(message));
      if (envelope.success) return envelope.data.error;
    } catch { /* The unstructured backend error remains available for recovery. */ }
  }
  return message;
}
const dialogSchema = z.object({
  title: z.literal("Modify Height Field"),
  fingerprint: z.string(),
  initial: z.string(),
  manualInput: z.boolean(),
});
const terrainPanelSchema = z.object({
  viewport: z.object({ width: z.number().int().min(100), height: z.number().int().min(100) }),
  controls: z.array(z.object({
    id: z.number().int(),
    type: z.enum(["Static", "Button", "Edit", "SysTabControl32", "ComboBox"]),
    text: z.string(),
    checked: z.number().int().optional(),
    selected: z.number().int().optional(),
    tabs: z.array(z.string()).max(16).optional(),
    items: z.array(z.string()).max(16).optional(),
  })).max(512),
  pointerStatus: z.string().nullable().optional(),
  backend: z.string().optional(),
  mapMutation: z.literal(false),
  worldPickingQualified: z.literal(false),
  mutationAvailable: z.literal(false),
  coordinateSource: z.string(),
});

/** Original Terrain inspection and scoped current-document operations. */
export class LiveTerrain {
  busy = false;
  private closed = false;
  private pending?: Promise<unknown>;
  private generation?: Promise<unknown>;
  private readonly document: LiveDocument;
  constructor(
    private readonly root: string,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {
    this.document = new LiveDocument(root, desktop);
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_TERRAIN_WORKFLOW_BUSY");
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
  private inspectCurrent<T>(target: z.infer<typeof documentTargetSchema>, read: (window: EditorWindow) => Promise<T>) {
    return this.run(async () => {
      const before = await this.document.status(target);
      if (before.dialogPresent || before.pendingInput)
        throw Error("LIVE_TERRAIN_DIALOG_OR_INPUT_PRESENT");
      const readWindow = async () => this.desktop.window
        ? this.desktop.window(before.windowId)
        : (await this.desktop.windows()).find((window) => window.windowId === before.windowId);
      const w = await readWindow();
      if (!w?.enabled || w.processId !== before.processId || w.processStart !== before.processStart ||
          !(await currentDocumentMatches(this.desktop, w, before.archive)))
        throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
      return withEditorLease(w, async () => {
        const observation = await read(w);
        const after = await readWindow();
        if (!after?.enabled || after.processId !== w.processId || after.processStart !== w.processStart ||
            after.title !== w.title || (await liveFileDigest(before.archive)) !== before.sha256 ||
            !(await currentDocumentMatches(this.desktop, after, before.archive)))
          throw Error("LIVE_TERRAIN_INSPECTION_STALE");
        return { ...before, observation };
      });
    });
  }
  async inspect(input: z.infer<typeof documentTargetSchema>) {
    const target = documentTargetSchema.parse(input);
    const { observation, ...source } = await this.inspectCurrent(target, async (window) =>
      terrainPanelSchema.parse(await this.desktop.command(window, 63)),
    );
    return { ...source, ...observation, status: "inspected" };
  }
  async point(input: z.infer<typeof liveTerrainPointSchema>) {
    const { x, y, ...target } = liveTerrainPointSchema.parse(input);
    const { observation, ...source } = await this.inspectCurrent(target, async (window) => {
      const result = await this.desktop.command(window, 95, { unit: String(x), field: String(y) });
      return {
        ...pointReadback.parse(result),
        viewport: z.object({ width: z.number().int().min(100), height: z.number().int().min(100) }).parse(result),
      };
    });
    return { ...source, ...observation, pixel: { x, y }, coordinateSource: "original_terrain_projection", status: "sampled" };
  }
  async worldPoint(input: z.infer<typeof liveTerrainWorldPointSchema>) {
    const { x, y, ...target } = liveTerrainWorldPointSchema.parse(input);
    const { observation, ...source } = await this.inspectCurrent(target, async (window) => {
      return pointReadback.parse(await this.desktop.command(window, 95, { unit: `@${x}`, field: String(y) }));
    });
    return { ...source, ...observation, position: { x, y }, coordinateSource: "original_terrain_model", status: "sampled" };
  }
  async selectLayer(input: z.infer<typeof liveTerrainLayerSchema>) {
    const { layer, ...target } = liveTerrainLayerSchema.parse(input);
    const { observation, ...source } = await this.inspectCurrent(target, async (window) =>
      z.object({ layer: z.literal(layer), changed: z.boolean() }).parse(await this.desktop.command(window, 105, { unit: layer })),
    );
    return { ...source, ...observation, status: "selected" };
  }
  async raiseAt(input: z.infer<typeof liveTerrainRaiseSchema>) {
    return this.applyStroke(liveTerrainRaiseSchema.parse(input), 96, raiseReadback);
  }
  async raiseBatch(input: z.infer<typeof liveTerrainRaiseBatchSchema>) {
    const { points, ...args } = liveTerrainRaiseBatchSchema.parse(input);
    const { x, y } = points[0]!;
    return this.applyStroke({ ...args, x, y, coordinateSpace: "world", expectedWorld: points[0]! }, 96, raiseBatchReadback, undefined, points);
  }
  async lower(input: z.infer<typeof liveTerrainLowerSchema>) {
    const { points, ...args } = liveTerrainLowerSchema.parse(input);
    const expectedWorld = points[0]!;
    const request = { ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world" as const, expectedWorld };
    const brush = { token: "lower" };
    if (points.length > 1) return this.applyStroke(request, 96, lowerBatchReadback, brush, points);
    const result = await this.applyStroke(request, 96, lowerReadback, brush);
    if (result.status === "unknown") return result;
    return { ...result, points: [{ before: result.before, after: result.after }] };
  }
  async planSeed(input: z.infer<typeof liveTerrainSeedPlanSchema>) {
    const args = liveTerrainSeedPlanSchema.parse(input);
    const { seed, editableArea, protectedAreas, generation } = args;
    const sampleCount = args.sampleCount ?? 4;
    const centers = reliefCenters(seed, editableArea, protectedAreas, sampleCount);
    const landform = args.landform ?? "ridge";
    // Keep saved ridge receipts from earlier versions usable.
    const intent = {version: 1, seed, editableArea, protectedAreas, centers,
      ...(landform === "basin" && { landform }), ...(sampleCount !== 4 && { sampleCount })};
    const intentSha256 = liveDigest(Buffer.from(JSON.stringify(intent)));
    const { observation: points, ...source } = await this.inspectCurrent(
      { archive: args.archive, windowId: args.windowId }, async (window) => {
        return sampleRelief(this.desktop,window,centers);
      },
    );
    if (generation) {
      const revision = await loadRefreshRevision(this.root, generation.revisionId, source.archive);
      if (source.documentDirty || (source.sha256 !== revision.beforeSha256 && source.sha256 !== revision.afterSha256))
        throw Error("LIVE_TERRAIN_SEED_GENERATION_STALE");
      if (source.sha256 === revision.afterSha256) {
        if (intentSha256 !== generation.intentSha256)
          return { ...source, status: "replace_baseline_required" as const, landform, seed, sampleCount, intentSha256, revisionId: revision.id };
        if (points.length !== generation.points.length || !points.every((point, index) => {
          const previous = generation.points[index]!;
          return point.x === previous.x && point.y === previous.y && Math.abs(point.z - previous.z) <= 0.0005;
        })) throw Error("LIVE_TERRAIN_SEED_GENERATION_STALE");
        return { ...source, status: "already_current" as const, landform, seed, sampleCount, intentSha256, revisionId: revision.id };
      }
    }
    return {
      ...source, status: "planned" as const, seed, landform, sampleCount, intentSha256,
      strokeTool: landform === "basin" ? "live.terrain.lower" : "live.terrain.raise_batch",
      stroke: { archive: source.archive, windowId: source.windowId, expectedSha256: source.sha256, editableArea, protectedAreas, points },
    };
  }
  async generateSeed(input: z.infer<typeof liveTerrainSeedGenerateSchema>) {
    if (this.closed || this.busy || this.generation || this.blocked())
      throw Error("LIVE_TERRAIN_WORKFLOW_BUSY");
    const task = this.generateSeedImpl(input);
    this.generation = task;
    try {
      return await task;
    } finally {
      this.generation = undefined;
    }
  }
  private async generateSeedImpl(input: z.infer<typeof liveTerrainSeedGenerateSchema>) {
    const { expectedSha256, save, ...request } = liveTerrainSeedGenerateSchema.parse(input);
    const before = await this.document.status({ archive: request.archive, windowId: request.windowId });
    const target = { archive: before.archive, windowId: before.windowId };
    if (before.sha256 !== expectedSha256) throw Error("LIVE_TERRAIN_SEED_GENERATION_STALE");
    if (before.documentDirty || before.dialogPresent || before.pendingInput || before.pendingXmlBuffers)
      throw Error("LIVE_TERRAIN_SEED_REQUIRES_CLEAN_DOCUMENT");
    const window = this.desktop.window
      ? await this.desktop.window(before.windowId)
      : (await this.desktop.windows()).find((frame) => frame.windowId === before.windowId);
    if (!window?.enabled || window.processId !== before.processId || window.processStart !== before.processStart)
      throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
    return withEditorSequenceLease(window, async () => {
      const plan = await this.planSeed({ ...request, ...target });
      if (plan.sha256 !== expectedSha256 || plan.processId !== before.processId || plan.processStart !== before.processStart)
        throw Error("LIVE_TERRAIN_SEED_GENERATION_STALE");
      if (plan.status !== "planned") return { ...plan, saved: false, reopensMap: false };
      const stroke = plan.landform === "basin" ? await this.lower(plan.stroke) : await this.raiseBatch(plan.stroke);
      const receipt = { ...stroke, seed: plan.seed, landform: plan.landform, sampleCount: plan.sampleCount, intentSha256: plan.intentSha256 };
      if ((stroke.status !== "raised" && stroke.status !== "lowered") || !save) return receipt;
      try {
        const persistence = await this.document.save({ ...target, expectedSha256 });
        if (persistence.status !== "saved" || !("revisionId" in persistence) || !persistence.revisionId)
          return { ...receipt, status: "save_revision_unconfirmed" as const, saved: persistence.saved, persistence };
        return {
          ...receipt, status: "generated" as const, saved: true, documentDirty: false, sha256: persistence.sha256, persistence,
          generation: { revisionId: persistence.revisionId, intentSha256: plan.intentSha256, points: stroke.points.map(({ after }) => after) },
        };
      } catch (error) {
        return { ...receipt, status: "save_revision_unconfirmed" as const, error: String(error),
          recovery: "Inspect the current native revision before requesting another generation or Save." };
      }
    });
  }
  async paintAt(input: z.infer<typeof liveTerrainPaintSchema>) {
    const { texture, ...args } = liveTerrainPaintSchema.parse(input);
    const result = await this.applyStroke(args, 100, paintReadback, { value: `${texture.set}|${texture.name}`, token: String(texture.slot) });
    return { ...result, texture };
  }
  async paintBatch(input: z.infer<typeof liveTerrainPaintBatchSchema>) {
    const { texture, points, ...args } = liveTerrainPaintBatchSchema.parse(input);
    const expectedWorld = points[0]!;
    const result = await this.applyStroke({ ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world", expectedWorld },
      100, paintBatchReadback, { value: `${texture.set}|${texture.name}`, token: String(texture.slot) }, points);
    return { ...result, texture };
  }
  async cliffAt(input: z.infer<typeof liveTerrainCliffSchema>) {
    const { action, cliffType, ...args } = liveTerrainCliffSchema.parse(input);
    const result = await this.applyStroke(args, 101, cliffReadback, { value: cliffType, token: action });
    return { ...result, action, cliffType };
  }
  async visionAt(input: z.infer<typeof liveTerrainVisionSchema>) {
    const { action, ...args } = liveTerrainVisionSchema.parse(input);
    const result = await this.applyStroke(args, 102, paintReadback, { token: action });
    return { ...result, action };
  }
  async visionBatch(input: z.infer<typeof liveTerrainVisionBatchSchema>) {
    const { action, points, ...args } = liveTerrainVisionBatchSchema.parse(input);
    const expectedWorld = points[0]!;
    const result = await this.applyStroke({ ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world", expectedWorld },
      102, paintBatchReadback, { token: action }, points);
    return { ...result, action };
  }
  async waterAt(input: z.infer<typeof liveTerrainWaterSchema>) {
    const { action, material, ...args } = liveTerrainWaterSchema.parse(input);
    const result = await this.applyStroke(args, 104, waterReadback,
      { token: action, ...(material && { value: `${material.name}|${material.heightLabel}` }) });
    return { ...result, action, ...(material && { material }) };
  }
  async waterBatch(input: z.infer<typeof liveTerrainWaterBatchSchema>) {
    const { action, material, points, ...args } = liveTerrainWaterBatchSchema.parse(input);
    const expectedWorld = points[0]!;
    const result = await this.applyStroke({ ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world", expectedWorld },
      104, waterBatchReadback, { token: action, ...(material && { value: `${material.name}|${material.heightLabel}` }) }, points);
    return { ...result, action, ...(material && { material }) };
  }
  async pathingAt(input: z.infer<typeof liveTerrainPathingSchema>) {
    const { action, type, ...args } = liveTerrainPathingSchema.parse(input);
    const result = await this.applyStroke(args, 106, paintReadback, { token: action, value: type });
    return { ...result, action, type };
  }
  async pathingBatch(input: z.infer<typeof liveTerrainPathingBatchSchema>) {
    const { action, type, points, ...args } = liveTerrainPathingBatchSchema.parse(input);
    const expectedWorld = points[0]!;
    const result = await this.applyStroke({ ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world", expectedWorld },
      106, paintBatchReadback, { token: action, value: type }, points);
    return { ...result, action, type };
  }
  async visibilityAt(input: z.infer<typeof liveTerrainVisibilitySchema>) {
    const { action, ...args } = liveTerrainVisibilitySchema.parse(input);
    const result = await this.applyStroke(args, 107, visibilityReadback, { token: action });
    return { ...result, action };
  }
  async visibilityBatch(input: z.infer<typeof liveTerrainVisibilityBatchSchema>) {
    const { action, points, ...args } = liveTerrainVisibilityBatchSchema.parse(input);
    const expectedWorld = points[0]!;
    const result = await this.applyStroke({ ...args, x: expectedWorld.x, y: expectedWorld.y, coordinateSpace: "world", expectedWorld },
      107, visibilityBatchReadback, { token: action }, points);
    return { ...result, action };
  }
  private async applyStroke<T extends { status: string; before: StrokePoint }>(
    args: z.infer<typeof liveTerrainRaiseSchema>, operation: 96 | 100 | 101 | 102 | 104 | 106 | 107, readback: z.ZodType<T>,
    nativeBrush?: { value?: string; token: string },
    batch?: z.infer<typeof worldPointSchema>[],
  ) {
    const prefix = {
      96: nativeBrush?.token === "lower" ? "LIVE_TERRAIN_LOWER_" : "LIVE_TERRAIN_RAISE_",
      100: "LIVE_TERRAIN_PAINT_", 101: "LIVE_TERRAIN_CLIFF_", 102: "LIVE_TERRAIN_VISION_",
      104: "LIVE_TERRAIN_WATER_", 106: "LIVE_TERRAIN_PATHING_", 107: "LIVE_TERRAIN_VISIBILITY_",
    }[operation];
    const { x, y, expectedWorld, editableArea } = args;
    const worldCoordinates = args.coordinateSpace === "world";
    const batchPacket = batch?.map(({ x, y, z }) => [x, y, z].join(",")).join(";");
    if (batchPacket && batchPacket.length >= terrainBatchPayloadLimit)
      throw Error(prefix + "BATCH_COORDINATE_PAYLOAD_TOO_LONG");
    const extended = batchPacket !== undefined && (batchPacket.length >= 128 || (batch?.length ?? 0) > 4);
    if (worldCoordinates
      ? Math.abs(x - expectedWorld.x) > 0.00005 || Math.abs(y - expectedWorld.y) > 0.00005
      : !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 32767 || y > 32767)
      throw Error(prefix + "COORDINATE_INVALID");
    const guard = operation === 104 ? waterStrokeGuard : stockStrokeGuard;
    if ((batch ?? [expectedWorld]).some((point) => !strokeFits(point, editableArea, args.protectedAreas, guard)))
      throw Error(prefix + "OUTSIDE_EDITABLE_AREA");
    return this.run(async () => {
      const before = await this.document.status({ archive: args.archive, windowId: args.windowId });
      const target = { archive: before.archive, windowId: before.windowId };
      const assertClean = (current: typeof before) => {
        if (current.sha256 !== args.expectedSha256) throw Error(prefix + "STALE_ARCHIVE");
        if (current.documentDirty || current.dialogPresent || current.pendingInput || current.pendingXmlBuffers)
          throw Error(prefix + "REQUIRES_CLEAN_DOCUMENT");
      };
      assertClean(before);
      const readWindow = async () => this.desktop.window
        ? this.desktop.window(target.windowId)
        : (await this.desktop.windows()).find((window) => window.windowId === target.windowId);
      const window = await readWindow();
      const sameProcess = (w: EditorWindow) => w.processId === before.processId && w.processStart === before.processStart;
      if (!window?.enabled || !sameProcess(window) || !(await currentDocumentMatches(this.desktop, window, target.archive)))
        throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
      return withEditorLease(window, async () => {
        const preflight = await this.document.status(target);
        assertClean(preflight);
        if (preflight.processId !== before.processId || preflight.processStart !== before.processStart || preflight.windowId !== before.windowId)
          throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
        try {
          const native = readback.parse(await this.desktop.command(window, operation, {
            unit: batch ? "@batch" : worldCoordinates ? `@${x}` : String(x), field: batch ? "" : String(y),
            ...(extended ? { payload: batchPacket } : { expected: batchPacket ?? [expectedWorld.x, expectedWorld.y, expectedWorld.z].join(",") }),
            ...nativeBrush,
          }));
          if (!matchesStrokePoint(native.before, expectedWorld))
            throw Error(prefix + "POINT_READBACK_UNCERTAIN");
          if (batch) {
            const pointReadback = operation === 107 ? visibilityBatchPointsReadback : batchPointsReadback;
            const samples = pointReadback.parse("points" in native ? native.points : undefined);
            if (samples.length !== batch.length || samples.some(({ before }, i) => !matchesStrokePoint(before, batch[i]!)))
              throw Error(prefix + "BATCH_READBACK_UNCERTAIN");
          }
          const changed = native.status !== "unchanged";
          for (let attempt = 0; attempt < 20; ++attempt) {
            const after = await readWindow();
            if (!after?.enabled || !sameProcess(after) || !(await currentDocumentMatches(this.desktop, after, target.archive)))
              throw Error(prefix + "WINDOW_AFTER_SUBMIT_UNCERTAIN");
            if (after.title.includes("*]") === changed) {
              if (await liveFileDigest(target.archive) !== before.sha256)
                throw Error(prefix + "ARCHIVE_AFTER_SUBMIT_UNCERTAIN");
              return { ...target, ...native, ...(worldCoordinates ? { position: { x, y } } : { pixel: { x, y } }),
                sha256: before.sha256, processId: before.processId,
                documentDirty: changed, saved: false,
                copiesCreated: 0, reopensMap: false, retryMutation: false };
            }
            await this.pause(100);
          }
          throw Error(prefix + "DIRTY_STATE_UNCERTAIN");
        } catch (error) {
          const code = nativeTerrainError(error);
          if (code.startsWith(prefix) && /^(CONTEXT_CHANGED|INPUT_PRESENT|PROFILE_MISMATCH|STALE_POINT|HISTORY_BUSY|BRUSH_PRESET_UNAVAILABLE|BRUSH_PROFILE_MISMATCH|HISTORY_UNAVAILABLE|PALETTE_INVALID|PALETTE_CHANGED|OPERATION_INVALID|CLIFF_TYPE_CHANGED|LEVEL_UNAVAILABLE|SYMMETRY_ACTIVE|MATERIAL_CHANGED|TYPE_CHANGED)$/.test(code.slice(prefix.length)))
            throw Error(code, { cause: error });
          return { ...target, status: "unknown" as const, error: code, saved: false, copiesCreated: 0,
            reopensMap: false, retryMutation: false, recovery: "Inspect the current document and native Edit history before issuing another stroke." };
        }
      });
    });
  }
  async flatten(input: z.infer<typeof liveTerrainFlattenSchema>) {
    const args = liveTerrainFlattenSchema.parse(input);
    return this.run(() => this.flattenImpl(args));
  }
  private async flattenImpl(args: z.infer<typeof liveTerrainFlattenSchema>) {
    const target = { archive: args.archive, windowId: args.windowId };
    const before = await this.document.status(target);
    target.archive = before.archive;
    if (before.dialogPresent || before.pendingInput)
      throw Error("LIVE_TERRAIN_DIALOG_OR_INPUT_PRESENT");
    const currentOwner = async () => {
      const current = this.desktop.window
        ? await this.desktop.window(target.windowId)
        : (await this.desktop.windows()).find((window) => window.windowId === target.windowId);
      if (!current || current.windowId !== target.windowId ||
          current.processId !== before.processId || current.processStart !== before.processStart ||
          !current.title.startsWith("Terrain - [") ||
          !(await currentDocumentMatches(this.desktop, current, target.archive))) return undefined;
      // The dialog disables its owner until submission or cancellation.
      return current;
    };
    const w = await currentOwner();
    if (!w?.enabled) throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
    return withEditorLease(w, async () => {
      if ((await liveFileDigest(target.archive)) !== before.sha256)
        throw Error("LIVE_TERRAIN_ARCHIVE_CHANGED");
      const token = randomUUID();
      let commitAttempted = false;
      const command = async (
        op: number,
        extra: { unit?: string; field?: string; value?: string; expected?: string } = {},
      ) => {
        const owner = await currentOwner();
        if (!owner) throw Error("LIVE_TERRAIN_WINDOW_CHANGED");
        if (op === 58) commitAttempted = true;
        const value = await this.desktop.command(owner, op, { ...extra, token });
        if (value && typeof value === "object" && "error" in value)
          throw Error(String(value.error));
        return value;
      };
      const read = async () => dialogSchema.parse(await command(52));
      try {
        const begin = z.object({ status: z.literal("pending") }).parse(
          await command(51, {
            unit: randomUUID(),
            field: "terrain.heightfield",
          }),
        );
        if (begin.status !== "pending") throw Error("LIVE_HEIGHTFIELD_DIALOG_UNCONFIRMED");
        let dialog: z.infer<typeof dialogSchema> | undefined;
        for (let i = 0; i < 100; i++) {
          try {
            dialog = await read();
            break;
          } catch (error) {
            if (!String(error).includes("DIALOG_NOT_READY")) throw error;
          }
          await this.pause(100);
        }
        if (!dialog || dialog.manualInput || dialog.fingerprint !== dialog.initial)
          throw Error("LIVE_HEIGHTFIELD_DIALOG_CHANGED");
        z.object({ optionsSet: z.literal(true) }).parse(
          await command(59, {
            expected: dialog.fingerprint,
            value: String(args.height),
          }),
        );
        dialog = await read();
        if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
          throw Error("LIVE_HEIGHTFIELD_DIALOG_CHANGED");
        if ((await liveFileDigest(target.archive)) !== before.sha256)
          throw Error("LIVE_TERRAIN_ARCHIVE_CHANGED");
        z.object({ submitted: z.literal(true) }).parse(
          await command(58, { expected: dialog.fingerprint, value: "clearUndo" }),
        );
        for (let i = 0; i < 100; i++) {
          const current = await currentOwner();
          if (!current) throw Error("LIVE_HEIGHTFIELD_WINDOW_CHANGED_AFTER_SUBMIT");
          if (current.enabled) {
            if ((await liveFileDigest(target.archive)) !== before.sha256)
              throw Error("LIVE_TERRAIN_ARCHIVE_CHANGED_AFTER_SUBMIT");
            return {
              status: "submitted",
              entireMap: true,
              height: args.height,
              undoHistoryCleared: "unverified",
              archive: target.archive,
              copiesCreated: 0,
              reopensMap: false,
              saved: false,
              nativeDialogClosed: true,
              terrainReadbackVerified: false,
              retryMutation: false,
            };
          }
          await this.pause(100);
        }
        throw Error("LIVE_HEIGHTFIELD_COMPLETION_UNKNOWN");
      } catch (error) {
        if (!commitAttempted) {
          try {
            const dialog = await read();
            if (!dialog.manualInput && dialog.fingerprint === dialog.initial)
              await command(54, { expected: dialog.fingerprint });
          } catch {
            /* Preserve an unrecognised or manually edited dialog. */
          }
        }
        return {
          status: commitAttempted ? "unknown" : "stopped",
          entireMap: true,
          error: String(error),
          retryMutation: false,
          saved: false,
          recovery:
            "Inspect the same editor and any open dialog before continuing; do not replay an uncertain submission.",
        };
      }
    });
  }
  async close() {
    this.closed = true;
    await Promise.allSettled([this.pending, this.generation]);
    await this.desktop.close?.();
  }
}
