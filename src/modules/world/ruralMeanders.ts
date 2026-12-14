import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { farmClearance, type FarmPlot } from "./agriaPlanting.js";
import { routeEdgeDistance, seedFor, smoothstep } from "./worldGeometry.js";
import type {WorldSpec, GroundLayout as WorldLayout} from "./layoutContracts.js";

type Road = WorldLayout["routes"][number];
type Bounds = NonNullable<WorldSpec["playableBounds"]>;

export function fitRuralMeander(road: Road, routes: Road[], bounds: Bounds, reserved: TerrainArea[],
  farms: FarmPlot[], seed: number,
) {
  if (road.surfaceClass !== "main" || road.length < 19) return;
  const start = road.points[0], end = road.points.at(-1)!;
  const axisLength = Math.hypot(end.x - start.x, end.y - start.y);
  if (axisLength < 17) return;
  const side = { x: (start.y - end.y) / axisLength, y: (end.x - start.x) / axisLength };
  const variation = valueNoise(start.x, start.y, seedFor(seed, "regional main bends"));
  const safe = (p: Point2, original: Point2) => {
    if (p.x < bounds.left + 2 || p.y < bounds.bottom + 2 || p.x > bounds.right - 2 || p.y > bounds.top - 2)
      return false;
    const limit = road.width / 2 + .6;
    return reserved.every(area => areaDistance(area, p) <= Math.max(-limit, areaDistance(area, original) + .02)) &&
      farms.every(plot => farmClearance(plot, p) >= Math.min(limit, farmClearance(plot, original) - .06)) &&
      routes.every(other => other === road || routeEdgeDistance(p, other) >=
        Math.min(1.85, routeEdgeDistance(original, other) - .06));
  };
  const along = (length: number) => {
    const segment = road.segments.find(s => s.length > 0 && s.offset + s.length >= length) ?? road.segments.at(-1)!;
    const t = Math.max(0, Math.min(1, (length - segment.offset) / segment.length));
    return { x: segment.from.x + t * segment.dx, y: segment.from.y + t * segment.dy };
  };
  const distances = [...new Set([0, road.length, ...road.segments.map(s => s.offset),
    ...Array.from({ length: Math.floor(road.length / 2) }, (_, i) => 2 * (i + 1))])].sort((x, y) => x - y);
  let winner: { points: Point2[]; displacement: number; score: number } | undefined;
  for (const amplitude of [7.25, 5.6, 4.25, 3.1]) for (const direction of [1, -1]) {
    let maxOffset = 0, cost = 0;
    const candidate = distances.map(length => {
      const original = along(length), t = length / road.length;
      const mute = smoothstep((Math.min(length, road.length - length) - 4) / 5.6);
      const wave = .72 * Math.sin(2 * Math.PI * t + .35 * variation) +
        .28 * Math.sin(Math.PI * t);
      const offset = amplitude * direction * wave * mute;
      for (const scale of [1, .78, .55, .32, 0]) {
        const visible = offset * scale;
        const p = { x: original.x + side.x * visible, y: original.y + side.y * visible };
        if (!safe(p, original) && scale > 0) continue;
        maxOffset = Math.max(maxOffset, Math.abs(visible));
        cost += Math.abs(offset - visible);
        return p;
      }
      return original;
    });
    if (maxOffset < 2.7) continue;
    if (candidate.some((p, i) => i > 0 && [ .25, .5, .75 ].some(t => {
      const previous = candidate[i-1];
      return !safe({x:previous.x*(1-t)+p.x*t,y:previous.y*(1-t)+p.y*t},
        along(distances[i-1]*(1-t)+distances[i]*t));
    }))) continue;
    const curve = candidate.reduce((sum, point, i) => i > 0
      ? sum + segmentDistance(point, start, end) * Math.min(2, distances[i] - distances[i-1]) : sum, 0);
    const score = curve / road.length + .42 * maxOffset - .035 * cost;
    if (!winner || score > winner.score) winner = { points: candidate, displacement: maxOffset, score };
  }
  return winner;
}
