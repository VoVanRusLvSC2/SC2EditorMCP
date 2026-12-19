import type { inspectFx as Inspect } from "../cutscene/effectInspection.js";
import { expectedEffects } from "../../core/formats/cutsceneRetention.js";
import * as z from "zod/v4";
import { CutsceneDocument } from "../cutscene/document.js";

export const exportInspection = z.strictObject({
  expected: expectedEffects.optional(),
  domain: z.enum(["materials", "lighting", "effects"]),
  time: z.int().nonnegative().optional(),
  quality: z.int().min(0).max(4).optional(),
  offset: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(250).optional(),
});

// This only reads the captured document after the existing window, timeline and
// archive checks. It never requests another editor action on inspection failure.
export async function inspectExport(
  source: string,
  clock: number | undefined,
  request?: z.infer<typeof exportInspection>,
): Promise<{ inspection?: ReturnType<typeof Inspect>; passed?: boolean }> {
  const doc = new CutsceneDocument(source);
  if (
    doc.root().tag !== "CutsceneState" ||
    doc.diagnostics.some((item) => item.severity === "error")
  )
    throw Error("LIVE_CUTSCENE_EXPORT_SOURCE_INVALID");
  if (!request) return {};
  const { inspectFx } = await import("../cutscene/effectInspection.js");
  const time = request.time ?? clock;
  if (time === undefined || !Number.isFinite(time) || time < 0)
    throw Error("LIVE_CUTSCENE_EXPORT_CLOCK_UNKNOWN");
  const inspection = inspectFx(
    doc,
    request.domain,
    time,
    request.offset,
    request.limit,
    request.quality,
    request.expected,
  );
  return { inspection, ...(inspection.passed === undefined ? {} : { passed: inspection.passed }) };
}
