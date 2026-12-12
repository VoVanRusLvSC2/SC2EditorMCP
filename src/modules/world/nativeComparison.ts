import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import { assessLandscapeComposition } from "../../integrations/native/landscapeAssessment.js";

const file = z.string().min(1).max(512);
const side = z.object({ photo: file, receipt: file }).strict();
export const nativeComparisonInput = z.array(z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/),
  title: z.string().trim().min(1).max(80),
  purpose: z.string().trim().min(1).max(240),
  reference: side,
  candidate: side,
}).strict()).min(1).max(12)
  .refine(rows => new Set(rows.map(row => row.id.toLowerCase())).size === rows.length);

const cameraFields = ["pitch", "yaw", "roll", "distance", "fov"] as const;
const camera = z.object({ pitch: z.number(), yaw: z.number(), roll: z.number(), distance: z.number(), fov: z.number(),
  target: z.object({ x: z.number(), y: z.number(), z: z.number() }).optional() });
const receiptSchema = z.object({
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sourceUnchanged: z.literal(true),
  objectFilters: z.object({ actual: z.object({ units: z.boolean(), doodads: z.boolean() }) }).optional(),
  result: z.object({
    status: z.enum(["MAP_IMAGE_EXPORTED", "TERRAIN_FRAME_CAPTURED"]),
    wholeMapVerified: z.boolean().optional(),
    objectFiltersVerified: z.boolean().optional(),
    requestedTerrainFrameVerified: z.boolean().optional(),
    terrainCamera: z.object({ actual: camera }).optional(),
    renderBackend: z.string().optional(),
    artifact: z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
  }),
});

export async function inspectNativeFrame(workspace: Workspace, input: z.output<typeof side>, revision: string) {
  const photo = workspace.resolveUserPath(input.photo);
  const receiptFile = workspace.resolveUserPath(input.receipt);
  const [imageStat, receiptStat] = await Promise.all([fs.stat(photo), fs.stat(receiptFile)]);
  if (imageStat.size > 32 * 1024 * 1024 || receiptStat.size > 1024 * 1024)
    throw Error("WORLD_NATIVE_FRAME_INPUT_TOO_LARGE");
  const [bytes, report] = await Promise.all([fs.readFile(photo), fs.readFile(receiptFile, "utf8")]);
  const receipt = receiptSchema.parse(JSON.parse(report.replace(/^\uFEFF/, "")));
  if (receipt.sourceSha256 !== revision) throw Error("WORLD_NATIVE_FRAME_ARCHIVE_MISMATCH");
  const frame = receipt.result;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (frame.artifact.sha256 !== sha256) throw Error("WORLD_NATIVE_FRAME_IMAGE_CHANGED");
  const overview = frame.status === "MAP_IMAGE_EXPORTED";
  if (overview ? !frame.wholeMapVerified || !frame.objectFiltersVerified || !receipt.objectFilters?.actual :
      !frame.requestedTerrainFrameVerified || !frame.terrainCamera)
    throw Error("WORLD_NATIVE_FRAME_UNVERIFIED");
  const metadata = await sharp(bytes, { limitInputPixels: 32 * 1024 * 1024 }).metadata();
  if (metadata.format !== "png" || !metadata.width || !metadata.height) throw Error("WORLD_NATIVE_FRAME_EXPECTED_PNG");
  return { bytes, sha256, revision, overview, camera: frame.terrainCamera?.actual, backend: frame.renderBackend ?? null,
    objectFilters: receipt.objectFilters?.actual, width: metadata.width, height: metadata.height,
    measurements: await assessLandscapeComposition(bytes) };
}

export function nativeFramePair(reference: Awaited<ReturnType<typeof inspectNativeFrame>>,
  candidate: Awaited<ReturnType<typeof inspectNativeFrame>>) {
  if (reference.overview !== candidate.overview || reference.backend !== candidate.backend)
    throw Error("WORLD_NATIVE_FRAME_INCOMPARABLE_RENDERER");
  if (reference.overview && (reference.objectFilters?.units !== candidate.objectFilters?.units ||
      reference.objectFilters?.doodads !== candidate.objectFilters?.doodads))
    throw Error("WORLD_NATIVE_FRAME_INCOMPARABLE_FILTERS");
  if (!reference.overview) {
    const a = reference.camera!, b = candidate.camera!;
    if (cameraFields.some(key => Math.abs(a[key] - b[key]) > .05) ||
        Math.abs(reference.width / reference.height - candidate.width / candidate.height) > .01)
      throw Error("WORLD_NATIVE_FRAME_INCOMPARABLE_CAMERA");
  }
  const referenceData = { ...reference, bytes: undefined };
  const candidateData = { ...candidate, bytes: undefined };
  const referenceRegions = reference.measurements.regions;
  const deltas = candidate.measurements.regions.flatMap(region => {
    const other = referenceRegions.find(ref => ref.row === region.row && ref.column === region.column);
    return other ? [{ row: region.row, column: region.column,
      deltaLuma: region.medianLuma - other.medianLuma,
      deltaTonalRange: region.tonalRange - other.tonalRange,
      deltaEdgeContrast: Math.round(100 * (region.edgeContrast - other.edgeContrast)) / 100 }] : [];
  });
  return { kind: reference.overview ? "full-map" as const : "matched-viewport" as const,
    reference: referenceData, candidate: candidateData, deltas, artReview: "pending" as const };
}
