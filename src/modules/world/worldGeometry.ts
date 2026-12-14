import { createHash } from "node:crypto";
import type { Point2 } from "../terrain/types.js";
import type {worldSpec} from "./planInputs.js";
import type * as z from "zod/v4";

export function smoothstep(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function measureRoute(points: Point2[]) {
  let length = 0;
  const segments = points.slice(1).map((to, i) => {
    const from = points[i], dx = to.x - from.x, dy = to.y - from.y;
    const segment = { from, dx, dy, length: Math.hypot(dx, dy), offset: length };
    length += segment.length;
    return segment;
  });
  return { points, segments, length };
}

export interface RouteFootprint {
  halfWidth: number;
  along: number;
}

export interface MeasuredWorldRoute {
  width: number;
  length: number;
  segments: ReturnType<typeof measureRoute>["segments"];
  trail?: { at: number; width: number }[];
}

export function routeEdgeDistance(
  point: { x: number; y: number },
  route: MeasuredWorldRoute,
  footprint?: RouteFootprint,
) {
  let distance = Infinity;
  let along = 0;
  for (const { from, dx, dy, length, offset } of route.segments) {
    const x = point.x - from.x,
      y = point.y - from.y;
    const t = Math.max(0, Math.min(length, (x * dx + y * dy) / length));
    const current = Math.hypot(x - (t * dx) / length, y - (t * dy) / length);
    if (current >= distance) continue;
    distance = current;
    along = offset + t;
  }
  let halfWidth = route.width / 2;
  if (route.trail) {
    const at = along / route.length;
    const index = Math.max(1, route.trail.findIndex(knot => knot.at >= at));
    const a = route.trail[index - 1], b = route.trail[index];
    halfWidth = (a.width + (b.width - a.width) * smoothstep((at - a.at) / (b.at - a.at))) / 2;
  }
  if (footprint) {
    footprint.halfWidth = halfWidth;
    footprint.along = along;
  }
  return distance - halfWidth;
}

export function seedFor(seed: number, key: string) {
  return createHash("sha256")
    .update(seed + "/" + key)
    .digest()
    .readInt32LE();
}

export function insidePlayableBounds(bounds: z.output<typeof worldSpec>["playableBounds"], point: { x: number; y: number }) {
  return !bounds || (point.x >= bounds.left && point.x < bounds.right &&
    point.y >= bounds.bottom && point.y < bounds.top);
}
