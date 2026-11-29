import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { nearPoolShore, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import type { AgriaHabitat } from "./agriaHabitat.js";

type CropPlot = { center: Point2; radius: number; facing?: number };
type FarmZone = {
  id: string;
  center: Point2;
  farmPlot?: { radius: number };
  composition?: { pockets: CropPlot[] };
};
type Road = { points: Point2[]; width: number; trail?: { width: number }[]; paintWidth?: number };
type FarmPlot = CropPlot & { zone: string };

export function planAgriaPlots(
  spec: WorldSpec, zones: FarmZone[], blocks: number[], roads: Road[],
  pools: CampaignPool[], bases: TerrainArea[],
): FarmPlot[] {
  const { left, bottom, right, top } = spec.playableBounds ??
    { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const segments = roads.flatMap(road => {
    const halfWidth = Math.max(road.width, road.paintWidth ?? 0, ...(road.trail?.map(knot => knot.width) ?? [])) / 2;
    return road.points.slice(1).map((to, i) => ({ from: road.points[i], to, halfWidth }));
  });
  const plots: FarmPlot[] = [];
  const occupied = zones.flatMap(zone => zone.composition?.pockets ?? []);
  for (const [owner, zone] of zones.entries()) {
    if (!zone.farmPlot) continue;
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
    if (!best) throw Error("WORLD_AGRIA_CROP_PLOTS_NO_CLEAR_LAND: " + zone.id);
    plots.push(best);
    occupied.push(best);
  }
  return plots;
}

type Planting = {
  x: number;
  y: number;
  actor: string;
  scale: number;
  rotation: number;
  role: string;
};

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

export function agriaPlanting(spec: WorldSpec, plan: WorldLayout, seed: number, habitat?: AgriaHabitat): Planting[] {
  const crops: Planting[] = [];
  const crowns: { prop: Planting; rank: number }[] = [];
  const detail: { prop: Planting; rank: number }[] = [];
  const cropPlots = [
    ...(plan.farmPlots ?? []),
    ...plan.zones.flatMap(zone => zone.composition?.pockets.filter(p => p.material === "AgriaCrops") ?? []),
  ];
  for (const plot of cropPlots) {
    const rotation = ((plot.facing ?? 0) * Math.PI) / 180;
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
  const canopySpacing = spec.width * spec.height > 18000 ? 1.5 : 1.75;
  for (let y = 4; y < spec.height - 4; y += canopySpacing)
    for (let x = 4; x < spec.width - 4; x += canopySpacing) {
      const zone = land(x, y);
      if (zone.biome !== "natural" || zone.composition || zone.density === 0) continue;
      const grove = valueNoise(x / 10, y / 10, seed);
      const jitter = valueNoise(x, y, seed + 17);
      const woods = zone.actors.includes("AgriaTree");
      const placedX = x + .85 * jitter;
      const placedY = y + .85 * valueNoise(x, y, seed + 19);
      const clearing = habitat?.(placedX, placedY).clearing;
      if (clearing !== undefined && clearing >= .93) continue;
      const rank = grove + 0.55 * jitter + (woods ? 0.38 : 0.17) * zone.density +
        (clearing === undefined ? 0 : .36 - .95 * clearing);
      if (rank < 0.1) continue;
      crowns.push({
        rank,
        prop: {
          x: placedX,
          y: placedY,
          actor: "AgriaTree",
          scale: 1.03 + 0.29 * (jitter + 1),
          rotation: Math.PI * (jitter + 1),
          role: "agria-canopy",
        },
      });
    }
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
