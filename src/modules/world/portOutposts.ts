import { segmentDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { insidePlayableBounds, routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { PortFloor } from "./portLandscape.js";
export type PortUnit = Point2 & { catalogId: string; owner: number; radius: number; site: PortFloor["role"] | "lowerFort" | "patrol"; post?: string };
import { portSceneryBlockers } from "./portLandscape.js";

type Outpost = NonNullable<NonNullable<NonNullable<WorldSpec["portLandscape"]>["garrisons"]>["outposts"]>[number];
type Slot = PortUnit & { w: number; h: number };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const clearance = (p: Point2, slot: Slot) => Math.hypot(
  Math.max(Math.abs(p.x - slot.x) - slot.w, 0), Math.max(Math.abs(p.y - slot.y) - slot.h, 0));
const overlap = (a: Slot, b: Slot, gap: number) =>
  Math.abs(a.x - b.x) < a.w + b.w + gap && Math.abs(a.y - b.y) < a.h + b.h + gap;
const pointKey = ({ x, y }: Point2) => x + "," + y;

const roster = ["SCV", "SCV", "SCV", "Diamondback", "Diamondback", "Goliath", "Goliath",
  "Marine", "Marine", "Marine", "Marine"] as const;

/** Place a complete depot before scenery, so its mineral line and approach can reserve the same ground. */
export function placePortOutpost(spec: WorldSpec, layout: WorldLayout, terrain: TerrainState,
  outpost: Outpost, placed: ReadonlyArray<PortUnit>): PortUnit[] {
  const level = layout.portFloors?.find(floor => floor.role === outpost.site && floor.zone)?.level;
  const blocked = portSceneryBlockers(layout);
  const { at, site, id: post } = outpost;
  const nearby = placed.filter(unit => distance(unit, at) < 26);
  const road = (point: Point2) => Math.min(...layout.routes.map(route => routeEdgeDistance(point, route)));
  const ground = (p: Point2) => {
    if (p.x < 0 || p.y < 0 || p.x >= spec.width || p.y >= spec.height ||
        !insidePlayableBounds(spec.playableBounds, p) || blocked?.(p.x, p.y)) return false;
    const sample = terrain.heights.sample(p);
    const flags = terrain.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
    return (sample.mask & 255) === level && sample.height > 3.35 &&
      !(flags & (TERRAIN_HIDDEN_BIT | TERRAIN_CLIFF_HOLE_BIT));
  };
  const cells: Point2[] = [];
  for (let dy = -17; dy <= 17; dy++) for (let dx = -17; dx <= 17; dx++) {
    if (dx * dx + dy * dy > 289) continue;
    const p = { x: at.x + dx + .5, y: at.y + dy + .5 };
    if (ground(p)) cells.push(p);
  }
  const outsideRoad = cells.filter(p => road(p) > .35);
  const makeSlot = (p: Point2, catalogId: string, w: number, h: number, owner = 2): Slot =>
    ({ ...p, catalogId, w, h, owner, radius: Math.hypot(w, h), site, post });
  const fits = (slot: Slot) => {
    if (nearby.some(unit => clearance(unit, slot) < unit.radius + .12)) return false;
    const maxSlope = terrain.heights.sample(slot).height;
    const nx = Math.ceil(2 * slot.w), ny = Math.ceil(2 * slot.h);
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
      const p = { x: slot.x - slot.w + 2 * slot.w * i / nx, y: slot.y - slot.h + 2 * slot.h * j / ny };
      if (!ground(p) || road(p) < .35 || Math.abs(terrain.heights.sample(p).height - maxSlope) > .58) return false;
    }
    return true;
  };
  const slots = (catalogId: string, w: number, h: number, owner = 2) =>
    outsideRoad.map(p => makeSlot(p, catalogId, w, h, owner)).filter(fits);
  const hqs = slots("CommandCenter", 2.55, 2.55).sort((a, b) => distance(a, at) - distance(b, at));
  const ore = slots("MineralField", 1.05, .6, 0);
  const yards = slots("Barracks", 1.6, 1.6);
  const guards = new Map([
    ["Diamondback", slots("Diamondback", 1, 1)], ["Goliath", slots("Goliath", .9, .9)],
    ["Marine", slots("Marine", .48, .48)], ["SCV", slots("SCV", .48, .48)],
  ]);
  const laneAt = (hq: Slot, deposit: Slot, p: Point2) => segmentDistance(p, hq, deposit);
  for (const hq of hqs) {
    const targets = ore.filter(p => distance(p, hq) < 10 && !overlap(p, hq, 1.25) &&
      miningLane(hq, p).every(q => ground(q) && nearby.every(unit => distance(unit, q) > unit.radius + .45)));
    const buildings = yards.filter(p => distance(p, hq) < 11 && !overlap(p, hq, 1.25))
      .sort((a, b) => Math.abs(distance(a, hq) - 6) - Math.abs(distance(b, hq) - 6));
    for (const range of [7.6, 6.5]) for (let bearing = 0; bearing < 24; bearing++) {
      const deposits: Slot[] = [];
      for (let i = 0; i < outpost.minerals; i++) {
        const angle = bearing * Math.PI / 12 + (i - (outpost.minerals - 1) / 2) * .42;
        const desired = { x: hq.x + range * Math.cos(angle), y: hq.y + range * Math.sin(angle) };
        const candidates = targets.filter(p => distance(p, desired) < 1.9 &&
          deposits.every(q => !overlap(p, q, .25))).sort((a, b) => distance(a, desired) - distance(b, desired));
        if (!candidates.length) break;
        deposits.push(candidates[0]);
      }
      if (deposits.length !== outpost.minerals) continue;
      for (const yard of buildings) {
        if (deposits.some(p => overlap(yard, p, 1) || laneAt(hq, p, yard) < yard.radius + .75)) continue;
        const structures = [hq, yard, ...deposits];
        const approach = connectedCourt(cells, structures, nearby, ground, road);
        if (!approach) continue;
        const place = (catalogId: string, reserved: Slot[], worker = false) => guards.get(catalogId)?.find(p =>
          distance(p, hq) < 13 && structures.every(s => clearance(p, s) > p.radius + .2) &&
          reserved.every(q => distance(p, q) > p.radius + q.radius + .25) &&
          (worker ? approach.has(pointKey(p)) && distance(p, hq) < 8 &&
              deposits.some(q => laneAt(hq, q, p) < 1.2) :
            deposits.every(q => laneAt(hq, q, p) > p.radius + .85) && distance(p, yard) < 10));
        const units: Slot[] = [];
        for (const catalogId of roster) {
          const unit = place(catalogId, units, catalogId === "SCV");
          if (!unit) break;
          units.push(unit);
        }
        if (units.length !== roster.length) continue;
        return [...structures, ...units].map(({ w: _w, h: _h, ...unit }) => unit);
      }
    }
  }
  throw Error("WORLD_PORT_OUTPOST_NO_FIT: " + post);
}

function connectedCourt(cells: Point2[], structures: Slot[], nearby: ReadonlyArray<PortUnit>,
  ground: (point: Point2) => boolean, road: (point: Point2) => number) {
  const [hq, barracks, ...ore] = structures;
  const clear = new Map(cells.filter(p => structures.every(s => clearance(p, s) > .38) &&
    nearby.every(unit => distance(unit, p) > unit.radius + .38) &&
    [-.3, .3].every(dx => [-.3, .3].every(dy => ground({ x: p.x + dx, y: p.y + dy })))).map(p => [pointKey(p), p]));
  const entry = [...clear.values()].find(p => clearance(p, hq) < 1.6 &&
    ore.some(deposit => segmentDistance(p, hq, deposit) < 1.25));
  if (!entry) return undefined;
  const connected = new Set([pointKey(entry)]);
  const queue = [entry];
  for (let i = 0; i < queue.length; i++) {
    const { x, y } = queue[i];
    for (const p of [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }]) {
      const key = pointKey(p);
      if (!clear.has(key) || connected.has(key)) continue;
      connected.add(key);
      queue.push(p);
    }
  }
  if (ore.every(deposit => queue.some(p => clearance(p, deposit) < 1.1)) &&
      queue.some(p => clearance(p, barracks) < 2) && queue.some(p => road(p) <= 0)) return connected;
  return undefined;
}

function miningLane(base: Point2, deposit: Point2) {
  const count = Math.ceil(distance(base, deposit));
  return Array.from({ length: count + 1 }, (_, step) => ({
    x: base.x + (deposit.x - base.x) * step / count,
    y: base.y + (deposit.y - base.y) * step / count,
    radius: 1.15, passage: true as const,
  }));
}

export function portMiningLanes(units: ReadonlyArray<PortUnit>, includeCoreBases = false) {
  return units.flatMap(base => {
    if (base.catalogId !== "CommandCenter" && !(includeCoreBases && base.catalogId === "PlanetaryFortress")) return [];
    if (!base.post && !includeCoreBases) return [];
    return units.filter(unit => unit.post === base.post && unit.site === base.site &&
      (unit.catalogId === "MineralField" || includeCoreBases && unit.catalogId === "VespeneGeyser"))
      .flatMap(ore => miningLane(base, ore));
  });
}
