import type { Point2 } from "../terrain/types.js";
import { valueNoise } from "../terrain/geometry.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { seedFor } from "./worldGeometry.js";
import { measuredReferences } from "./referenceMeasurements.js";

type Region = { left: number; bottom: number; right: number; top: number };
type Sample = {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  actor: string;
  role: string;
  rank: number;
};
const trees = /Tree|Palm|Pine|FirTree/i;
const cover = /Underbrush|Shrub|Foliage|Brambles|Bush|Fern/i;

// Leave the inside of a turn open when the buffer would repeat one shrub.
// Both arms point away from the bend, so reversing a route has no effect.
function openBends(layout: WorldLayout, site: string, spacing: number) {
  const turns: ((p: Point2) => boolean)[] = [];
  const incident: {point: Point2; arm: Point2; width: number}[] = [];
  function add(a: Point2, b: Point2, c: Point2, width: number) {
    const ux = a.x-b.x, uy = a.y-b.y, vx = c.x-b.x, vy = c.y-b.y;
    const u = Math.hypot(ux,uy), v = Math.hypot(vx,vy);
    if (!u || !v) return;
    const cos = (ux*vx+uy*vy)/(u*v);
    // Ignore near-straight samples and folded or duplicate arms.
    if (cos < -Math.cos(Math.PI/6) || cos > 0.98) return;
    const reach = Math.min(u, v, width + 3*spacing);
    turns.push(p => {
      const dx = p.x-b.x, dy = p.y-b.y;
      return dx*dx+dy*dy < reach*reach && dx*ux+dy*uy > 0 && dx*vx+dy*vy > 0;
    });
  }
  for (const route of layout.routes) {
    if (route.from !== site && route.to !== site) continue;
    const points = route.points;
    if (points.length < 2) continue;
    for (let k=1; k+1<points.length; k++)
      add(points[k-1],points[k],points[k+1],route.width);
    const i = route.from === site ? 0 : points.length-1;
    incident.push({point:points[i],arm:points[i===0 ? 1 : i-1],width:route.width});
  }
  if (incident.length === 2) {
    const [a,b] = incident;
    if (a.point.x===b.point.x && a.point.y===b.point.y)
      add(a.arm,a.point,b.arm,Math.max(a.width,b.width));
  }
  return turns;
}

// A single lattice is sampled in world coordinates. Chunks own half-open rectangles.
// Ranking and footprint arbitration happen after joining all chunks, never per chunk.
export function woodlandSamples(spec: WorldSpec, layout: WorldLayout, chunk: Region) {
  const result: Sample[] = [];
  if (!spec.architecture?.referenceMode) return result;
  const regions = layout.zones.map((zone) => {
    const scene = spec.architecture?.sites[zone.id]?.composition;
    if (!scene?.surroundings || (scene.rockFringe && scene.surroundingsBasis==="rockPass") || zone.biome !== "natural" || !zone.density) return;
    const amount =
      scene.surroundings === "woodland"
        ? 1
        : scene.surroundings === "pasture"
          ? 0.4
          : scene.surroundings === "buffer"
            ? 0.66
            : 0;
    if (!amount) return;
    const tall = zone.actors.filter((a) => trees.test(a)),
      low = zone.actors.filter((a) => cover.test(a));
    const measured = measuredReferences.find((m) => m.revision === scene.surveyRevision);
    const spacing = Math.max(0.9, Math.min(1.7, measured?.medianPlantSpacing ?? 1.35));
    return {
      openings: scene.surroundings === "buffer" && !tall.length && new Set(low).size === 1
        ? openBends(layout, zone.id, spacing) : [],
      amount: amount * zone.density,
      tall,
      low,
      spacing,
    };
  });
  if (!regions.some(Boolean)) return result;
  const seed = seedFor(spec.seed, "composition/woodland");
  const step = 1.5;
  const b = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  for (let j = Math.floor(chunk.bottom / step); j * step < chunk.top; j++)
    for (let i = Math.floor(chunk.left / step); i * step < chunk.right; i++) {
      const n = seedFor(seed, i + "/" + j) >>> 0;
      const x = (i + 0.1 + 0.8 * ((n & 255) / 256)) * step,
        y = (j + 0.1 + 0.8 * (((n >>> 8) & 255) / 256)) * step;
      if (
        x < chunk.left ||
        x >= chunk.right ||
        y < chunk.bottom ||
        y >= chunk.top ||
        x < b.left + 1 ||
        y < b.bottom + 1 ||
        x >= b.right - 1 ||
        y >= b.top - 1
      )
        continue;
      const region =
        regions[layout.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)]];
      if (!region || region.openings.some(inside => inside({x,y}))) continue;
      const mass =
        0.74 * valueNoise((x + 0.48 * y) / 11, (y - 0.48 * x) / 7, seed) +
        0.26 * valueNoise(x / 3, y / 3, seed + 1);
      const jitter = (n >>> 16) / 65536;
      const rank = mass + 0.38 * jitter + 0.65 * region.amount;
      if (rank < 0.48) continue;
      const canopy = rank > 0.74 && jitter > 0.38 && region.tall.length > 0;
      const pool = canopy ? region.tall : region.low;
      if (!pool.length || (!canopy && jitter < 0.14 * region.spacing)) continue;
      const actor = pool[(seedFor(n, "species") >>> 0) % pool.length];
      const scale = canopy ? 0.74 + 0.38 * jitter : 0.62 + 0.45 * jitter;
      result.push({
        actor,
        x,
        y,
        rank,
        rotation: Math.PI * 2 * jitter,
        scale,
        role: canopy ? "woodland-scenic-crown" : "woodland-scenic-edge",
      });
    }
  return result;
}
export function woodlandOrder(a: Sample, b: Sample) {
  return b.rank - a.rank || a.y - b.y || a.x - b.x;
}
export function crownClearance(width: number, depth: number, scale: number, roadEdge: number) {
  const projectedRadius = 0.5 * Math.hypot(width, depth) * scale;
  return (
    Number.isFinite(projectedRadius) && projectedRadius >= 0 && roadEdge >= projectedRadius + 0.65
  );
}
