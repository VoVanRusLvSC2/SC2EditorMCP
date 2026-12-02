import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import { areaDistance, segmentDistance } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { poolOverlaps } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";
import { fitJungleEconomy, jungleInteriorRoute, type JungleInterior, type JungleUnit } from "./jungleEconomy.js";

type Rectangle = Extract<TerrainArea, { type: "rectangle" }>;
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Role = NonNullable<WorldSpec["zones"][number]["jungleSite"]>;
type Direction = "north" | "south" | "east" | "west";
type BaseContour = "camp" | "courts" | "shoulder";
const axes = [
  { forward: { x: 0, y: 1 }, rampUp: "north" },
  { forward: { x: 1, y: 0 }, rampUp: "east" },
  { forward: { x: 0, y: -1 }, rampUp: "south" },
  { forward: { x: -1, y: 0 }, rampUp: "west" },
] as const satisfies readonly { forward: Point2; rampUp: Direction }[];

type Site = {
  zone: string; role: Role; center: Point2; forward: Point2; entrance: Point2; apron: Point2;
  rampUp: Direction; elevated: boolean; bounds: Rectangle; deck: Rectangle[]; halfWidth: number; halfDepth: number;
  economy?: JungleUnit[];
  cliff?: { id: string; index: number };
  interior?: JungleInterior;
  forecourt?: { area: Polygon; width: number; length: number };
};

function offset(p: Point2, axis: Point2, along: number, side = 0): Point2 {
  return { x: p.x + along * axis.x - side * axis.y, y: p.y + along * axis.y + side * axis.x };
}

function rect(a: Point2, b: Point2): Rectangle {
  return { type: "rectangle", minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
    minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}

export function jungleRampPoint(site: Pick<Site, "entrance" | "forward">, along: number, side = 0) {
  return offset(site.entrance, site.forward, along, side);
}

function roomForInnerCourt(halfWidth: number, halfDepth: number) {
  return halfWidth >= 16 && halfDepth >= 16 && halfWidth * halfDepth >= 320;
}

function siteDeck(center: Point2, axis: Point2, role: Role, width: number, depth: number, contour?: BaseContour) {
  const row = (start: number, end: number, left: number, right: number) =>
    rect(offset(center, axis, start, left), offset(center, axis, end, right));
  const neck = Math.min(6, width - 2);
  if (contour) {
    const major = role === "garrison" && roomForInnerCourt(width, depth);
    const largeCamp = role === "expedition" && width >= 15 && depth >= 13;
    const slices: { start: number; end: number; left: number; right: number }[] = [];
    for (let start = -depth; start < depth; start += 2) {
      const fromGate = start + depth, fromBack = depth - start;
      const interior = (start + 1) / depth;
      let left = -width, right = width;
      if (fromGate === 0) {
        left = -neck;
        right = neck;
      } else if (fromGate <= 4 || major && fromGate === 6) {
        const taper = fromGate / 2;
        left += major ? [0, 10, 8, 4][taper] : largeCamp ? [0, 8, 6][taper] : taper === 1 ? 6 : 2;
        right -= major ? [0, 8, 6, 2][taper] : largeCamp ? [0, 6, 4][taper] : taper === 1 ? 4 : 2;
      } else if (fromBack === 2) {
        left += major ? contour === "shoulder" ? 10 : 8 : largeCamp ? 8 : contour === "shoulder" ? 6 : 4;
        right -= major || largeCamp ? 6 : 2;
      } else {
        // The work courts are cut into the landward side. The outward side
        // stays continuous around the mineral arc and the rear gas shelf.
        if (contour === "courts") {
          if (interior > -.49 && interior < -.04) left += width >= 16 ? 8 : 4;
          if (interior > .61) left += major ? 6 : 4;
          if (interior < -.52) right -= 2;
          if (major && interior > .65 && interior < .82) right -= 2;
        }
        if (contour === "shoulder") {
          if (interior > .27 && interior < .71) left += 8;
          if (interior < -.39) left += major ? 4 : 2;
          if (interior > .51 || interior < -.52) right -= major ? 4 : 2;
        }
        if (contour === "camp") {
          if (interior > -.19 && interior < .36) left += 6;
          if (interior > .58 || interior < -.52) right -= 2;
        }
        if (interior >= .05 && interior <= .51) right += width >= 16 && contour === "shoulder" ? 4 : 2;
      }
      const prior = slices.at(-1);
      if (prior?.left === left && prior.right === right) prior.end = start + 2;
      else slices.push({ start, end: start + 2, left, right });
    }
    return slices.map(slice => row(slice.start, slice.end, slice.left, slice.right));
  }
  const economic = role === "expedition" || role === "garrison";
  const gallery = role === "sanctuary";
  const wing = economic && width >= 8 ? 2 : 0;
  return [
    row(-depth, -depth + 2, -neck, neck),
    row(-depth + 2, -depth + 4, -width + (width >= 8 ? 2 : 0), width - (width >= 8 ? 2 : 0)),
    row(-depth + 4, 0, -width, width),
    row(0, depth - 2, -width, width + wing),
    row(depth - 2, depth, -width + (gallery ? 4 : 2), width + wing - 2),
  ];
}

const deckDistance = (deck: readonly Rectangle[], point: Point2) =>
  Math.max(...deck.map(row => areaDistance(row, point)));

function deckOutline(deck: readonly Rectangle[], axis: Point2) {
  const project = (x: number, y: number) => ({ x: x * axis.x + y * axis.y, y: y * axis.x - x * axis.y });
  const rows = deck.map(r => rect(project(r.minX, r.minY), project(r.maxX, r.maxY)));
  const perimeter = [
    ...rows.flatMap(row => [{ x: row.minX, y: row.minY }, { x: row.maxX, y: row.minY }]),
    ...rows.reverse().flatMap(row => [{ x: row.maxX, y: row.maxY }, { x: row.minX, y: row.maxY }]),
  ].filter((p, i, points) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  return { type: "polygon" as const, points: perimeter.map(p => offset({ x: 0, y: 0 }, axis, p.x, p.y)) };
}

export function fitJungleSites(spec: WorldSpec, layout: WorldLayout, structures: Structures) {
  const bounds = spec.playableBounds ?? { left: 0, right: spec.width, bottom: 0, top: spec.height };
  const sites: Site[] = [];
  let garrisons = 0;
  for (const zone of layout.zones) {
    const role = zone.jungleSite;
    if (!role) continue;
    const elevated = role !== "ruins";
    const requested = zone.jungleBaseSize;
    const contour = requested ? role === "expedition" ? "camp" : garrisons++ % 2 === 0 ? "courts" : "shoulder" : undefined;
    const sizes = requested ? [[requested.width / 2, requested.depth / 2]] : role === "sanctuary" ? [[12, 10], [10, 8], [8, 8]] :
      role === "ruins" ? [[10, 8], [8, 6], [6, 6]] : [[12, 10], [10, 8], [8, 8], [8, 6], [6, 6]];
    const interior: JungleInterior | undefined = requested && role === "garrison" && roomForInnerCourt(requested.width / 2, requested.depth / 2)
      ? { center: { x: requested.depth / 2 - 7.5, y: contour === "courts" ? .45 : 1.6 }, halfLength: 2.5, halfWidth: 2.4 }
      : undefined;
    const economy = requested && (role === "expedition" || role === "garrison") ? (() => {
      const [width, depth] = sizes[0];
      const deck = siteDeck({ x: 0, y: 0 }, { x: 1, y: 0 }, role, width, depth, contour);
      const outline = deckOutline(deck, { x: 1, y: 0 });
      return fitJungleEconomy(role, width, depth, point => areaDistance(outline, point), interior);
    })() : undefined;
    const distances = requested ? [requested.depth / 2 + 8, requested.depth / 2 + 12, requested.depth / 2 + 16] : [12, 14, 16, 18, 20];
    const offsets = requested ? [0, -5, 5, -10, 10, -15, 15] : [0, -4, 4, -8, 8];
    const candidates: { site: Site; score: number }[] = [];
    for (const { forward, rampUp } of axes) {
      for (const distance of distances) {
        for (const sideOffset of offsets) for (const [halfWidth, halfDepth] of sizes) {
          const p = offset(zone.center, forward, distance, sideOffset);
          const center = { x: Math.round(p.x / 2) * 2, y: Math.round(p.y / 2) * 2 };
          const deck = siteDeck(center, forward, role, halfWidth, halfDepth, contour);
          const footprint = { type: "rectangle" as const,
            minX: Math.min(...deck.map(row => row.minX)), maxX: Math.max(...deck.map(row => row.maxX)),
            minY: Math.min(...deck.map(row => row.minY)), maxY: Math.max(...deck.map(row => row.maxY)) };
          const entrance = offset(center, forward, -halfDepth - 2, 1);
          const apron = offset(entrance, forward, -4);
          const site: Site = { zone: zone.id, role, center, forward, entrance, apron, rampUp, elevated,
            bounds: footprint, deck, halfWidth, halfDepth, ...(economy ? { economy } : {}), ...(interior ? { interior } : {}) };
          if (!economy && jungleSiteUnits([site]).some(unit =>
            [unit, offset(unit, forward, unit.radius), offset(unit, forward, -unit.radius),
              offset(unit, forward, 0, unit.radius), offset(unit, forward, 0, -unit.radius)]
              .some(p => deckDistance(deck, p) < 0))) continue;
          const approach = Array.from({ length: 7 }, (_, i) => ({
            x: zone.center.x + (apron.x - zone.center.x) * i / 6,
            y: zone.center.y + (apron.y - zone.center.y) * i / 6,
          }));
          const checks = [apron];
          for (let y = footprint.minY; y <= footprint.maxY; y += 2)
            for (let x = footprint.minX; x <= footprint.maxX; x += 2)
              if (deckDistance(deck, { x, y }) >= 0) checks.push({ x, y });
          const border = (p: Point2) => Math.min(p.x - bounds.left, bounds.right - p.x, p.y - bounds.bottom, bounds.top - p.y);
          const margins = checks.map(p => Math.min(
            border(p),
            ...layout.routes.map(route => routeEdgeDistance(p, route) + (p === apron ? 5 : 0)),
            ...layout.zones.filter(peer => peer.id !== zone.id).map(peer => Math.hypot(peer.center.x - p.x, peer.center.y - p.y) - 3),
            ...sites.map(site => Math.min(-deckDistance(site.deck, p), segmentDistance(p, site.apron, site.center) - 3)),
          ));
          const clearance = Math.min(...margins);
          if (clearance < 2.3 || [...checks, ...approach].some(p =>
            structures.pools.some(pool => poolOverlaps(pool, p, 3)))) continue;
          const wetDistance = Math.min(20, ...structures.pools.map(pool =>
            -areaDistance(pool.outline ?? pool.bounds, center)));
          const noise = (seedFor(spec.seed, zone.id + "/" + rampUp) >>> 0) / 0xffffffff;
          if (interior) fitForecourt(site, sites, bounds, structures);
          const score = Math.min(6, clearance) + .79 * halfWidth + .59 * halfDepth - .42 * distance
            - .13 * Math.abs(sideOffset) + .25 * noise
            + Math.min(12, border(center) - Math.max(halfWidth, halfDepth)) * .23
            + (site.forecourt ? 2.8 : 0)
            - (role === "ruins" ? .14 * wetDistance : 0);
          candidates.push({ score, site });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates[0]) throw Error("WORLD_JUNGLE_SITE_CLEARANCE: " + zone.id + "/" + role);
    sites.push(candidates[0].site);
  }
  for (const site of sites) if (site.economy) fitForecourt(site, sites, bounds, structures);
  return sites;
}

function fitForecourt(site: Site, sites: readonly Site[],
  bounds: { left: number; right: number; bottom: number; top: number }, structures: Structures) {
  delete site.forecourt;
  const major = site.halfWidth >= 16 && site.halfDepth >= 16;
  for (const [width, length] of major ? [[12, 9], [10, 7], [8, 6]] : [[10, 7], [8, 6]]) {
    const points = [[-2.6, -2.5], [-4.4, -width * .5], [-length + 1.4, -width * .5],
      [-length, -width * .26], [-length, width * .24], [-length + 1.4, width * .55],
      [-4.5, width * .53], [-2.6, 3]].map(([along, side]) =>
      offset(site.entrance, site.forward, along, side));
    const edge = points.flatMap((p, i) => {
      const q = points[(i + 1) % points.length];
      return [p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }];
    });
    if (edge.some(p => p.x < bounds.left + 2 || p.y < bounds.bottom + 2 ||
        p.x > bounds.right - 2 || p.y > bounds.top - 2 ||
        structures.pools.some(pool => poolOverlaps(pool, p, 2)) ||
        sites.some(other => other !== site && (-deckDistance(other.deck, p) < 2.9 ||
          segmentDistance(p, other.apron, other.center) < 3 ||
          (other.forecourt && areaDistance(other.forecourt.area, p) > -1.75))))) continue;
    site.forecourt = { area: { type: "polygon", points }, width, length };
    break;
  }
}

export function jungleSiteClearance(sites: readonly Site[], point: Point2) {
  return Math.min(...sites.map(site => Math.min(
    -deckDistance(site.deck, point),
    segmentDistance(point, site.apron, site.center) - 2.3,
    site.forecourt ? -areaDistance(site.forecourt.area, point) : Infinity,
  )));
}

export function jungleReservoirs(structures: Structures) {
  return structures.pools.filter(pool => pool.shape === "reservoir");
}

export function jungleReservoirProps(structures: Structures) {
  return jungleReservoirs(structures).flatMap(pool => {
    const { minX, maxX, minY, maxY } = pool.bounds;
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    return [
      { x: minX + 2.5, y: maxY + 1.85, actor: "TempleWall90", scale: .62, rotation: 0 },
      { x: midX, y: maxY + 2.05, actor: "TempleSpout", scale: .87, rotation: Math.PI },
      { x: maxX - 2.5, y: maxY + 1.85, actor: "TempleWall90", scale: .62, rotation: 0 },
      { x: midX - 3.45, y: minY - 1.85, actor: "TempleWall90", scale: .64, rotation: Math.PI },
      { x: midX + 3.45, y: minY - 1.85, actor: "TempleWall90", scale: .64, rotation: Math.PI },
      { x: minX - 1.85, y: midY + 2.5, actor: "TempleWall90", scale: .64, rotation: Math.PI / 2 },
      { x: maxX + 1.85, y: midY - 2.5, actor: "TempleWall90", scale: .64, rotation: -Math.PI / 2 },
    ].map(prop => ({ ...prop, role: "jungle-site" }));
  });
}

export function sculptJungleSites(state: TerrainState, spec: WorldSpec, layout: WorldLayout, sites: readonly Site[], cliffSet: number) {
  const sets = state.descriptor.cliffSets;
  const masonry = sets.find(entry => entry.name === "BelShirCliff1");
  const natural = sets.find(entry => Number(entry.i) === cliffSet);
  for (const site of sites) {
    const { bounds, apron, center, forward, entrance } = site;
    const origin = layout.zones.find(zone => zone.id === site.zone)!.center;
    const grade = (p: Point2) => {
      const pad = 1 - smoothstep(-deckDistance(site.deck, p) / 3.5);
      const lead = 1 - smoothstep((Math.min(segmentDistance(p, origin, apron), segmentDistance(p, apron, center)) - 2.1) / 2.6);
      const court = site.forecourt ? 1 - smoothstep(-areaDistance(site.forecourt.area, p) / 2.8) : 0;
      return Math.max(pad, lead, court);
    };
    const court = site.forecourt?.area.points ?? [];
    const minX = Math.max(0, Math.floor(Math.min(bounds.minX, origin.x, ...court.map(p => p.x))) - 5);
    const maxX = Math.min(spec.width, Math.ceil(Math.max(bounds.maxX, origin.x, ...court.map(p => p.x))) + 5);
    const minY = Math.max(0, Math.floor(Math.min(bounds.minY, origin.y, ...court.map(p => p.y))) - 5);
    const maxY = Math.min(spec.height, Math.ceil(Math.max(bounds.maxY, origin.y, ...court.map(p => p.y))) + 5);
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const weight = grade({ x, y });
        if (!weight) continue;
        const old = state.heights.z(x, y);
        state.sync!.delta(x, y, state.heights.setZ(x, y, old + weight * (4 - old)) - old);
      }
    if (!site.elevated) continue;
    // Protoss garrisons sit on temple retaining walls even when built as small forts.
    const chosen = site.role === "garrison" || site.role === "sanctuary" ? masonry ?? natural : natural;
    const siteCliff = chosen ? Number(chosen.i) : cliffSet;
    if (chosen) site.cliff = { id: chosen.name, index: siteCliff };
    for (const area of site.deck)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: siteCliff } });
    editNativeGeometry(state, {
      op: "ramp.create", parameters: { center: entrance, direction: site.rampUp, lowerLevel: 1, cliffSet: siteCliff },
    });
    const top = offset(entrance, forward, 4);
    const approach = state.heights.sample(apron), landing = state.heights.sample(top);
    if ((approach.mask & 255) !== 1 || (landing.mask & 255) !== 2 ||
        Math.abs(landing.height - approach.height - 2) > .12)
      throw Error("WORLD_JUNGLE_SITE_BAD_RAMP: " + site.zone);
    if (site.economy) for (const unit of jungleSiteUnits([site])) {
      const { radius } = unit;
      const samples = [unit, offset(unit, forward, radius), offset(unit, forward, -radius),
        offset(unit, forward, 0, radius), offset(unit, forward, 0, -radius)];
      if (samples.some(point => Math.abs(state.heights.sample(point).height - landing.height) > .04))
        throw Error("WORLD_JUNGLE_BASE_UNLEVEL_FOOTPRINT: " + site.zone + "/" + unit.catalogId);
    }
  }
}

export function jungleSitePaint(layout: WorldLayout, sites: readonly Site[]): TerrainOperation[] {
  return sites.flatMap(site => {
    const { role, center, deck, forward, halfWidth, halfDepth } = site;
    const zone = layout.zones.find(zone => zone.id === site.zone)!;
    const origin = zone.center;
    const apron: TerrainOperation = { op: "texture.blend",
      texture: role === "sanctuary" || role === "garrison" && site.forecourt ? "BelShirSmallTiles" : "BelShirDirtLight",
      area: { type: "corridor", width: 4.5, points: [origin, site.apron, site.entrance, center] },
      strength: .85, edgeBlend: 1.25 };
    const core = zone.materials?.ground ?? (role === "expedition" ? "BelShirDirtDark" : "BelShirBricksSmall");
    const slab = role === "ruins" ? "BelShirSmallTiles" : "BelShirBricksLarge";
    const base: TerrainOperation[] = (site.economy ? [deckOutline(deck, forward)] : deck).map(area => ({ op: "texture.blend", area, texture: core,
      strength: role === "sanctuary" ? .96 : .86, edgeBlend: role === "sanctuary" ? .65 : 1.65 }));
    const detail: TerrainOperation[] = role === "expedition" ? [] : [
      { op: "texture.blend", texture: slab, strength: .92, edgeBlend: .62,
        area: rect(offset(center, forward, -halfDepth + 2, -2.25), offset(center, forward, halfDepth - 1, 2.25)) },
      { op: "texture.blend", texture: slab, strength: .84, edgeBlend: .85,
        area: rect(offset(center, forward, halfDepth - 4, -halfWidth + 2), offset(center, forward, halfDepth - 1, halfWidth - 2)) },
      { op: "texture.blend", texture: "BelShirBrush", strength: .58, edgeBlend: 1.1,
        area: { type: "circle", center: offset(center, forward, .5, halfWidth - 2.2), radius: 3.4 } },
    ];
    return site.economy ? [...base, ...detail, apron, ...baseYardPaint(site)] :
      [...sanctuaryApproach(layout, site), apron, ...base, ...detail];
  }).concat(sites.filter(site => site.elevated).flatMap((site): TerrainOperation[] => {
    const terran = site.role === "expedition";
    const strip = (from: number, to: number, width: number, texture: string, strength: number, edgeBlend: number): TerrainOperation =>
      ({ op: "texture.blend", area: rect(jungleRampPoint(site, from, -width / 2), jungleRampPoint(site, to, width / 2)),
        texture, strength, edgeBlend });
    return [
      strip(-6.3, 5.3, 6.2, terran ? "BelShirDirtDark" : "BelShirBricksLarge", .89, .78),
      strip(-4.4, 4.2, 4.15, terran ? "BelShirDirtLight" : "BelShirBricksSmall", .95, .42),
      strip(-3.85, -3.1, 4.25, "BelShirSmallTiles", .94, .26),
      strip(2.85, 3.64, 4.25, "BelShirSmallTiles", .94, .26),
    ];
  }));
}

function baseYardPaint(site: Site): TerrainOperation[] {
  if (!site.economy) return [];
  const terran = site.role === "expedition";
  const ground: TerrainOperation[] = [];
  const paint = (area: TerrainArea, texture: string, strength: number, edgeBlend: number) =>
    ground.push({ op: "texture.blend", area, texture, strength, edgeBlend });
  if (site.interior) {
    const { center, forward, halfDepth, interior } = site;
    const world = (p: Point2) => offset(center, forward, p.x, p.y);
    const court = (l: number, w: number): Polygon => ({ type: "polygon", points: [
      [-l, -.58*w], [-.62*l, -w], [.62*l, -w], [l, -.62*w],
      [l, .60*w], [.62*l, w], [-.64*l, w], [-l, .60*w],
    ].map(([x, y]) => world({ x: x + interior.center.x, y: y + interior.center.y })) });
    const route = jungleInteriorRoute(halfDepth, interior).map(world);
    paint({ type: "corridor", points: route, width: 3.8 }, "BelShirBricksSmall", .90, .73);
    paint({ type: "corridor", points: route, width: 2.5 }, "BelShirSmallTiles", .89, .58);
    paint(court(interior.halfLength + .55, interior.halfWidth + .55), "BelShirBricksLarge", .95, .68);
    paint(court(interior.halfLength - .9, interior.halfWidth - .9), "BelShirGrassDark", .78, .67);
    paint({ type: "circle", center: world({ x: -halfDepth + 9, y: 1 }), radius: 4.1 }, "BelShirBricksLarge", .92, .64);
  }
  if (site.forecourt) {
    paint(site.forecourt.area, terran ? "BelShirDirtDark" : "BelShirBricksSmall", .89, 1.38);
    paint({ type: "corridor", width: 4.6, points: [
      offset(site.entrance, site.forward, 1), offset(site.entrance, site.forward, -site.forecourt.length + .3),
    ] }, terran ? "BelShirDirtLight" : "BelShirBricksLarge", .77, 1.08);
  }
  const units = jungleSiteUnits([site]);
  const workshops = units.filter(unit => ["Barracks", "Factory", "EngineeringBay", "Armory", "Gateway",
    "Stargate", "Forge", "RoboticsFacility"].includes(unit.catalogId));
  const workshopTexture = terran ? "BelShirSmallTiles" : "BelShirBricksLarge";
  for (const unit of workshops) paint({ type: "circle", center: unit, radius: unit.radius + 1.4 },
    workshopTexture, terran ? .62 : .54, 1.25);
  const approach = offset(site.entrance, site.forward, 7.5);
  const first = workshops.reduce<JungleUnit | undefined>((best, unit) => !best ||
    Math.hypot(unit.x - approach.x, unit.y - approach.y) < Math.hypot(best.x - approach.x, best.y - approach.y) ? unit : best, undefined);
  if (first) paint({ type: "corridor", width: 3.4, points: [approach, first] },
    terran ? "BelShirDirtLight" : "BelShirSmallTiles", .62, .95);
  const minerals = units.filter(unit => unit.catalogId === "MineralField");
  if (minerals.length > 1) paint({ type: "corridor", width: 5.1, points: minerals },
    terran ? "BelShirDirtLight" : "BelShirBrush", .86, 1.5);
  return ground;
}

function sanctuaryApproach(layout: WorldLayout, site: Site): TerrainOperation[] {
  if (site.role !== "sanctuary") return [];
  const road = layout.routes.find(route => route.surfaceClass === "main" &&
    (route.from === site.zone || route.to === site.zone));
  if (!road) return [];
  const points = road.from === site.zone ? road.points : [...road.points].reverse();
  const approach = [points[0]];
  let remaining = Math.min(25, road.length * .74);
  for (const point of points.slice(1)) {
    const last = approach.at(-1)!;
    const length = Math.hypot(point.x - last.x, point.y - last.y);
    if (length <= .001) continue;
    const share = Math.min(1, remaining / length);
    approach.push({ x: last.x + (point.x - last.x) * share, y: last.y + (point.y - last.y) * share });
    remaining -= length;
    if (remaining <= 0) break;
  }
  if (approach.length < 2) return [];
  // The worn approach starts in the forest and consolidates into masonry near the gate.
  const apron = approach.slice(0, Math.max(2, Math.ceil(approach.length * .52)));
  return [
    { op: "texture.blend", texture: "BelShirSmallTiles", strength: .78, edgeBlend: 1.65,
      area: { type: "corridor", width: 5.5, points: approach } },
    { op: "texture.blend", texture: "BelShirBricksSmall", strength: .74, edgeBlend: 1.35,
      area: { type: "corridor", width: 5.1, points: apron } },
    { op: "texture.blend", texture: "BelShirBricksLarge", strength: .86, edgeBlend: .68,
      area: { type: "corridor", width: 4, points: approach.slice(0, 2) } },
  ];
}

export function jungleSiteProps(sites: readonly Site[]) {
  return sites.flatMap(site => {
    const { center, forward: axis, role, halfWidth, halfDepth } = site;
    const bearing = Math.atan2(axis.y, axis.x);
    const prop = (actor: string, along: number, side: number, scale: number, angle = 0) => ({
      ...offset(center, axis, along, side), actor, scale, rotation: bearing + angle, role: "jungle-site",
    });
    const courtProps = site.interior ? [
      prop("TempleStatue", site.interior.center.x + 1.45, site.interior.center.y + 1.3, .82, -Math.PI / 2),
      prop("TempleColumn", site.interior.center.x - 1.75, site.interior.center.y + 1.9, .79),
      prop("BelShirFoliage", site.interior.center.x + 1.6, site.interior.center.y - 1.62, .72),
    ] : [];
    if (site.forecourt) {
      const { width } = site.forecourt;
      const gate = (actor: string, along: number, side: number, scale: number, angle = 0) => ({
        ...offset(site.entrance, axis, along, side), actor, scale, rotation: bearing + angle, role: "jungle-site",
      });
      if (role === "garrison") return [...[-1, 1].flatMap(sign => [
        gate("TempleColumn", -5.35, (width * .5 - .35) * sign, .78),
        gate("TempleWall90", -6.65, width * .5 * sign, .67),
        gate("TempleBricks", -4.6, (width * .5 + .35) * sign, .71, sign * .3),
        prop("TempleWall45", halfDepth - 5.1, (halfWidth - 2.8) * sign, .72, sign * .7),
      ]), ...courtProps];
      if (role === "expedition") return [
        gate("NewFolsomSandbags", -5.15, -width / 2 + .45, .76, Math.PI / 2),
        gate("Floodlight", -6.1, width / 2 - .4, .82, Math.PI),
        gate("SpacePlatformBarrier", -5.4, width / 2 + .4, .7),
        prop("WaterTankTall", halfDepth - 5.15, -halfWidth + 2.35, .67),
        prop("Crate", -3, -halfWidth + 2, .76, .4),
        prop("BraxisAlphaBarrels", 4.2, halfWidth - 6, .73),
      ];
    }
    if (site.economy && role === "garrison") return courtProps;
    if (role === "expedition") return [
      prop("ChainLinkFenceStraight", .7, -halfWidth + 1.2, .73, Math.PI / 2),
      prop("NewFolsomSandbags", -3.55, -halfWidth + 1.25, .78, .12),
      prop("Floodlight", -2.75, 3, .84, .35),
      prop("Crate", 3.8, halfWidth - 1.65, .79, .15),
      prop("BraxisAlphaBarrels", -1, halfWidth - 1.15, .78),
      prop("BraxisAlphaBarrels", 3.8, -halfWidth + 1.2, .67),
      prop("BelShirFoliage", 3.6, halfWidth - 1.15, .83, 1.8),
    ];
    const side = halfWidth - 2;
    const paired = [1, -1].flatMap(sign => [
      prop("TempleColumn", -halfDepth + 3, 3.55 * sign, role === "sanctuary" ? 1.15 : .83),
      prop("TempleStatue", halfDepth - 2.6, side * sign, role === "sanctuary" ? .93 : .69, -sign * .22),
      prop("TempleBricksLarge", -.6, side * sign, .94, sign * .19),
      prop("TempleBricks", 1.9, (side + .65) * sign, .89, sign * .38),
      prop("TempleDebris", -2, (side + .9) * sign, .83, sign * .62),
      prop("Vines", 2.7, (side + 1) * sign, .78, sign * 1.1),
      prop("BelShirFoliage", -3.5, (side + 1.6) * sign, .83, sign * 1.8),
    ]);
    const walls = [1, -1].flatMap(sign => [
      prop("TempleWall90", -1.7, (side - .45) * sign, .62, Math.PI / 2),
      prop("TempleWall45", 2.55, (side - .3) * sign, .65, sign * .7),
    ]);
    return role === "sanctuary"
      ? [prop("TempleGate", halfDepth - 3.4, side - .65, .82), ...walls, ...paired]
      : [prop("TempleSpout", halfDepth - 2.8, -3.4, .82, .26), ...walls, ...paired];
  });
}

export function jungleSiteUnits(sites: readonly Site[]) {
  return sites.flatMap(({ center, forward, role, halfWidth, halfDepth, economy }) => {
    const unit = (catalogId: string, owner: number, radius: number, along: number, side = 0) => ({
      catalogId, owner, radius, ...offset(center, forward, along, side),
    });
    const wide = halfWidth >= 10 && halfDepth >= 8;
    if (economy) return economy.map(({ catalogId, owner, radius, x, y }) =>
      unit(catalogId, owner, radius, x, y));
    if (role === "expedition") return [
      unit("CommandCenter", 1, 3.0, 1.35),
      unit("SupplyDepot", 1, 1.75, wide ? -halfDepth + 4 : -2.05, wide ? -halfWidth + 3.05 : -4.2),
      unit("VespeneGeyser", 0, 1.75, wide ? halfDepth - 3.3 : 2.7, wide ? -halfWidth + 3.2 : -4.55),
      ...(wide ? [unit("Barracks", 1, 2.05, .2, -halfWidth + 2.5)] : []),
      unit("SCV", 1, .55, -2.5, 2.9),
      unit("SCV", 1, .55, -2.45, 4.35),
      ...[-1.1, .6, 2.3, 3.9].map((along, i) =>
        unit("MineralField", 0, .7, along, (wide ? halfWidth - 2.85 : 4.1) + (i === 1 || i === 2 ? .85 : 0))),
    ];
    if (role === "garrison") return [
      unit("Nexus", 2, 2.85, 1),
      unit("Pylon", 2, 1.35, -3.3, -4.2),
      unit("PhotonCannon", 2, 1.45, -3.3, 4),
      unit("VespeneGeyser", 0, 1.6, wide ? halfDepth - 3.05 : 3, wide ? -halfWidth + 3.05 : -4.45),
      ...(wide ? [unit("Gateway", 2, 2.15, .25, -halfWidth + 2.7)] : []),
      unit("Probe", 2, .5, -2.6, 2.6),
      ...[-1.2, .65, 2.3].map((along, i) =>
        unit("MineralField", 0, .7, along, (wide ? halfWidth - 2.9 : 4.6) + (i === 1 ? .55 : 0))),
    ];
    if (role === "ruins") return [unit("XelNagaTower", 0, 2.2, 1, 1.1)];
    if (role === "sanctuary") return [unit("XelNagaTower", 0, 2.2, 3.5, -.85)];
    return [];
  });
}
