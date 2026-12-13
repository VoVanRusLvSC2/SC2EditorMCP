import { areaDistance, segmentDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { basinWaterHeight, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { routeEdgeDistance, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";

type Polygon = Extract<TerrainArea, { type: "polygon" }>;
export type TempleWallCourse = { from: Point2; to: Point2; height?: number };
export const templeWallWidth = 2.1;

export function fitJungleTempleComplex(
  spec: WorldSpec,
  layout: WorldLayout,
  state: TerrainState,
  pools: readonly CampaignPool[],
  pool: CampaignPool,
  siteClearance: (point: Point2) => number,
) {
  const inputs = [spec, layout, state, pools, pool, siteClearance] as const;
  return fitTempleBank(...inputs, false) ?? fitTempleBank(...inputs, true);
}

function fitTempleBank(spec: WorldSpec, layout: WorldLayout, state: TerrainState, pools: readonly CampaignPool[],
  pool: CampaignPool, siteClearance: (point: Point2) => number, gradeCourt: boolean) {
  const points = pool.outline!.points;
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % points.length];
    return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y) };
  });
  const winding = Math.sign(edges.reduce((area, { a, b }) => area + a.x * b.y - a.y * b.x, 0));
  const routes = layout.routes.filter(route => route.kind === "road" && route.stoneRoad);
  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 2, bottom: 2, right: spec.width - 2, top: spec.height - 2 };
  const candidates = [];
  for (const { a, b, length } of edges) {
    if (length < 13 || winding === 0) continue;
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const n = { x: winding * u.y, y: -winding * u.x };
    const at = (along: number, out: number) => ({ x: a.x + u.x * along + n.x * out, y: a.y + u.y * along + n.y * out });
    const across = (p: Point2) => (p.x - a.x) * n.x + (p.y - a.y) * n.y;
    const mid = length / 2;
    const bankHeight = state.heights.sample(at(mid, 5)).height;
    const height = gradeCourt ? Math.max(basinWaterHeight + .72, bankHeight) : bankHeight;
    const support = (p: Point2, margin = .44) => {
      if (p.x < left + 1 || p.x > right - 1 || p.y < bottom + 1 || p.y > top - 1 ||
          siteClearance(p) < 1.1 || pools.some(other => poolOverlaps(other, p, margin)) ||
          ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)))
        return false;
      const sample = state.heights.sample(p);
      return (sample.mask & 255) === 1 && Math.abs(sample.height - height) <= (gradeCourt ? 3.95 : 1.35);
    };
    for (const { depth, extension } of [{ depth: 13.5, extension: 3.1 }, { depth: 11.8, extension: 2.1 },
      { depth: 10.2, extension: 1.2 }]) {
      const start = -extension, end = length + extension;
      const area: Polygon = { type: "polygon", points: [
        at(start, .86), at(end, .86), at(end, depth - 1.1), at(end - 1.2, depth),
        at(start + 1.2, depth), at(start, depth - 1.1),
      ] };
      const flat = (p: Point2) => support(p) && layout.routes.every(road => routeEdgeDistance(p, road) >= .8);
      if (!area.points.every(flat)) continue;
      let clear = true;
      for (let out = 1; out < depth && clear; out += 1.3)
        for (let along = start + .2; along < end; along += 1.3)
          if (!flat(at(along, out))) { clear = false; break; }
      if (!clear) continue;

      const gate = at(mid, depth);
      const destinations = routes.flatMap(route => route.segments.flatMap(segment => {
        const a = segment.from;
        const t = Math.max(0, Math.min(1, ((gate.x - a.x) * segment.dx + (gate.y - a.y) * segment.dy) /
          (segment.length * segment.length)));
        const p = { x: a.x + segment.dx * t, y: a.y + segment.dy * t };
        const distance = Math.hypot(p.x - gate.x, p.y - gate.y);
        if (across(p) < depth + 1.7 || distance > 29 || distance < 2) return [];
        const roadHeight = state.heights.sample(p).height;
        if (gradeCourt && Math.abs(height - roadHeight) / distance > .32) return [];
        const ticks = Math.ceil(distance);
        for (let i = 0; i <= ticks; i++) for (const side of [-1.7, 0, 1.7]) {
          const q = { x: gate.x + (p.x - gate.x) * i / ticks + u.x * side,
            y: gate.y + (p.y - gate.y) * i / ticks + u.y * side };
          if (!support(q, 1.5)) return [];
        }
        return [{ to: p, distance, roadHeight, road: { from: route.from, to: route.to } }];
      })).sort((a, b) => a.distance - b.distance);
      const closest = destinations[0];
      if (!closest) continue;

      const courts = [[start + 2.1, mid - 2.35], [mid + 2.35, end - 2.1]].map(([from, to]) => (
        { type: "polygon" as const, points: [at(from, 3.6), at(to, 3.6), at(to, depth - 2.1), at(from, depth - 2.1)] }
      ));
      const wallDepth = depth - 1.55;
      const wallStart = start + 1.55, wallEnd = end - 1.55;
      const walls: TempleWallCourse[] = [
        { from: at(wallStart, 2.05), to: at(wallStart, wallDepth) },
        { from: at(wallStart, wallDepth), to: at(mid - 3.3, wallDepth) },
        { from: at(mid + 3.3, wallDepth), to: at(wallEnd, wallDepth) },
        { from: at(wallEnd, wallDepth), to: at(wallEnd, 2.05) },
        { from: at(wallStart, 2.05), to: at(mid - 3.3, 2.05), height: 1.25 },
        { from: at(mid + 3.3, 2.05), to: at(wallEnd, 2.05), height: 1.25 },
      ];
      const inward = Math.atan2(-n.y, -n.x);
      const props = [
        { ...at(mid - 4.8, depth - 3.45), actor: "TempleStatue", scale: 1.05, rotation: inward },
        { ...at(mid + 4.8, depth - 3.45), actor: "TempleStatue", scale: 1.05, rotation: inward },
        { ...at(mid - 4.2, 3.2), actor: "TempleSpout", scale: 1.0, rotation: inward },
        { ...at(mid + 4.2, 3.2), actor: "TempleColumn", scale: 1.05, rotation: inward },
      ];
      candidates.push({
        score: (end - start) * depth - 4 * closest.distance,
        pool: { x: pool.x, y: pool.y }, area, height, courts, walls, props,
        waterline: [at(0, .35), at(length, .35)],
        quay: [at(start + 1.2, 2.0), at(end - 1.2, 2.0)],
        walk: [at(mid, 2.2), gate, closest.to],
        road: closest.road,
        entrance: { from: gate, to: closest.to, width: 6.6 },
        gradeCourt, roadHeight: closest.roadHeight,
      });
    }
  }
  return candidates.sort((a, b) => b.score - a.score)[0];
}

export function gradeTempleFoundation(state: TerrainState, site: NonNullable<ReturnType<typeof fitJungleTempleComplex>>,
  layout: WorldLayout, pools: readonly CampaignPool[], clearance: (point: Point2) => number) {
  if (!site.gradeCourt) return;
  const { from, to } = site.entrance;
  const dx = to.x - from.x, dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const points = [...site.area.points, to];
  const shoulder = 4;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const minX = Math.max(1, Math.floor(Math.min(...xs) - shoulder));
  const maxX = Math.min(state.heights.width - 2, Math.ceil(Math.max(...xs) + shoulder));
  const minY = Math.max(1, Math.floor(Math.min(...ys) - shoulder));
  const maxY = Math.min(state.heights.height - 2, Math.ceil(Math.max(...ys) + shoulder));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = { x, y };
      if ((state.heights.mask(x, y) & 255) !== 1 || clearance(p) < 1 ||
          ((state.visibility?.raw(x, y) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) ||
          pools.some(pool => poolOverlaps(pool, p, .10))) continue;
      const courtyard = smoothstep((areaDistance(site.area, p) + shoulder) / (shoulder - .2));
      const walk = 1 - smoothstep((segmentDistance(p, from, to) - 2.2) / 2.8);
      if (!courtyard && !walk) continue;
      const verge = smoothstep(Math.min(...layout.routes.map(road => routeEdgeDistance(p, road))) / 1.05);
      if (!verge) continue;
      const t = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / (length * length)));
      const walkHeight = site.height + t * (site.roadHeight - site.height);
      const old = state.heights.z(x, y);
      const target = old + verge * (courtyard * (site.height - old) + (1 - courtyard) * walk * (walkHeight - old));
      state.sync!.delta(x, y, state.heights.setZ(x, y, target) - old);
    }
  }
}

export function templeWallBlocks(point: Point2, courses: readonly TempleWallCourse[]) {
  return courses.some(course => segmentDistance(point, course.from, course.to) < templeWallWidth / 2);
}
