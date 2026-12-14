import { areaDistance, polylineDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import type { planDefenseSkeleton } from "./defenseLayout.js";
import { smoothstep } from "./worldGeometry.js";
import type {MeasuredWorldRoute} from "./worldGeometry.js";
import type { WorldSpec } from "./layoutContracts.js";

type Road = MeasuredWorldRoute & { from: string; to: string; points: Point2[] };
type Area<T extends TerrainArea["type"]> = Extract<TerrainArea, { type: T }>;
type Base = ReturnType<typeof planDefenseSkeleton>["bases"][number];
type YardTerritory = (point: Point2, margin: number) => boolean;

export type WorkYard = {
  role: string;
  center: Point2;
  heading: number;
  length: number;
  width: number;
  floor: Area<"polygon">;
  approach: Area<"corridor">;
  street: string;
  props: { actor: string; x: number; y: number; rotation: number; scale: number }[];
};

const profiles = [[10.5, 6], [9, 5], [7.6, 4.5], [6.8, 3.95]];
// Conservative half-extents measured from the installed variant-zero models.
// Placement also checks actual bounds after resolving the target dependencies.
const halfExtents = {
  Garage: [1.50, 2.04], GarageLarge: [2.54, 2.90], BarracksWrecked: [2.80, 2.79],
  WreckedCargoTruck: [1.70, 2.52], SpacePlatformGenerator: [3.57, 3.47], Floodlight: [.57, .69],
  WreckedMule: [1.43, 1.17], Crate: [.39, .39],
  TRaynor02Crane: [3.52, 4.48], MarSaraConveyorBelt: [4.81, 1.01],
  WaterTank: [.99, .92], PipesStack: [1.10, .81],
} as const;
type YardPiece = {
  actor: keyof typeof halfExtents;
  u: number;
  v: number;
  turned: boolean;
  scale: number;
};

const pointAt = (origin: Point2, direction: Point2, side: Point2, along: number, across: number) => ({
  x: origin.x + direction.x * along + side.x * across,
  y: origin.y + direction.y * along + side.y * across,
});

export function workYardTerritory(spec: WorldSpec, bases: Base[], obstacles: TerrainArea[]): YardTerritory {
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 4, right: spec.width - 4, bottom: 4, top: spec.height - 4 };
  return (p, margin) =>
    p.x >= left + margin && p.x <= right - margin && p.y >= bottom + margin && p.y <= top - margin &&
    obstacles.every(area => areaDistance(area, p) < -margin) &&
    bases.every(base => areaDistance(base.bounds, p) < -margin - 1.8 &&
      base.gates.every(gate => segmentDistance(p, gate.top, gate.landing) > margin + 4.5));
}

export function* workYardSites(roads: Road[], reserve: YardTerritory) {
  const roll = (p: Point2) => reserve(p, 1.45) &&
    roads.every(road => polylineDistance(p, road.points) >= road.width / 2 + 1.1);
  for (const road of roads) for (const segment of road.segments) {
    const { dx, dy, length } = segment;
    if (length < 7) continue;
    const direction = { x: dx / length, y: dy / length };
    const heading = Math.atan2(dy, dx);
    for (let d = 3.5; d <= length - 3.45; d += 3.5) {
      const entry = pointAt(segment.from, direction, direction, d, 0);
      for (const sign of [-1, 1]) for (const [halfWidth, depth] of profiles) {
        const side = { x: -sign * direction.y, y: sign * direction.x };
        const serviceWidth = halfWidth >= 9 ? 4.4 : 3.6;
        const setback = road.width / 2 + depth + 2.4;
        const center = pointAt(entry, direction, side, 0, setback);
        const at = (u: number, v: number) => pointAt(center, direction, side, u, v);
        if (!reserve(center, 2)) continue;
        const floor = { type: "polygon" as const, points: [
          at(-halfWidth + 2, -depth), at(halfWidth - 1.5, -depth),
          at(halfWidth, -depth + 1.6), at(halfWidth, depth - 1.8),
          at(halfWidth - 2.3, depth), at(-halfWidth + 1.15, depth),
          at(-halfWidth, depth - 1.5), at(-halfWidth, -depth + 1.6),
        ] };
        if (!floor.points.every(roll)) continue;
        const samples = [];
        for (let v = -depth + 1; v < depth; v += 2)
          for (let u = -halfWidth + 1; u < halfWidth; u += 2) samples.push(at(u, v));
        if (!samples.every(roll)) continue;
        const approach = { type: "corridor" as const, width: serviceWidth, points: [entry, at(0, -.7)] };
        if (!Array.from({ length: 10 }, (_, i) =>
          pointAt(entry, direction, side, 0, (setback - .7) * i / 9)).every(p => reserve(p, serviceWidth / 2 + .75)))
          continue;
        yield { road, alongRoad: segment.offset + d, at, sign, halfWidth, depth,
          shape: { center, heading, floor, approach, street: road.from + "/" + road.to, length: halfWidth, width: depth } };
      }
    }
  }
}

type Site = ReturnType<typeof workYardSites> extends Generator<infer Candidate> ? Candidate : never;

export function fitWorkYardProps({ at, sign, shape }: Site, pieces: readonly YardPiece[], markers: Point2[]) {
  const { floor, approach, heading } = shape;
  const envelopes = pieces.map(({ actor, u, v, turned, scale }) => {
    const [x, y] = halfExtents[actor];
    const halfU = (turned ? y : x) * scale, halfV = (turned ? x : y) * scale;
    return { minX: u - halfU, maxX: u + halfU, minY: v - halfV, maxY: v + halfV };
  });
  if (envelopes.some(({ minX, maxX, minY, maxY }, i) =>
    [minX, maxX].some(u => [minY, maxY].some(v => {
      const p = at(u, v);
      return areaDistance(floor, p) < .15 || areaDistance(approach, p) > -.22;
    })) || envelopes.slice(0, i).some(b =>
      minX < b.maxX + .25 && maxX > b.minX - .25 && minY < b.maxY + .25 && maxY > b.minY - .25))) return;
  const props = pieces.map(({ actor, u, v, turned, scale }) => ({
    actor, ...at(u, v), rotation: heading + (turned ? sign * Math.PI / 2 : 0), scale,
  }));
  if (props.some((prop, i) => {
    const e = envelopes[i];
    const radius = Math.max(e.maxX - e.minX, e.maxY - e.minY) * .5;
    return markers.some(p => Math.hypot(p.x - prop.x, p.y - prop.y) < radius + 3.8);
  })) return;
  return props;
}

export function workYardClearance(yards: readonly WorkYard[], point: Point2) {
  let clearance = Infinity;
  for (const yard of yards)
    clearance = Math.min(clearance, -Math.max(areaDistance(yard.floor, point), areaDistance(yard.approach, point)));
  return clearance;
}

export function gradeWorkYard(yard: WorkYard, point: Point2, height: number) {
  const yardWeight = smoothstep((areaDistance(yard.floor, point) + 2.4) / 2.4);
  const laneWeight = smoothstep((areaDistance(yard.approach, point) + .4) / 2);
  const [junction, mouth] = yard.approach.points;
  const share = Math.min(1, Math.hypot(point.x - junction.x, point.y - junction.y) /
    Math.hypot(mouth.x - junction.x, mouth.y - junction.y));
  const lane = height + laneWeight * (4 + .32 * smoothstep(share) - height);
  return lane + yardWeight * (4.32 - lane);
}

export function plannedWorkYards(layout: {freightArchitecture?:{yards:FreightYard[]};workYards?:(WorkYard & {zone:string})[]}) {
  return layout.freightArchitecture?.yards ?? layout.workYards ?? [];
}

export function workYardPaint(yard: WorkYard, tileSet: string): TerrainOperation[] {
  const sand = tileSet === "MarSara";
  return [
    ...(sand ? [{ op: "texture.blend" as const, area: yard.floor, texture: "MarSaraDirtCracked",
      strength: .8, edgeBlend: 2.8 }] : []),
    { op: "texture.blend", area: yard.approach, texture: sand ? "MarSaraDirt" : "TarsonisConcrete",
      strength: .88, edgeBlend: sand ? 1.15 : .8 },
    { op: "texture.blend", area: yard.floor, texture: sand ? "MarSaraConcrete" : "TarsonisConcrete",
      strength: .95, edgeBlend: 1.35 },
    ...(yard.props[2] ? [{ op: "texture.blend" as const,
      area: { type: "circle" as const, center: yard.props[2], radius: 1.75 },
      texture: sand ? "MarSaraPanels" : "TarsonisPlating", strength: .66, edgeBlend: .65 }] : []),
  ];
}

export function planMarSaraWorkYards(
  spec: WorldSpec, roads: Road[], bases: Base[],
  zones: { id: string; center: Point2; artRole?: string; landmark?: { offset: Point2 } }[],
  obstacles: TerrainArea[],
) {
  const industrial = zones.filter(zone => zone.artRole === "industrial" && !zone.landmark &&
    roads.some(road => road.from === zone.id || road.to === zone.id));
  if (!industrial.length) return [];
  const reserve = workYardTerritory(spec, bases, obstacles);
  const markers = zones.flatMap(zone => [zone.center, ...(zone.landmark ? [{
    x: zone.center.x + zone.landmark.offset.x, y: zone.center.y + zone.landmark.offset.y,
  }] : [])]);
  const candidates = [];
  for (const site of workYardSites(roads, reserve)) {
    const { shape, road, depth, halfWidth } = site;
    if (!industrial.some(zone => road.from === zone.id || road.to === zone.id)) continue;
    const regular = halfWidth >= 9;
    const left = -halfWidth * .6;
    const mid = halfWidth * .60;
    const pieces: YardPiece[] = [
      { actor: halfWidth >= 7.6 ? "TRaynor02Crane" : "Garage", u: left, v: .65, turned: false,
        scale: regular ? .85 : .65 },
      { actor: regular ? "MarSaraConveyorBelt" : "WaterTank", u: mid, v: regular ? .7 : depth - 1.6,
        turned: regular, scale: regular ? .78 : 1.18 },
      { actor: "PipesStack", u: regular ? halfWidth - 1.48 : mid, v: regular ? -2.2 : -depth + 1.45,
        turned: regular, scale: .86 },
      { actor: "Floodlight", u: left, v: -depth + 1.02, turned: true, scale: .92 },
    ];
    const props = fitWorkYardProps(site, pieces, markers);
    if (props) candidates.push({ road, shape, props });
  }
  const result: (WorkYard & { zone: string })[] = [];
  for (const zone of industrial) {
    const choices = candidates.flatMap(({ road, shape, props }) => {
      if (road.from !== zone.id && road.to !== zone.id ||
          result.some(yard => Math.hypot(yard.center.x - shape.center.x, yard.center.y - shape.center.y) <
            yard.length + shape.length + 7)) return [];
      const { x, y } = shape.center;
      const distance = Math.hypot(x - zone.center.x, y - zone.center.y);
      if (distance > 35) return [];
      const score = shape.length * 2.1 + shape.width - distance + 2.4 * valueNoise(x / 12, y / 12, spec.seed);
      return [{ shape, props, score }];
    }).sort((a, b) => b.score - a.score);
    const best = choices[0];
    if (best) result.push({ role: "industrial", zone: zone.id, ...best.shape, props: best.props });
  }
  return result;
}

export type FreightYard=WorkYard & {role:"repair"|"transfer";base:string;route:string};
