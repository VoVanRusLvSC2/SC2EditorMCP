import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Workspace } from "../../core/workspace.js";
import type { ViewRequest } from "./sceneReview.js";
import sharp from "sharp";
import { interfacePanel } from "./gameSilhouette.js";

const point = z.object({ x: z.number().finite(), y: z.number().finite() });
const frame = z.object({
  name: z.string().regex(/^Scene\d+$/),
  id: z.string(),
  site: z.string(),
  label: z.string(),
  camera: z.object({ target: point, distance: z.number(), pitch: z.number(), yaw: z.number() }),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  atTarget: z.literal(true),
});
const run = z.object({
  planId: z.string(),
  revision: z.string(),
  status: z.literal("review_result_dialog"),
  detached: z.literal(true),
  unchanged: z.literal(true),
  orders: z.number().int().positive(),
  phases: z
    .array(z.object({ id: z.string(), observed: z.string(), count: z.number().int().optional() }))
    .max(256),
  frames: z.array(frame).min(1).max(257),
  error: z.never().optional(),
  diagnosticError: z.string().optional(),
  diagnostics: z
    .array(
      z.object({
        clear: z.boolean().nullish(),
        hasMore: z.boolean().optional(),
        errors: z.array(z.unknown()).optional(),
      }),
    )
    .optional(),
});
type Contract = {
  missionStages?: { id: string; zone: string; clearUnitIds?: readonly number[] }[];
  sideObjectives?: { id: string; zone: string; activePhase: number; squad: readonly number[] }[];
};
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// These observations are from the game client with its HUD. They cannot establish
// native terrain camera parity, unobstructed visibility or a successful result dialog.
export async function inspectPlaythrough(
  workspace: Pick<Workspace, "resolveUserPath">,
  filename: string,
  planId: string,
  revision: string,
  contract: Contract,
  required: ViewRequest[],
  projections: ProjectedFrame[] = [],
) {
  const file = workspace.resolveUserPath(filename);
  if ((await fs.stat(file)).size > 8 * 1024 * 1024) throw Error("WORLD_PHASE_REPORT_SIZE");
  const bytes = await fs.readFile(file);
  const data = run.parse(JSON.parse(bytes.toString("utf8")));
  if (data.planId !== planId || data.revision !== revision) throw Error("WORLD_PHASE_REVISION");
  const stages = contract.missionStages ?? [];
  const expected: { phase: string; site: string; label: string }[] = [];
  const milestones = [];
  for (const [index, s] of stages.entries()) {
    for (const side of contract.sideObjectives ?? []) {
      if (side.activePhase !== index) continue;
      milestones.push({ id: side.id, observed: "ownership transferred", count: side.squad.length });
      expected.push({ phase: s.id, site: side.zone, label: "rescue" });
    }
    milestones.push({ id: s.id, observed: "spatial conditions met" });
    if (s.clearUnitIds?.length)
      expected.push({ phase: s.id, site: s.zone, label: "guard group cleared and lead present" });
    else if (index === stages.length - 1) {
      expected.push(
        { phase: s.id, site: s.zone, label: "final approach" },
        { phase: s.id, site: s.zone, label: "result dialog review" },
      );
    } else expected.push({ phase: s.id, site: s.zone, label: "occupation" });
  }
  if (
    data.frames.length !== expected.length ||
    milestones.length !== data.phases.length ||
    milestones.some(
      (m, i) =>
        m.id !== data.phases[i].id ||
        m.observed !== data.phases[i].observed ||
        m.count !== data.phases[i].count,
    )
  )
    throw Error("WORLD_PHASE_SEQUENCE");
  const hashes = new Set<string>();
  const observations = [];
  for (const [i, f] of data.frames.entries()) {
    const e = expected[i],
      c = f.camera;
    const v = required.find((v) => v.phase === e.phase && v.site === e.site && v.id === f.id);
    if (
      !v ||
      f.site !== e.site ||
      f.label !== e.label ||
      f.name !== "Scene" + i ||
      Math.hypot(v.camera.x - c.target.x, v.camera.y - c.target.y) >= 0.5 ||
      Math.abs(c.distance - 28) > 0.5 ||
      Math.abs(c.pitch - 55) > 0.5 ||
      Math.abs(c.yaw) > 0.5
    )
      throw Error("WORLD_PHASE_CAMERA " + f.name);
    const photo = workspace.resolveUserPath(path.join(path.dirname(filename), f.name + ".png"));
    if (
      path.dirname(await fs.realpath(photo)) !== path.dirname(await fs.realpath(file)) ||
      (await fs.stat(photo)).size > 32 * 1024 * 1024
    )
      throw Error("WORLD_PHASE_PATH");
    const png = await fs.readFile(photo);
    if (hashes.has(f.sha256) || digest(png) !== f.sha256)
      throw Error("WORLD_PHASE_IMAGE " + f.name);
    const image = sharp(png, { limitInputPixels: 24000000 });
    const meta = await image.metadata();
    if (meta.format !== "png" || meta.width < 640 || meta.height < 360)
      throw Error("WORLD_PHASE_FORMAT");
    const pixels = await image
      .resize(320, 180, { fit: "fill" })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer();
    const candidates = projections.filter((p) => p.site === f.site);
    const landmark =
      f.label === "result dialog review"
        ? { status: "unknown", reason: "result dialog" }
        : landmarkPhotometry(
            pixels,
            meta.width,
            meta.height,
            c,
            candidates.length === 1 ? candidates[0] : undefined,
          );
    hashes.add(f.sha256);
    observations.push({
      id: v.id,
      ...e,
      sha256: f.sha256,
      camera: c,
      width: meta.width,
      height: meta.height,
      landmark,
    });
  }
  return {
    reportSha256: digest(bytes),
    diagnostics: data.diagnostics?.some((d) => d.errors?.length)
      ? "errors"
      : !data.diagnosticError &&
          data.diagnostics?.filter((d) => d.hasMore === false).length === 2 &&
          data.diagnostics.every((d) => d.clear && d.errors?.length === 0)
        ? "clear"
        : "inconclusive",
    observations,
    orders: data.orders,
    milestones,
    outcome: "requires result dialog review",
  };
}

type ProjectedFrame = {
  site: string;
  center: readonly number[];
  status: string;
  width?: number;
  height?: number;
  subject?: {
    id: number;
    actor: string;
    visible: number;
    visibleRuns?: readonly (readonly [number, number])[];
  };
};

// The scene may contain moving units, effects or fog. This samples the expected
// region in the live PNG and makes no assertion about the identity of its pixels.
export function landmarkPhotometry(
  rgb: Uint8Array,
  width: number,
  height: number,
  camera: z.infer<typeof frame>["camera"],
  projection?: ProjectedFrame,
) {
  const unknown = (reason: string) => ({ status: "unknown" as const, reason });
  const w = 320,
    h = 180;
  const subject = projection?.subject;
  if (
    projection?.status !== "estimated" ||
    projection.width !== w ||
    projection.height !== h ||
    !subject?.visibleRuns
  )
    return unknown("projection unavailable");
  if (
    rgb.length !== w * h * 3 ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 640 ||
    height < 360 ||
    Math.abs(width - (height * 16) / 9) > 2
  )
    return unknown("unsupported frame");
  const [x, y] = projection.center;
  if (!(
    Math.hypot(camera.target.x - x, camera.target.y - y) <= 0.025 &&
    Math.abs(camera.pitch - 54.8438) <= 0.05 &&
    Math.abs(camera.yaw) <= 0.05 &&
    Math.abs(camera.distance - 28) <= 0.025
  ))
    return unknown("different camera");
  const mask = new Uint8Array(w * h);
  let count = 0,
    end = 0;
  if (subject.visibleRuns.length > 512) return unknown("invalid mask");
  for (const [a, b] of subject.visibleRuns) {
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      a < end ||
      b <= a ||
      b > w * h ||
      Math.floor(a / w) !== Math.floor((b - 1) / w)
    )
      return unknown("invalid mask");
    mask.fill(1, a, b);
    end = b;
    count += b - a;
  }
  if (count !== subject.visible) return unknown("incomplete mask");
  const luma = (k: number) =>
    Math.round((54 * rgb[k * 3] + 183 * rgb[k * 3 + 1] + 19 * rgb[k * 3 + 2]) / 256);
  const interior: number[] = [],
    edge: number[] = [];
  for (const [a, b] of subject.visibleRuns)
    for (let k = a; k < b; k++) {
      const u = k % w,
        v = Math.floor(k / w);
      if (interfacePanel(u, v)) continue;
      interior.push(luma(k));
      // Compare one cell inside to two cells outside each silhouette boundary.
      // Avoid directly adjacent mixed pixels after downsampling.
      for (const step of [1, -1, w, -w]) {
        if (Math.abs(step) === 1 ? u < 2 || u >= w - 2 : v < 2 || v >= h - 2) continue;
        const inner = k - step,
          outer = k + 2 * step;
        if (
          mask[k + step] ||
          mask[outer] ||
          !mask[inner] ||
          interfacePanel(inner % w, Math.floor(inner / w)) ||
          interfacePanel(outer % w, Math.floor(outer / w))
        )
          continue;
        edge.push(Math.abs(luma(inner) - luma(outer)));
      }
    }
  if (interior.length < 24 || edge.length < 16) return unknown("insufficient clear samples");
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const boundaryDelta = median(edge);
  return {
    status: "sampled" as const,
    actor: subject.actor,
    objectId: subject.id,
    samples: interior.length,
    excluded: count - interior.length,
    comparisons: edge.length,
    medianLuma: median(interior),
    boundaryDelta,
    ...(boundaryDelta < 8 && { review: "weak projected boundary contrast" }),
  };
}
