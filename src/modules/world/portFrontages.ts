import * as z from "zod/v4";
import { areaDistance } from "../terrain/geometry.js";
import type { TerrainArea, TerrainOperation } from "../terrain/types.js";
import type { PortFloor, PortProp } from "./portLandscape.js";
import { insidePlayableBounds, routeEdgeDistance } from "./worldGeometry.js";
import type { WorldLayout, WorldSpec } from "./plan.js";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portFrontagesSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  source: z.string(),
  route: z.tuple([z.string(), z.string()]),
  trace: z.array(point).min(3).max(10),
  width: z.number().min(8).max(16),
  finish: z.enum(["Tiles", "Grating", "Mesh"]),
  outline: z.array(point).min(4).max(22).optional(),
  use: z.enum(["loading", "pumping", "sorting"]),
}).strict()).min(1).max(8);

type Frontage = z.infer<typeof portFrontagesSchema>[number];

export function portFrontageArea({ outline, trace, width }: Frontage): Extract<TerrainArea, { type: "corridor" | "polygon" }> {
  return outline ? { type: "polygon", points: outline } : { type: "corridor", points: trace, width };
}

export function validatePortFrontages(spec: WorldSpec, floors: readonly PortFloor[], roads: WorldLayout["routes"]) {
  const frontages = spec.portLandscape?.frontages ?? [];
  if (new Set(frontages.map(frontage => frontage.id)).size !== frontages.length)
    throw Error("WORLD_PORT_DUPLICATE_FRONTAGE");
  for (const frontage of frontages) {
    const { trace, id, source, route: [from, to], width } = frontage;
    const floor = floors.find(floor => floor.zone === source && !floor.uniformFinish);
    const road = roads.find(road => road.from === from && road.to === to);
    const area = portFrontageArea(frontage);
    if (!floor || !road || areaDistance({ type: "polygon", points: floor.outline }, trace[0]) < 0 ||
        routeEdgeDistance(trace.at(-1)!, road) > .5 ||
        trace.some((p, index) => !insidePlayableBounds(spec.playableBounds, p) || areaDistance(area, p) < 0 ||
          index > 0 && Math.hypot(p.x - trace[index - 1].x, p.y - trace[index - 1].y) < 2) ||
        floors.some(other => other.uniformFinish && other.outline.some(p => areaDistance(area, p) > 0)) ||
        area.points.some(p => p.x < width / 2 || p.y < width / 2 ||
          p.x > spec.width - width / 2 || p.y > spec.height - width / 2))
      throw Error("WORLD_PORT_FRONTAGE_CONNECTION: " + id);
  }
}

export function portFrontagePaint(plan: WorldLayout, frontages: readonly Frontage[]): TerrainOperation[] {
  return frontages.flatMap(frontage => {
    const area = portFrontageArea(frontage);
    const road = plan.routes.find(route => route.from === frontage.route[0] && route.to === frontage.route[1])!;
    return [
      { op: "texture.blend", area, texture: "PortZion" + frontage.finish, strength: .93, edgeBlend: 2 },
      { op: "texture.blend", area: { type: "corridor", points: frontage.trace, width: Math.min(3, road.width * .65) },
        texture: "PortZion" + (frontage.finish === "Grating" ? "Mesh" : "Grating"), strength: .69, edgeBlend: .9 },
    ];
  });
}

const equipment = {
  loading: ["GarageLarge", "PortZionCrane", "PortZionStorage", "LandingLights"],
  pumping: ["WaterTank", "SpacePlatformGenerator", "PipesStack", "AlarmLight"],
  sorting: ["PortZionCompactor", "PortZionScrapElevatorLeft", "PortZionStorage", "PortZionScrapConveyorBelt"],
} as const;

/** Match the machinery and handling strip to the local direction of the apron. */
export function portFrontageGroups(plan: WorldLayout, frontage: Frontage) {
  const { trace, width, use, id } = frontage;
  const actors: readonly string[] = equipment[use];
  const area = portFrontageArea(frontage);
  return trace.slice(1).flatMap((b, index) => {
    const a = trace[index], dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy), rotation = Math.atan2(dy, dx);
    return [-1, 1].map(side => {
      const shift = (index + Number(side === 1)) % actors.length;
      const palette = [...actors.slice(shift), ...actors.slice(0, shift)];
      const candidates = [0.35, 0.65, 0.8].flatMap(t => [0.43, 0.36, 0.49].flatMap(fraction => {
        const offset = side * width * fraction;
        const p = { x: a.x + dx * t - offset * dy / length, y: a.y + dy * t + offset * dx / length };
        if (frontage.outline && areaDistance(area, p) < 1 ||
            plan.routes.some(route => routeEdgeDistance(p, route) < 1.65)) return [];
        return palette.map((actor): PortProp => ({
          ...p, actor, rotation, scale: actors.indexOf(actor) < 2 ? 1.17 : .94, role: "port-frontage-" + id,
        }));
      }));
      return candidates;
    });
  });
}
