import * as z from "zod/v4";
import { areaDistance, cliffRowsFromCells, connectedCliffCells, gridAreaRows, valueNoise } from "../terrain/geometry.js";
import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../terrain/visibility.js";
import { portCellAt, portCellPlanSchema } from "./portCells.js";
import { portFrontagesSchema } from "./portFrontages.js";
import { portDistrictArea, portDistrictsSchema, validatePortDistricts } from "./portDistricts.js";
import { portFinishingSchema, validatePortFinishing } from "./portFinishing.js";
import { portShorePassagesSchema, validatePortShoreRelief } from "./portShorePassages.js";
import { portSurfaceFootprint, portSurfaceWorksSchema } from "./portSurfaceWorks.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor } from "./worldGeometry.js";
import type { MeasuredWorldRoute, WorldLayout, WorldSpec } from "./plan.js";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
const outline = z.array(point).min(4).max(28);
const portRole = z.enum(["arrival", "exchange", "customs", "mining", "breaking", "pumping", "utility", "scrap", "shore", "rim"]);
const industry = z.enum(["drydock", "foundry", "tankFarm", "sorter", "warehouse"]);
const portFloor = z.object({
  role: portRole,
  zone: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).optional(),
  outline,
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
  uniformFinish: z.enum(["Tiles", "Grating", "Mesh", "Dirt"]).optional(),
  rock: z.literal(true).optional(),
  industry: industry.optional(),
  sceneryOnly: z.literal(true).optional(),
  machinery: point.optional(),
  props: z.array(point).max(14).default([]),
  ramps: z.array(z.object({
    center: point,
    direction: z.enum(["north", "east", "south", "west"]),
  }).strict()).max(4).default([]),
}).strict();
export const portLandscapeSchema = z.object({
  floors: z.array(portFloor).min(6).max(32),
  articulatedYards: z.literal(true).optional(),
  referenceDoodads: z.number().int().min(300).max(1500).optional(),
  floorWear: z.literal(true).optional(),
  arrivalTilesOnly: z.literal(true).optional(),
  cellPlan: z.union([z.literal("auto"), portCellPlanSchema]).optional(),
  style: z.enum(["covert-industrial"]).optional(),
  lighting: z.enum(["districts", "campaign"]).optional(),
  frontages: portFrontagesSchema.optional(),
  districts: portDistrictsSchema.optional(),
  shorePassages: portShorePassagesSchema.optional(),
  surfaceWorks: portSurfaceWorksSchema.optional(),
  finishing: portFinishingSchema.optional(),
  approachScenes: z.array(z.object({
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
    center: point,
    radius: z.number().min(5).max(14),
    type: z.enum(["inspection", "transfer", "drainage", "checkpoint"]),
  }).strict()).min(1).max(12).optional(),
  drains: z.array(z.object({
    basin: z.number().int().min(0).max(8),
    id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/).optional(),
    purpose: z.enum(["perimeter", "crossing", "forecourt", "service"]).optional(),
    bank: z.enum(["rock", "bulkhead"]),
    inset: z.number().min(1.25).max(5).default(2),
  }).strict()).min(1).max(9).optional(),
  shoreRoutes: z.array(z.object({
    basin: z.string(),
    route: z.tuple([z.string(), z.string()]),
    at: point,
    maxBankDistance: z.number().min(2).max(12),
  }).strict()).max(24).optional(),
  approaches: z.array(z.object({
    base: z.string(),
    route: z.tuple([z.string(), z.string()]),
    stages: z.array(z.object({
      at: point,
      role: z.enum(["bend", "forecourt", "ramp", "arrival"]),
    }).strict()).min(2).max(8),
  }).strict()).max(12).optional(),
  garrisons: z.object({
    profile: z.enum(["distributed", "compound"]).optional(),
    reinforced: z.literal(true).optional(),
    outposts: z.array(z.object({
      id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
      site: z.enum(["breaking", "mining", "pumping"]),
      at: point,
      minerals: z.number().int().min(4).max(8),
    }).strict()).min(1).max(3).optional(),
    patrols: z.array(z.object({
      id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
      at: point,
      level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      side: z.enum(["player", "fort", "exchange"]),
      units: z.array(z.enum(["Marine", "Marauder", "Medic", "Firebat", "Goliath", "Diamondback", "HammerSecurity",
        "SCV", "Vulture", "SiegeTank", "SiegeTankSieged", "SiegeBreaker", "SiegeBreakerSieged", "SpartanCompany", "WarPig"]))
        .min(1).max(10),
    }).strict()).min(1).max(24).optional(),
    colors: z.object({
      player: z.number().int().min(0).max(16),
      fort: z.number().int().min(0).max(16),
      exchange: z.number().int().min(0).max(16),
    }).strict().refine(colors => new Set(Object.values(colors)).size === 3),
  }).strict().optional(),
}).strict();

export type PortFloor = z.infer<typeof portFloor>;
type Floor = PortFloor;
const polygon = (floor: Floor): Extract<TerrainArea, { type: "polygon" }> =>
  ({ type: "polygon", points: floor.outline });
const baseRoles = ["arrival", "exchange", "customs", "mining", "breaking", "pumping"] as const;
const pointInside = (p: Point2, width: number, height: number) => p.x <= width - 2 && p.y <= height - 2;
const material = {
  arrival: "Tiles", exchange: "Tiles", customs: "Tiles", mining: "DirtCracked",
  breaking: "Grating", pumping: "Mesh", utility: "Grating", scrap: "Junk", shore: "Rock", rim: "Rock",
} as const;

export function validatePortLandscape(spec: Omit<WorldSpec, "dependencies">) {
  const { portLandscape, width, height, zones } = spec;
  if (!portLandscape) return;
  const { floors } = portLandscape;
  validatePortDistricts(spec);
  validatePortFinishing(spec);
  if (portLandscape.arrivalTilesOnly && !floors.some(floor =>
    floor.role === "arrival" && floor.level === 1 && floor.uniformFinish === "Tiles"))
    throw Error("WORLD_PORT_TILES_REQUIRE_ARRIVAL_DECK");
  const patrols = portLandscape.garrisons?.patrols ?? [];
  const outposts = portLandscape.garrisons?.outposts ?? [];
  if (new Set(patrols.map(patrol => patrol.id)).size !== patrols.length ||
      patrols.some(({ at }) => !pointInside(at, width, height) || !insidePlayableBounds(spec.playableBounds, at)))
    throw Error("WORLD_PORT_PATROL_GEOMETRY");
  if (new Set(outposts.map(outpost => outpost.site)).size !== outposts.length ||
      new Set([...patrols, ...outposts].map(group => group.id)).size !== patrols.length + outposts.length ||
      outposts.some(({ at }) => !pointInside(at, width, height) || !insidePlayableBounds(spec.playableBounds, at)))
    throw Error("WORLD_PORT_OUTPOST_GEOMETRY");
  const baseZones = floors.flatMap(floor => floor.zone ? [floor.zone] : []);
  if (spec.mode !== "mission" || spec.landscape !== "custom" ||
      spec.sharedPalette || spec.fortifiedBases || spec.stages || spec.campaignRelays || spec.railways ||
      spec.templeAssault || zones.some(zone => zone.tileSet !== "PortZion" || zone.artRole ||
        zone.zergBase || zone.zergGarrison || zone.defensePost || zone.room || zone.facility) ||
      baseZones.length !== baseRoles.length || new Set(baseZones).size !== baseRoles.length ||
      baseRoles.some(role => floors.filter(floor => floor.role === role && floor.zone && floor.props.length).length !== 1) ||
      floors.filter(floor => floor.role === "scrap" && floor.props.length).length !== 4)
    throw Error("WORLD_PORT_LANDSCAPE_PROFILE");
  if (portLandscape.garrisons &&
      !floors.some(floor => floor.role === "arrival" && floor.zone === spec.starts[0]))
    throw Error("WORLD_PORT_GARRISON_START");
  if (portLandscape.drains) {
    const indices = portLandscape.drains.map(drain => drain.basin);
    const ids = portLandscape.drains.flatMap(drain => drain.id ? [drain.id] : []);
    if (new Set(ids).size !== ids.length || new Set(indices).size !== indices.length || indices.some(index => !spec.pools?.[index] ||
        !("outline" in spec.pools[index])))
      throw Error("WORLD_PORT_DRAIN_REQUIRES_DISTINCT_OUTLINED_BASIN");
  }
  const approach = portLandscape.approachScenes ?? [];
  if (new Set(approach.map(scene => scene.id)).size !== approach.length ||
      approach.some(scene => !pointInside(scene.center, width, height)))
    throw Error("WORLD_PORT_APPROACH_GEOMETRY");
  for (const floor of floors) {
    if (floor.zone && !zones.some(zone => zone.id === floor.zone) ||
        floor.uniformFinish && (floor.rock || floor.industry || floor.role === "shore" || floor.role === "rim") ||
        floor.sceneryOnly && (floor.role !== "rim" || floor.zone !== undefined || floor.ramps.length > 0) ||
        floor.industry && (floor.role !== "rim" || floor.rock || !floor.props.length) ||
        floor.machinery && (floor.role !== "scrap" || !pointInside(floor.machinery, width, height)) ||
        floor.level === 1 && floor.ramps.length ||
        [...floor.outline, ...floor.props, ...floor.ramps.map(r => r.center)]
          .some(p => !pointInside(p, width, height)) ||
        floor.props.some(p => areaDistance(polygon(floor), p) < 0))
      throw Error("WORLD_PORT_FLOOR: " + (floor.zone ?? floor.role));
  }
}

function routePosition(p: Point2, route: MeasuredWorldRoute) {
  let distance = 0, nearest = Infinity, at = 0;
  for (const { from, dx, dy, length } of route.segments) {
    const t = Math.max(0, Math.min(1, ((p.x - from.x) * dx + (p.y - from.y) * dy) / (length * length)));
    const gap = Math.hypot(p.x - from.x - t * dx, p.y - from.y - t * dy);
    if (gap < nearest) {
      nearest = gap;
      at = distance + length * t;
    }
    distance += length;
  }
  return at;
}

export function validatePortCirculation(spec: WorldSpec, roads: WorldLayout["routes"]) {
  const { portLandscape } = spec;
  if (!portLandscape) return;
  const roadFor = ([from, to]: [string, string]) => roads.find(road => road.from === from && road.to === to);
  for (const { basin, at, route, maxBankDistance } of portLandscape.shoreRoutes ?? []) {
    const slot = portLandscape.drains?.find(drain => drain.id === basin);
    const pool = slot && spec.pools?.[slot.basin];
    const bank = pool && "outline" in pool && -areaDistance({ type: "polygon", points: pool.outline }, at);
    const road = roadFor(route);
    if (!road || typeof bank !== "number" || bank < 0 || bank > maxBankDistance ||
        routeEdgeDistance(at, road) > 1)
      throw Error("WORLD_PORT_SHORE_ROUTE: " + basin + "/" + route.join("/"));
  }
  const ramps = portLandscape.floors.flatMap(floor => floor.ramps.map(ramp => ramp.center));
  for (const { base, route, stages } of portLandscape.approaches ?? []) {
    const road = roadFor(route);
    const floor = portLandscape.floors.find(floor => floor.zone === base);
    if (!road || !floor || !route.includes(base))
      throw Error("WORLD_PORT_BASE_APPROACH: " + base + "/" + route.join("/"));
    let previous = -Infinity;
    for (const { at, role } of stages) {
      const position = routePosition(at, road) * (route[1] === base ? 1 : -1);
      if (position <= previous || routeEdgeDistance(at, road) > 1 ||
          role === "ramp" && !ramps.some(p => p.x === at.x && p.y === at.y) ||
          role === "arrival" && areaDistance(polygon(floor), at) < 0)
        throw Error("WORLD_PORT_APPROACH_STAGE: " + base + "/" + role + " at " + at.x + "," + at.y);
      previous = position;
    }
  }
}

export function portSceneryBlockers(plan: WorldLayout) {
  const areas = plan.portFloors?.filter(floor => floor.sceneryOnly).map(polygon);
  if (!areas?.length) return;
  return (x: number, y: number) => {
    const p = { x, y };
    return areas.some(area => areaDistance(area, p) >= 0) &&
      plan.routes.every(route => routeEdgeDistance(p, route) > 1.5);
  };
}

/** Recess straight yard edges into service bays, leaving ramp mouths and stacked terraces intact. */
export function planPortFloors(spec: WorldSpec, roads: readonly MeasuredWorldRoute[]): Floor[] | undefined {
  const port = spec.portLandscape;
  if (!port) return;
  if (!port.articulatedYards) return port.floors;
  const supportCells: Point2[] = [];
  for (const work of port.surfaceWorks ?? []) {
    const pad = portSurfaceFootprint(work);
    for (let y = pad.minY - 1; y <= pad.maxY + 1; y += 2)
      for (let x = pad.minX - 1; x <= pad.maxX + 1; x += 2)
        supportCells.push({ x, y });
  }
  return port.floors.map((floor, index) => {
    if (floor.rock || floor.role === "scrap" || floor.role === "shore") return floor;
    const shape = polygon(floor), points = floor.outline;
    const next = (i: number) => points[(i + 1) % points.length];
    const side = Math.sign(points.reduce((sum, p, i) => sum + p.x * next(i).y - p.y * next(i).x, 0));
    const ramps = port.floors.flatMap(other => other.ramps.map(ramp => ramp.center));
    const upper = port.floors.filter(other => other.level > floor.level).map(polygon);
    const passes = points.map((a, i) => {
      const b = next(i), length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 11) return [a];
      const key = seedFor(spec.seed, `port bay/${index}/${i}`) >>> 0;
      const center = .36 + .10 * (key % 4);
      const width = Math.min(7, .39 * length);
      const depth = 2.8 + (key % 3) * .75;
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      const at = (t: number, inset: number) => ({
        x: a.x + t * u.x - inset * side * u.y, y: a.y + t * u.y + inset * side * u.x,
      });
      const start = center * length - width / 2, end = start + width;
      const bay = [at(start - 1.6, 0), at(start, depth), at(end, depth), at(end + 1.6, 0)];
      const cut: Extract<TerrainArea, { type: "polygon" }> = { type: "polygon", points: bay };
      if (bay.some((p, j) => areaDistance(shape, p) < (j === 1 || j === 2 ? .5 : -.01) ||
        roads.some(road => routeEdgeDistance(p, road) < 1.7) ||
        ramps.some(ramp => Math.hypot(ramp.x - p.x, ramp.y - p.y) < 6.5) ||
        upper.some(deck => areaDistance(deck, p) > -3.2)) ||
        floor.props.some(prop => areaDistance(cut, prop) > -3.6) ||
        supportCells.some(cell => areaDistance(cut, cell) >= 0))
        return [a];
      return [a, ...bay];
    });
    const cuts = passes.map((edge, index) => ({ index, count: edge.length,
      rank: seedFor(spec.seed, `port edge/${index}/${floor.zone ?? floor.role}`) >>> 0 }))
      .filter(edge => edge.count > 1).sort((a, b) => a.rank - b.rank);
    const selected = new Set(cuts.slice(0, floor.industry ? 3 : 2).map(edge => edge.index));
    return { ...floor, outline: passes.flatMap((edge, i) => selected.has(i) ? edge : [edge[0]]) };
  });
}

export function planPortDrains(spec: WorldSpec, roads: readonly MeasuredWorldRoute[]) {
  return spec.portLandscape?.drains?.map(drain => {
    const pool = spec.pools![drain.basin];
    if (!("outline" in pool)) throw Error("WORLD_PORT_DRAIN_REQUIRES_OUTLINE");
    const bank = { type: "polygon" as const, points: pool.outline };
    const cells: Point2[] = [];
    for (const row of gridAreaRows(bank, 2)) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const p = { x, y: row.minY + 1 };
      if (areaDistance(bank, p) >= drain.inset && roads.every(road => routeEdgeDistance(p, road) > 2.4))
        cells.push(p);
    }
    const bed = connectedCliffCells(cells).sort((a, b) => b.length - a.length)[0] ?? [];
    if (bed.length < 6) throw Error("WORLD_PORT_DRAIN_TOO_SMALL: " + drain.basin);
    return { ...drain, area: bank, cellCount: bed.length, rows: cliffRowsFromCells(bed) };
  });
}

export function buildPortRelief(state: TerrainState, spec: WorldSpec, plan: WorldLayout) {
  if (!spec.portLandscape) return;
  const floors = plan.portFloors!.filter(floor => floor.level > 1).sort((a, b) => a.level - b.level);
  for (const floor of floors) {
    const shape = polygon(floor);
    let areas: TerrainArea[] = [shape];
    if (spec.portLandscape.articulatedYards && (floor.role === "rim" || floor.role === "shore")) {
      const cells = [];
      let cut = false;
      for (const row of gridAreaRows(shape, 2)) for (let x = row.minX + 1; x < row.maxX; x += 2) {
        const cell = { x, y: row.minY + 1 };
        if (plan.routes.some(route => routeEdgeDistance(cell, route) < 2.25) ||
            plan.portDrains?.some(drain => areaDistance(drain.area, cell) > -1.3)) cut = true;
        else cells.push(cell);
      }
      if (cut) areas = cliffRowsFromCells(cells);
    }
    for (const area of areas) editNativeGeometry(state, {
      op: "cliff.paint", area, parameters: { level: floor.level, cliffSet: floor.rock ? 0 : 1 },
    });
  }
  for (const drain of plan.portDrains ?? []) for (const area of drain.rows)
    editNativeGeometry(state, { op: "cliff.paint", area,
      parameters: { level: 0, cliffSet: drain.bank === "rock" ? 0 : 1 } });
  for (const passage of plan.portShorePassages ?? []) for (const area of passage.rows)
    editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: 1 } });
  for (const floor of floors) for (const ramp of floor.ramps) {
    try {
      editNativeGeometry(state, {
        op: "ramp.create",
        parameters: { ...ramp, lowerLevel: floor.level - 1, cliffSet: floor.rock ? 0 : 1 },
      });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(`${error.message} (${floor.zone ?? floor.role}, ${ramp.center.x},${ramp.center.y})`, { cause: error });
    }
  }
  validatePortShoreRelief(state, plan);
  for (const district of spec.portLandscape.districts ?? []) {
    if (!district.low) continue;
    const area = portDistrictArea(district);
    for (const row of gridAreaRows(area, 2)) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const p = { x, y: row.minY + 1 };
      if (areaDistance(area, p) >= 1.5 && (state.heights.sample(p).mask & 255) !== 1)
        throw Error("WORLD_PORT_DISTRICT_EXPECTS_LOW_GROUND: " + district.id + " at " + p.x + "," + p.y);
    }
  }
  for (const route of plan.routes) {
    let previous: number | undefined;
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const steps = Math.ceil(2 * length);
      for (let n = 0; n <= steps; n++) {
        const x = a.x + dx * n / steps, y = a.y + dy * n / steps;
        const height = state.heights.sample({ x, y }).height;
        if (previous !== undefined && Math.abs(height - previous) > 1.15)
          throw Error(`WORLD_PORT_ROUTE_CLIFF: ${route.from}/${route.to} at ${x.toFixed(1)},${y.toFixed(1)}`);
        if (spec.portLandscape.articulatedYards) for (const offset of [-.65, 0, .65]) {
          const flags = state.visibility?.raw(Math.floor(x - offset * dy / length), Math.floor(y + offset * dx / length)) ?? 0;
          if (flags & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT))
            throw Error(`WORLD_PORT_ROUTE_BLOCKED: ${route.from}/${route.to} at ${x.toFixed(1)},${y.toFixed(1)}`);
        }
        previous = height;
      }
    }
  }
}

export function portPaint(spec: WorldSpec, plan: WorldLayout, state: TerrainState): TerrainOperation[] {
  const art = plan.portFloors?.flatMap((floor): TerrainOperation[] => {
    if (floor.uniformFinish) return [];
    const area = polygon(floor);
    const texture = "PortZion" + (floor.industry ? industryArt[floor.industry].floor : material[floor.role]);
    const operations: TerrainOperation[] = [{
      op: "texture.blend", area, texture, strength: floor.role === "rim" && !floor.industry ? .75 : .97,
      edgeBlend: floor.rock || floor.level === 1 ? 2 : .85,
    }];
    if (plan.portDrains && floor.role !== "scrap" && !floor.rock) {
      const rim = [...floor.outline, floor.outline[0]];
      operations.push({ op: "texture.blend", area: { type: "corridor", points: rim, width: 3.8 },
        texture: "PortZionJunk", strength: .64, edgeBlend: 1.15 });
      for (const prop of floor.props.filter((_, i) => i % 2 === 0)) operations.push({
        op: "texture.blend", area: { type: "circle", center: prop,
          radius: Math.min(floor.industry ? 3.55 : 3.1, prop.x, prop.y, spec.width - prop.x, spec.height - prop.y) },
        texture: "PortZionJunk", strength: .66, edgeBlend: 1.6,
      });
    }
    if (floor.role === "scrap" || floor.role === "breaking" || floor.role === "pumping") {
      const strip = floor.props[0];
      if (strip) operations.push({
        op: "texture.blend",
        area: { type: "corridor", width: 3.3, points: [{ x: strip.x - 3.5, y: strip.y }, { x: strip.x + 3.5, y: strip.y }] },
        texture: "PortZionConveyorBelt", strength: .93, edgeBlend: .75,
      });
    }
    if (floor.industry) for (const row of plantRows(floor)) {
      operations.push({ op: "texture.blend", area: { type: "corridor", points: row, width: 4.8 },
        texture: "PortZion" + industryArt[floor.industry].strip, strength: .93, edgeBlend: .75 });
    }
    if (spec.portLandscape?.floorWear) operations.push(...portFloorWear(floor, plan.routes));
    if (plan.portDrains && (floor.industry || floor.role === "pumping" || floor.role === "utility")) {
      const strip = plantRows(floor).at(-1);
      if (strip) operations.push({
        op: "texture.blend", area: { type: "corridor", points: strip, width: 5.8 },
        texture: floor.industry === "sorter" || floor.industry === "foundry" ? "PortZionGrating" : "PortZionMesh",
        strength: .94, edgeBlend: 1.25,
      });
    }
    return operations;
  }) ?? [];
  if (!spec.portLandscape?.articulatedYards) return art;
  if (plan.portDrains) {
    for (const route of plan.routes) for (const segment of route.segments) {
      const { from, dx, dy } = segment, to = { x: from.x + dx, y: from.y + dy };
      const midpoint = { x: from.x + dx / 2, y: from.y + dy / 2 };
      if ((state.heights.sample(midpoint).mask & 255) !== 1) continue;
      art.push({ op: "texture.blend", area: { type: "corridor", points: [from, to], width: route.width * .82 },
        texture: route.width >= 5 ? "PortZionDirt" : "PortZionDirtCracked", strength: .64, edgeBlend: 1.8 });
    }
    for (const floor of plan.portFloors ?? []) for (const ramp of floor.ramps) {
      const { x, y } = ramp.center;
      const vertical = ramp.direction === "north" || ramp.direction === "south";
      art.push({
        op: "texture.blend",
        area: { type: "corridor", width: 3.75, points: vertical
          ? [{ x, y: y - 3.7 }, { x, y: y + 3.7 }] : [{ x: x - 3.7, y }, { x: x + 3.7, y }] },
        texture: "PortZionGrating", strength: .95, edgeBlend: .8,
      });
    }
    return art;
  }
  for (const route of plan.routes) art.push({
    op: "texture.blend",
    area: { type: "corridor", points: route.points, width: route.width * .76 },
    texture: route.width < 5 ? "PortZionDirtCracked" : "PortZionGrating", strength: .69, edgeBlend: 1.25,
  });
  return art;
}

export function portUniformPaint(plan: WorldLayout): TerrainOperation[] {
  return plan.portFloors?.flatMap(floor => floor.uniformFinish ? [{
    op: "texture.blend", area: polygon(floor), texture: "PortZion" + floor.uniformFinish,
    strength: 1, edgeBlend: 1.15,
  }] : []) ?? [];
}

export interface PortProp extends Point2 { actor: string; scale: number; rotation: number; role: string }
const anchors: Record<Floor["role"], string[]> = {
  arrival: ["CommandCenterWrecked", "GarageLarge", "WaterTank", "BarracksWrecked", "SpacePlatformGenerator"],
  exchange: ["SpacePlatformSignTowerLarge", "PortZionTower", "GarageLarge", "PortZionStorage", "PortZionCrane"],
  customs: ["CommandCenterWrecked", "GarageLarge", "SpacePlatformGenerator", "PortZionTower", "BarracksWrecked", "BunkerWrecked"],
  mining: ["PortZionScrapElevatorLeft", "SuperCrane", "PortZionCompactor", "PortZionTower"],
  breaking: ["PortZionCrusherDoodad", "PortZionCrane", "PortZionScrapConveyorBelt", "PortZionCompactor"],
  pumping: ["WaterTank", "FanVent", "PortZionTower", "PortZionStorage"],
  utility: ["WaterTank", "SpacePlatformGenerator", "PipesStack", "LandingLights"],
  scrap: ["PortZionJunkPile", "JunkPileSpaceShips", "PortZionScrapElevatorLeft", "PortZionCompactor"],
  shore: ["RockGiant", "RockLarge", "PipeGroundBig", "WaterTank"],
  rim: ["RockGiant", "PortZionTowerDestroyed", "RockLarge", "PortZionTowerDestroyed"],
};
const industryArt: Record<z.infer<typeof industry>, {
  floor: string; strip: string; structures: string[]; lines: string[];
}> = {
  drydock: { floor: "Tiles", strip: "Grating",
    structures: ["PortZionGridFloorDoodad", "SuperCrane", "PortZionCrane", "JunkPileSpaceShips", "GarageLarge"],
    lines: ["PipeGroundBig", "PipesLong", "SpacePlatformBarrier", "PipesStack", "LandingLights"] },
  foundry: { floor: "Grating", strip: "ConveyorBelt",
    structures: ["PortZionCrusherDoodad", "PortZionCompactor", "PortZionScrapElevatorLeft", "PortZionCrane", "GarageLarge"],
    lines: ["PortZionScrapConveyorBelt", "PipeGroundBig", "PortZionStorage", "FanVent", "AlarmLight"] },
  tankFarm: { floor: "Mesh", strip: "Tiles",
    structures: ["WaterTank", "SpacePlatformGenerator", "PortZionTower", "WaterTank", "GarageLarge"],
    lines: ["PipesLong", "PipeGroundBig", "PipesCorner45", "WaterTank", "FanVent"] },
  sorter: { floor: "Junk", strip: "ConveyorBelt",
    structures: ["PortZionScrapElevatorLeft", "PortZionScrapConveyorBelt", "SuperCrane", "JunkPileSpaceShips", "PortZionCompactor"],
    lines: ["PortZionScrapConveyorBelt", "PortZionJunkPile", "PipesStack", "PortZionStorage", "AlarmLight"] },
  warehouse: { floor: "Tiles", strip: "Grating",
    structures: ["GarageLarge", "WaterTank", "PortZionTower", "PortZionCrane", "BarracksWrecked"],
    lines: ["PortZionStorage", "PortZionStorage", "SpacePlatformBarrier", "LandingLights", "PipesStack"] },
};
const yardDetail = ["PortZionBarrel", "PortZionTires", "PortZionStorage", "ChainLinkFencePost",
  "LandingLights", "AlarmLight", "PipesStack", "PortZionDumpster", "FanVent"];
const scrapDetail = ["PortZionTires", "PortZionBarrel", "PortZionGroundMix", "Rock",
  "RockSmall", "PortZionGarbagePile", "Dumpster", "PipesStack"];
const cliffDetail = ["RockLarge", "Rock", "RockSmall", "PortZionTowerDestroyed",
  "PortZionGroundMix", "Rock", "PipesLong45", "PortZionTires"];
const approachArt = {
  inspection: ["LandingLights", "PortZionStorage", "SpacePlatformBarrier", "PipesStack", "AlarmLight", "FanVent"],
  transfer: ["WreckedCargoTruck", "PortZionStorage", "PipesStack", "PortZionDumpster", "PortZionBarrel", "LandingLights"],
  drainage: ["WaterTank", "PipeGroundBig", "PipesCorner45", "FanVent", "RockSmall", "AlarmLight"],
  checkpoint: ["SpacePlatformSignTowerLarge", "SpacePlatformBarrier", "PortZionStorage", "AlarmLight", "PipesStack", "LandingLights"],
};

/** Route shoulders carry the facility entrance, so actors never occupy its through lane. */
export function portApproachProps(spec: WorldSpec, plan: WorldLayout) {
  return spec.portLandscape?.approachScenes?.map(scene => {
    const { center, radius, type, id } = scene;
    const art = approachArt[type];
    const nearest = plan.routes.flatMap(route => route.segments.map(segment => ({ route, segment })))
      .sort((a, b) => segmentGap(center, a.segment) - segmentGap(center, b.segment))[0];
    if (!nearest || segmentGap(center, nearest.segment) > radius)
      throw Error("WORLD_PORT_APPROACH_REQUIRES_ROAD: " + id);
    const { dx, dy, length } = nearest.segment;
    const rotation = Math.atan2(dy, dx), role = "port-approach-" + id;
    const clusters = [-1, 1].flatMap(side => [-4.6, 0, 4.6].map(shift => {
      const flank = side * (nearest.route.width / 2 + 4.35);
      return art.flatMap((actor, index) => {
        const offsets = index ? [[2.3,1.5],[-2.15,1.3],[0,3.25]] : [[0,0],[1.55,1.4],[-1.8,1.2]];
        return offsets.flatMap(([u, v]): PortProp[] => {
          const along = shift + u, across = flank + side * v;
          const x = center.x + (along * dx - across * dy) / length;
          const y = center.y + (along * dy + across * dx) / length;
          if (Math.hypot(x - center.x, y - center.y) > radius + 1.65 ||
              !insidePlayableBounds(spec.playableBounds, { x, y }) ||
              plan.routes.some(route => routeEdgeDistance({ x, y }, route) < 1.6)) return [];
          return [{ x, y, actor, role, scale: index ? .8 : 1, rotation }];
        });
      });
    }));
    const roadside = [5.4, 7.3, 9.2, 11.6, 13.2].flatMap(distance =>
      Array.from({ length: 14 }, (_, i): PortProp[] => {
        const angle = rotation + Math.PI * 2 * i / 14;
        const p = { x: center.x + distance * Math.cos(angle), y: center.y + distance * Math.sin(angle) };
        if (distance > radius + 4 || !insidePlayableBounds(spec.playableBounds, p) ||
            plan.routes.some(route => routeEdgeDistance(p, route) < 1.65)) return [];
        return [{ ...p, actor: art[1 + i % (art.length - 1)], role, scale: .76, rotation }];
      }).flat());
    return { id, clusters, roadside };
  }) ?? [];
}

function segmentGap(point: Point2, segment: MeasuredWorldRoute["segments"][number]) {
  const { from, dx, dy, length } = segment;
  const along = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / (length * length)));
  return Math.hypot(point.x - from.x - along * dx, point.y - from.y - along * dy);
}

function plantRows(floor: Floor): Point2[][] {
  const shape = polygon(floor);
  const xs = floor.outline.map(p => p.x), ys = floor.outline.map(p => p.y);
  const lowX = Math.min(...xs), highX = Math.max(...xs), lowY = Math.min(...ys), highY = Math.max(...ys);
  const horizontal = highX - lowX >= highY - lowY;
  const [start, end, lower, span] = horizontal ? [lowX, highX, lowY, highY - lowY] :
    [lowY, highY, lowX, highX - lowX];
  return [.33, .71].flatMap(fraction => {
    const across = lower + fraction * span;
    const runs: Point2[][] = [];
    let active: Point2[] = [];
    for (let along = start; along <= end; along++) {
      const p = horizontal ? { x: along, y: across } : { x: across, y: along };
      if (areaDistance(shape, p) >= 3.75) active.push(p);
      else if (active.length) { runs.push(active); active = []; }
    }
    if (active.length) runs.push(active);
    return runs.filter(run => run.length >= 9).map(run => [run[0], run.at(-1)!]);
  });
}

function portFloorWear(floor: Floor, roads: WorldLayout["routes"]): TerrainOperation[] {
  const shape = polygon(floor);
  const row = plantRows(floor)[0];
  if (!row) return [];
  const [a, b] = row;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const finish = floor.rock ? "DirtCracked" : floor.industry === "warehouse" || floor.role === "exchange"
    ? "Grating" : floor.industry === "tankFarm" || floor.role === "pumping"
    ? "Mesh" : floor.industry === "drydock" || floor.role === "customs" ? "Tiles" : "Junk";
  return floor.props.flatMap((p, index): TerrainOperation[] => {
    const side = index % 2 ? 1 : -1;
    const points = [
      { x: p.x - 3.1 * dx, y: p.y - 3.1 * dy },
      p,
      { x: p.x + 3.3 * dx - side * 1.65 * dy, y: p.y + 3.3 * dy + side * 1.65 * dx },
    ];
    if (points.some(point => areaDistance(shape, point) < 2.4 ||
        roads.some(road => routeEdgeDistance(point, road) < 2.0))) return [];
    return [{ op: "texture.blend", area: { type: "corridor", points, width: floor.industry ? 3.8 : 3.05 },
      texture: "PortZion" + finish, strength: floor.rock ? .7 : .83, edgeBlend: 1.2 }];
  });
}

export function portDeckMarkings(plan: WorldLayout) {
  const rows = (plan.portFloors ?? []).filter(floor => !floor.uniformFinish && (floor.industry ||
    ["arrival", "customs", "exchange", "breaking", "pumping"].includes(floor.role)));
  return rows.flatMap(floor => plantRows(floor).map(([a, b]) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const rotation = (Math.atan2(b.y - a.y, b.x - a.x) + 2.5 * Math.PI) % (2 * Math.PI);
    const count = Math.floor(length / 1.2);
    return Array.from({ length: count }, (_, index) => {
      const t = (index + .5) / count;
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), rotation };
    });
  }));
}

export function portDressing(spec: WorldSpec, plan: WorldLayout) {
  return plan.portFloors?.map((floor, index) => {
    const seed = seedFor(spec.seed, floor.role + "/" + index);
    const plant = floor.industry && industryArt[floor.industry];
    const staffed = !!spec.portLandscape?.garrisons;
    const art = plant ? plant.structures : staffed && (floor.role === "arrival" || floor.role === "customs")
      ? ["PortZionStorage", "SpacePlatformGenerator", "PipesStack", "PortZionTower", "WaterTank"]
      : anchors[floor.role];
    const role = "port-" + (floor.zone ?? ((floor.industry ?? floor.role) + (index + 1)));
    const shape = polygon(floor);
    const rows = plant ? plantRows(floor) : [];
    const plantHeading = rows[0] && Math.atan2(rows[0][1].y - rows[0][0].y, rows[0][1].x - rows[0][0].x);
    const groups = floor.props.map((center, i): PortProp[] => {
      const rotation = plantHeading ?? (Math.round(valueNoise(i, index, seed) * 2) * Math.PI) / 2;
      const candidates = [...art.slice(i % art.length), ...art.slice(0, i % art.length),
        "PortZionStorage", "PortZionBarrel"];
      const scale = plant ? 1.38 : floor.role === "customs" || floor.role === "arrival" ? 1.17 : 1;
      return candidates.flatMap((actor, j) => {
        const offsets = [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [2, 2], [-2, 2], [2, -2], [-2, -2]];
        return offsets
          .map(([u, v]) => ({ x: center.x + u, y: center.y + v }))
          .filter(p => areaDistance(shape, p) > 1)
          .flatMap(p => [...new Set([j === 0 ? scale : scale * .86, .82])]
            .map(size => ({ ...p, actor, scale: size, rotation, role })));
      });
    });
    const machinery = machineryCandidates(floor, role, seed);
    const equipment: PortProp[] = [];
    if (plant) for (const [a, b] of rows) {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const count = Math.floor(length / 3.1);
      const rotation = Math.atan2(b.y - a.y, b.x - a.x);
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const actor = plant.lines[(i + index) % plant.lines.length];
        equipment.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), actor, rotation, scale: 1.03, role });
      }
    }
    if (spec.portLandscape?.articulatedYards && floor.role === "scrap") {
      for (const [i, center] of floor.props.entries()) {
        const rotation = .5 * Math.PI * (i % 4);
        for (const [actor, u, v] of [["PortZionStorage", -2.7, 0], ["AlarmLight", 2.45, 0],
          ["LandingLights", 0, -2.9], ["PortZionScrapConveyorBelt", 0, 3.55]] as const) {
          const x = center.x + u * Math.cos(rotation) - v * Math.sin(rotation);
          const y = center.y + u * Math.sin(rotation) + v * Math.cos(rotation);
          if (areaDistance(shape, { x, y }) > 1.5)
            equipment.push({ x, y, actor, rotation, scale: .86, role });
        }
      }
    }
    const palette = plant ? [...plant.lines, ...yardDetail] : floor.rock ? cliffDetail :
      floor.role === "scrap" ? scrapDetail : yardDetail;
    const lowX = Math.min(...floor.outline.map(p => p.x)), highX = Math.max(...floor.outline.map(p => p.x));
    const lowY = Math.min(...floor.outline.map(p => p.y)), highY = Math.max(...floor.outline.map(p => p.y));
    const details: PortProp[] = [];
    const spacing = staffed && (plant || floor.rock || floor.role === "scrap") ? 1.34 : 1.65;
    for (let y = lowY + 1; y < highY; y += spacing) for (let x = lowX + 1; x < highX; x += spacing) {
      const u = x + valueNoise(x, y, seed + 3) - .5;
      const v = y + valueNoise(x, y, seed + 11) - .5;
      const p = { x: u, y: v }, edge = areaDistance(shape, p);
      if (edge < 1 || plan.routes.some(route => routeEdgeDistance(p, route) < 1.9)) continue;
      const allocation = plan.portCells && portCellAt(plan.portCells, p)?.dressing;
      if (allocation === "clear") continue;
      const mass = valueNoise(x / 8, y / 6, seed);
      const grain = valueNoise(x, y, seed);
      const density = plant ? .39 + .55 * mass : floor.rock ? .38 + .47 * mass :
        edge < 5 ? .31 + .48 * mass : .15 + .35 * mass;
      if (grain > density + (allocation === "industrial" ? .1 : allocation === "sparse" ? -.12 : 0)) continue;
      const actor = palette[Math.abs(seedFor(seed, x + "/" + y)) % palette.length];
      details.push({ ...p, actor, role, scale: staffed ? .63 + .245 * (1 + grain) : .58 + grain * .58,
        rotation: (floor.rock || floor.role === "scrap" ? grain * 17 : Math.round(grain * 8) * Math.PI / 2) });
    }
    const apron = spec.portLandscape?.referenceDoodads && (plant || floor.role === "shore")
      ? portEdgeAprons(shape, role, plant ? plant.lines : ["RockLarge", "Rock", "PipesStack", "RockSmall"],
        plan, spec, seed, !plant) : [];
    return { floor, role, groups, machinery, equipment, details, apron };
  }) ?? [];
}

function machineryCandidates(floor: Floor, role: string, seed: number): PortProp[] {
  const center = floor.machinery;
  if (!center) return [];
  const heading = Math.PI / 2 * (Math.abs(seed) % 4);
  return ["SuperCrane", "PortZionCrane", "PortZionScrapElevatorLeft", "PortZionCompactor"]
    .flatMap(actor => [[0, 0], [1.5, 0], [-1.5, 0], [0, -1.5], [0, 1.5],
      [3, 1.5], [-3, 1.5], [-1.5, -3], [1.5, -3]].flatMap(([dx, dy]) =>
      [1.16, .95, .82].map(scale => ({
        x: center.x + dx, y: center.y + dy, role, actor, scale, rotation: heading,
      }))));
}

/** Equipment follows the face of each plant, leaving a gap between loading groups. */
function portEdgeAprons(
  shape: ReturnType<typeof polygon>, role: string, lines: string[], plan: WorldLayout, spec: WorldSpec, seed: number,
  shore: boolean,
): PortProp[][] {
  const { points } = shape;
  const next = (i: number) => points[(i + 1) % points.length];
  const winding = Math.sign(points.reduce((sum, p, i) => sum + p.x * next(i).y - p.y * next(i).x, 0));
  const groups: PortProp[][] = [];
  for (const [i, a] of points.entries()) {
    const b = next(i), length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 7) continue;
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const heading = Math.atan2(u.y, u.x);
    const recipe = shore ? [lines[i % lines.length], "Rock", "RockSmall", "PortZionTires",
      "PortZionGroundMix", "RockSmall", "Rock", "PortZionGarbagePile", "RockSmall"] :
      [lines[i % lines.length], "PortZionStorage", "PipesStack", "PortZionDumpster",
        "PortZionTires", "PortZionBarrel", "ChainLinkFenceStraight", "LandingLights", "FanVent"];
    const offsets = [[0, 0], [2.4, 1], [-2.7, 1], [1.5, 3.4], [-1, 3.8], [3.65, 3.3],
      [-3.6, 3.6], [0, 6], [2.5, 5.9]];
    for (let center = 3.5; center < length - 2; center += 7.4) {
      const offset = 2.8 + valueNoise(i, center, seed) * 1.8;
      const props = offsets.flatMap(([lateral, outward], j): PortProp[] => {
        const along = center + lateral, away = offset + outward;
        const p = { x: a.x + along * u.x + away * winding * u.y, y: a.y + along * u.y - away * winding * u.x };
        if (p.x < 2 || p.y < 2 || p.x > spec.width - 2 || p.y > spec.height - 2 ||
            areaDistance(shape, p) > -.5 || plan.routes.some(route => routeEdgeDistance(p, route) < 1.9))
          return [];
        return [{ ...p, actor: recipe[j], scale: j === 0 ? 1.1 : .86, rotation: heading, role }];
      });
      if (props.length >= 2) groups.push(props);
    }
  }
  return groups;
}

/** Place short handling and repair stops on dry shoulders between the named yards. */
export function portServiceStops(spec: WorldSpec, plan: WorldLayout): PortProp[][] {
  if (!spec.portLandscape?.referenceDoodads) return [];
  const floors = plan.portFloors?.map(polygon) ?? [];
  const groups: PortProp[][] = [];
  const palettes = [
    ["WreckedCargoTruck", "PortZionStorage", "PortZionDumpster", "PortZionBarrel", "PortZionTires", "LandingLights"],
    ["PipeGroundBig", "PipesCorner45", "PipesStack", "PortZionStorage", "WaterTank", "FanVent"],
    ["JunkPileSpaceShips", "PortZionGarbagePile", "PipesStack", "PortZionTires", "RockSmall", "AlarmLight"],
  ];
  for (const [index, route] of plan.routes.entries()) {
    const seed = seedFor(spec.seed, `port service/${route.from}/${route.to}`);
    for (let along = 4.5; along < route.length - 4.5; along += 6.35) {
      const segment = route.segments.find(s => s.offset + s.length >= along);
      if (!segment) continue;
      const { from, dx, dy, length } = segment, progress = along - segment.offset;
      const x = from.x + dx * progress / length, y = from.y + dy * progress / length;
      const heading = Math.atan2(dy, dx);
      const kind = Math.min(2, Math.floor(1.5 * (1 + valueNoise(along / 16, index, seed))));
      const offsets = [[0, 0], [2.4, 1.5], [-2.4, 1.7], [1.5, 3.8], [-1.4, 4], [3.8, 3.7], [-3.6, 3.9], [0, 6.4]];
      for (const side of [-1, 1]) {
        const shoulder = route.width / 2 + 3.6 + 2.8 * valueNoise(along, side, seed);
        const group = offsets.flatMap(([lateral, outward], j): PortProp[] => {
          const across = side * (shoulder + outward);
          const p = { x: x + (lateral * dx - across * dy) / length,
            y: y + (lateral * dy + across * dx) / length };
          if (!insidePlayableBounds(spec.playableBounds, p) || floors.some(floor => areaDistance(floor, p) >= -.5) ||
              plan.routes.some(other => routeEdgeDistance(p, other) < 1.9) ||
              plan.portCells && portCellAt(plan.portCells, p)?.dressing === "clear") return [];
          const palette = palettes[kind];
          return [{ ...p, actor: palette[j % palette.length], rotation: heading + (side < 0 ? Math.PI : 0),
            scale: j === 0 ? 1.03 : .76 + .2 * valueNoise(along, j, seed), role: "port-service-shoulder" }];
        });
        if (group.length > 2) groups.push(group);
      }
    }
  }
  return groups;
}

/** Fill working margins by material and cell use, leaving open yards and access lanes clear. */
export function portDetailGroups(spec: WorldSpec, plan: WorldLayout): PortProp[][] {
  const grid = plan.portCells;
  if (!grid) return [];
  const baseMargins = (plan.portFloors ?? []).filter(floor =>
    floor.uniformFinish || floor.role === "customs" || floor.role === "exchange").map(polygon);
  const workingEdges = (plan.portFloors ?? []).filter(floor => floor.role !== "arrival" &&
    floor.role !== "exchange" && floor.role !== "customs").map(polygon);
  const seed = seedFor(spec.seed, "port working margins");
  const ranked = grid.cells.flatMap((cell, index) => {
    if (cell.dressing === "clear") return [];
    const column = index % grid.columns, row = Math.floor(index / grid.columns);
    const x = (column + .5) * grid.step, y = (row + .5) * grid.step;
    const variation = valueNoise(x / 8, y / 7, seed);
    const nearWork = workingEdges.some(area => areaDistance(area, { x, y }) > -6.5);
    if (cell.dressing === "sparse" && (!nearWork || variation < -.15)) return [];
    if (cell.use === "ground" && !cell.subject && (nearWork ? variation < -.23 : variation < .31)) return [];
    const bank = cell.use === "bank" || cell.finish === "Rock";
    const paved = ["Tiles", "Mesh", "Grating", "ConveyorBelt"].includes(cell.finish);
    const palette = bank ? ["RockSmall", "Rock", "PipesCorner45", "PortZionGroundMix", "PortZionTires"] :
      paved ? ["PortZionStorage", "CableLight", "PipesShort45", "FanVent", "PortZionBarrel", "ChainLinkFencePost"] :
      ["PortZionJunkPile", "PipesStack", "PortZionTires", "PortZionGarbagePile", "PortZionDumpster", "RockSmall"];
    const heading = Math.round(variation * 4) * Math.PI / 2;
    const u = .55 * valueNoise(x, y, seed + 3), v = .55 * valueNoise(x, y, seed + 11);
    const offsets = [[-1.45, -.94], [1.42, 1.16], [-1.29, 1.47], [1.38, -1.44], [.1, -.06]];
    const count = cell.scenery || cell.dressing === "industrial" ? 5 : cell.use === "ground" ? 3 : 4;
    const groups = offsets.slice(0, count).flatMap(([dx, dy], ordinal) => {
      const p = { x: x + u + dx, y: y + v + dy };
      if (p.x < 2 || p.y < 2 || p.x > spec.width - 2 || p.y > spec.height - 2 ||
          baseMargins.some(area => areaDistance(area, p) > -2.0) ||
          plan.routes.some(route => routeEdgeDistance(p, route) < 2.0) ||
          plan.portCells && portCellAt(plan.portCells, p)?.dressing === "clear") return [];
      const first = (seedFor(seed, `${column}/${row}/${ordinal}`) >>> 0) % palette.length;
      const order = [...palette.slice(first), ...palette.slice(0, first)];
      const group = order.map(actor => ({ ...p, actor, scale: .66 + .14 * (1 + variation),
        rotation: heading, role: "port-working-margin" }));
      return [{ rank: seedFor(seed, `placement/${index}/${ordinal}`) >>> 0, group }];
    });
    return groups;
  });
  return ranked.sort((a, b) => a.rank - b.rank).map(({ group }) => group);
}
