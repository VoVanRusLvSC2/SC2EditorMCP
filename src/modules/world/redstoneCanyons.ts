import { areaDistance, cliffRowsFromCells, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolWaterAreas, type CampaignPool } from "./campaignPools.js";
import { seedFor, type WorldSpec } from "./plan.js";

const axes = [[-2, 0], [2, 0], [0, -2], [0, 2]] as const;
const key = (x: number, y: number) => x + "/" + y;
function connectedCells(cells: Map<string, Point2>) {
  const fields: Point2[][] = [];
  while (cells.size) {
    const [id, first] = cells.entries().next().value!;
    const field = [first];
    cells.delete(id);
    for (const { x, y } of field) {
      for (const [dx, dy] of axes) {
        const neighbor = key(x + dx, y + dy);
        const cell = cells.get(neighbor);
        if (!cell) continue;
        field.push(cell);
        cells.delete(neighbor);
      }
    }
    fields.push(field);
  }
  return fields;
}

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
  const fields = connectedCells(trimmed).filter(field => field.length >= 17).map(field => ({
    field, carriesMainCanyon: !!reserve &&
      field.filter(p => reserve.rows.some(row => areaDistance(row, p) > 0)).length >= Math.max(34, reserve.cells * .42),
  }));
  fields.sort((a, b) => Number(b.carriesMainCanyon) - Number(a.carriesMainCanyon) || b.field.length - a.field.length);
  const cuts = fields.slice(0, 4).map(({ field, carriesMainCanyon }) => {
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

type Canyon = ReturnType<typeof planRedstoneCanyons>["cuts"][number];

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
