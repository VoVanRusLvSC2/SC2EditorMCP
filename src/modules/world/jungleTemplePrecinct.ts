import { areaDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";
import type { fitJungleTempleComplex, TempleWallCourse } from "./jungleTempleComplex.js";
import { routeEdgeDistance, type RouteFootprint, type WorldLayout, type WorldSpec } from "./plan.js";

type Road = WorldLayout["routes"][number];
type Court = NonNullable<ReturnType<typeof fitJungleTempleComplex>>;
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Plaza = { area: Polygon; height: number; tier: number; access: [Point2, Point2]; center: Point2 };
type Outpost = Plaza & {
  road: string[];
  pylon: Point2;
  cannon: Point2;
  guards: Point2[];
};

export function fitTemplePrecinct(
  spec: WorldSpec, layout: WorldLayout, state: TerrainState, pools: readonly CampaignPool[],
  court: Court, siteClearance: (p: Point2) => number,
) {
  const config = spec.templeAssault!;
  const roads = layout.routes.filter(route => route.kind === "road");
  const entry = roads.find(route => route.from === court.road.from && route.to === court.road.to)!;
  const links = new Set<Road>([entry]);
  const reached = new Set([entry.from, entry.to]);
  const parents = new Map<string, { via: Road; from: string }>();
  const frontier = [...reached];
  for (const from of frontier) {
    for (const road of roads) {
      const end = road.from === from ? road.to : road.to === from ? road.from : undefined;
      if (!end || reached.has(end)) continue;
      reached.add(end);
      frontier.push(end);
      parents.set(end, { via: road, from });
    }
  }
  for (const zone of [...spec.starts, ...config.targets, ...(config.reserve ? [config.reserve] : [])]) {
    if (!reached.has(zone)) throw Error("WORLD_TEMPLE_PRECINCT_DISCONNECTED: " + zone);
    let parent = parents.get(zone);
    while (parent && !links.has(parent.via)) {
      links.add(parent.via);
      parent = parents.get(parent.from);
    }
  }

  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const walls: TempleWallCourse[] = [];
  const plazas: Plaza[] = [];
  const outposts: Outpost[] = [];
  const isDry = (p: Point2, h: number, gap: number, tier = 1, relief = 1.25) => {
    if (p.x <= left + 2 || p.y <= bottom + 2 || p.x >= right - 2 || p.y >= top - 2 ||
        siteClearance(p) <= gap || pools.some(pool => poolOverlaps(pool, p, gap)) ||
        ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)))
      return false;
    const sample = state.heights.sample(p);
    return (sample.mask & 255) === tier && Math.abs(sample.height - h) < relief;
  };
  const footprint = (at: (a: number, b: number) => Point2, length: number, depth: number): Polygon => ({
    type: "polygon",
    points: [[-length + 2, 0], [length - 2, 0], [length, 2], [length, depth - 2],
      [length - 2, depth], [-length + 2, depth], [-length, depth - 2], [-length, 2]]
      .map(([a, b]) => at(a, b)),
  });
  const verify = (area: Polygon, clear: (p: Point2) => boolean) => {
    if (!area.points.every(clear)) return false;
    const xs = area.points.map(p => p.x), ys = area.points.map(p => p.y);
    for (let y = Math.min(...ys); y < Math.max(...ys); y += 1.25)
      for (let x = Math.min(...xs); x < Math.max(...xs); x += 1.25) {
        const p = { x, y };
        if (areaDistance(area, p) > 0 && !clear(p)) return false;
      }
    return true;
  };

  const { from: gate, to: roadJoin } = court.entrance;
  const length = Math.hypot(roadJoin.x - gate.x, roadJoin.y - gate.y);
  const axis = { x: (roadJoin.x - gate.x) / length, y: (roadJoin.y - gate.y) / length };
  const center = { x: (gate.x + roadJoin.x) / 2, y: (gate.y + roadJoin.y) / 2 };
  const frontage = state.heights.sample(center).height;
  const aprons = [6.25, 5.4, 4.4].map(halfWidth => {
    const at = (along: number, side: number) => ({
      x: center.x + axis.x * along - axis.y * (side - halfWidth),
      y: center.y + axis.y * along + axis.x * (side - halfWidth),
    });
    return footprint(at, Math.min(7.5, length * .47), halfWidth * 2);
  });
  const entryPlaza = aprons.find(area => verify(area, p => isDry(p, frontage, .7)));
  if (entryPlaza) plazas.push({ area: entryPlaza, height: frontage, tier: 1, center, access: [gate, roadJoin] });

  for (const request of config.outposts ?? []) {
    const road = roads.find(edge => edge.from === request.from && edge.to === request.to ||
      edge.from === request.to && edge.to === request.from);
    if (!road || !links.has(road)) throw Error("WORLD_TEMPLE_OUTPOST_REQUIRES_PRECINCT_ROAD: " + request.from + "/" + request.to);
    let fitted: Outpost | undefined;
    const rejects = { land: 0, court: 0, plaza: 0, roads: 0, entry: 0 };
    const positions = [...road.segments].sort((a, b) => b.length - a.length).flatMap(segment =>
      [.48, .3, .68, .18, .82, .10, .23, .4, .56, .73, .9].flatMap(fraction =>
        [-1, 1].flatMap(side => [.9, 2.4, 4.0].map(setback => ({ segment, fraction, side, setback })))));
    for (const { segment, fraction, side, setback } of positions) {
      const ux = segment.dx / segment.length, uy = segment.dy / segment.length;
      const nx = -uy * side, ny = ux * side;
      const join = { x: segment.from.x + segment.dx * fraction, y: segment.from.y + segment.dy * fraction };
      const roadProfile: RouteFootprint = { halfWidth: 0, along: 0 };
      routeEdgeDistance(join, road, roadProfile);
      const offset = roadProfile.halfWidth + setback;
      const at = (along: number, outward: number) => ({
        x: join.x + along * ux + (offset + outward) * nx,
        y: join.y + along * uy + (offset + outward) * ny,
      });
      const center = at(0, 4);
      const platform = state.heights.sample(center);
      const height = platform.height, tier = platform.mask & 255;
      if (!tier) continue;
      const room = (p: Point2) => {
        if (!isDry(p, height, .95, tier, 2.35)) { rejects.land++; return false; }
        if (areaDistance(court.area, p) >= -1.5) { rejects.court++; return false; }
        if (plazas.some(other => areaDistance(other.area, p) >= -2)) { rejects.plaza++; return false; }
        if (roads.some(other => routeEdgeDistance(p, other) <= (other === road ? -.85 : 1.5))) {
          rejects.roads++; return false;
        }
        return true;
      };
      for (const [halfLength, depth] of [[8.5, 10], [7.5, 9], [6.8, 8.5], [5.8, 7.8], [5.25, 6.9]]) {
        const area = footprint(at, halfLength, depth);
        if (!verify(area, room)) continue;
        const connection = Array.from({ length: 5 }, (_, i) => ({
          x: join.x + (center.x - join.x) * i / 5, y: join.y + (center.y - join.y) * i / 5,
        }));
        if (!connection.every(p => isDry(p, height, .65, tier, 1.55))) { rejects.entry++; continue; }
        fitted = {
          area, center, height, tier, access: [join, center], road: [road.from, road.to],
          pylon: at(-2.7, depth * .54), cannon: at(2.8, depth * .50),
          guards: [at(-1.5, 1.8), at(1.1, 1.65), at(0, depth - 3.15)],
        };
        const line = [at(-halfLength + 1.5, depth - 3.35), at(-halfLength + 3.25, depth - 1.6),
          at(halfLength - 3.25, depth - 1.6), at(halfLength - 1.5, depth - 3.35)];
        for (let i = 1; i < line.length; i++) walls.push({ from: line[i - 1], to: line[i], height: 1.35 });
        break;
      }
      if (fitted) break;
    }
    if (!fitted) throw Error("WORLD_TEMPLE_OUTPOST_CLEARANCE: " + request.from + "/" + request.to + " " + JSON.stringify(rejects));
    plazas.push(fitted);
    outposts.push(fitted);
  }

  const fortIds = new Set([...config.targets, ...(config.reserve ? [config.reserve] : [])]);
  const roleOfRoad = ({ from, to }: Road) => !config.gateRelays ? "masonry" as const :
    spec.starts.includes(from) || spec.starts.includes(to) ? "expedition" as const :
    fortIds.has(from) !== fortIds.has(to) ? "frontier" as const : "masonry" as const;
  return {
    plazas, outposts, walls,
    roads: [...links].map(road => ({
      from: road.from, to: road.to, role: roleOfRoad(road), width: Math.max(3.2, Math.min(5.9, road.width)),
      points: [...road.segments.map(s => s.from), {
        x: road.segments.at(-1)!.from.x + road.segments.at(-1)!.dx,
        y: road.segments.at(-1)!.from.y + road.segments.at(-1)!.dy,
      }],
    })),
  };
}
