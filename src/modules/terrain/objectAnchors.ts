import { PlacementDocument } from "../../core/formats/placementDocument.js";
import type { TerrainState } from "./operations.js";
import type { Point2, TerrainObjectAnchor } from "./types.js";

function ground(state: TerrainState, point: Point2, objectId: number): number {
  const {descriptor, heights, visibility} = state;
  const x = (point.x - descriptor.offset[0]) / descriptor.scale[0];
  const y = (point.y - descriptor.offset[1]) / descriptor.scale[1];
  const sample = heights.sample(point);
  const cellX = Math.min(heights.width - 2, Math.floor(x));
  const cellY = Math.min(heights.height - 2, Math.floor(y));
  const flags = visibility?.raw(cellX, cellY) ?? 0;
  if (!sample.mask || flags & 5 || heights.protected(Math.round(x), Math.round(y)))
    throw Error("TERRAIN_OBJECT_ANCHOR_PROTECTED_GROUND: " + objectId);
  return sample.height;
}

export function anchorTerrainObjects(
  document: PlacementDocument,
  objectIds: number[],
  before: TerrainState,
  after: TerrainState,
): TerrainObjectAnchor[] {
  const selected = new Set(objectIds);
  if (selected.size !== objectIds.length) throw Error("DUPLICATE_TERRAIN_OBJECT_ANCHOR");
  const objects = new Map<number, ReturnType<PlacementDocument["list"]>[number]>();
  for (const object of document.list()) {
    if (object.id === undefined || !selected.has(object.id)) continue;
    if (objects.has(object.id)) throw Error("DUPLICATE_PLACEMENT_ID: " + object.id);
    objects.set(object.id, object);
  }
  const version = document.version;
  const elevations = new Map<number, number>();
  const result = objectIds.map((objectId): TerrainObjectAnchor => {
    const object = objects.get(objectId);
    if (!object || !object.position || !["ObjectDoodad", "ObjectUnit"].includes(object.kind))
      throw Error("TERRAIN_OBJECT_ANCHOR_NOT_PLACEABLE: " + objectId);
    const position = object.position.split(",");
    if (position.length !== 3 || position.some(value => !value.trim() || !Number.isFinite(Number(value))))
      throw Error("TERRAIN_OBJECT_ANCHOR_INVALID_POSITION: " + objectId);
    const [x, y, z] = position.map(Number);
    if (object.kind === "ObjectUnit") return {objectId, mode: "unit", beforeZ: z, afterZ: z};
    const flag = object.flags.HeightAbsolute;
    const attribute = object.attributes.HeightAbsolute;
    if ((flag !== undefined && !["0", "1"].includes(flag)) ||
        (attribute !== undefined && attribute !== flag))
      throw Error("TERRAIN_OBJECT_ANCHOR_AMBIGUOUS_HEIGHT_MODE: " + objectId);
    // Editor 5.0.17 loads ordinary v27 doodads with absent or zero
    // HeightAbsolute at their stored world Z and adjusts them during terrain edits.
    const explicitOffset = object.flags.HeightOffset === "1" || object.attributes.HeightOffset === "1";
    if (explicitOffset || (flag !== "1" && version !== "27"))
      return {objectId, mode: "other_doodad", beforeZ: z, afterZ: z};
    const point = {x, y};
    const beforeGround = ground(before, point, objectId);
    const afterGround = ground(after, point, objectId);
    const nextZ = Number((z + afterGround - beforeGround).toFixed(6));
    const afterZ = Math.abs(nextZ - z) > 0.000001 ? nextZ : z;
    if (afterZ !== z) elevations.set(objectId, afterZ);
    const mode = flag === "1" ? "absolute_doodad" : "implicit_absolute_doodad";
    return {objectId, mode, beforeZ: z, afterZ, beforeGround, afterGround};
  });
  document.setPositionsZ(elevations);
  return result;
}
