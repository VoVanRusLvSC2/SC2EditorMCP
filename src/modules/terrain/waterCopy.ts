import {WaterEntries, WATER_CELL_SIZE} from "./document.js";
import type {TerrainState} from "./terrainState.js";
import type {Point2, TerrainArea, TerrainOperation} from "./types.js";

type WaterRectangle = Extract<TerrainArea, {type: "rectangle"}>;

export function supportsWaterCopy(state: TerrainState) {
  return state.water?.coverageKnown === true && [114, 115].includes(state.descriptor.version) &&
    state.descriptor.scale.every(value => value === 1) &&
    state.descriptor.offset.slice(0, 2).every(value => Number.isInteger(value / WATER_CELL_SIZE));
}

export function waterCopyBounds(state: TerrainState, origin: Point2, width: number, height: number): WaterRectangle {
  if (!supportsWaterCopy(state)) throw new Error("WATER_COPY_PROFILE_UNSUPPORTED");
  const {x, y} = origin, descriptor = state.descriptor;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || width > 256 || height > 256 ||
      x + width > descriptor.width - 1 || y + height > descriptor.height - 1)
    throw new Error("WATER_COPY_OUT_OF_BOUNDS");
  if (![x, y, width, height].every(value => Number.isInteger(value / WATER_CELL_SIZE)))
    throw new Error("WATER_COPY_REQUIRES_4_CELL_GRID");
  const minX = descriptor.offset[0] + x, minY = descriptor.offset[1] + y;
  return {type: "rectangle", minX, minY, maxX: minX + width, maxY: minY + height};
}

export function copyWaterRegion(target: TerrainState, donor: TerrainState, op: Extract<TerrainOperation, {op: "water.copy_region"}>) {
  const source = waterCopyBounds(donor, op.source, op.width, op.height);
  const destination = waterCopyBounds(target, op.destination, op.width, op.height);
  const bytes = target.water!.copyRegion(donor.water!, source, destination, op.transform ?? "translate");
  if (bytes === target.water!.bytes) return false;
  target.water = new WaterEntries(bytes);
  target.sources.set("t3Water", bytes);
  return true;
}
