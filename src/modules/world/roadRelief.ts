import { z } from "zod/v4";
import type { Point2 } from "../terrain/types.js";
import { cliffEdgePattern, worldId, type worldSpec } from "./plan.js";

export const roadFlank = z
  .object({
    id: worldId,
    purpose: z.string().trim().min(1).max(170),
    form: z.enum(["cut", "ridge"]),
    side: z.enum(["left", "right"]),
    span: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
    setback: z.number().min(5).max(32),
    depth: z.number().min(5).max(36),
    material: worldId,
    cliff: worldId.optional(),
    dressing: cliffEdgePattern.optional(),
  })
  .strict()
  .refine((f) => f.span[0] < f.span[1], "Road relief requires an increasing span");

/** Offsets reference the direction of the declared road, in SC2 world coordinates. */
export function roadFlankContour(
  zone: string,
  route: Point2[],
  width: number,
  flank: z.output<typeof roadFlank>,
) {
  const points = route.filter((p, i) => !i || p.x !== route[i - 1].x || p.y !== route[i - 1].y);
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const total = lengths.reduce((a, b) => a + b, 0);
  const [start, end] = flank.span.map((f) => f * total);
  if (end - start < 8) throw Error("CAMPAIGN_RELIEF_SHORT_SPAN: " + flank.id);
  const sign = flank.side === "left" ? 1 : -1;
  const normals = lengths.map((length, i) => ({
    x: (-sign * (points[i + 1].y - points[i].y)) / length,
    y: (sign * (points[i + 1].x - points[i].x)) / length,
  }));
  const near = width / 2 + flank.setback,
    far = near + flank.depth;
  const offsetVertex = (i: number, offset: number) => {
    const a = normals[Math.max(0, i - 1)],
      b = normals[Math.min(normals.length - 1, i)];
    const divisor = 1 + a.x * b.x + a.y * b.y;
    if (divisor < 0.3) throw Error("CAMPAIGN_RELIEF_HAIRPIN: " + flank.id);
    return {
      x: points[i].x + ((a.x + b.x) / divisor) * offset,
      y: points[i].y + ((a.y + b.y) / divisor) * offset,
    };
  };
  // Clip after joining the full banks. A span may start a fraction of a cell before a bend.
  const edge = (offset: number) => {
    let distance = 0;
    const bank: Point2[] = [];
    for (const [i, length] of lengths.entries()) {
      const lo = Math.max(0, (start - distance) / length),
        hi = Math.min(1, (end - distance) / length);
      distance += length;
      if (lo >= hi) continue;
      const a = offsetVertex(i, offset),
        b = offsetVertex(i + 1, offset);
      if (
        (b.x - a.x) * (points[i + 1].x - points[i].x) +
          (b.y - a.y) * (points[i + 1].y - points[i].y) <=
        0
      )
        throw Error("CAMPAIGN_RELIEF_FOLDS_AT_BEND: " + flank.id);
      for (const t of [lo, hi]) {
        const p = { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
        if (p.x !== bank.at(-1)?.x || p.y !== bank.at(-1)?.y) bank.push(p);
      }
    }
    if (bank.length < 2) throw Error("CAMPAIGN_RELIEF_SHORT_SPAN: " + flank.id);
    return bank;
  };
  const inner = edge(near),
    outer = edge(far);
  const outline = [...inner, ...outer.reverse()];
  const cross = (a: Point2, b: Point2, c: Point2) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < outline.length; i++)
    for (let j = i + 2; j < outline.length; j++) {
      if (i === 0 && j === outline.length - 1) continue;
      const a = outline[i],
        b = outline[i + 1],
        c = outline[j],
        d = outline[(j + 1) % outline.length];
      if (
        Math.max(a.x, b.x) < Math.min(c.x, d.x) ||
        Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
        Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
        Math.max(c.y, d.y) < Math.min(a.y, b.y)
      )
        continue;
      if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0)
        throw Error("CAMPAIGN_RELIEF_SELF_INTERSECTION: " + flank.id);
    }
  return {
    id: flank.id,
    zone,
    purpose: flank.purpose,
    points: outline,
    material: flank.material,
    cliffLevel: flank.form === "cut" ? (0 as const) : (2 as const),
    ...(flank.cliff && { cliff: flank.cliff }),
    ...(flank.dressing && {
      dressing: {
        edge: inner,
        upperSide:
          flank.form === "ridge"
            ? flank.side
            : flank.side === "left"
              ? ("right" as const)
              : ("left" as const),
        pattern: flank.dressing,
      },
    }),
  };
}

type EdgeDressing = NonNullable<NonNullable<z.input<typeof worldSpec>["siteContours"]>[number]["dressing"]>;

/** One equipment station per interval, with local fitting options on the same bank. */
export function cliffEdgeStations({ edge, upperSide, pattern }: EdgeDressing) {
  const segments = edge.slice(1).flatMap((point, index) => {
    const from = edge[index];
    const dx = point.x - from.x,
      dy = point.y - from.y;
    const length = Math.hypot(dx, dy);
    return length > 0 ? [{ from, length, x: dx / length, y: dy / length }] : [];
  });
  const length = segments.reduce((sum, segment) => sum + segment.length, 0);
  const count = Math.floor(length / pattern.spacing);
  const side = upperSide === "left" ? 1 : -1;
  return Array.from({ length: count }, (_, station) => {
    let distance = ((station + 0.5) * length) / count;
    let segment = segments[0];
    for (const candidate of segments) {
      segment = candidate;
      if (distance <= segment.length) break;
      distance -= segment.length;
    }
    return [0, -0.85, 0.85].flatMap((slide) =>
      [0, -0.7, 0.7].map((offset) => {
        const along = Math.max(0.2, Math.min(segment.length - 0.2, distance + slide));
        const inset = (pattern.inset + offset) * side;
        return {
          x: segment.from.x + along * segment.x - inset * segment.y,
          y: segment.from.y + along * segment.y + inset * segment.x,
          actor: pattern.actors[station % pattern.actors.length],
          rotation: Math.atan2(segment.y, segment.x),
          scale: pattern.scale ?? 1,
          role: "cliff-edge-equipment",
        };
      }),
    );
  });
}
