import { areaDistance, valueNoise } from "../terrain/geometry.js";
import { campaignPoolShape, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { fitTarsonisCanal } from "./tarsonisCanals.js";
import { railClearWidth, railDistance } from "./railways.js";
import { freightSiteClearance } from "./freightArchitecture.js";

import { railDistrictScenes } from "./railDistrictScenes.js";

const cityCorners = [
  { id: "southwest", east: false, north: false },
  { id: "southeast", east: true, north: false },
  { id: "northwest", east: false, north: true },
  { id: "northeast", east: true, north: true },
] as const;

function cornerCoordinates(spec: WorldSpec, corner: typeof cityCorners[number], x: number, y: number) {
  return { x: corner.east ? spec.width - x : x, y: corner.north ? spec.height - y : y };
}

/** Flooded service cuts fit the spaces left between the city rim and the transport corridors. */
export function tarsonisRunoffPools(spec: WorldSpec, layout: WorldLayout): CampaignPool[] {
  const segments = layout.railways?.flatMap(rail => rail.segments) ?? [];
  const seed = seedFor(spec.seed, "tarsonis stormwater");
  const sites: { center: Point2; heading: number; score: number }[] = [];
  const sides = [
    { start: { x: 0, y: 0 }, angle: 0, length: spec.width },
    { start: { x: spec.width, y: 0 }, angle: Math.PI / 2, length: spec.height },
    { start: { x: spec.width, y: spec.height }, angle: Math.PI, length: spec.width },
    { start: { x: 0, y: spec.height }, angle: -Math.PI / 2, length: spec.height },
  ];
  const rotate = (p: Point2, angle: number, along: number, inward: number) => ({
    x: p.x + along * Math.cos(angle) - inward * Math.sin(angle),
    y: p.y + along * Math.sin(angle) + inward * Math.cos(angle),
  });
  const free = (p: Point2) =>
    p.x >= 3 && p.y >= 3 && p.x <= spec.width - 3 && p.y <= spec.height - 3 &&
    railDistance(p, segments) >= railClearWidth + 3 &&
    layout.routes.every(route => routeEdgeDistance(p, route) >= 2.8) &&
    layout.zones.every(zone => Math.hypot(p.x - zone.center.x, p.y - zone.center.y) >=
      (zone.landform && zone.landform !== "plain" ? 22 : zone.artRole ? 10 : 6)) &&
    !layout.zones.some((zone, index) => zone.landform && zone.landform !== "plain" &&
      layout.blocks[Math.floor(p.y / 8) * (spec.width / 8) + Math.floor(p.x / 8)] === index) &&
    !layout.defense?.bases.some(base => areaDistance(base.bounds, p) >= -5) &&
    !layout.interchanges?.some(junction => {
      const dx = p.x - junction.center.x, dy = p.y - junction.center.y;
      const along = dx * Math.cos(junction.heading) + dy * Math.sin(junction.heading);
      const across = dy * Math.cos(junction.heading) - dx * Math.sin(junction.heading);
      return Math.abs(along) < 10.5 && Math.abs(across) < 19 ||
        junction.decks.some(deck => areaDistance(deck, p) >= -3);
    });
  for (const [index, side] of sides.entries()) for (let along = 18; along < side.length - 16; along += 7) {
    const score = valueNoise(along / 11, index * 3, seed);
    const center = rotate(side.start, side.angle, along + 2.5 * score, 12.5 + 2.8 * score);
    if (free(center)) sites.push({ center, heading: side.angle, score });
  }
  // An interior retention basin is optional wherever the surrounding roads leave a pocket.
  for (let y = 28; y < spec.height - 26; y += 10) for (let x = 28; x < spec.width - 26; x += 12) {
    const center = { x, y };
    if (free(center)) sites.push({ center, heading: (seedFor(seed, x + "/" + y) & 1) * Math.PI / 2,
      score: valueNoise(x / 8, y / 8, seed) - .55 });
  }
  const pools: CampaignPool[] = [];
  const channels: CampaignPool[] = [];
  const target = Math.min(8, Math.max(2, Math.round((spec.width + spec.height) / 47)));
  const fit = (choices: typeof sites) => {
    // Search large profiles across the entire corner before accepting a small cut.
    for (const [span, depth] of [[16, 8.5], [12, 6], [9, 5], [7, 4]])
      for (const { center, heading, score } of choices) {
      const corners = [[-1, -.45], [-.72, -1], [.43, -1], [.48, -.57], [.91, -.55],
        [1, .47], [.66, .90], [-.28, 1], [-.89, .64]];
      const halfDepth = Math.max(2.55, depth + score);
      const outline = corners.map(([along, inward]) =>
        rotate(center, heading, along * span, inward * halfDepth));
      const pool = campaignPoolShape({ outline, bankWidth: 2.1 }, seed);
      const samples = [];
      for (let y = pool.bounds.minY - 1; y <= pool.bounds.maxY + 1; y += 1.5)
        for (let x = pool.bounds.minX - 1; x <= pool.bounds.maxX + 1; x += 1.5)
          if (poolOverlaps(pool, { x, y }, 1.8)) samples.push({ x, y });
      if ([...outline, ...samples].every(free) &&
          pools.every(other => Math.hypot(center.x - other.x, center.y - other.y) > 26)) {
          pools.push(pool);
          return pool;
        }
      }
    return undefined;
  };
  if (spec.width >= 96 && spec.height >= 96) for (const corner of cityCorners) {
    const choices: typeof sites = [];
    for (let y = 8; y <= 56; y += 4) for (let x = 8; x <= 56; x += 4) {
      const center = cornerCoordinates(spec, corner, x, y);
      if (!free(center)) continue;
      for (const heading of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
        const score = .62 * valueNoise(center.x / 7, center.y / 8, seed) - .009 * (x + y);
        choices.push({ center, heading, score });
      }
    }
    const basin = fit(choices.sort((a, b) => b.score - a.score));
    if (basin && !corner.north) {
      const span = Math.min(87, Math.floor(spec.width / 2) - 6);
      const canal = fitTarsonisCanal(basin, {
        minX: corner.east ? spec.width - span : 6,
        maxX: corner.east ? spec.width - 6 : span,
        maxY: Math.min(67, Math.floor(spec.height / 2) - 4),
      }, free, seed);
      if (canal) channels.push(canal);
    }
  }
  for (const site of sites.sort((a, b) => b.score - a.score)) {
    if (pools.length >= target) break;
    fit([site]);
  }
  return [...pools, ...channels];
}

function tarsonisZoneAt(spec: WorldSpec, layout: WorldLayout, p: Point2) {
  const x = Math.max(0, Math.min(spec.width / 8 - 1, Math.floor(p.x / 8)));
  const y = Math.max(0, Math.min(spec.height / 8 - 1, Math.floor(p.y / 8)));
  return layout.zones[layout.blocks[y * (spec.width / 8) + x]];
}

/** The canal, marshalling yards and portals read as city; the unmanaged rim grows over. */
function tarsonisRimKind(spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[], p: Point2) {
  const zone = tarsonisZoneAt(spec, layout, p);
  if (zone.biome === "engineered" || zone.materials?.ground === "TarsonisConcrete" ||
      layout.interchanges?.some(junction => Math.hypot(junction.center.x - p.x, junction.center.y - p.y) < 23) ||
      pools.some(pool => pool.channelPoints && poolOverlaps(pool, p, 12))) return "ruins";
  return "woodland";
}

export function tarsonisOpenCrossings(layout: WorldLayout) {
  const selected: { x: number; y: number; radius: number; route: string }[] = [];
  for (const rail of layout.railways ?? []) {
    const target = layout.zones.find(zone => zone.id === rail.interception?.zone)?.center;
    const midpoint = rail.knots[Math.floor(rail.knots.length / 2)];
    const score = (p: Point2) => target ? Math.hypot(p.x-target.x,p.y-target.y) : Math.abs(p.x-midpoint.x);
    const candidate = rail.knots.filter(p =>
      layout.routes.some(route => routeEdgeDistance(p, route) < -.5) &&
      !layout.defense?.bases.some(base => areaDistance(base.bounds, p) > (target ? -6 : -15)) &&
      !layout.interchanges?.some(junction => Math.hypot(junction.center.x - p.x, junction.center.y - p.y) < 29) &&
      selected.every(other => Math.hypot(other.x - p.x, other.y - p.y) > 24)
    ).sort((a,b) => score(a)-score(b))[0];
    if (candidate) selected.push({ x: candidate.x, y: candidate.y, radius: 7.8, route: rail.id });
  }
  return selected;
}

export function tarsonisForwardPosts(layout: WorldLayout) {
  const rails = layout.railways?.flatMap(rail => rail.segments) ?? [];
  return (layout.defense?.bases ?? []).map(base => {
    const choices = base.gates.flatMap(gate => {
      const dx = gate.landing.x - gate.top.x, dy = gate.landing.y - gate.top.y;
      const length = Math.hypot(dx, dy);
      if (length < .1) return [];
      const safe = (p: Point2) => areaDistance(base.bounds, p) < -2.35 &&
        railDistance(p, rails) >= railClearWidth + 3.7 &&
        layout.routes.every(route => routeEdgeDistance(p, route) >= 1.65) &&
        layout.zones.every(zone => zone.id === base.id || Math.hypot(zone.center.x - p.x, zone.center.y - p.y) >= 6);
      return [7, 9.5, 12, 15].flatMap(along => [-5.6, 5.6, -7.3, 7.3, -9.1, 9.1].flatMap(side => {
        const pointAt = (a: number, b: number) => ({
          x: Math.floor(gate.landing.x + (a * dx - b * dy) / length) + .5,
          y: Math.floor(gate.landing.y + (a * dy + b * dx) / length) + .5,
        });
        const anchor = pointAt(along, side);
        const guard = [pointAt(along + 2.8, side), pointAt(along + 2.25, side + Math.sign(side) * 2.2)];
        return [anchor, ...guard].every(safe) ? [{ anchor, guard, gate: gate.center }] : [];
      }));
    });
    return { base: base.id, faction: base.faction, choices };
  });
}

type QuarterLot = {
  corner: typeof cityCorners[number]["id"];
  center: Point2;
  facing: number;
  area: Extract<TerrainArea, { type: "rectangle" }>;
  shore?: Point2;
  outpost?: number;
};

const outpostRecipes = [
  ["BunkerWrecked", "SpacePlatformBarrier", "Floodlight", "ChainLinkFencePost"],
  ["BarracksWrecked", "WreckedVehicles", "RubbleWallCorner", "TarsonisCharger"],
  ["CommandCenterWrecked", "TRaynor01RadarDish", "ChainLinkFenceStraight", "SpacePlatformGenerator"],
  ["GarageLarge", "WreckedCargoTruck", "WaterTank", "BraxisAlphaBarrels"],
  ["PortZionTowerDestroyed", "SpacePlatformGenerator", "Searchlight", "ChainLinkFencePost"],
  ["Garage", "WreckedMule", "PortZionJunkPile", "ChainLinkFenceDiagonal"],
];

export function planTarsonisQuarters(spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[]) {
  if (!spec.railInterchanges || spec.width < 96 || spec.height < 96) return { lots: [], banks: [], blocks: [], railScenes: [] };
  const rails = layout.railways?.flatMap(rail => rail.segments) ?? [];
  const seed = seedFor(spec.seed, "flooded city blocks");
  const keepOut = (p: Point2) => railDistance(p, rails) < railClearWidth + 1.9 ||
    freightSiteClearance(layout.freightArchitecture?.yards ?? [], p) < 1.9 ||
    layout.routes.some(route => routeEdgeDistance(p, route) < 1.7) ||
    layout.zones.some(zone => Math.hypot(p.x - zone.center.x, p.y - zone.center.y) <
      (zone.landform && zone.landform !== "plain" ? 8 : zone.artRole ? 10 : 2.5)) ||
    layout.defense?.bases.some(base => areaDistance(base.bounds, p) > -3) ||
    layout.interchanges?.some(junction => {
      const dx = p.x - junction.center.x, dy = p.y - junction.center.y;
      const along = dx * Math.cos(junction.heading) + dy * Math.sin(junction.heading);
      const across = dy * Math.cos(junction.heading) - dx * Math.sin(junction.heading);
      return Math.abs(along) < 10 && Math.abs(across) < 18.5 ||
        junction.decks.some(area => areaDistance(area, p) > -3);
    }) || pools.some(pool => poolOverlaps(pool, p, .55));
  const lots: QuarterLot[] = [];
  const choices = cityCorners.map(corner => {
    const candidates = [];
    for (let y = 10; y <= Math.min(spec.height / 2 - 3, 66); y += 2)
      for (let x = 10; x <= Math.min(spec.width / 2 - 3, 67); x += 2) {
        const center = cornerCoordinates(spec, corner, x, y);
        if (keepOut(center)) continue;
        const shore = pools.filter(pool => Math.hypot(pool.x-center.x, pool.y-center.y) < 36)
          .sort((a, b) => Math.hypot(a.x-center.x, a.y-center.y) - Math.hypot(b.x-center.x, b.y-center.y))[0];
        const normal = shore && Math.abs(center.x - shore.x) > Math.abs(center.y - shore.y);
        for (const facing of normal ? [Math.PI / 2, 0] : [0, Math.PI / 2]) {
        const halfX = facing ? 3.2 : 4.4, halfY = facing ? 4.4 : 3.2;
        const area = { type: "rectangle" as const, minX: center.x-halfX, minY: center.y-halfY,
          maxX: center.x+halfX, maxY: center.y+halfY };
        const samples = [];
        for (let sy = center.y-halfY-.5; sy <= center.y+halfY+.5; sy += 1)
          for (let sx = center.x-halfX-.5; sx <= center.x+halfX+.5; sx += 1)
            samples.push({x:sx, y:sy});
        if (samples.some(keepOut)) continue;
        const wetDistance = shore ? Math.abs(areaDistance(shore.outline ?? shore.bounds, center)) : 28;
        const score = .56 * valueNoise(center.x/9, center.y/9, seed) + .8 * Number(wetDistance < 14) -
          .019 * wetDistance - .004 * (x+y);
        candidates.push({ corner: corner.id, center, facing, area, ...(shore ? {shore:{x:shore.x,y:shore.y}} : {}), score });
        }
      }
    return candidates.sort((a,b) => b.score-a.score);
  });
  const pick = (candidates: QuarterLot[], outpost?: number) => {
    const next = candidates.find(lot => lots.every(used => Math.hypot(used.center.x - lot.center.x,
      used.center.y - lot.center.y) > 11));
    if (next) lots.push({...next, ...(outpost === undefined ? {} : { outpost })});
  };
  let outpost = 0;
  for (const candidates of choices) {
    const before = lots.length;
    pick(candidates, outpost);
    if (lots.length > before) outpost++;
  }
  for (const candidates of [...choices].sort((a,b) => b.length-a.length)) {
    if (outpost >= outpostRecipes.length) break;
    const before = lots.length;
    pick(candidates, outpost);
    if (lots.length > before) outpost++;
  }
  for (const candidates of choices) {
    pick(candidates);
    pick(candidates);
  }
  const banks: { area: Extract<TerrainArea, { type: "corridor" }>; shore: Point2 }[] = [];
  for (const pool of pools) {
    if (!pool.outline || !lots.some(lot => Math.hypot(lot.center.x - pool.x, lot.center.y - pool.y) < 34)) continue;
    const points = pool.outline.points;
    const candidates = points.flatMap((a, i) => {
      const b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
      if (length < 5.2) return [];
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const side = areaDistance(pool.outline!, { x: middle.x - dy / length, y: middle.y + dx / length }) > 0 ? -1 : 1;
      const nx = -side * dy / length, ny = side * dx / length;
      const at = (t: number, inset: number) => ({ x: a.x + dx * t + inset * nx, y: a.y + dy * t + inset * ny });
      const ends = [at(.16, 3.1), at(.84, 3.1)];
      const samples = Array.from({ length: 7 }, (_, j) => .16 + .68 * j / 6)
        .flatMap(t => [at(t, 1.5), at(t, 4.7)]);
      if (samples.some(p => p.x < 2 || p.y < 2 || p.x > spec.width - 2 || p.y > spec.height - 2 ||
        keepOut(p) || lots.some(lot => areaDistance(lot.area, p) > 0))) return [];
      return [{ area: { type: "corridor" as const, width: 3.2, points: ends },
        shore: { x: pool.x, y: pool.y }, length, middle }];
    });
    const first = candidates.sort((a, b) => b.length - a.length)[0];
    if (!first) continue;
    banks.push(first);
    const second = candidates.find(candidate => Math.hypot(candidate.middle.x - first.middle.x,
      candidate.middle.y - first.middle.y) > 8.5);
    if (second) banks.push(second);
  }
  const railScenes = spec.districtDrainage ? railDistrictScenes(spec, layout, tarsonisOpenCrossings(layout),
    p => keepOut(p) || lots.some(lot => areaDistance(lot.area,p)>-1) ||
      banks.some(bank=>areaDistance(bank.area,p)>-1)) : [];
  const factoryFronts = railScenes.filter(scene => scene.kind !== "cut" && !scene.architecture);
  const plannedCity = !!spec.cityRidges;
  const blocks = cityCorners.flatMap(corner => {
    const candidates = [];
    const parcels = lots.filter(lot => lot.corner === corner.id);
    for (let y = 5; y < (plannedCity ? spec.height/2 : 50); y += 6.5)
      for (let x = 5; x < (plannedCity ? spec.width/2 : 50); x += 6.5) {
      const sway = valueNoise(x / 8, y / 9, seed);
      const center = cornerCoordinates(spec, corner, x + sway * 1.8, y - sway * 1.7);
      if (keepOut(center)) continue;
      const lotDistance = Math.min(35, ...parcels.map(lot => Math.hypot(lot.center.x - center.x, lot.center.y - center.y)));
      if (lotDistance < 5.2) continue;
      const waterDistance = Math.min(27, ...pools.map(pool => Math.abs(areaDistance(pool.outline ?? pool.bounds, center))));
      const edgeDepth = Math.min(x, y);
      const front = factoryFronts.map(scene => ({scene, distance:Math.hypot(center.x-scene.center.x,center.y-scene.center.y)}))
        .filter(f=>f.distance>7 && f.distance<22).sort((a,b)=>a.distance-b.distance)[0];
      if (!front && edgeDepth > 17 && lotDistance > 16 && waterDistance > 12) continue;
      const heading = (front?.scene.heading ?? (x > y ? 0 : Math.PI / 2)) + .18 * sway +
        ((seedFor(seed, corner.id + "/" + x + "/" + y) & 1) ? 0 : Math.PI);
      const score = .62 * (1 - waterDistance / 27) + .58 * (1 - lotDistance / 35) +
        .37 * (1 - Math.min(edgeDepth, 17) / 17) + .19 * sway + (front ? .65 : 0);
      const habitat = plannedCity && (waterDistance < 14 || x > 18 || lotDistance < 17) ? "ruins" as const :
        tarsonisRimKind(spec, layout, pools, center);
      candidates.push({ corner: corner.id, center, heading, score, habitat });
    }
    const selected: typeof candidates = [];
    for (const candidate of candidates.sort((a,b) => b.score-a.score)) {
      if (selected.length >= (plannedCity ? 40 : 13)) break;
      if (selected.every(block => Math.hypot(block.center.x - candidate.center.x,
        block.center.y - candidate.center.y) >= 5.5)) selected.push(candidate);
    }
    return selected;
  });
  return { lots, banks, blocks, railScenes };
}

export function tarsonisCornerBlockProps(block: ReturnType<typeof planTarsonisQuarters>["blocks"][number]) {
  const { center, heading } = block;
  const palette = block.habitat === "woodland"
    ? [["TarsonisTree", 1.55], ["TarsonisTree", 1.16], ["TarsonisFoliage", 1.45]] as const
    : [["KorhalBuildingWrecked", 2.1], ["KorhalBuildingWrecked", 1.74], ["KorhalBuildingWrecked", 1.43],
      ["RubbleBuilding", 1.08], ["PortZionTowerDestroyed", 1.16]] as const;
  return palette.flatMap(([actor, scale]) => [0, -1.65, 1.65].map(offset => ({
    x: center.x + offset * Math.cos(heading),
    y: center.y + offset * Math.sin(heading),
    actor, rotation: heading, scale, role: block.habitat === "woodland" ? "tarsonis-rim-woodland" : "tarsonis-corner-block",
  })));
}

export function tarsonisQuarterProps(lot: QuarterLot) {
  const members = lot.outpost === undefined
    ? ["KorhalBuildingWrecked", "RubbleBuilding", "RubbleWall45", "PortZionGroundMix", "KorhalStoreFront", "Brambles"]
    : [...outpostRecipes[lot.outpost], "Rubble", "PortZionGroundMix"];
  const role = "tarsonis-quarter";
  const place = (actor: string, a: number, b: number, scale: number) => ({
    x: lot.center.x + a * Math.cos(lot.facing) - b * Math.sin(lot.facing),
    y: lot.center.y + a * Math.sin(lot.facing) + b * Math.cos(lot.facing),
    actor, rotation: lot.facing + (lot.outpost === undefined ? Math.PI / 2 : 0), scale, role,
  });
  return [
    (lot.outpost === undefined ? [1.55, 1.27, .99, .75] : [1.12, .98, .83, .67]).flatMap(scale =>
      [[0,0],[-1.3,1.1],[1.3,-1.1],[-1,-1.3],[1.25,1.2]].map(([a,b]) => place(members[0],a,b,scale))),
    ...members.slice(1).map((actor,index) => {
      const along = index % 2 ? -5.2 : 5.1;
      const across = index % 3 ? 3.2 : -3.2;
      return [[along,across],[-along,across],[along,-across],[-along,-across],[along,0],[-along,0],
        [0,across],[0,-across],[along * .62, across * 1.23],[-along * .62, -across * 1.23]]
        .map(([a,b]) => place(actor,a,b,.85));
    }),
  ];
}

export function tarsonisBankProps(bank: ReturnType<typeof planTarsonisQuarters>["banks"][number]) {
  const [a, b] = bank.area.points;
  const heading = Math.atan2(b.y - a.y, b.x - a.x);
  return [[.24, "RubbleWallCorner"], [.52, "TarsonisWall"], [.79, "SpacePlatformBarrier"]].map(
    ([t, actor]) => [.0, -.8, .8].map(offset => ({
      x: a.x + (b.x - a.x) * Number(t) - offset * Math.sin(heading),
      y: a.y + (b.y - a.y) * Number(t) + offset * Math.cos(heading),
      actor: String(actor), rotation: heading, scale: .80, role: "tarsonis-quarter",
    })),
  );
}

const pavingDebris = ["PortZionGroundMix", "Rubble", "AgriaDebris", "PortZionGroundMix", "MarSaraGroundProps"];
const scrub = ["Brambles", "TarsonisFoliage", "RockSmall", "Brambles", "TarsonisTree", "TarsonisFoliage"];
const yardDebris = ["BraxisAlphaBarrels", "WreckedMule", "PortZionGroundMix", "MarSaraGroundProps", "Crate"];

export function tarsonisDressing(spec: WorldSpec, layout: WorldLayout, seed: number, pools: CampaignPool[], scenes: ReturnType<typeof railDistrictScenes> = []) {
  const segments = layout.railways?.flatMap(rail => rail.segments) ?? [];
  const columns = spec.width / 8;
  const props = [];
  for (let y = 2.5; y < spec.height - 2; y += 1.65) for (let x = 2.5; x < spec.width - 2; x += 1.65) {
    const grain = valueNoise(x / 2.1, y / 2.1, seed);
    const point = { x: x + .59 * grain, y: y + .58 * valueNoise(x, y, seed + 2) };
    const district = layout.zones[layout.blocks[Math.floor(point.y / 8) * columns + Math.floor(point.x / 8)]];
    if (district.terrainOnly || !district.density) continue;
    const edge = railDistance(point, segments);
    if (edge < railClearWidth + 1) continue;
    const road = Math.min(...layout.routes.map(route => routeEdgeDistance(point, route)));
    if (road < .85) continue;
    const drift = valueNoise(x / 12, y / 12, seed + 3);
    const center = Math.hypot(point.x - district.center.x, point.y - district.center.y);
    const urban = district.biome === "engineered" || district.materials?.ground === "TarsonisConcrete";
    const industrial = urban && (edge < 11 || center < 16);
    const fringe = Math.min(x, y, spec.width - x, spec.height - y) < 14;
    const wooded = fringe && tarsonisRimKind(spec, layout, pools, point) === "woodland";
    const channelSide = !wooded && pools.some(pool => pool.channelPoints && poolOverlaps(pool, point, 6));
    // Give each working yard a shared heading and material family. Keep the wide
    // strip between yards sparse so the next silhouette can be seen from the track.
    let nearest: (typeof scenes)[number] | undefined;
    let distance = 21;
    for (const scene of scenes) {
      const d = Math.hypot(point.x-scene.center.x, point.y-scene.center.y);
      if (d < distance) {distance=d; nearest=scene;}
    }
    const scenePalette = nearest?.kind === "workshop" ? ["WreckedMule","Rubble","MarSaraGroundProps","BraxisAlphaBarrels"] :
      nearest?.kind === "freight" ? ["Crate","PortZionGroundMix","MarSaraGroundProps","BraxisAlphaBarrels"] :
      nearest ? ["RockSmall","Brambles","RockSmall","TarsonisFoliage"] : undefined;
    const list = scenePalette ?? (wooded ? ["TarsonisTree", "TarsonisFoliage", "Brambles", "TarsonisTree", "RockSmall"]
      : channelSide ? ["Rubble", "RubbleWallCorner", "TarsonisFoliage", "PortZionGroundMix", "WreckedMule"]
      : industrial ? yardDebris : urban || edge < 8 ? pavingDebris : scrub);
    const variant = valueNoise(x / .9, y / .9, seed + 5);
    const actor = list[Math.min(list.length - 1, Math.floor((variant + 1) / 2 * list.length))];
    const scale = (actor === "TarsonisTree" ? .79 : actor === "PortZionGroundMix" ? .68 : .58) + .2 * drift;
    const sceneWeight = nearest ? 1.05 * Math.max(0, 1-Math.abs(distance-9)/12) :
      scenes.length && !fringe && road < 7 ? -.95 : 0;
    const priority = sceneWeight + .64 * drift + .34 * grain + .3 * district.density +
      (fringe ? .19 : 0) + (edge < 8.5 ? .11 : 0) - (district.artRole ? .25 : 0);
    props.push({ ...point, actor, scale, rotation: nearest && nearest.kind !== "cut" ? nearest.heading + .11*grain : Math.PI * (1 + valueNoise(x, y, seed + 6)),
      role: wooded ? "tarsonis-rim-woodland" : "tarsonis-district", priority });
  }
  return props.sort((a, b) => b.priority - a.priority);
}

const ruinAnchors = ["KorhalBuildingWrecked", "RubbleBuilding", "BarracksWrecked", "KorhalBuilding"];
const districtAnchors = ["KorhalBuildingWrecked", "KorhalBuilding", "PortZionTowerDestroyed", "RubbleBuilding"];
const ruinFallbacks = ["PortZionTowerDestroyed", "BunkerWrecked"];
const ruinNeighbors = ["RubbleBuilding", "KorhalBuildingWrecked", "BunkerWrecked", "RubbleWall90", "RubbleWall45"];
const ruinEdges = ["RubbleWallCorner", "Rubble", "PortZionGroundMix", "WreckedVehicles", "Brambles"];

type RuinProp = Point2 & { actor: string; scale: number; rotation: number; role: "tarsonis-ruin" };
type SiteProp = Omit<RuinProp, "role"> & { role: "tarsonis-portal" | "tarsonis-approach" };

function siteProps(center: Point2, angle: number, along: number, across: number,
  actors: string[], role: SiteProp["role"], scale: number): SiteProp[] {
  return actors.map((actor, index) => {
    const shift = (index % 2 ? -.65 : .8) * Math.floor((index + 1) / 2);
    return {
      x: center.x + (along + shift) * Math.cos(angle) - across * Math.sin(angle),
      y: center.y + (along + shift) * Math.sin(angle) + across * Math.cos(angle),
      actor, scale, rotation: angle + Math.PI / 2, role,
    };
  });
}

export function tarsonisRailTerminals(layout: WorldLayout) {
  return (layout.railways ?? []).flatMap(rail => [true, false].map(entry => {
    const knot = entry ? rail.knots[0] : rail.knots.at(-1)!;
    const sign = entry ? 1 : -1;
    const { x, y } = knot;
    const angle = Math.atan2(sign * knot.tangent.y, sign * knot.tangent.x);
    const interchange = layout.interchanges?.find(candidate => candidate.route === rail.id && candidate.entry === entry);
    const signCandidates: SiteProp[] = [];
    if (entry && interchange) for (const point of rail.knots.slice(5,20)) {
      const yaw = Math.atan2(point.tangent.y,point.tangent.x);
      for (const side of [6.8,-6.8,9,-9]) signCandidates.push({
        x:point.x-side*point.tangent.y, y:point.y+side*point.tangent.x,
        actor:"TarsonisArrow", role:"tarsonis-portal",rotation:yaw, scale:.82,
      });
    }
    return {
      route: rail.id, end: entry ? "Entry" as const : "Exit" as const, point: { x, y },
      props: interchange ? [...(signCandidates.length ? [signCandidates] : []), ...[-1, 1].flatMap(side => [
        siteProps(interchange.center, angle, 11, side * 6.1,
          ["TarsonisCharger", "Floodlight", "SpacePlatformGenerator"], "tarsonis-portal", .96),
        siteProps(interchange.center, angle, 15, side * 5.2,
          ["ChainLinkFencePost","PortZionGroundMix"], "tarsonis-portal", .82),
        siteProps(interchange.center, angle, 13, side * 10.5,
          ["KorhalBuildingWrecked", "GarageLarge", "RubbleBuilding"], "tarsonis-portal", .93),
      ])] : [-1, 1].flatMap(side => [
        siteProps(knot, angle, 6, side * 6.7,
          ["PortZionTower", "RubbleBuilding", "BunkerWrecked", "TarsonisWall"], "tarsonis-portal", .92),
        siteProps(knot, angle, 9.5, side * 4.65,
          ["Floodlight", "Searchlight", "SpacePlatformBarrier"], "tarsonis-portal", .92),
      ]),
    };
  }));
}

export function tarsonisBaseApproaches(layout: WorldLayout) {
  return (layout.defense?.bases ?? []).flatMap(base => base.gates.map(gate => {
    const angle = Math.atan2(gate.landing.y - gate.top.y, gate.landing.x - gate.top.x);
    const actors = base.faction === "terran"
      ? ["ChainLinkFenceStraight", "SpacePlatformBarrier", "Floodlight", "BraxisAlphaBarrels"]
      : ["WreckedVehicles", "RubbleWallCorner", "Rubble", "Brambles"];
    return { base: base.id, props: [-1, 1].flatMap(side => [
      siteProps(gate.landing, angle, 1.5, side * 5.3, actors, "tarsonis-approach", .92),
      siteProps(gate.landing, angle, 4.25, side * 5.9, actors.slice().reverse(), "tarsonis-approach", .84),
    ]) };
  }));
}

export function tarsonisRuinedFrontages(spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[]) {
  const seed = seedFor(spec.seed, "tarsonis ruined frontages");
  const sides = [
    { length: spec.width, position: (a: number, d: number) => ({x: a, y: d}), angle: 0 },
    { length: spec.height, position: (a: number, d: number) => ({x: spec.width - d, y: a}), angle: Math.PI / 2 },
    { length: spec.width, position: (a: number, d: number) => ({x: spec.width - a, y: spec.height - d}), angle: Math.PI },
    { length: spec.height, position: (a: number, d: number) => ({x: d, y: spec.height - a}), angle: -Math.PI / 2 },
  ];
  return sides.flatMap(({ length, position, angle }, side) => {
    const groups = [];
    for (let a = 12; a < length - 10; a += 11) {
      const sway = valueNoise(a / 8, side, seed);
      const turn = angle + .23 * sway + ((seedFor(seed, side + "/" + a) & 1) ? 0 : Math.PI);
      const freightSkyline = spec.districtDrainage === "dry" && side % 2 === 0;
      const wooded = !freightSkyline && tarsonisRimKind(spec, layout, pools, position(a, 8)) === "woodland";
      const palette = wooded ? [["TarsonisTree", 1.52], ["TarsonisTree", 1.19], ["TarsonisFoliage", 1.28]] as const
        : [["KorhalBuildingWrecked", 2.12], ["KorhalBuildingWrecked", 1.87],
          ["KorhalBuildingWrecked", 1.61], ["KorhalBuildingWrecked", 1.43]] as const;
      const setbacks = freightSkyline ? [3.1, 5.2, 8.3, 11] : [4.1, 7.3, 10.1];
      groups.push(palette.flatMap(([actor, scale]) => setbacks.map(d => ({
        ...position(a + 3.1 * sway, d + 1.7 * sway),
        actor, rotation: turn, scale,
        role: wooded ? "tarsonis-rim-woodland" : "tarsonis-frontage",
      }))));
    }
    return groups;
  });
}

export function tarsonisRuinGroups(spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[]) {
  const rails = layout.railways ?? [];
  const segments = rails.flatMap(rail => rail.segments);
  const columns = spec.width / 8;
  const seed = seedFor(spec.seed, "Tarsonis ruin groups");
  const groups: { center: Point2; band: "rim" | "shoulder"; anchors: RuinProp[];
    companions: (anchor: Point2) => RuinProp[][] }[] = [];
  const at = (point: Point2, angle: number, along: number, across: number) => ({
    x: point.x + along * Math.cos(angle) - across * Math.sin(angle),
    y: point.y + along * Math.sin(angle) + across * Math.cos(angle),
  });
  const eligible = (p: Point2) => {
    if (p.x < 5 || p.y < 5 || p.x > spec.width - 5 || p.y > spec.height - 5) return false;
    const zone = layout.zones[layout.blocks[Math.floor(p.y / 8) * columns + Math.floor(p.x / 8)]];
    return !!zone.density && !zone.terrainOnly && !zone.artRole &&
      railDistance(p, segments) > railClearWidth + 2.4 &&
      layout.routes.every(route => routeEdgeDistance(p, route) > 2.4);
  };
  const propose = (center: Point2, angle: number, band: "rim" | "shoulder") => {
    if (band === "rim" && spec.railInterchanges && tarsonisRimKind(spec, layout, pools, center) === "woodland") return;
    const key = band + "/" + Math.round(center.x) + "/" + Math.round(center.y);
    const rank = seedFor(seed, key) >>> 0;
    const prop = (p: Point2, list: string[], index: number, scale: number): RuinProp => ({
      ...p, actor: list[(rank + index) % list.length], scale,
      rotation: angle + ((rank >>> (index % 24)) % 5 - 2) * .095 + (index % 3 === 1 ? Math.PI / 2 : 0),
      role: "tarsonis-ruin",
    });
    const positions = [[0, 0], [3, 0], [-4, 0], [0, 3], [0, -3], [5, 2], [-5, -2],
      [0, 6], [0, -5], [6, 4], [-7, -3]]
      .map(([along, across]) => at(center, angle, along, across)).filter(eligible);
    // Fit a full building across the site before falling back to smaller wreckage.
    const options = (actors: string[], scale: number) => actors.flatMap((_, j) =>
      positions.map((point, i) => prop(point, actors, j, scale - .025 * (i % 3))));
    const anchors = band === "rim"
      ? [...options(districtAnchors, 1.2), ...options(ruinAnchors, 1.02), ...options(ruinFallbacks, 1.04)]
      : [...options(ruinAnchors, 1.02), ...options(ruinFallbacks, 1.05)];
    if (!anchors.length) return;
    const companions = (anchor: Point2) => [
      [[6, -2], [7, 2], [5, 5], [8, 0], [4, -5]],
      [[-6, -2], [-6, 3], [-8, 1], [-4, 5], [-2, 6]],
      [[1, -6.5], [-3, -6], [3, 6], [0, 7]],
      [[4, 4], [-5, 2], [4, -4], [-4, -4], [-2, 5]],
      [[-7, -4], [8, 4], [2, 7], [5, -7]],
      [[5, 7], [-8, 5], [-5, -6], [8, -5]],
    ].map((offsets, i) => offsets.flatMap(([along, across], j) => {
      const point = at(anchor, angle, along, across);
      return eligible(point) ? [prop(point, i < 3 ? ruinNeighbors : ruinEdges, i + j, i < 3 ? .95 : .82)] : [];
    }));
    groups.push({ center, band, anchors, companions });
  };
  // Street-facing ruins share setbacks and orientation. Leave one side of the
  // approach open at each intersection so the street reads in the game camera.
  if (spec.cityRidges) for (const route of layout.routes) {
    for (const segment of route.segments) {
      const angle = Math.atan2(segment.dy,segment.dx);
      const side = (seedFor(seed,route.from + route.to) & 1) ? 1 : -1;
      for (let along = 9; along < segment.length-6; along += 13) {
        const center = at(segment.from,angle,along,side*(route.width/2+7));
        if (eligible(center) && !pools.some(pool=>poolOverlaps(pool,center,3)))
          propose(center,angle + (side < 0 ? Math.PI : 0),"shoulder");
      }
    }
  }
  const border = (length: number, add: (along: number, inset: number) => void, offset: number) => {
    for (let along = 9; along < length - 8; along += 11) {
      const variation = valueNoise(along / 11, offset, seed);
      const frontage = Math.floor(along / 11) % 2 ? 8.5 : 17;
      add(along + 3.4 * variation, frontage + 3.8 * valueNoise(along / 10, offset, seed + 1));
    }
  };
  border(spec.width, (x, y) => propose({ x, y }, 0, "rim"), 0);
  border(spec.width, (x, y) => propose({ x, y: spec.height - y }, Math.PI, "rim"), 1);
  border(spec.height, (y, x) => propose({ x, y }, -Math.PI / 2, "rim"), 2);
  border(spec.height, (y, x) => propose({ x: spec.width - x, y }, Math.PI / 2, "rim"), 3);

  for (const rail of rails) {
    let walked = 0, next = 11;
    for (const [i, knot] of rail.knots.entries()) {
      if (i) walked += Math.hypot(knot.x - rail.knots[i - 1].x, knot.y - rail.knots[i - 1].y);
      if (walked < next) continue;
      const variation = valueNoise(walked / 13, rail.length, seed);
      next += 20 + 6 * variation;
      const angle = Math.atan2(knot.tangent.y, knot.tangent.x);
      const side = variation >= 0 ? 1 : -1;
      for (const sign of [side, -side]) {
        const center = at(knot, angle, 0, sign * (9 + 4 * Math.abs(variation)));
        if (Math.min(center.x, center.y, spec.width - center.x, spec.height - center.y) > 17)
          propose(center, angle + (sign < 0 ? Math.PI : 0), "shoulder");
      }
    }
  }
  return groups;
}
