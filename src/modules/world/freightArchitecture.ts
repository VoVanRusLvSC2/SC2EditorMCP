import { polylineDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { planDefenseSkeleton } from "./defenseLayout.js";
import type {MeasuredWorldRoute} from "./worldGeometry.js";
import type {WorldSpec} from "./layoutContracts.js";

import { railClearWidth, railDistance, type RailRoute } from "./railways.js";
import { freightBlockClearance, planFreightBlocks, type FreightBlock } from "./freightBlocks.js";
import { fitWorkYardProps, workYardClearance, workYardSites, workYardTerritory } from "./workYards.js";

type Road = MeasuredWorldRoute & { from: string; to: string; points: Point2[] };
type Base = ReturnType<typeof planDefenseSkeleton>["bases"][number];
type YardRole = "repair" | "transfer";
const pointDistance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
import type {FreightYard} from "./workYards.js";
export type {FreightYard} from "./workYards.js";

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
  const available = workYardTerritory(spec, bases, obstacles);
  const reserve = (p: Point2, inset: number) =>
    available(p, inset) && railDistance(p, railSegments) >= railClearWidth + inset + .8;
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
  for (const site of workYardSites(roads, reserve)) {
    const { road, alongRoad, halfWidth, depth, shape } = site;
    const { center } = shape;
    const scores = baseRoutes.map(({ id, distance }) => ({
      id, cost: Math.min(distance.get(road.from)! + alongRoad, distance.get(road.to)! + road.length - alongRoad),
    }));
    if (!Number.isFinite(scores[0]?.cost)) continue;
    const enemy = scores.filter(item => item.id !== spec.starts[0]).sort((a,b) => a.cost - b.cost)[0];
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
      const props = fitWorkYardProps(site, pieces, markers);
      if (!props) continue;
      const partner = role === "repair" ? scores.find(item => item.id === spec.starts[0])! : enemy;
      const feature = role === "repair" ? mapCenter : bases.find(base => base.id === enemy.id)!.center;
      const distance = pointDistance(center, feature);
      const score = (role === "repair"
        ? 30 - 1.02 * distance - .10 * polylineDistance(center, middle.knots)
        : 24 - .46 * Math.abs(distance - 25)) +
        halfWidth * 1.65 + depth * 1.2 - .055 * partner.cost + 1.8 * valueNoise(center.x / 16, center.y / 15, spec.seed);
      const route = rails.reduce((best, rail) => railDistance(center, rail.segments) < railDistance(center,best.segments) ? rail : best);
      const { heading, floor, approach, street, length, width } = shape;
      candidates[role].push({ role, center, heading, floor, approach, street, base: partner.id, route: route.id,
        length, width, props, score });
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
export function freightPlanClearance(plan: { yards: FreightYard[]; blocks: FreightBlock[] } | undefined, point: Point2) {
  return plan ? Math.min(workYardClearance(plan.yards, point), freightBlockClearance(plan.blocks, point)) : Infinity;
}
