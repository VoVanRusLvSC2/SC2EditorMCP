import { areaDistance, cliffRowsFromCells, connectedCliffCells, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolOverlaps, poolWaterAreas, type CampaignPool } from "./campaignPools.js";
import { shapeCliffFootprint } from "./cliffFootprint.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import { rampFrameOverlaps } from "../terrain/rampProfile.js";
import type { regionalObjectivePad } from "./regionalObjective.js";

const axes = [[-2, 0], [2, 0], [0, -2], [0, 2]] as const;
const key = (x: number, y: number) => x + "/" + y;

type Canyon = {
  center: Point2;
  area: number;
  rows: ReturnType<typeof cliffRowsFromCells>;
  principal?: true;
  sideCut?: { playableCells: number; adjoiningCells: number };
};

/** Fit dry canyon floors before the secondary ridges compete for their banks. */
export function planRedstoneCanyons(
  spec: Pick<WorldSpec, "width" | "height" | "seed">, pools: CampaignPool[], clearance: (p: Point2) => number,
  levelAt: (x: number, y: number) => number,
  reserve?: { rows: TerrainArea[]; cells: number },
) {
  const { width, height } = spec;
  const seed = seedFor(spec.seed, "native redstone canyon floors");
  const liquid = poolWaterAreas(pools, width, height);
  const available = new Map<string, Point2>();
  for (let y = 5; y < height - 4; y += 2) for (let x = 5; x < width - 4; x += 2) {
    const p = { x, y };
    const room = clearance(p);
    const rim = 3.45 + .8 * valueNoise(x / 6.6, y / 6.6, seed) +
      .48 * valueNoise(x / 3.1, y / 3.1, seed + 1);
    if (room < rim || liquid.some(area => areaDistance(area, p) > -3.35)) continue;
    // Keep a one-cell collar on the existing tier so each new cliff stays
    // beside one adjacent level, including on its diagonal corners.
    if ([-3, -1, 1, 3].some(dx => [-3, -1, 1, 3].some(dy => levelAt(x + dx, y + dy) !== 1))) continue;
    available.set(key(x, y), p);
  }
  // Remove single-cell tails before picking the connected valleys.
  const trimmed = new Map([...available].filter(([, { x, y }]) =>
    axes.filter(([dx, dy]) => available.has(key(x + dx, y + dy))).length >= 2));
  const fields = connectedCliffCells(trimmed.values()).filter(field => field.length >= 17).map(field => ({
    field, carriesMainCanyon: !!reserve &&
      field.filter(p => reserve.rows.some(row => areaDistance(row, p) > 0)).length >= Math.max(34, reserve.cells * .42),
  }));
  fields.sort((a, b) => Number(b.carriesMainCanyon) - Number(a.carriesMainCanyon) || b.field.length - a.field.length);
  const cuts: Canyon[] = fields.slice(0, 4).map(({ field: raw, carriesMainCanyon }) => {
    const field = shapeCliffFootprint(raw, seed + 2);
    const centroid = field.reduce((point, p) => ({
      x: point.x + p.x / field.length, y: point.y + p.y / field.length,
    }), { x: 0, y: 0 });
    const center = field.reduce((a, b) =>
      Math.hypot(a.x - centroid.x, a.y - centroid.y) < Math.hypot(b.x - centroid.x, b.y - centroid.y) ? a : b);
    const rows = cliffRowsFromCells(field);
    return { center: { x: center.x, y: center.y }, area: field.length * 4, rows,
      ...(carriesMainCanyon ? { principal: true as const } : {}) };
  });
  const rows = cuts.flatMap(cut => cut.rows);
  return { cuts, clearOfRim: (p: Point2) => Math.min(Infinity, ...rows.map(row => -areaDistance(row, p) - 2.25)) };
}

/** Fit one dry side canyon once the larger cliffs and playable ground are set. */
export function fitRedstoneSideCanyon(
  spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[], levelAt: (x: number, y: number) => number,
  existing: readonly Canyon[], objectivePad?: ReturnType<typeof regionalObjectivePad>, broaden = false, interior = false,
): Canyon | undefined {
  const { width, height } = spec;
  const { left, right, bottom, top } = spec.playableBounds ?? { left: 4, right: width - 4, bottom: 4, top: height - 4 };
  const playable = (p: Point2) => p.x >= left && p.x <= right && p.y >= bottom && p.y <= top;
  const bases = layout.defense!.bases;
  const sites = layout.zones.filter(zone => !zone.terrainOnly && !bases.some(base => base.id === zone.id));
  const distance = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y);
  const frames = bases.flatMap(base => base.gates).map(gate => {
    const span = distance(gate.top, gate.landing);
    const up = [(gate.top.x - gate.landing.x) / span, (gate.top.y - gate.landing.y) / span];
    return { gate, up, right: [up[1], -up[0]] };
  });
  const liquid = poolWaterAreas(pools, width, height);
  const oldRows = existing.flatMap(cut => cut.rows);
  const alreadyCut = (p: Point2) => oldRows.some(row => areaDistance(row, p) >= 0);
  const seed = seedFor(spec.seed, "side canyons");
  const wide = Math.max(width, height) > 96;
  const priorExtensions = existing.filter(cut => cut.sideCut);

  const cells = new Map<string, Point2>();

  // Use up to four units of the margin for the foot of the canyon, then
  // require a useful section of its floor to stay inside the playable area.
  for (let y = Math.max(5, bottom - 4) | 1; y <= Math.min(height - 5, top + 4); y += 2)
    for (let x = Math.max(5, left - 4) | 1; x <= Math.min(width - 5, right + 4); x += 2) {
      const p = { x, y };
      if (interior && (x < width * .23 || x > width * .77 || y < height * .22 || y > height * .77)) continue;
      if (bases.some(base => areaDistance(base.bounds, p) >= -4.5 ||
          base.minerals.some(mineral => distance(mineral, p) < 4.5)) ||
          sites.some(site => distance(site.center, p) < (broaden || interior ? 6.1 : 8.75)) ||
          (objectivePad && distance(objectivePad.center, p) < objectivePad.radius + 4.5) ||
          layout.routes.some(route => routeEdgeDistance(p, route) < (broaden || interior ? 2.55 : wide ? 3.45 : 4.25)) ||
          frames.some(({ gate, up, right }) => segmentDistance(p, gate.top, gate.landing) < 5.75 ||
            rampFrameOverlaps([gate.center.x, gate.center.y], up, right, x - 3, y - 3, x + 3, y + 3)) ||
          (!broaden && !interior && priorExtensions.some(cut => distance(cut.center, p) < 12)) ||
          pools.some(pool => poolOverlaps(pool, p, broaden || interior ? 3.5 : wide ? 4.4 : 5.15)) ||
          liquid.some(area => areaDistance(area, p) > -2.15)) continue;
      // The native cliff skirt may join an existing floor and lower bank.
      if ([-3, -1, 1, 3].some(dx => [-3, -1, 1, 3].some(dy => levelAt(x + dx, y + dy) > 1))) continue;
      if (broaden && !oldRows.some(row => areaDistance(row, p) > -11)) continue;
      cells.set(key(x, y), p);
    }

  const trimmed = [...cells.values()].filter(p =>
    axes.filter(([dx, dy]) => cells.has(key(p.x + dx, p.y + dy))).length >= 2);
  const regions = connectedCliffCells(trimmed).filter(region => region.length >= 12);
  let best: { cells: Point2[]; score: number } | undefined;
  for (const region of regions) for (const anchor of region) {
    if (!playable(anchor)) continue;
    const variation = valueNoise(anchor.x / 6, anchor.y / 6, seed);
    for (let heading = 0; heading < 6; heading++) {
      const angle = heading * Math.PI / 6 + .18 * variation;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (const length of (broaden ? [11, 16, 21] : [12, 17])) {
        const reach = region.filter(p => {
          const x = p.x - anchor.x, y = p.y - anchor.y;
          const along = (x * cos + y * sin) / length;
          const across = (-x * sin + y * cos) / ((broaden ? 8.1 : 5.4) + .65 * variation);
          return Math.hypot(along, across + .24 * along * along) <=
            1 + .12 * valueNoise(p.x / 4.3, p.y / 4.3, seed + 1);
        });
        const section = connectedCliffCells(reach).find(part => part.includes(anchor));
        if (!section || !section.some(p => p.x !== anchor.x) || !section.some(p => p.y !== anchor.y)) continue;
        const fresh = section.filter(p => !alreadyCut(p));
        const playableCells = fresh.filter(playable).length;
        const joined = section.length - fresh.length;
        if (fresh.length < 13 || playableCells < Math.max(7, fresh.length * .24) ||
            broaden && joined < 6) continue;
        const score = 3 * playableCells + .33 * fresh.length + (broaden ? .65 : .24) * joined + variation;
        if (!best || score > best.score) best = { cells: section, score };
      }
    }
  }
  if (!best) return;
  const adjoining = new Set(best.cells.filter(alreadyCut));
  const shaped = shapeCliffFootprint(best.cells, seed, { keep: adjoining, maxStraightRun: wide ? 8 : 12 });
  const added = shaped.filter(p => !adjoining.has(p));
  const playableCells = added.filter(playable).length;
  if (added.length < 12 || playableCells < Math.max(7, added.length * .24)) return;
  const center = shaped.reduce((point, p) => ({
    x: point.x + p.x / shaped.length, y: point.y + p.y / shaped.length,
  }), { x: 0, y: 0 });
  return { center, rows: cliffRowsFromCells(added), area: 4 * added.length,
    sideCut: { playableCells, adjoiningCells: adjoining.size } };
}

export function redstoneCanyonProps(canyons: Canyon[], seed: number) {
  return canyons.flatMap(canyon => {
    const sites = canyon.rows.flatMap(row => Array.from({ length: (row.maxX - row.minX) / 2 }, (_, i) =>
      ({ x: row.minX + i * 2 + 1, y: row.minY + 1 })));
    const selected: Point2[] = [];
    sites.sort((a, b) => valueNoise(b.x / 5, b.y / 5, seed) - valueNoise(a.x / 5, a.y / 5, seed));
    for (const site of sites) {
      if (selected.length >= Math.min(3, Math.ceil(canyon.area / 160))) break;
      if (selected.some(other => Math.hypot(site.x - other.x, site.y - other.y) < 7)) continue;
      selected.push(site);
    }
    return selected.flatMap(({ x, y }) => {
      const angle = Math.PI * valueNoise(x / 5, y / 5, seed + 1);
      return [
        { x, y, actor: "Rock", scale: .88, rotation: angle, role: "redstone-canyon-floor" },
        { x: x + 1.7 * Math.cos(angle), y: y + 1.7 * Math.sin(angle), actor: "RockSmall",
          scale: .8, rotation: angle + 1.1, role: "redstone-canyon-floor" },
        { x: x - 2.2 * Math.sin(angle), y: y + 2.2 * Math.cos(angle), actor: "RedstonePlant",
          scale: .7, rotation: angle + .65, role: "redstone-canyon-floor" },
      ].filter(prop => canyon.rows.some(row => areaDistance(row, prop) >= 0));
    });
  });
}
