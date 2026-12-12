import { z } from "zod";
import type { compiledArchitectureSurvey } from "./architectureSurface.js";
import type { sceneAudit } from "./sceneAudit.js";
import type { ViewRequest } from "./sceneReview.js";
import { polylineDistance } from "../../core/geometry.js";
const index = z.number().int().min(0).max(255);
const span = z.number().int().min(1).max(32).default(1);
export const inspectionArea = z.object({ x: index, y: index, width: span, height: span }).strict();
type Survey = ReturnType<typeof compiledArchitectureSurvey>;
type Audit = ReturnType<typeof sceneAudit>;
export function inspectArea(
  area: z.output<typeof inspectionArea>,
  survey: Survey,
  composition: Audit,
  views: ViewRequest[],
) {
  const { width: w, height: h } = survey;
  const { x: left, y: bottom } = area,
    right = left + area.width,
    top = bottom + area.height;
  if (right > w || top > h) throw Error("WORLD_AREA_OUTSIDE_MAP");
  const purpose = composition.purpose;
  const use = Buffer.from(purpose.mask, "base64"),
    owner = Buffer.from(purpose.regionMaskOneBased, "base64");
  if (
    purpose.expected !== w * h ||
    owner.length !== w * h ||
    use.length !== w * h ||
    purpose.encoding !== "southwest row-major uint8"
  )
    throw Error("WORLD_AREA_INVALID_MASK");
  const layers = purpose.layers;
  const memberships = Array.from({length: area.width * area.height}, () => [] as {role:string;id:string}[]);
  if (layers !== undefined) {
    const fail = (): never => { throw Error("WORLD_AREA_INVALID_LAYERS"); };
    if (layers?.version !== 1 || layers.encoding !== "row-start-u32 span-u16 source-u16 LE" ||
        !Array.isArray(layers.sources) || typeof layers.runs !== "string") fail();
    const data = Buffer.from(layers.runs, "base64");
    if (data.length % 8 || data.toString("base64") !== layers.runs) fail();
    const counts = new Uint32Array(layers.sources.length);
    const ends = new Uint32Array(layers.sources.length);
    const primary = new Uint8Array(w*h);
    for (let i = 0; i < data.length; i += 8) {
      const start = data.readUInt32LE(i), span = data.readUInt16LE(i + 4), src = data.readUInt16LE(i + 6);
      const entry = layers.sources[src];
      const rank = purpose.roles.indexOf(entry?.role);
      const y = Math.floor(start / w), x = start % w;
      if (!entry || !entry.id || rank <= 0 || !span || start < ends[src] || y >= h || x + span > w) fail();
      counts[src] += span;
      ends[src] = start + span;
      for (let k = start; k < start + span; k++) primary[k] = Math.max(primary[k], rank);
      if (y < bottom || y >= top) continue;
      for (let col = Math.max(x,left); col < Math.min(x+span,right); col++)
        memberships[(y-bottom)*area.width+col-left].push({role:entry.role,id:entry.id});
    }
    if (layers.sources.some((e,i) => e.cells !== counts[i]) || !use.equals(primary)) fail();
  }
  const sites = new Set<string>();
  const roads = Object.entries(survey.roads ?? {}).map(([id, line]) => ({
    id,
    width: survey.roadWidths?.[id],
    points: line.map(([x, y]: number[]) => ({ x, y })),
  }));
  const cells = [];
  for (let y = bottom; y < top; y++)
    for (let x = left; x < right; x++) {
      const k = y * w + x,
        region = purpose.regionIds[owner[k] - 1],
        role = purpose.roles[use[k]];
      if (!role || (!region && owner[k] !== 0)) throw Error("WORLD_AREA_UNKNOWN_REGION");
      if (region) sites.add(region);
      const routes = roads
        .filter(
          (r) => r.width && polylineDistance({ x: x + 0.5, y: y + 0.5 }, r.points) <= r.width / 2,
        )
        .map((r) => r.id);
      const water = survey.waterCells?.[y]?.[x];
      cells.push({
        x,
        y,
        region: region ?? null,
        role,
        memberships: layers ? memberships[(y-bottom)*area.width+x-left] : null,
        routes,
        water: water === 0 ? "dry" : water === 1 ? "wet" : "unknown",
        material: survey.materialCells?.[y]?.[x] ?? null,
      });
    }
  const crop = (rows: number[][]) =>
    rows.slice(bottom, top + 1).map((r) => r.slice(left, right + 1));
  return {
    area,
    origin: "southwest",
    cells,
    heights: crop(survey.heightRows),
    levels: crop(survey.cliffLevels),
    objects: survey.placements.filter(
      (p) => p.x >= left && p.x < right && p.y >= bottom && p.y < top,
    ),
    scenes: composition.scenes.filter((s) => sites.has(s.id)),
    cameras: views
      .filter((v) => sites.has(v.site))
      .map((v) => ({ id: v.id, phase: v.phase, site: v.site })),
    scope:
      "Cell centres, placed origins, surveyed vertices and regional intent. Collision and line of sight require separate evidence.",
  };
}
