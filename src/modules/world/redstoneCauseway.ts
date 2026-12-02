import { areaDistance, segmentDistance } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { poolOverlaps } from "./campaignPools.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

type Rectangle = Extract<TerrainArea, { type: "rectangle" }>;
type Causeway = {
  area: Rectangle;
  rows: Rectangle[];
  approach: Point2[];
  crossSections: { along: number; center: number }[];
  longX: boolean;
  bend: number;
  halfWidth: number;
  raisedVertices: number;
  score: number;
};

export function planRedstoneCauseway(spec: WorldSpec, layout: WorldLayout, state: TerrainState,
  structures: Structures, objective?: { center: Point2; radius: number },
) {
  if (!layout.defense || Math.max(spec.width, spec.height) <= 96 || !structures.pools.length) return;
  const level = (p: Point2) => state.heights.mask(p.x, p.y) & 255;
  const safe = (p: Point2) =>
    structures.pools.every(pool => !poolOverlaps(pool, p, 2.25)) &&
    layout.defense!.bases.every(base => areaDistance(base.bounds, p) < -2 &&
      base.gates.every(gate => segmentDistance(p, gate.top, gate.landing) > 6.3)) &&
    (!objective || Math.hypot(p.x - objective.center.x, p.y - objective.center.y) > objective.radius + 1);
  const choices: Causeway[] = [];
  const { width, height } = spec;
  for (let y = Math.ceil(height * .29 / 2) * 2; y <= height * .64; y += 2) {
    for (let x = Math.ceil(width * .28 / 2) * 2; x <= width * .72; x += 2) {
      if (level({ x, y }) !== 0) continue;
      for (const vertical of [true, false]) for (const halfWidth of [2, 4]) {
        const at = (u: number, v: number) => ({ x: x + (vertical ? v : u), y: y + (vertical ? u : v) });
        const row = (u: number, extent = halfWidth) =>
          Array.from({ length: extent + 1 }, (_, i) => at(u, 2 * i - extent));
        const ends = [-1, 1].map(sign => [6, 8, 10, 12, 14, 16, 18, 20]
          .map(len => sign * len).find(u => row(u).concat(row(u + sign * 2))
            .every(p => level(p) === 1 && safe(p))));
        const [left, right] = ends;
        if (left === undefined || right === undefined || right - left > 34) continue;
        const points = Array.from({ length: (right - left) / 2 + 1 }, (_, i) => left + 2 * i);
        const distanceToRoad = [at(left - 2, 0), at(right + 2, 0)].reduce((sum, p) =>
          sum + Math.max(0, Math.min(...layout.routes.map(road => routeEdgeDistance(p, road)))), 0);
        for (const bend of [-6, 6, -4, 4, -2, 2, 0]) {
          const shift = (u: number) => {
            const t = (u - left) / (right - left);
            return 2 * Math.round(Math.sin(t * Math.PI) ** 2 * bend / 2);
          };
          const rows = points.slice(1).map((u, i): Rectangle => {
            const previous = points[i];
            const a = at(previous, Math.min(shift(u), shift(previous)) - halfWidth);
            const b = at(u, Math.max(shift(u), shift(previous)) + halfWidth);
            return { type: "rectangle", minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
          });
          const shape = new Map<string, Point2>();
          for (const row of rows)
            for (let py = row.minY; py <= row.maxY; py += 2)
              for (let px = row.minX; px <= row.maxX; px += 2) shape.set(px + "/" + py, { x: px, y: py });
          const protectedRing = points.flatMap(u =>
            [at(u, shift(u) - halfWidth - 2), at(u, shift(u) + halfWidth + 2)]);
          if ([...shape.values()].some(p => level(p) > 1 || !safe(p)) || protectedRing.some(p => level(p) > 1)) continue;
          const altered = [...shape.values()].filter(p => level(p) === 0);
          if (altered.length < 8 || altered.some(p =>
            layout.routes.some(route => routeEdgeDistance(p, route) < 1.3))) continue;
          const waterSides = [-1, 1].map(sign => points.filter(u =>
            level(at(u, shift(u) + sign * (halfWidth + 4))) === 0).length);
          if (Math.min(...waterSides) < 2) continue;
          const approach = [at(left - 2, 0), ...points.map(u => at(u, shift(u))), at(right + 2, 0)];
          const crossSections = points.map(u => {
            const p = at(u, shift(u));
            return { along: vertical ? p.y : p.x, center: vertical ? p.x : p.y };
          });
          const area = { type: "rectangle" as const,
            minX: Math.min(...rows.map(r => r.minX)), minY: Math.min(...rows.map(r => r.minY)),
            maxX: Math.max(...rows.map(r => r.maxX)), maxY: Math.max(...rows.map(r => r.maxY)) };
          const score = 1.35 * Math.min(...waterSides) + .26 * altered.length -
            .12 * distanceToRoad - .13 * (right - left) + (halfWidth === 2 ? 1.8 : 0) +
            2.6 * Math.abs(bend);
          choices.push({ area, rows, approach, crossSections, longX: !vertical, bend, halfWidth,
            raisedVertices: altered.length, score });
        }
      }
    }
  }
  return choices.sort((a, b) => b.score - a.score)[0];
}

export function gradeRedstoneCauseway(state: TerrainState, causeway: Causeway) {
  const { longX, crossSections, rows, halfWidth } = causeway;
  const first = crossSections[0], last = crossSections.at(-1)!;
  const height = (along: number, side: number) => state.heights.z(longX ? along : side, longX ? side : along);
  const graded = new Set<string>();
  for (const row of rows) for (let y = row.minY; y <= row.maxY; y++) {
    for (let x = row.minX; x <= row.maxX; x++) {
      const key = x + "/" + y;
      if (graded.has(key)) continue;
      graded.add(key);
      const along = longX ? x : y, side = longX ? y : x;
      const i = Math.min(crossSections.length - 2, (along - first.along) >> 1);
      const u = crossSections[i], v = crossSections[i + 1];
      const center = (u.center + (v.center - u.center) * (along - u.along) / 2);
      const offset = Math.max(-halfWidth, Math.min(halfWidth, Math.round(side - center)));
      const left = height(first.along - 1, first.center + offset);
      const right = height(last.along + 1, last.center + offset);
      const t = (along - first.along + 1) / (last.along - first.along + 2);
      const old = height(along, side);
      const z = left * (1 - t) + right * t + .22 * Math.sin(Math.PI * t);
      const change = state.heights.setZ(x, y, z) - old;
      state.sync?.delta(x, y, change);
    }
  }
}

export function redstoneCausewayPaint(causeway: ReturnType<typeof planRedstoneCauseway>): TerrainOperation[] {
  if (!causeway) return [];
  return [{ op: "texture.blend", texture: "RedstoneRockyDirt", strength: .81, edgeBlend: 1.35,
    area: { type: "corridor", width: 3.45, points: causeway.approach } }];
}
