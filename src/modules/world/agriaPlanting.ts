import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { routeEdgeDistance, seedFor } from "./worldGeometry.js";
import type {WorldSpec, GroundLayout} from "./layoutContracts.js";
type WorldLayout = GroundLayout & {farmPlots?:FarmPlot[]; defense?:unknown};
import { nearPoolShore, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { agriaHabitatSampler, type AgriaHabitat } from "./agriaHabitat.js";

type CropPlot = {
  center: Point2; radius: number; facing?: number;
  rows?: { halfLength: number; halfWidth: number };
  bed?: FarmBed;
};
type FarmZone = {
  id: string;
  center: Point2;
  farmPlot?: { radius: number };
  composition?: { pockets: CropPlot[] };
};
type Road = WorldLayout["routes"][number] & { paintWidth?: number };
type FarmBed = Extract<TerrainArea, { type: "polygon" }>;
export type FarmPlot = CropPlot & {
  zone: string;
  access?: { road: [string, string]; from: Point2; entrance: Point2 };
};

export function agriaFarmTarget(spec: WorldSpec) {
  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const areaPerField = spec.shoreRoads && Math.max(spec.width, spec.height) <= 120 ? 2700 : 3500;
  return Math.min(7, Math.round((right - left) * (top - bottom) / areaPerField),
    Math.floor((spec.decorTarget ?? 0) / 230));
}

export function planAgriaPlots(
  spec: WorldSpec, zones: FarmZone[], blocks: number[], roads: Road[],
  pools: CampaignPool[], bases: TerrainArea[], reserveFields = false,
  canReserve?: (plots: readonly FarmPlot[]) => boolean,
  reservedPlots: readonly FarmPlot[] = [],
): FarmPlot[] {
  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const segments = roads.flatMap(road => {
    const halfWidth = Math.max(road.width, road.paintWidth ?? 0, ...(road.trail?.map(knot => knot.width) ?? [])) / 2;
    return road.points.slice(1).map((to, i) => ({ from: road.points[i], to, halfWidth, road }));
  });
  const plots: FarmPlot[] = [...reservedPlots];
  const pending: FarmZone[] = [];
  const occupied = [...zones.flatMap(zone => zone.composition?.pockets ?? []), ...reservedPlots];
  for (const [owner, zone] of zones.entries()) {
    if (!zone.farmPlot || reservedPlots.some(plot => plot.zone === zone.id)) continue;
    const { radius } = zone.farmPlot;
    const margin = radius + 2;
    let best: FarmPlot | undefined;
    let bestRank = Infinity;
    for (let y = bottom + margin; y <= top - margin; y += 2)
      for (let x = left + margin; x <= right - margin; x += 2) {
        if (blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)] !== owner) continue;
        const center = { x, y };
        const fromSite = Math.hypot(x - zone.center.x, y - zone.center.y);
        if (fromSite > 34 || zones.some(other => Math.hypot(x - other.center.x, y - other.center.y) < margin + 4) ||
            pools.some(pool => poolOverlaps(pool, center, margin)) ||
            bases.some(base => areaDistance(base, center) > -margin) ||
            occupied.some(plot => Math.hypot(x - plot.center.x, y - plot.center.y) < margin + plot.radius)) continue;
        let distance = Infinity, facing = 0;
        for (const { from, to, halfWidth } of segments) {
          const edge = segmentDistance(center, from, to) - halfWidth;
          if (edge >= distance) continue;
          distance = edge;
          facing = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
        }
        if (distance < margin || distance > margin + 16) continue;
        const rank = Math.abs(distance - margin - 3) + fromSite * .2 + valueNoise(x, y, spec.seed) * .5;
        if (rank < bestRank) {
          best = { zone: zone.id, center, radius, facing };
          bestRank = rank;
        }
      }
    if (best) {
      plots.push(best);
      occupied.push(best);
    } else {
      pending.push(zone);
    }
  }
  if (!reserveFields && !pending.length) return plots;

  const habitat = agriaHabitatSampler(spec, pools);
  const compact = Math.max(spec.width, spec.height) <= 120;
  const count = agriaFarmTarget(spec);
  const findFields = (scale: number, step: number, minimumClearing: number, fitBed = false) => {
    const candidates: { plot: FarmPlot; rank: number }[] = [];
    const inset = fitBed ? 6 : scale === 1 ? 10 : 8;
    for (let y = bottom + inset; y < top - inset; y += step)
      for (let x = left + inset; x < right - inset; x += step) {
        const center = { x, y };
        const { clearing, roughness } = habitat(x, y);
        if (clearing < minimumClearing) continue;
        const halfLength = scale * (4.7 + .9 * roughness);
        const halfWidth = scale * (3.1 + .9 * (1 - roughness));
        const radius = Math.hypot(halfLength, halfWidth);
        const clear = (p: Point2, margin: number) =>
          !zones.some(zone => Math.hypot(p.x - zone.center.x, p.y - zone.center.y) < margin + 5) &&
          !pools.some(pool => poolOverlaps(pool, p, margin + 2)) &&
          !bases.some(base => areaDistance(base, p) >= -margin - 2) &&
          !occupied.some(plot => Math.hypot(p.x - plot.center.x, p.y - plot.center.y) < margin + plot.radius + 2);
        if (!clear(center, fitBed ? 1.5 : radius)) continue;
        let nearestRoad: Road | undefined;
        let roadEdge = Infinity;
        if (fitBed) {
          for (const road of roads) {
            const edge = routeEdgeDistance(center, road);
            if (edge >= roadEdge) continue;
            nearestRoad = road;
            roadEdge = edge;
          }
          if (nearestRoad?.kind !== "road") continue;
        }
        let closest: (typeof segments)[number] | undefined;
        let edge = Infinity;
        for (const segment of segments) {
          if (nearestRoad && segment.road !== nearestRoad) continue;
          const distance = segmentDistance(center, segment.from, segment.to) - (fitBed ? 0 : segment.halfWidth);
          if (distance >= edge) continue;
          closest = segment;
          edge = distance;
        }
        if (fitBed) edge = roadEdge;
        const extent = fitBed ? halfWidth : radius;
        const roadMargin = fitBed ? 1.5 : 2;
        if (!closest || closest.road.kind !== "road" || edge < extent + roadMargin ||
            edge > extent + (fitBed ? 7 : 9)) continue;
        const { from, to, road } = closest;
        const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
        if (length < 2) continue;
        const t = ((x - from.x) * dx + (y - from.y) * dy) / (length * length);
        if (t < 0 || t > 1) continue;
        const join = { x: from.x + t * dx, y: from.y + t * dy };
        const distance = Math.hypot(x - join.x, y - join.y);
        const reach = distance - halfWidth + .35;
        const entrance = { x: join.x + (x - join.x) * reach / distance, y: join.y + (y - join.y) * reach / distance };
        if (sampleLine(join, entrance).some(point => !clear(point, 1.5))) continue;
        const owner = blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)];
        const zone = zones[owner];
        const rows = { halfLength, halfWidth };
        const plot: FarmPlot = { zone: zone.id, center, radius, facing: Math.atan2(dy, dx) * 180 / Math.PI,
          rows, access: { road: [road.from, road.to], from: join, entrance } };
        if (fitBed) {
          const bed = rowBed(plot, rows);
          if (sampleBed(bed).some(point =>
            point.x < left + 2 || point.x > right - 2 || point.y < bottom + 2 || point.y > top - 2 ||
            !clear(point, 1.5) || roads.some(route => routeEdgeDistance(point, route) < roadMargin))) continue;
          plot.bed = bed;
        }
        candidates.push({
          plot,
          rank: clearing - .04 * Math.abs(edge - extent - (fitBed ? 3 : 4)) +
            .11 * valueNoise(x / 7, y / 7, spec.seed),
        });
      }
    return candidates.sort((a, b) => b.rank - a.rank);
  };
  for (const zone of pending) {
    const valid = (plot: FarmPlot) => {
      const distance = Math.hypot(plot.center.x - zone.center.x, plot.center.y - zone.center.y);
      return distance <= 32 && !!plot.access &&
        (plot.zone === zone.id || plot.access.road.includes(zone.id)) &&
        !plots.some(other => fieldConflict(plot, other, 2)) &&
        (!canReserve || canReserve([...plots, { ...plot, zone: zone.id }]));
    };
    let fallback: FarmPlot | undefined;
    for (const scale of spec.fortifiedBases ? [1.12, .92, .78, .65, .55] : []) {
      fallback = findFields(scale, 1.4, 0, true).find(({ plot }) => valid(plot))?.plot;
      if (fallback) break;
    }
    if (!fallback) throw Error("WORLD_AGRIA_CROP_PLOTS_NO_CLEAR_LAND: " + zone.id);
    const plot = { ...fallback, zone: zone.id };
    plots.push(plot);
    occupied.push(plot);
  }
  if (!reserveFields) return plots;
  const reserve = (candidates: ReturnType<typeof findFields>, separation: number) => {
    for (const { plot } of candidates) {
      if (plots.length >= count) break;
      if (plots.some(other => fieldConflict(plot, other, separation))) continue;
      if (canReserve && !canReserve([...plots, plot])) continue;
      plots.push(plot);
    }
  };
  reserve(findFields(1, 3, .55), 8);
  // Keep a full field where it fits, then use narrower kitchen plots in
  // the shorter openings between road shoulders and territorial relief.
  if (compact && plots.length < count) reserve(findFields(.69, 2, .44), 6);
  if (Math.max(spec.width, spec.height) <= 88 && plots.length < count) {
    // Use the oriented bed on narrow verges where its enclosing circle won't fit.
    reserve(findFields(.85, 1.5, .36, true), 2);
    if (plots.length < count) reserve(findFields(.75, 1.5, .36, true), 2);
  }
  if (Math.max(spec.width, spec.height) === 80 && !plots.length && count > 0)
    reserve(findFields(.62, 1, .28, true), 2);
  return plots;
}

function sampleLine(from: Point2, to: Point2): Point2[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
  return Array.from({ length: steps + 1 }, (_, i) =>
    ({ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }));
}

function sampleBed(bed: FarmBed) {
  return bed.points.flatMap((from, i, points) => sampleLine(from, points[(i + 1) % points.length]).slice(0, -1));
}

function fieldConflict(plot: FarmPlot, other: FarmPlot, separation: number) {
  if (!plot.bed && !other.bed &&
      Math.hypot(plot.center.x - other.center.x, plot.center.y - other.center.y) <
      plot.radius + other.radius + separation) return true;
  const overlaps = (a: FarmPlot, b: FarmPlot) => {
    if (!a.bed) return farmClearance(b, a.center) < a.radius + 2;
    const drive = a.access ? sampleLine(a.access.from, a.access.entrance) : [];
    return [a.center, ...sampleBed(a.bed)].some(point => farmClearance(b, point) < 2) ||
      drive.some(point => farmClearance(b, point) < 2.5);
  };
  return overlaps(plot, other) || overlaps(other, plot);
}

export function farmClearance(plot: FarmPlot, point: Point2) {
  const bed = plot.bed ? -areaDistance(plot.bed, point) :
    Math.hypot(plot.center.x - point.x, plot.center.y - point.y) - plot.radius;
  return plot.access ? Math.min(bed, segmentDistance(point, plot.access.from, plot.access.entrance) - 1.5) : bed;
}

function farmPoint(plot: CropPlot, along: number, across: number) {
  const angle = (plot.facing ?? 0) * Math.PI / 180;
  return { x: plot.center.x + along * Math.cos(angle) - across * Math.sin(angle),
    y: plot.center.y + along * Math.sin(angle) + across * Math.cos(angle) };
}

export function farmBed(plot: CropPlot): TerrainArea {
  return plot.bed ?? (plot.rows ? rowBed(plot, plot.rows) : { type: "circle", center: plot.center, radius: plot.radius });
}

function rowBed(plot: CropPlot, { halfLength: l, halfWidth: w }: NonNullable<CropPlot["rows"]>): FarmBed {
  const corner = .8;
  return { type: "polygon", points: [
    [-l + corner, -w], [l - corner, -w], [l, -w + corner], [l, w - corner],
    [l - corner, w], [-l + corner, w], [-l, w - corner], [-l, -w + corner],
  ].map(([along, across]) => farmPoint(plot, along, across)) };
}

type Planting = {
  x: number;
  y: number;
  actor: string;
  scale: number;
  rotation: number;
  role: string;
};

export function agriaFarmSupplies(plots: FarmPlot[]): Planting[] {
  return plots.flatMap(plot => {
    if (!plot.access) return [];
    const { from } = plot.access;
    const dx = plot.center.x - from.x, dy = plot.center.y - from.y;
    const distance = Math.hypot(dx, dy), along = distance - plot.radius - 1.2;
    const rotation = Math.atan2(dy, dx);
    return [{ across: 2.65, actor: "Crate" }, { across: -2.65, actor: "BraxisAlphaBarrels" }]
      .map(({ across, actor }) => ({
        x: from.x + (dx * along - dy * across) / distance,
        y: from.y + (dy * along + dx * across) / distance,
        actor, scale: .65, rotation, role: "agria-farm-supply",
      }));
  });
}

export function agriaFarmStations(plots: FarmPlot[]): Planting[][] {
  return plots.filter(plot => plot.access).map((plot, index) => {
    const { from } = plot.access!;
    const dx = plot.center.x - from.x, dy = plot.center.y - from.y;
    const distance = Math.hypot(dx, dy);
    const rotation = Math.atan2(dy, dx);
    const actors = index % 2 ? ["PipesSmallLong", "WaterTankTall"] : ["WaterTankTall", "WaterTank"];
    const side = index % 2 ? -1 : 1;
    return actors.flatMap(actor => [-2.3, -.7, .9].flatMap(inset =>
      [4.15 * side, -4.15 * side, 5.45 * side, -5.45 * side].map(across => {
        const along = distance - plot.radius + inset;
        return {
          x: from.x + (dx * along - dy * across) / distance,
          y: from.y + (dy * along + dx * across) / distance,
          actor, rotation: rotation + Math.PI / 2,
          scale: plot.radius > 5 ? .93 : .78, role: "agria-farm-station",
        };
      })));
  });
}

export function agriaBankPlanting(pool: CampaignPool, seed: number): Planting[] {
  const { minX, minY, maxX, maxY } = pool.bounds;
  const bank: { prop: Planting; rank: number }[] = [];
  for (let y = minY - 3; y <= maxY + 3; y += 1.55)
    for (let x = minX - 3; x <= maxX + 3; x += 1.55) {
      if (!nearPoolShore(pool, x, y) || poolOverlaps(pool, { x, y }, .7)) continue;
      const cover = valueNoise(x / 4, y / 4, seed);
      if (cover < -.05) continue;
      const detail = valueNoise(x, y, seed + 3);
      const actor = cover > .4 ? "AgriaFoliage" : "AgriaUnderbrush";
      const prop = { x, y, actor, scale: .66 + .28 * (detail + 1),
        rotation: Math.PI * (cover + 1), role: "agria-bank" };
      bank.push({ prop, rank: cover + .18 * detail });
    }
  return bank.sort((a, b) => b.rank - a.rank).map(({ prop }) => prop);
}

export function agriaPlanting(spec: WorldSpec, plan: WorldLayout, seed: number, habitat?: AgriaHabitat,
  infill = false,
): Planting[] {
  const crops: Planting[] = [];
  const crowns: { prop: Planting; rank: number }[] = [];
  const detail: { prop: Planting; rank: number }[] = [];
  const cropPlots: CropPlot[] = [
    ...(plan.farmPlots ?? []),
    ...plan.zones.flatMap(zone => zone.composition?.pockets.filter(p => p.material === "AgriaCrops") ?? []),
  ];
  const cultivatedValley = spec.shoreRoads && Math.max(spec.width, spec.height) <= 120;
  for (const plot of cropPlots) {
    const rotation = ((plot.facing ?? 0) * Math.PI) / 180;
    if (plot.rows) {
      const { halfLength, halfWidth } = plot.rows;
      const rowSpacing = cultivatedValley ? 1.27 : 1.48;
      const plantSpacing = cultivatedValley ? 1.24 : 1.43;
      for (let row = -halfWidth + .65; row <= halfWidth - .6; row += rowSpacing)
        for (let col = -halfLength + .72; col <= halfLength - .65; col += plantSpacing)
          crops.push({ ...farmPoint(plot, col, row), actor: "AgriaCrops",
            scale: .78 + .15 * valueNoise(row, col, seed), rotation, role: "agria-crop" });
      continue;
    }
    for (let row = -plot.radius + 1.5; row < plot.radius - 0.8; row += 1.85)
      for (let col = -plot.radius + 1; col < plot.radius - 0.8; col += 1.50) {
        if (Math.hypot(row, col) > plot.radius - 0.8) continue;
        crops.push({
          x: plot.center.x + col * Math.cos(rotation) - row * Math.sin(rotation),
          y: plot.center.y + col * Math.sin(rotation) + row * Math.cos(rotation),
          actor: "AgriaCrops",
          scale: 0.8 + 0.16 * valueNoise(row, col, seed),
          rotation,
          role: "agria-crop",
        });
      }
  }
  function land(x: number, y: number) {
    return plan.zones[plan.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)]];
  }
  const compactWoodland = habitat && plan.defense && Math.max(spec.width, spec.height) <= 120;
  const woodlandValley = compactWoodland && spec.shoreRoads;
  const fillGroveEdges = woodlandValley && infill;
  const woodlandSeed = seedFor(spec.seed, "Agria woodland belts");
  const tilt = Math.PI * valueNoise(2, 1, woodlandSeed);
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  const canopySpacing = woodlandValley ? 1.14 : compactWoodland ? 1.24 : spec.width * spec.height > 18000 ? 1.5 : 1.75;
  const spread = woodlandValley ? .61 : .85;
  for (let y = 4; y < spec.height - 4; y += canopySpacing)
    for (let x = 4; x < spec.width - 4; x += canopySpacing) {
      const zone = land(x, y);
      if (zone.biome !== "natural" || zone.composition || zone.density === 0) continue;
      const grove = woodlandValley ?
        .77 * valueNoise((x * cos + y * sin) / 16, (y * cos - x * sin) / 9.2, woodlandSeed) +
          .23 * valueNoise(x / 5.6, y / 5.6, woodlandSeed + 3) :
        valueNoise(x / 10, y / 10, seed);
      const jitter = valueNoise(x, y, seed + 17);
      const woods = zone.actors.includes("AgriaTree");
      const placedX = x + spread * jitter;
      const placedY = y + spread * valueNoise(x, y, seed + 19);
      const clearing = habitat?.(placedX, placedY).clearing;
      const openGlade = fillGroveEdges ? grove < -.34 : !woodlandValley || grove < .28;
      if (clearing !== undefined && clearing >= .93 && openGlade) continue;
      const rank = grove + 0.55 * jitter + (woods ? 0.38 : 0.17) * zone.density +
        (clearing === undefined ? 0 : .36 - .95 * clearing);
      if (rank < (fillGroveEdges ? -.48 : .1)) continue;
      crowns.push({
        rank,
        prop: {
          x: placedX,
          y: placedY,
          actor: "AgriaTree",
          scale: compactWoodland
            ? (fillGroveEdges ? .86 : 1) *
              (.84 + .26 * (valueNoise(x / 2.3, y / 2.3, seed + 23) + 1) + .23 * Math.max(0, grove))
            : 1.03 + .29 * (jitter + 1),
          rotation: Math.PI * (jitter + 1),
          role: "agria-canopy",
        },
      });
    }
  if (fillGroveEdges) return crowns.sort((a, b) => b.rank - a.rank).map(row => row.prop);
  for (let y = 4; y < spec.height - 4; y += 1.65)
    for (let x = 4; x < spec.width - 4; x += 1.65) {
      const zone = land(x, y);
      if (zone.biome !== "natural" || zone.density === 0 || (zone.composition && !zone.landform))
        continue;
      const cover = valueNoise(x / 6, y / 6, seed + 5);
      const jitter = valueNoise(x, y, seed + 11);
      const clearing = habitat?.(x, y).clearing;
      const rank = 0.78 * cover + 0.57 * jitter + 0.2 * zone.density +
        (clearing === undefined ? 0 : .19 - .48 * clearing);
      if (rank < -0.42) continue;
      const actor =
        jitter < (clearing !== undefined && clearing > .72 ? .12 : -.5)
          ? "RockSmall"
          : cover > 0.35
            ? "AgriaFoliage"
            : jitter > 0.32
              ? "AgriaShrub"
              : "AgriaUnderbrush";
      detail.push({
        rank,
        prop: {
          x: x + 0.8 * jitter,
          y: y + 0.67 * cover,
          actor,
          scale: 0.68 + 0.27 * (jitter + 1),
          rotation: Math.PI * (cover + 1),
          role: "agria-understory",
        },
      });
    }
  return [
    ...crops,
    ...crowns
      .sort((a, b) => b.rank - a.rank)
      .slice(0, Math.max(1050, Math.ceil((spec.decorTarget ?? 0) * 2.6)))
      .map((row) => row.prop),
    ...detail.sort((a, b) => b.rank - a.rank).map((row) => row.prop),
  ];
}
