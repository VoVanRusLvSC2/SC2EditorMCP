import { areaDistance, polylineDistance, segmentDistance } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";

type Road = { points: Point2[]; width: number; kind: string; trail?: { width: number }[] };
type Bounds = Extract<TerrainArea, { type: "rectangle" }>;
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const roadHalfWidth = (road: Road) => Math.max(road.width, ...(road.trail ?? []).map(knot => knot.width)) / 2;

export function fitShoreRoad(
  roads: Road[], pools: CampaignPool[], playable: Bounds, bases: Bounds[], sites: Point2[],
) {
  if (!pools.some(pool => pool.outline)) return;
  let best: { road: number; basin: number; points: Point2[]; before: number; after: number; offset: number } | undefined;
  let bestScore = 0;
  for (const [road, current] of roads.entries()) {
    if (current.kind !== "road") continue;
    const half = roadHalfWidth(current), margin = half + 1.6;
    const room = (p: Point2) => Math.min(
      areaDistance(playable, p) - margin - 1,
      ...bases.map(base => -areaDistance(base, p) - margin - 2),
      ...sites.map(site => distance(site, p) - 7),
    );
    for (let segment = 1; segment < current.points.length; segment++) {
      const a = current.points[segment - 1], b = current.points[segment];
      const length = distance(a, b);
      if (length < 14) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const along = (t: number, offset = 0): Point2 => {
        const point = { x: a.x + dx * t, y: a.y + dy * t };
        if (!offset) return point;
        // Leave the original alignment inside the junction and base approaches.
        const available = room(point);
        if (available <= 0) return point;
        const fade = Math.min(1, available / 3.5), limit = .93 * available;
        const wanted = offset * Math.sin(Math.PI * t) ** 2 * fade * fade * (3 - 2 * fade);
        const bend = limit * Math.tanh(wanted / limit);
        return { x: point.x - dy * bend / length, y: point.y + dx * bend / length };
      };
      for (const [basin, pool] of pools.entries()) {
        if (!pool.outline || segmentDistance(pool, a, b) > Math.max(pool.radiusX, pool.radiusY) * 1.5 + margin + 12) continue;
        const outline = pool.outline;
        const nearBank = (p: Point2) => {
          const gap = -areaDistance(outline, p);
          return gap >= margin && gap <= margin + 6.2;
        };
        const samples = Math.ceil(length * 2);
        const before = Array.from({ length: samples }, (_, i) => along((i + .5) / samples))
          .filter(nearBank).length * length / samples;
        for (const offset of [4, -4, 6, -6, 8, -8, 9, -9, 10, -10]) {
          const knots = Math.ceil(length / 1.8);
          if (current.points.length + knots - 1 > 100) continue;
          const curve = Array.from({ length: knots + 1 }, (_, i) => along(i / knots, offset));
          let usable = 0, valid = true, curveLength = 0;
          for (let i = 1; valid && i < curve.length; i++) {
            const from = curve[i - 1], to = curve[i];
            const span = distance(from, to), steps = Math.ceil(span * 2);
            curveLength += span;
            for (let j = 0; j < steps; j++) {
              const t = (j + .5) / steps;
              const p = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
              if (pools.some(body => poolOverlaps(body, p, margin))) { valid = false; break; }
              if (nearBank(p)) usable += span / steps;
              const prior = along((i - 1 + t) / knots);
              if (distance(prior, p) < .75) continue;
              if (room(p) < 0 || roads.some((other, index) => index !== road &&
                polylineDistance(p, other.points) < half + roadHalfWidth(other) + .75 &&
                polylineDistance(prior, other.points) > half + roadHalfWidth(other) + .75)) {
                valid = false;
                break;
              }
            }
          }
          if (!valid || usable < 10 || usable - before < 6 || curveLength > length * 1.3) continue;
          const score = (usable - before) + usable * .2 - (curveLength - length) * .7;
          if (score <= bestScore) continue;
          bestScore = score;
          best = { road, basin, before, after: usable, offset: Math.max(...curve.map(p => segmentDistance(p, a, b))),
            points: [...current.points.slice(0, segment), ...curve.slice(1, -1), ...current.points.slice(segment)] };
        }
      }
    }
  }
  return best;
}
