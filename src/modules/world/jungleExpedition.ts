import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { poolOverlaps } from "./campaignPools.js";
import { jungleRampPoint, jungleSiteClearance, jungleSiteUnits, type fitJungleSites } from "./jungleSites.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";

type Site = ReturnType<typeof fitJungleSites>[number];
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Prop = Point2 & { actor: string; scale: number; rotation: number; role: string };
type Wayside = { role: "service-stop" | "wayside-ruin"; center: Point2; join: Point2; area: Polygon; access: Point2[] };

function offset(p: Point2, axis: Point2, along: number, side = 0): Point2 {
  return { x: p.x + along * axis.x - side * axis.y, y: p.y + along * axis.y + side * axis.x };
}

function apron(center: Point2, axis: Point2, length: number, width: number): Polygon {
  const a = length / 2, b = width / 2, bevel = Math.min(1.25, b / 2);
  return { type: "polygon", points: [
    [-a, -b + bevel], [-a + bevel, -b], [a - bevel, -b], [a, -b + bevel],
    [a, b - bevel], [a - bevel, b], [-a + bevel, b], [-a, b - bevel],
  ].map(([x, y]) => offset(center, axis, x, y)) };
}

export function planJungleExpedition(spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  sites: readonly Site[], reserved: (p: Point2) => number) {
  const site = sites.find(site => site.role === "expedition" && site.elevated && site.economy);
  if (!site || !spec.templeAssault) return;
  const mainRoad = layout.routes.find(route => route.kind === "road" && route.surfaceClass === "main" &&
    (route.from === site.zone || route.to === site.zone));
  const paint: TerrainOperation[] = [];
  const groups: Prop[][] = [];
  const passages: Point2[][] = [];
  const waysides: Wayside[] = [];
  const paintGround = (area: TerrainArea, texture: string, strength: number, edgeBlend: number) =>
    paint.push({ op: "texture.blend", area, texture, strength, edgeBlend });
  const strip = (points: Point2[], width: number, texture: string, strength: number, edgeBlend: number) =>
    paintGround({ type: "corridor", points, width }, texture, strength, edgeBlend);
  const atBase = (along: number, side: number) => offset(site.center, site.forward, along, side);
  const baseHeading = Math.atan2(site.forward.y, site.forward.x);
  const depotLane = [jungleRampPoint(site, 4.7), atBase(-7.6, 1), atBase(-2.8, .15), atBase(3.2, -.15), atBase(site.halfDepth - 5, -.8)];
  const workYard = apron(atBase(-.85, -site.halfWidth * .42), site.forward, Math.min(16, site.halfDepth * 1.15),
    Math.min(9, site.halfWidth * .7));
  const loadingLane = [atBase(-5.4, .55), atBase(-4.2, -1.65), atBase(-2.65, -3.2)];
  paintGround(workYard, "BelShirDirtDark", .82, 1.1);
  paintGround(apron(atBase(-.2, -site.halfWidth * .42), site.forward, Math.min(13, site.halfDepth), 6.35),
    "BelShirSmallTiles", .86, .73);
  strip(depotLane, 4.9, "BelShirDirtDark", .88, .75);
  strip(depotLane, 3.8, "BelShirDirtLight", .94, .45);
  strip(loadingLane, 3.3, "BelShirSmallTiles", .94, .55);
  for (const side of [-1, 1]) strip(depotLane.slice(1).map(p => offset(p, site.forward, 0, side * 2.03)),
    .54, "BelShirSmallTiles", .86, .16);
  for (const along of [-5.7, 3.65, 7.1]) strip([atBase(along, -3.2), atBase(along, -2.35)],
    .48, "BelShirBricksLarge", .86, .15);
  passages.push(depotLane, loadingLane);
  const units = jungleSiteUnits([site]);
  const ground = (p: Point2, tier: number, maxSlope: number) => {
    if (!insidePlayableBounds(spec.playableBounds, p) || p.x < 2 || p.x > spec.width - 2 || p.y < 2 ||
        p.y > spec.height - 2 || riverDepth(p.x, p.y, structures) > .08 ||
        (state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) return false;
    const sample = state.heights.sample(p);
    return (sample.mask & 255) === tier && sample.slope <= maxSlope;
  };
  const slots = (role: string, origin: Point2, axis: Point2, heading: number,
    entries: { at: [number, number]; actors: string[]; scale: number }[], available: (p: Point2) => boolean) => {
    for (const { at: [along, side], actors, scale } of entries)
      groups.push([0, .85, -.85, 1.55, -1.55].flatMap(shift => {
        const p = offset(origin, axis, along + shift, side);
        return available(p) ? actors.map(actor => ({ ...p, actor, scale, rotation: heading, role })) : [];
      }));
  };
  slots("jungle-base-service", site.center, site.forward, baseHeading, [
    { at: [-7.3, -11.8], actors: ["PipesStack", "BraxisAlphaBarrels"], scale: .86 },
    { at: [-1.4, -10.7], actors: ["WaterTankTall", "Crate"], scale: .78 },
    { at: [3.7, -11.2], actors: ["SupplyTanks", "BraxisAlphaBarrels"], scale: .85 },
    { at: [7.7, -10.2], actors: ["ChainLinkFenceStraight", "PipesSmallLong"], scale: .83 },
    { at: [8.6, -4.5], actors: ["SpacePlatformCautionLights", "Floodlight"], scale: .88 },
    { at: [-9.7, 3.65], actors: ["SpacePlatformCautionLights", "Crate"], scale: .85 },
    { at: [1.8, -9.7], actors: ["Crate", "BraxisAlphaBarrels"], scale: .91 },
    { at: [10.7, 1.8], actors: ["BraxisAlphaBarrels", "Crate"], scale: .8 },
  ], p => ground(p, 2, .24) && units.every(unit => Math.hypot(unit.x - p.x, unit.y - p.y) > unit.radius + 1.05));
  if (!mainRoad || mainRoad.length < 24) return { workYard, depotLane, waysides, passages, paint, groups };
  const roadEdge = (p: Point2) => Math.min(...layout.routes.map(road => routeEdgeDistance(p, road)));
  const free = (p: Point2, maxSlope = .46) => ground(p, 1, maxSlope) && jungleSiteClearance(sites, p) > .7 && reserved(p) > .8 &&
    !structures.pools.some(pool => poolOverlaps(pool, p, .6));
  const seed = seedFor(spec.seed, "expedition road features");
  const junction = mainRoad.from === site.zone ? mainRoad.to : mainRoad.from;
  for (const [role, preferred] of [["service-stop", .34], ["wayside-ruin", .73]] as const) {
    const fits: (Wayside & { axis: Point2; score: number })[] = [];
    const approaches = role === "service-stop" ? [mainRoad] : [mainRoad, ...layout.routes.filter(road =>
      road !== mainRoad && road.kind === "road" && road.length >= 17 && (road.from === junction || road.to === junction))];
    for (const road of approaches) for (
      let progress = Math.max(.17, preferred - .22); progress <= Math.min(.94, preferred + .15); progress += .024
    ) {
      const along = road.length * (road.to === junction ? progress : 1 - progress);
      const segment = road.segments.find(s => s.offset + s.length >= along);
      if (!segment) continue;
      const tangent = { x: segment.dx / segment.length, y: segment.dy / segment.length };
      const join = offset(segment.from, tangent, along - segment.offset);
      for (const side of [-1, 1]) for (const setback of [6.5, 7.6, 9.2, 11.1, 13.2]) for (const size of [1, .83, .68]) {
        const toward = { x: -tangent.y * side, y: tangent.x * side };
        const center = offset(join, toward, setback);
        if (waysides.some(other => Math.hypot(other.center.x - center.x, other.center.y - center.y) < 9.6)) continue;
        const area = apron(center, tangent, 9.5 * size, 6.3 * size);
        const access = [join, offset(center, toward, -2.4 * size)];
        const samples = [-3.6, 0, 3.6].flatMap(a => [-2.2, 0, 2.2].map(b => offset(center, tangent, a * size, b * size)));
        const via = Array.from({ length: 8 }, (_, i) => offset(join, toward, (setback - 2.4 * size) * i / 7));
        if ([...area.points, ...samples].some(p => !free(p) || roadEdge(p) < .65) ||
            via.some(p => !free(p, .63)) || layout.zones.some(zone => Math.hypot(zone.center.x - center.x, zone.center.y - center.y) < 5.9)) continue;
        fits.push({ role, center, join, area, access, axis: tangent,
          score: 2.9 * size - 7 * Math.abs(progress - preferred) - .07 * setback - (road === mainRoad ? 0 : .8) +
            .42 * valueNoise(center.x / 7, center.y / 7, seed) });
      }
    }
    const selected = fits.sort((a, b) => b.score - a.score)[0];
    if (!selected) continue;
    const { center, area, access, axis } = selected;
    waysides.push({ role, center, area, access, join: selected.join });
    passages.push(access);
    const ruins = role === "wayside-ruin";
    strip(access, 2.5, ruins ? "BelShirDirtLight" : "BelShirDirtDark", .81, .90);
    paintGround(area, ruins ? "BelShirBricksSmall" : "BelShirDirtDark", .96, .72);
    strip([offset(center, axis, -2.85), offset(center, axis, 2.85)], 2.8,
      ruins ? "BelShirBricksLarge" : "BelShirSmallTiles", .89, .53);
    slots("jungle-" + role, center, axis, Math.atan2(axis.y, axis.x), ruins ? [
      { at: [-1.9, 1.25], actors: ["TempleSpout", "TempleColumn"], scale: .78 },
      { at: [2.4, -.95], actors: ["TempleWall45", "TempleDebris"], scale: .7 },
      { at: [-2.65, -1.65], actors: ["TempleBricksLarge", "TempleBricks"], scale: .7 },
      { at: [2.15, 1.6], actors: ["TempleColumn", "TempleDebris"], scale: .72 },
    ] : [
      { at: [-2.4, 1.1], actors: ["WaterTankTall", "SupplyTanks"], scale: .89 },
      { at: [2.5, -1.2], actors: ["PipesStack", "Crate"], scale: .85 },
      { at: [-2.35, -1.65], actors: ["BraxisAlphaBarrels", "Crate"], scale: .83 },
      { at: [2.35, 1.45], actors: ["Floodlight", "SpacePlatformCautionLights"], scale: .85 },
    ], p => free(p) && areaDistance(area, p) > -.35 &&
      segmentDistance(p, access[0], access[1]) > 1.15 && roadEdge(p) > 1.15);
  }
  return { workYard, depotLane, waysides, passages, paint, groups };
}
