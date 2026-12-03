import * as z from "zod/v4";
import { areaDistance } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import type { PortFloor, PortProp } from "./portLandscape.js";
import type { WorldSpec } from "./plan.js";

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const styles = z.enum(["stripe", "bay", "pad", "fence", "utilities", "scrap", "shore"]);
const line = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  style: styles,
  trace: z.array(point).min(2).max(12),
  spacing: z.number().min(1.05).max(9).optional(),
}).strict();
export const portFinishingSchema = z.object({
  rampMarkings: z.literal(true).optional(),
  runs: z.array(line).min(1).max(56),
}).strict();

export type PortFinishRun = z.infer<typeof line>;
const markings: Partial<Record<PortFinishRun["style"], number>> = { stripe: 1, bay: 21, pad: 3 };
const palette = {
  fence: ["ChainLinkFenceStraight", "ChainLinkFencePost", "ChainLinkFenceDiagonal", "SpacePlatformBarrier"],
  utilities: ["PipesShort45", "PipesCorner45", "ExhaustPipes", "CableLight", "FanVent", "PipesStack"],
  scrap: ["PortZionJunkPile", "PortZionGroundMix", "PortZionTires", "PortZionBarrel", "PortZionStorage"],
  shore: ["Rock", "RockSmall", "PortZionGroundMix", "RockLarge", "PortZionTowerDestroyed", "PortZionTires"],
} as const;
const bearing = {
  north: { x: 0, y: 1 }, east: { x: 1, y: 0 }, south: { x: 0, y: -1 }, west: { x: -1, y: 0 },
};

export function resolvePortFinishing(spec: WorldSpec, floors: readonly PortFloor[]): PortFinishRun[] {
  const design = spec.portLandscape?.finishing;
  if (!design) return [];
  if (!design.rampMarkings) return design.runs;
  const rampRuns = floors.flatMap((floor, index) => floor.ramps.flatMap(({ center, direction }, rampIndex) => {
    const axis = bearing[direction];
    return [-1, 1].map((side): PortFinishRun => ({
      id: `Ramp${index + 1}_${rampIndex + 1}_${side < 0 ? "A" : "B"}`,
      style: "stripe",
      trace: [3.7, 9.2].map(distance => ({
        x: center.x + axis.x * distance - axis.y * side * 2.25,
        y: center.y + axis.y * distance + axis.x * side * 2.25,
      })),
    }));
  }));
  return [...rampRuns, ...design.runs];
}

export function validatePortFinishing(spec: Pick<WorldSpec, "portLandscape" | "width" | "height">) {
  const runs = spec.portLandscape?.finishing?.runs ?? [];
  if (new Set(runs.map(run => run.id)).size !== runs.length) throw Error("WORLD_PORT_DUPLICATE_FINISH_RUN");
  for (const { id, trace } of runs) {
    if (/^Ramp\d+_\d+_[AB]$/.test(id) || trace.some((p, index) => p.x < 2 || p.y < 2 || p.x > spec.width - 2 ||
        p.y > spec.height - 2 || index > 0 && Math.hypot(p.x - trace[index - 1].x, p.y - trace[index - 1].y) < 1))
      throw Error("WORLD_PORT_FINISH_TRACE: " + id);
  }
}

/** Leave full floor plates and clear central passages free of the added rows. */
export function portFinishProtection(spec: WorldSpec, floors: readonly PortFloor[]) {
  const clear = [
    ...floors.filter(floor => floor.uniformFinish).map(floor => floor.outline),
    ...(spec.portLandscape?.districts ?? []).filter(district => district.low).map(district => district.outline),
  ].map(points => ({ type: "polygon" as const, points }));
  return (point: Point2, margin = 0) => clear.some(area => areaDistance(area, point) >= -margin);
}

export function portFinishingPositions(run: PortFinishRun) {
  const variation = markings[run.style];
  const spacing = run.spacing ?? (variation === 1 ? 1.19 : variation !== undefined ? 4.2 :
    run.style === "fence" ? 3.2 : run.style === "shore" ? 2.65 : 3.7);
  return run.trace.slice(1).flatMap((b, index) => {
    const a = run.trace[index], dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy), rotation = Math.atan2(dy, dx);
    const count = Math.max(1, Math.floor(length / spacing));
    return Array.from({ length: count }, (_, i) => {
      const t = (i + .5) / count;
      return { x: a.x + dx * t, y: a.y + dy * t, rotation, variation };
    });
  });
}

export function portFinishingGroup(run: PortFinishRun, anchor: Point2 & { rotation: number }, index: number): PortProp[] {
  const key = run.style;
  if (!(key in palette)) return [];
  const actors: readonly string[] = palette[key as keyof typeof palette];
  const first = index % actors.length;
  const order = [...actors.slice(first), ...actors.slice(0, first)];
  const { x, y, rotation } = anchor;
  const u = { x: Math.cos(rotation), y: Math.sin(rotation) };
  return [[0, 0], [0, .8], [0, -.8], [.65, 0], [-.65, 0], [0, 1.6], [0, -1.6]].flatMap(([along, normal]) =>
    order.map((actor, i) => ({
      x: x + along * u.x - normal * u.y, y: y + along * u.y + normal * u.x,
      actor, rotation, scale: i ? .77 : .93, role: "port-finish-" + run.id,
    })));
}
