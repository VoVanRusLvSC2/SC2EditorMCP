import * as z from "zod/v4";
import { areaBounds, areaDistance, areaWeight } from "../terrain/geometry.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import type { PortProp } from "./portLandscape.js";
import { routeEdgeDistance } from "./worldGeometry.js";
import type { WorldLayout, WorldSpec } from "./plan.js";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
const material = z.enum(["Dirt", "DirtCracked", "Tiles", "Rock", "Grating", "Junk", "ConveyorBelt", "Mesh"]);
const palette = {
  landing: ["SpacePlatformCautionLights", "LandingLights", "SpacePlatformBarrier", "PortZionStorage"],
  salvage: ["PortZionCompactor", "PortZionScrapElevatorLeft", "PortZionBarrel", "PortZionScrapConveyorBelt"],
  intake: ["WaterTank", "PipesCorner45", "PipeGroundBig", "CableLight", "FanVent"],
  freight: ["GarageLarge", "PortZionStorage", "WreckedCargoTruck", "PipesStack", "LandingLights"],
  customs: ["SpacePlatformSignTowerLarge", "SpacePlatformBarrier", "AlarmLight", "PortZionStorage"],
  rockBank: ["RockLarge", "Rock", "PipesLong45", "PortZionTowerDestroyed", "PortZionTires"],
  transfer: ["PortZionGridFloorCompactorDoodad", "PortZionCrane", "PortZionScrapElevatorLeft", "PortZionStorage"],
} as const;
export const portDistrictsSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  outline: z.array(point).min(4).max(22),
  finish: material,
  low: z.literal(true).optional(),
  edge: z.object({ trace: z.array(point).min(2).max(12), material, width: z.number().min(1.3).max(5) }).strict().optional(),
  waterfront: z.object({ basin: z.string().min(1), at: point, reach: z.number().min(1).max(9) }).strict().optional(),
  access: z.object({ route: z.tuple([z.string(), z.string()]), gate: point, work: point }).strict().optional(),
  grade: z.number().min(-.36).max(.45).optional(),
  equipment: z.object({
    type: z.enum(["landing", "salvage", "intake", "freight", "customs", "rockBank", "transfer"]),
    anchors: z.array(point).min(1).max(8),
    bearing: z.number().min(-360).max(360),
    servicePairs: z.literal(true).optional(),
  }).strict().optional(),
}).strict()).min(1).max(16);

export type PortDistrict = z.infer<typeof portDistrictsSchema>[number];

export function portDistrictArea(district: PortDistrict): Extract<TerrainArea, { type: "polygon" }> {
  return { type: "polygon", points: district.outline };
}

export function validatePortDistricts(spec: Pick<WorldSpec, "portLandscape" | "width" | "height" | "pools">) {
  const districts = spec.portLandscape?.districts ?? [];
  if (new Set(districts.map(district => district.id)).size !== districts.length)
    throw Error("WORLD_PORT_DUPLICATE_DISTRICT");
  for (const district of districts) {
    const area = portDistrictArea(district);
    if ([...district.outline, ...(district.edge?.trace ?? [])].some(p => p.x > spec.width - 2 || p.y > spec.height - 2) ||
        district.equipment?.anchors.some(p => areaDistance(area, p) < 1))
      throw Error("WORLD_PORT_DISTRICT_GEOMETRY: " + district.id);
    if (district.waterfront) {
      const { basin, at, reach } = district.waterfront;
      const drain = spec.portLandscape?.drains?.find(drain => drain.id === basin);
      const pool = drain && spec.pools?.[drain.basin];
      if (!pool || !("outline" in pool) || areaDistance(area, at) < 0)
        throw Error("WORLD_PORT_DISTRICT_WATERFRONT: " + district.id);
      const setback = -areaDistance({ type: "polygon", points: pool.outline }, at);
      if (setback < 0 || setback > reach)
        throw Error("WORLD_PORT_DISTRICT_SHORE_SETBACK: " + district.id);
    }
  }
}

export function portDistrictPaint(districts: readonly PortDistrict[]): TerrainOperation[] {
  return districts.flatMap(district => {
    const operations: TerrainOperation[] = [{
      op: "texture.blend", area: portDistrictArea(district), texture: "PortZion" + district.finish,
      strength: .84, edgeBlend: 2.9,
    }];
    if (district.edge) operations.push({
      op: "texture.blend", area: { type: "corridor", points: district.edge.trace, width: district.edge.width },
      texture: "PortZion" + district.edge.material, strength: .84, edgeBlend: 1.15,
    });
    return operations;
  });
}

export function validatePortDistrictAccess(spec: WorldSpec, roads: WorldLayout["routes"]) {
  for (const district of spec.portLandscape?.districts ?? []) {
    if (!district.access) continue;
    const { route: [from, to], gate, work } = district.access;
    const area = portDistrictArea(district);
    const road = roads.find(candidate => candidate.from === from && candidate.to === to);
    if (!road || areaDistance(area, gate) < 0 || areaDistance(area, work) < 1.5 ||
        routeEdgeDistance(gate, road) > .3 ||
        roads.some(candidate => routeEdgeDistance(work, candidate) < 1.5))
      throw Error("WORLD_PORT_DISTRICT_ACCESS: " + district.id);
  }
}

export function portDistrictGrader(spec: WorldSpec, roads: WorldLayout["routes"]) {
  const grades = (spec.portLandscape?.districts ?? []).flatMap(district => {
    if (!district.grade) return [];
    const area = portDistrictArea(district);
    return [{ area, bounds: areaBounds(area), grade: district.grade }];
  });
  if (!grades.length) return () => 0;
  return ({ x, y }: Point2) => {
    const patches = grades.filter(({ bounds }) => x >= bounds.minX && x <= bounds.maxX &&
      y >= bounds.minY && y <= bounds.maxY);
    if (!patches.length) return 0;
    const p = { x, y };
    const setback = Math.min(1, ...roads.map(road => Math.max(0, routeEdgeDistance(p, road) - 1.4) / 2.4));
    return patches.reduce((sum, { area, grade }) => sum + grade * areaWeight(area, p, 4), 0) * setback;
  };
}

export function portDistrictGroups(plan: WorldLayout, district: PortDistrict) {
  if (!district.equipment) return [];
  const { type, anchors, bearing, servicePairs } = district.equipment;
  const actors: readonly string[] = palette[type];
  const rotation = bearing * Math.PI / 180;
  const axis = { x: Math.cos(rotation), y: Math.sin(rotation) };
  const area = portDistrictArea(district);
  const groups = anchors.map((anchor, index) => {
    const primary = index % actors.length;
    const order = [...new Set([...actors.slice(primary), ...actors.slice(0, primary), "PortZionBarrel"])];
    return [[0, 0], [1.4, 0], [-1.4, 0], [0, 1.6], [0, -1.6], [2, 1.2], [-2, 1.2]]
      .flatMap(([along, normal]): PortProp[] => {
        const x = anchor.x + along * axis.x - normal * axis.y;
        const y = anchor.y + along * axis.y + normal * axis.x;
        if (areaDistance(area, { x, y }) < 1 || plan.routes.some(route => routeEdgeDistance({ x, y }, route) < 1.65))
          return [];
        return order.flatMap(actor => [1.12, .87].map(scale =>
          ({ x, y, actor, scale, rotation, role: "port-district-" + district.id })));
      });
  });
  if (servicePairs) for (const anchor of anchors) {
    groups.push([[3.2, 1.65], [-3.2, 1.65], [2.4, -2.35], [-2.4, -2.35]].flatMap(([along, normal]): PortProp[] => {
      const x = anchor.x + along * axis.x - normal * axis.y;
      const y = anchor.y + along * axis.y + normal * axis.x;
      if (areaDistance(area, { x, y }) < 2 || plan.routes.some(route => routeEdgeDistance({ x, y }, route) < 1.65)) return [];
      const service = type === "intake" ? ["PipesShort45", "FanVent", "CableLight"] :
        ["PipeGroundBig", "PipesStack", "SpacePlatformCautionLights"];
      return service.map(actor => ({ x, y, actor, scale: .86, rotation, role: "port-district-" + district.id }));
    }));
  }
  return groups;
}
