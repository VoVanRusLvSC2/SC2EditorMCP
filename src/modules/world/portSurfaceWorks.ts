import * as z from "zod/v4";
import { attributesXml, patchGeometrySection } from "../terrain/nativeGeometry.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { areaDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { portDistrictArea } from "./portDistricts.js";
import { routeEdgeDistance } from "./worldGeometry.js";
import type { WorldLayout, WorldSpec } from "./plan.js";

// Cutthroat uses both Port Zion grid shapes on a native 8×8 cutout, with
// the second catalog variant sitting one native cliff level higher.
const profile = {
  PortZionGridFloorTO1: 1,
  PortZionGridFloorTO2: 2,
  PortZionGridFloorTO3: 3,
  PortZionGridFloorCircleTO1: 1,
  PortZionGridFloorCircleTO2: 2,
} as const;
const valhallaFloors = {
  ValhallaGlassFloor1: 1,
  ValhallaGlassFloor2: 2,
  ValhallaGridFloor1: 1,
  ValhallaGridFloor2: 2,
  ValhallaGrid45Floor1: 1,
  ValhallaGrid45Floor3: 3,
} as const;
const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portSurfaceWorksSchema = z.array(z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  object: z.enum(Object.keys(profile) as (keyof typeof profile)[]),
  center: point,
  towards: point,
  finish: z.enum(["Tiles", "Grating", "Mesh"]),
}).strict()).min(1).max(12);

export type PortSurfaceWork = z.infer<typeof portSurfaceWorksSchema>[number];

export const valhallaFloorObjectsSchema = z.array(z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  object: z.enum(Object.keys(valhallaFloors) as (keyof typeof valhallaFloors)[]),
  center: point,
}).strict()).min(1).max(16);

export function portSurfaceFootprint({ center: { x, y } }: Pick<PortSurfaceWork, "center">): Extract<TerrainArea, { type: "rectangle" }> {
  return { type: "rectangle", minX: x - 4, minY: y - 4, maxX: x + 4, maxY: y + 4 };
}

export function validatePortSurfaceWorks(spec: WorldSpec, roads: WorldLayout["routes"]) {
  const works = spec.portLandscape?.surfaceWorks ?? [];
  const reserved = [
    ...(spec.portLandscape?.districts ?? []).filter(district => district.low).map(portDistrictArea),
    ...(spec.portLandscape?.floors ?? []).filter(floor => floor.uniformFinish)
      .map(floor => ({ type: "polygon" as const, points: floor.outline })),
    ...(spec.pools ?? []).flatMap(pool => "outline" in pool ? [{ type: "polygon" as const, points: pool.outline }] : []),
  ];
  const names = new Set<string>();
  for (const [index, work] of works.entries()) {
    const { center, towards, name } = work;
    const area = portSurfaceFootprint(work);
    const approach = Math.hypot(center.x - towards.x, center.y - towards.y);
    if (names.has(name) || center.x % 2 !== 0 || center.y % 2 !== 0 || area.minX < 1 || area.minY < 1 ||
        area.maxX >= spec.width || area.maxY >= spec.height || towards.x > spec.width - 2 || towards.y > spec.height - 2 ||
        approach < 5 || approach > 14 || works.slice(0, index).some(other =>
          Math.abs(other.center.x - center.x) < 9 && Math.abs(other.center.y - center.y) < 9))
      throw Error("WORLD_PORT_SURFACE_WORK_FOOTPRINT: " + name);
    for (let y = area.minY; y <= area.maxY; y++) for (let x = area.minX; x <= area.maxX; x++)
      if (roads.some(road => routeEdgeDistance({ x, y }, road) < .45) ||
          reserved.some(other => areaDistance(other, { x, y }) > -.2))
        throw Error(`WORLD_PORT_SURFACE_WORK_RESERVATION: ${name} at ${x},${y}`);
    names.add(name);
  }
}

export function portSurfaceAprons(spec: WorldSpec, state: TerrainState): TerrainOperation[] {
  return (spec.portLandscape?.surfaceWorks ?? []).flatMap(work => {
    const { center, towards, object, finish } = work;
    const length = Math.hypot(towards.x - center.x, towards.y - center.y);
    const dx = (towards.x - center.x) / length, dy = (towards.y - center.y) / length;
    const reach = Math.min(10, length);
    const points = [...[3.4, 5, 6.6, 8.2].filter(step => step < reach), reach]
      .map(step => ({ x: center.x + dx * step, y: center.y + dy * step }));
    const dry = points.findIndex(({ x, y }) => {
      const sample = state.heights.sample({ x, y });
      return (sample.mask & 255) !== profile[object] ||
        ((state.visibility?.raw(Math.floor(x), Math.floor(y)) ?? 0) & 5) !== 0;
    });
    const trace = dry === -1 ? points : points.slice(0, dry);
    return trace.length < 2 ? [] : [{
      op: "texture.blend" as const, area: { type: "corridor" as const, points: trace, width: 5.2 },
      texture: "PortZion" + finish, strength: .93, edgeBlend: 1.3,
    }];
  });
}

export function placePortSurfaceWorks(spec: WorldSpec, state: TerrainState,
  water: readonly { minX: number; minY: number; maxX: number; maxY: number }[]) {
  const works = spec.portLandscape?.surfaceWorks?.map(work => ({
    ...work, level: profile[work.object], footprint: portSurfaceFootprint(work),
  }));
  return placeNativeFloorObjects(spec, state, water, "PortZion", works);
}

export function placeValhallaFloorObjects(spec: WorldSpec, state: TerrainState, routes: WorldLayout["routes"]) {
  const names = new Set<string>();
  const works = spec.valhallaFloorObjects?.map((work, i, all) => {
    const { center: { x, y }, name } = work;
    const footprint = { type: "rectangle" as const, minX: x-3, minY: y-3, maxX: x+3, maxY: y+3 };
    if (names.has(name) || x % 2 !== 1 || y % 2 !== 1 || x < 5 || y < 5 ||
        x > spec.width-5 || y > spec.height-5 ||
        all.slice(0, i).some(other => Math.abs(other.center.x-x) < 7 && Math.abs(other.center.y-y) < 7))
      throw Error("WORLD_VALHALLA_FLOOR_FOOTPRINT: " + name);
    names.add(name);
    for (let py = footprint.minY; py <= footprint.maxY; py++)
      for (let px = footprint.minX; px <= footprint.maxX; px++)
        if (routes.some(route => routeEdgeDistance({ x: px, y: py }, route) < 1))
          throw Error("WORLD_VALHALLA_FLOOR_ROUTE_RESERVATION: " + name);
    return { ...work, footprint, level: valhallaFloors[work.object] };
  });
  return placeNativeFloorObjects(spec, state, [], "Valhalla", works);
}

function placeNativeFloorObjects<T extends { name: string; object: string; center: Point2;
  footprint: ReturnType<typeof portSurfaceFootprint>; level: number }>(
  spec: WorldSpec, state: TerrainState, water: readonly { minX:number; minY:number; maxX:number; maxY:number }[],
  tileSet: "PortZion" | "Valhalla", works: T[] | undefined,
) {
  if (!works?.length) return [];
  const { descriptor, heights, visibility, sources, sync } = state;
  const cliffs = sources.get("t3SyncCliffLevel");
  if (descriptor.version !== 115 || descriptor.heightMap.attrs.tileSet !== tileSet ||
      descriptor.offset.some(n => n !== 0) || descriptor.scale.some(n => n !== 1) ||
      !visibility || !sync || cliffs?.length !== 32 + spec.width * spec.height * 2 ||
      cliffs.toString("ascii", 0, 4) !== "CLIF" || cliffs.readUInt32LE(4) !== 100 ||
      cliffs.readUInt32LE(8) !== spec.width || cliffs.readUInt32LE(12) !== spec.height ||
      descriptor.parsed.nodes.some(node => node.tag === "cliffDoodadList" && Number(node.attrs.num) !== 0))
    throw Error("WORLD_PORT_SURFACE_WORK_NATIVE_PROFILE");
  const placed = works.map(work => {
    const { footprint, level } = work;
    if (water.some(area => area.minX < footprint.maxX && area.maxX > footprint.minX &&
        area.minY < footprint.maxY && area.maxY > footprint.minY))
      throw Error("WORLD_PORT_SURFACE_WORK_WATER_TILE: " + work.name);
    let low = Infinity, high = -Infinity;
    for (let y = footprint.minY; y <= footprint.maxY; y++) for (let x = footprint.minX; x <= footprint.maxX; x++) {
      const z = heights.z(x, y);
      low = Math.min(low, z);
      high = Math.max(high, z);
      if (x === footprint.maxX || y === footprint.maxY) continue;
      if (visibility.raw(x, y) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT) ||
          cliffs.readUInt16LE(32 + (y * spec.width + x) * 2) !== level * 64)
        throw Error(`WORLD_PORT_SURFACE_WORK_SUPPORT: ${work.name} at ${x},${y}`);
    }
    const heightOffset = (level - 1) * 2;
    const plane = 4 + heightOffset;
    if (low < plane - .55 || high > plane + .55) throw Error("WORLD_PORT_SURFACE_WORK_LEVEL_RIM: " + work.name);
    return { ...work, footprint, level, heightOffset };
  });
  const xmlRows = placed.map(({ object, center, heightOffset }) => "<cliffDoodad " +
    attributesXml({ name: object, pos: `${center.x} ${center.y} ${heightOffset} `, rot: 0 }) + "/>");
  const xml = patchGeometrySection(descriptor.source, "cliffDoodadList",
    `<cliffDoodadList num="${placed.length}">${xmlRows.join("")}</cliffDoodadList>`);
  const updated = new TerrainDescriptor(xml);
  for (const { footprint, heightOffset, level } of placed) {
    const { minX, minY, maxX, maxY } = footprint;
    for (let y = minY - 1; y <= maxY + 1; y++) for (let x = minX - 1; x <= maxX + 1; x++) {
      const gap = areaDistance(footprint, { x, y });
      if (gap < 0 && ((heights.mask(x, y) & 255) !== level || gap < -1)) continue;
      const old = heights.z(x, y);
      const target = old + (4 + heightOffset - old) * (gap < 0 ? .4 : 1);
      sync.delta(x, y, heights.setZ(x, y, target) - old);
    }
    for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) visibility.setCliffHole(x, y);
  }
  sources.set("t3Terrain.xml", Buffer.from(xml));
  state.descriptor = updated;
  state.heights = new HeightMap(heights.bytes, updated);
  return placed;
}

export function portSurfaceWorkBlocks(point: Point2, works: ReturnType<typeof placePortSurfaceWorks>) {
  return works.some(({ footprint }) => areaDistance(footprint, point) >= 0);
}
