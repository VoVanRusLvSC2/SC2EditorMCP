import { areaDistance, polylineDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { planDefenseSkeleton } from "./defenseLayout.js";
import type { MeasuredWorldRoute, WorldSpec } from "./plan.js";
import { railClearWidth, railDistance, type RailRoute } from "./railways.js";
import { freightBlockClearance, planFreightBlocks, type FreightBlock } from "./freightBlocks.js";

type Road = MeasuredWorldRoute & { from: string; to: string; points: Point2[] };
type Area<T extends TerrainArea["type"]> = Extract<TerrainArea, { type: T }>;
type Base = ReturnType<typeof planDefenseSkeleton>["bases"][number];
type YardRole = "repair" | "transfer";
const pointDistance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
// Conservative half-extents measured from the installed variant-zero models.
// The build rechecks the resolved footprint against the reserved yard.
const halfExtents = {
  Garage: [1.50, 2.04], GarageLarge: [2.54, 2.90], BarracksWrecked: [2.80, 2.79],
  WreckedCargoTruck: [1.70, 2.52], SpacePlatformGenerator: [3.57, 3.47], Floodlight: [.57, .69],
  WreckedMule: [1.43, 1.17], Crate: [.39,.39],
} as const;
const footprint = (origin: Point2, direction: Point2, side: Point2, along: number, across: number) => ({
  x: origin.x + direction.x * along + side.x * across,
  y: origin.y + direction.y * along + side.y * across,
});

export type FreightYard = {
  role: YardRole;
  center: Point2;
  heading: number;
  length: number;
  width: number;
  floor: Area<"polygon">;
  approach: Area<"corridor">;
  street: string;
  base: string;
  route: string;
  props: { actor: string; x: number; y: number; rotation: number; scale: number }[];
};

function roadDistances(roads: Road[], start: string) {
  const pending = new Set(roads.flatMap(r => [r.from, r.to]));
  const weights = new Map([...pending].map(id => [id, id === start ? 0 : Infinity]));
  while (pending.size) {
    const node = [...pending].reduce((a, b) => weights.get(a)! <= weights.get(b)! ? a : b);
    pending.delete(node);
    for (const road of roads) {
      const next = road.from === node ? road.to : road.to === node ? road.from : undefined;
      if (next && pending.has(next)) weights.set(next, Math.min(weights.get(next)!, weights.get(node)! + road.length));
    }
  }
  return weights;
}

export function planFreightArchitecture(
  spec: WorldSpec, roads: Road[], rails: RailRoute[], bases: Base[],
  obstacles: TerrainArea[], markers: Point2[],
) {
  const railSegments = rails.flatMap(rail => rail.segments);
  const middle = rails.find(rail => rail.interception?.approach === "depot") ?? rails[Math.floor(rails.length / 2)];
  const mapCenter = { x: spec.width / 2, y: spec.height / 2 };
  const inside = (p: Point2, inset: number) =>
    p.x >= (spec.playableBounds?.left ?? 4) + inset &&
    p.x <= (spec.playableBounds?.right ?? spec.width - 4) - inset &&
    p.y >= (spec.playableBounds?.bottom ?? 4) + inset &&
    p.y <= (spec.playableBounds?.top ?? spec.height - 4) - inset;
  const reserve = (p: Point2, inset: number) =>
    inside(p, inset) && railDistance(p, railSegments) >= railClearWidth + inset + .8 &&
    obstacles.every(area => areaDistance(area, p) < -inset) &&
    bases.every(base => areaDistance(base.bounds, p) < -inset - 1.8 &&
      base.gates.every(gate => segmentDistance(p, gate.top, gate.landing) > inset + 4.5));
  const baseAccess = bases.map(base => ({
    id: base.id,
    bounds: base.bounds,
    gates: base.gates.map(gate => ({
      top: gate.top, landing: gate.landing,
      street: roads.find(road => [road.from, road.to].includes(base.id) &&
        polylineDistance(gate.top, road.points) < .7 &&
        polylineDistance(gate.landing, road.points) < .7),
    })),
  }));
  if (baseAccess.some(base => base.gates.some(gate => !gate.street)))
    throw Error("WORLD_FREIGHT_BASE_STREET_MISSING");
  const baseRoutes = bases.map(base => ({ id: base.id, distance: roadDistances(roads, base.id) }));
  const candidates: Record<YardRole, (FreightYard & { score: number })[]> = { repair: [], transfer: [] };
  for (const road of roads) for (const segment of road.segments) {
    const { dx, dy, length } = segment;
    if (length < 7) continue;
    const direction = { x: dx / length, y: dy / length };
    const heading = Math.atan2(dy, dx);
    for (let d = 3.5; d <= length - 3.45; d += 3.5) {
      const entry = footprint(segment.from, direction, direction, d, 0);
      const alongRoad = segment.offset + d;
      const scores = baseRoutes.map(({id, distance}) => ({
        id, cost: Math.min(distance.get(road.from)! + alongRoad, distance.get(road.to)! + road.length - alongRoad),
      }));
      if (!Number.isFinite(scores[0]?.cost)) continue;
      const enemy = scores.filter(item => item.id !== spec.starts[0]).sort((a,b) => a.cost - b.cost)[0];
      for (const sign of [-1, 1]) for (const [halfWidth, depth] of [[10.5, 6], [9, 5], [7.6, 4.5], [6.8, 3.95]]) {
        const side = { x: -sign * direction.y, y: sign * direction.x };
        const serviceWidth = halfWidth >= 9 ? 4.4 : 3.6;
        const setback = road.width / 2 + depth + 2.4;
        const center = footprint(entry, direction, side, 0, setback);
        const at = (u: number, v: number) => footprint(center, direction, side, u, v);
        if (!reserve(center, 2)) continue;
        const floor = { type: "polygon" as const, points: [
          at(-halfWidth + 2, -depth), at(halfWidth - 1.5, -depth),
          at(halfWidth, -depth + 1.6), at(halfWidth, depth - 1.8),
          at(halfWidth - 2.3, depth), at(-halfWidth + 1.15, depth), at(-halfWidth, depth - 1.5),
          at(-halfWidth, -depth + 1.6),
        ] };
        const roll = (p: Point2) => reserve(p, 1.45) &&
          roads.every(other => polylineDistance(p, other.points) >= other.width / 2 + 1.1);
        if (!floor.points.every(roll)) continue;
        const samples = [];
        for (let v = -depth + 1; v < depth; v += 2)
          for (let u = -halfWidth + 1; u < halfWidth; u += 2) samples.push(at(u, v));
        if (!samples.every(roll)) continue;
        const approach = { type: "corridor" as const, width: serviceWidth, points: [entry, at(0, -.7)] };
        if (!Array.from({ length: 10 }, (_, i) =>
          footprint(entry, direction, side, 0, (setback - .7) * i / 9)).every(p => reserve(p, serviceWidth / 2 + .75)))
          continue;

        for (const role of ["repair", "transfer"] as const) {
          const regular = halfWidth >= 9;
          const left = -halfWidth * .61, right = -left;
          const anchor = regular ? (role === "repair" ? "GarageLarge" : "BarracksWrecked") : "Garage";
          const pieces = [
            { actor: anchor, u: left, v: .95, turned: true, scale: regular ? 1.06 : .87 },
            { actor: regular ? "WreckedCargoTruck" : "WreckedMule", u: right, v: depth - (regular ? 2.95 : 1.7), turned: false, scale: 1.03 },
            { actor: regular ? "SpacePlatformGenerator" : "Crate", u: right, v: -depth + (regular ? 2.02 : 1.02), turned: false, scale: regular ? .47 : 1.3 },
            { actor: "Floodlight", u: left, v: -depth + 1.02, turned: true, scale: .92 },
          ] as const;
          const envelopes = pieces.map(({actor, u, v, turned, scale}) => {
            const [x,y] = halfExtents[actor];
            const halfU = (turned ? y : x) * scale, halfV = (turned ? x : y) * scale;
            return { minX:u-halfU, maxX:u+halfU, minY:v-halfV, maxY:v+halfV };
          });
          const surrounds = envelopes.map(({minX,maxX,minY,maxY}) =>
            [minX,maxX].flatMap(u => [minY,maxY].map(v => at(u,v))));
          if (surrounds.some(points => points.some(p => areaDistance(floor,p) < .15 || areaDistance(approach,p) > -.22)) ||
            envelopes.some((a,i) => envelopes.slice(0,i).some(b =>
              a.minX < b.maxX + .25 && a.maxX > b.minX - .25 && a.minY < b.maxY + .25 && a.maxY > b.minY - .25)))
            continue;
          const props = pieces.map(({actor,u,v,turned,scale}) => ({
            actor, ...at(u,v), rotation: heading + (turned ? sign * Math.PI / 2 : 0), scale,
          }));
          if (props.some((prop, i) => {
            const e = envelopes[i];
            const radius = Math.max(e.maxX-e.minX,e.maxY-e.minY) * .5;
            return markers.some(p => pointDistance(p,prop) < radius + 3.8);
          })) continue;
          const partner = role === "repair" ? scores.find(item => item.id === spec.starts[0])! : enemy;
          const feature = role === "repair" ? mapCenter : bases.find(base => base.id === enemy.id)!.center;
          const distance = pointDistance(center, feature);
          const score = (role === "repair"
            ? 30 - 1.02 * distance - .10 * polylineDistance(center, middle.knots)
            : 24 - .46 * Math.abs(distance - 25)) +
            halfWidth * 1.65 + depth * 1.2 - .055 * partner.cost + 1.8 * valueNoise(center.x / 16, center.y / 15, spec.seed);
          const route = rails.reduce((best, rail) => railDistance(center, rail.segments) < railDistance(center,best.segments) ? rail : best);
          candidates[role].push({ role, center, heading, floor, approach,
            street: road.from + "/" + road.to, base: partner.id, route: route.id, length: halfWidth, width: depth, props, score });
        }
      }
    }
  }
  let winner: FreightYard[] | undefined;
  let quality = -Infinity;
  for (const repair of candidates.repair.sort((a,b) => b.score - a.score).slice(0,48))
    for (const transfer of candidates.transfer.sort((a,b) => b.score - a.score).slice(0,48)) {
      const separation = pointDistance(repair.center, transfer.center);
      if (separation < repair.length + transfer.length + 8) continue;
      const score = repair.score + transfer.score + Math.min(separation, 58) * .12;
      if (score > quality) {
        quality = score;
        winner = [repair, transfer].map(yard => {
          const { score: _score, ...planned } = yard;
          return planned;
        });
      }
    }
  if (!winner) throw Error("WORLD_FREIGHT_ARCHITECTURE_NO_LAYOUT");
  return {
    yards: winner,
    blocks: planFreightBlocks(spec, roads, rails, bases, obstacles, markers, winner),
    candidates: { repair: candidates.repair.length, transfer: candidates.transfer.length },
    bases: baseAccess.map(base => ({
      ...base, gates: base.gates.map(({top,landing,street}) => ({ top, landing, street: street!.from + "/" + street!.to })),
    })),
  };
}

/** Unifies the terrain, landmark and incidental dressers' protected site boundaries. */
export function freightSiteClearance(yards: readonly FreightYard[], point: Point2) {
  return Math.min(...yards.map(yard => -Math.max(areaDistance(yard.floor, point), areaDistance(yard.approach, point))));
}

export function freightPlanClearance(plan: { yards: FreightYard[]; blocks: FreightBlock[] } | undefined, point: Point2) {
  return plan ? Math.min(freightSiteClearance(plan.yards, point), freightBlockClearance(plan.blocks, point)) : Infinity;
}
