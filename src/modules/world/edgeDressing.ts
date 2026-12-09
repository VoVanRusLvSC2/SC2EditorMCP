import { z } from "zod/v4";
import type { Point2 } from "../terrain/types.js";

export const edgePattern = z.object({
  actors: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)).min(1).max(8),
  spacing: z.number().min(3).max(16),
  inset: z.number().min(1.5).max(9),
  scale: z.number().min(.35).max(1.5).default(1),
}).strict();
export type EdgeDressing = {
  edge: Point2[];
  upperSide: "left" | "right";
  pattern: z.input<typeof edgePattern>;
};

/** One station per interval, with local fitting options on the same side of an edge. */
export function edgeStations({ edge, upperSide, pattern }: EdgeDressing, role = "cliff-edge-equipment") {
  const segments = edge.slice(1).flatMap((point, index) => {
    const from = edge[index];
    const dx = point.x - from.x, dy = point.y - from.y;
    const length = Math.hypot(dx, dy);
    return length > 0 ? [{ from, length, x: dx / length, y: dy / length }] : [];
  });
  const length = segments.reduce((sum, segment) => sum + segment.length, 0);
  const count = Math.floor(length / pattern.spacing);
  const side = upperSide === "left" ? 1 : -1;
  return Array.from({ length: count }, (_, station) => {
    let distance = ((station + .5) * length) / count;
    let segment = segments[0];
    for (const candidate of segments) {
      segment = candidate;
      if (distance <= segment.length) break;
      distance -= segment.length;
    }
    return [0, -.85, .85].flatMap(slide => [0, -.7, .7].map(offset => {
      const along = Math.max(.2, Math.min(segment.length - .2, distance + slide));
      const inset = (pattern.inset + offset) * side;
      return {
        x: segment.from.x + along * segment.x - inset * segment.y,
        y: segment.from.y + along * segment.y + inset * segment.x,
        actor: pattern.actors[station % pattern.actors.length],
        rotation: Math.atan2(segment.y, segment.x),
        scale: pattern.scale ?? 1,
        role,
      };
    }));
  });
}
