import { segmentDistance } from "../terrain/geometry.js";
import type { HeightMap } from "../terrain/document.js";
import type { TerrainState } from "../terrain/operations.js";
import { Writer } from "../terrain/surface/format/binary.js";
import type { Point2 } from "../terrain/types.js";

type Interception = { zone: string; approach: "depot" | "high-cut" | "quayside" };
type RailInput = { id: string; points: Point2[]; interception?: Interception };
type Segment = { from: Point2; to: Point2 };
export type RailRoute = {
  id: string;
  interception?: Interception;
  knots: (Point2 & { tangent: Point2 })[];
  segments: Segment[];
  length: number;
};

const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
export const railClearWidth = 2.6;
const maxKnotSpacing = 3.5;

// Centripetal Catmull–Rom retains the specified waypoints and limits overshoot
// when successive intervals have different lengths.
function railCurve(previous: Point2, from: Point2, to: Point2, next: Point2) {
  const d0 = Math.sqrt(distance(previous, from));
  const d1 = Math.sqrt(distance(from, to));
  const d2 = Math.sqrt(distance(to, next));
  const tangent = (a: number, b: number, c: number, left: number, right: number) =>
    d1 * ((b - a) / left - (c - a) / (left + right) + (c - b) / right);
  const a = { x: tangent(previous.x, from.x, to.x, d0, d1), y: tangent(previous.y, from.y, to.y, d0, d1) };
  const b = { x: tangent(from.x, to.x, next.x, d1, d2), y: tangent(from.y, to.y, next.y, d1, d2) };
  return (t: number) => {
    const t2 = t * t, t3 = t2 * t;
    const at = (start: number, end: number, dx: number, dy: number) =>
      (2 * t3 - 3 * t2 + 1) * start + (t3 - 2 * t2 + t) * dx +
      (-2 * t3 + 3 * t2) * end + (t3 - t2) * dy;
    const derivative = (start: number, end: number, dx: number, dy: number) =>
      (6 * t2 - 6 * t) * (start - end) + (3 * t2 - 4 * t + 1) * dx + (3 * t2 - 2 * t) * dy;
    const dx = derivative(from.x, to.x, a.x, b.x), dy = derivative(from.y, to.y, a.y, b.y);
    const length = Math.hypot(dx, dy);
    if (length < .01) throw Error("WORLD_RAILWAY_REVERSAL");
    return { x: at(from.x, to.x, a.x, b.x), y: at(from.y, to.y, a.y, b.y),
      tangent: { x: dx / length, y: dy / length } };
  };
}

export function planRailways(inputs: RailInput[], width: number, height: number): RailRoute[] {
  const ids = new Set<string>();
  const reflect = (center: Point2, point: Point2) => ({ x: 2 * center.x - point.x, y: 2 * center.y - point.y });
  const inside = (p: Point2) => p.x >= 2 && p.y >= 2 && p.x <= width - 2 && p.y <= height - 2;
  return inputs.map(({ id, points, interception }) => {
    if (ids.has(id)) throw Error("WORLD_DUPLICATE_RAILWAY: " + id);
    ids.add(id);
    if (points.some((p, i) => !inside(p) || (i > 0 && distance(p, points[i - 1]) < 2)))
      throw Error("WORLD_RAILWAY_WAYPOINT_CLEARANCE: " + id);
    const knots: RailRoute["knots"] = [];
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1], to = points[i];
      const curve = railCurve(points[i - 2] ?? reflect(from, to), from, to, points[i + 1] ?? reflect(to, from));
      const steps = Math.ceil(1.6 * distance(from, to) / maxKnotSpacing);
      for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
        const knot = curve(j / steps);
        if (!inside(knot)) throw Error("WORLD_RAILWAY_CURVE_OUT_OF_BOUNDS: " + id);
        knots.push(knot);
      }
    }
    const segments = knots.slice(1).map((to, i) => ({ from: knots[i], to }));
    const length = segments.reduce((total, { from, to }) => total + distance(from, to), 0);
    return { id, knots, segments, length, ...(interception ? {interception} : {}) };
  });
}

export function railDistance(point: Point2, segments: readonly Segment[]) {
  let nearest = Infinity;
  for (const { from, to } of segments) nearest = Math.min(nearest, segmentDistance(point, from, to));
  return nearest;
}

export function railSegmentsNear(point: Point2, segments: readonly Segment[], radius: number) {
  return segments.filter(({ from, to }) =>
    point.x >= Math.min(from.x, to.x) - radius && point.x <= Math.max(from.x, to.x) + radius &&
    point.y >= Math.min(from.y, to.y) - radius && point.y <= Math.max(from.y, to.y) + radius);
}

function railElevation(heights: HeightMap, point: Point2) {
  return heights.sample(point).height + .025;
}

export function compileRailways(surface: TerrainState, routes: RailRoute[]) {
  const writer = new Writer(28 + routes.reduce((size, route) => size + 24 + route.knots.length * 58, 0));
  writer.ascii("HRDT").u32(102).u32(0).u32(0).u32(0).u32(0).u32(routes.length);
  for (const [index, route] of routes.entries()) {
    writer.u32(route.knots.length);
    for (const [i, point] of route.knots.entries()) {
      const { x, y, tangent } = point;
      const z = railElevation(surface.heights, point);
      for (const side of [-1, 0, 1]) {
        const sample = { x: x - side * 1.65 * tangent.y, y: y + side * 1.65 * tangent.x };
        const { mask, height } = surface.heights.sample(sample);
        const flags = surface.visibility?.raw(Math.floor(sample.x), Math.floor(sample.y)) ?? 0;
        if (!(mask & 255) || (flags & 5) || Math.abs(height - z) > .3)
          throw Error("WORLD_RAILWAY_GROUND_OBSTRUCTED: " + route.id + " @" + x.toFixed(1) + "," + y.toFixed(1));
      }
      const before = route.knots[Math.max(0, i - 1)];
      const after = route.knots[Math.min(route.knots.length - 1, i + 1)];
      const dz = (railElevation(surface.heights, after) - railElevation(surface.heights, before)) / distance(before, after);
      if (Math.abs(dz) > .15) throw Error("WORLD_RAILWAY_GRADE: " + route.id);
      const norm = Math.hypot(1, dz);
      // v102 Tarsonis rail entries store the two opposite unit directions,
      // followed by scale and endpoint bytes. The engine meshes the full run.
      writer.f32(x).f32(y).f32(z)
        .f32(-tangent.x * dz / norm).f32(-tangent.y * dz / norm).f32(1 / norm)
        .f32(-tangent.x / norm).f32(-tangent.y / norm).f32(-dz / norm)
        .f32(tangent.x / norm).f32(tangent.y / norm).f32(dz / norm)
        .f32(1).f32(1).u8(i === 0 ? 1 : 0).u8(i === route.knots.length - 1 ? 1 : 0);
    }
    writer.u8(0).u8(1).u8(0).ascii("TarsonisRail").u8(0).u32(4 * (index + 1));
  }
  return Buffer.from(writer.done());
}
