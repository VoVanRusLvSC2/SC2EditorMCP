import { areaDistance } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { poolWaterAreas } from "./campaignPools.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

const level = -.95;
const tile = 8;
const template = "WorldCanyonLava";

export function planCanyonLava(spec: WorldSpec, layout: WorldLayout, terrain: TerrainState,
  structures: Structures, drySites: readonly {center: Point2}[],
  reservedWater?: (x: number, y: number) => boolean,
) {
  if (spec.zones[0].tileSet !== "Redstone" || !spec.shoreRoads || !layout.defense ||
      spec.stages || !structures.pools.length || Math.max(spec.width, spec.height) <= 96 ||
      Math.max(spec.width, spec.height) > 120) return;
  const pools = poolWaterAreas(structures.pools, spec.width, spec.height);
  const blocks = new Set<string>();
  const operations: TerrainOperation[] = [{ op: "water.material", id: template, parent: "Redstone", height: level }];
  let floodedCells = 0, centralCells = 0;
  for (let y = 0; y < spec.height; y += tile) for (let x = 0; x < spec.width; x += tile) {
    const central = x + 4 >= spec.width * .26 && x + 4 <= spec.width * .76 &&
      y + 4 >= spec.height * .25 && y + 4 <= spec.height * .70;
    if (reservedWater?.(x, y) || pools.some(area => areaDistance(area, { x: x + 4, y: y + 4 }) > 0)) continue;
    let wet = 0, safe = true;
    for (let dy = 0; dy <= tile && safe; dy++) for (let dx = 0; dx <= tile; dx++) {
      const p = { x: x + dx, y: y + dy };
      if (terrain.heights.z(p.x, p.y) > level + .12) continue;
      if ((terrain.heights.mask(p.x, p.y) & 255) !== 0 ||
          layout.routes.some(route => routeEdgeDistance(p, route) < 1.6) ||
          layout.defense.bases.some(base => areaDistance(base.bounds, p) > -1.6) ||
          drySites.some(site => Math.hypot(site.center.x - p.x, site.center.y - p.y) < 4.5)) {
        safe = false;
        break;
      }
      if (dx < tile && dy < tile) wet++;
    }
    if (!safe || wet < 9) continue;
    blocks.add(x + "/" + y);
    floodedCells += wet;
    if (central) centralCells += wet;
    operations.push({ op: "water.create", template,
      area: { type: "rectangle", minX: x, minY: y, maxX: x + tile, maxY: y + tile } });
  }
  if (!blocks.size) return;
  return { operations, blocks: blocks.size, level, floodedCells, centralCells,
    contains: (x: number, y: number) => x >= 0 && y >= 0 && x < spec.width && y < spec.height &&
      blocks.has(Math.floor(x / tile) * tile + "/" + Math.floor(y / tile) * tile) &&
      terrain.heights.sample({ x, y }).height < level + .1 };
}
