import { areaBounds, areaDistance, polylineDistance } from "../terrain/geometry.js";
import { applyOperations, type TerrainState } from "../terrain/operations.js";
import type { TerrainOperation } from "../terrain/types.js";
import type { PortUnit } from "./portGarrisons.js";
import type { WorldLayout } from "./plan.js";

/** Match the worn Grating/Junk mineral edge seen in Cutthroat. Keep Tiles inside the arrival court. */
export function finishPortArrivalMaterials(state: TerrainState, plan: WorldLayout, units: PortUnit[]) {
  const floor = plan.portFloors?.find(floor => floor.role === "arrival" && floor.level === 1);
  const { masks, syncTextures } = state;
  const minerals = units.filter(unit => unit.site === "arrival" && unit.catalogId === "MineralField");
  if (!floor || !masks || syncTextures?.setCount !== 1 || minerals.length < 2)
    throw Error("WORLD_PORT_ARRIVAL_MATERIALS_PROFILE");
  const surface = { type: "polygon" as const, points: floor.outline };
  const bounds = areaBounds(surface);
  const tiles = syncTextures.names.indexOf("PortZionTiles");
  const grating = syncTextures.names.indexOf("PortZionGrating");
  if (tiles < 0 || grating < 0 || !syncTextures.names.includes("PortZionJunk"))
    throw Error("WORLD_PORT_ARRIVAL_MATERIALS_PALETTE");
  const paint: TerrainOperation[] = [{
    op: "texture.blend", area: { type: "corridor", points: minerals, width: 5.2 },
    texture: "PortZionGrating", strength: .93, edgeBlend: 1.35,
  }];
  for (const [index, center] of minerals.entries()) {
    if (index === 0 || index === minerals.length - 1) continue;
    paint.push({ op: "texture.blend", area: { type: "circle", center, radius: 2.15 },
      texture: "PortZionJunk", strength: .87, edgeBlend: 1.35 });
  }
  applyOperations(state, paint);
  for (let y = 0; y < masks.height; y++) for (let x = 0; x < masks.width; x++) {
    const weight = masks.get(x, y, tiles);
    if (!weight) continue;
    const p = { x: (x + .5) / 8, y: (y + .5) / 8 };
    if (p.x >= bounds.minX && p.x <= bounds.maxX && p.y >= bounds.minY && p.y <= bounds.maxY &&
        areaDistance(surface, p) >= 0 && (state.heights.mask(x >> 3, y >> 3) & 255) === 1 &&
        polylineDistance(p, minerals) >= 3.2) continue;
    masks.set(x, y, grating, masks.get(x, y, grating) + weight);
    masks.set(x, y, tiles, 0);
  }
}
