import { scanXml } from "../../core/xmlScanner.js";
import { HeightMap, TerrainDescriptor } from "./document.js";
import { attributesXml, patchGeometrySection } from "./nativeGeometry.js";
import type { TerrainState } from "./terrainState.js";
import type { Point2 } from "./types.js";
import { TERRAIN_CLIFF_HOLE_BIT } from "./visibility.js";

export const digSiteId = "TRaynor02DigSite";
const halfWidth = 8;
const flatCliffLevel = 64;
const maxHeightRange = 0.15; // The measured stock rim spans about 0.13 world units.

/** Place the measured unrotated MarSara shaft foundation on its native cell lattice. */
export function placeDigSite(state: TerrainState, center: Point2): boolean {
  const { descriptor, heights, visibility, sources } = state;
  const [width, height] = [heights.width - 1, heights.height - 1];
  const cliffs = sources.get("t3SyncCliffLevel");
  if (!visibility || descriptor.version !== 115 ||
      descriptor.offset.some(v => v !== 0) || descriptor.scale.some(v => v !== 1) ||
      descriptor.heightMap.attrs.tileSet !== "MarSara" ||
      !descriptor.cliffSets.some(set => set.name === "MarSaraCliff0") || sources.get("Terrain")?.length ||
      cliffs?.length !== 32 + width * height * 2 ||
      cliffs.toString("ascii", 0, 4) !== "CLIF" || cliffs.readUInt32LE(4) !== 100 ||
      cliffs.readUInt32LE(8) !== width || cliffs.readUInt32LE(12) !== height)
    throw Error("CLIFF_DOODAD_PROFILE_REQUIRES_MARSARA_V115");

  const { x, y } = center;
  const left = x - halfWidth, right = x + halfWidth;
  const bottom = y - halfWidth, top = y + halfWidth;
  if (![x, y].every(v => Number.isInteger(v) && v % 2 === 0) ||
      left < 1 || bottom < 1 || right >= width || top >= height)
    throw Error("CLIFF_DOODAD_REQUIRES_EVEN_CENTER_AND_INTERIOR_FOOTPRINT");

  const xml = descriptor.source;
  const parsed = scanXml(xml);
  const lists = parsed.nodes.filter(node =>
    node.parentId === descriptor.heightMap.id && node.tag === "cliffDoodadList");
  const list = lists[0];
  const rows = list?.childIds.map(id => parsed.nodes[id]) ?? [];
  if (lists.length > 1 || (list && Number(list.attrs.num) !== rows.length))
    throw Error("CLIFF_DOODAD_LIST_INVALID");
  let same = false;
  for (const row of rows) {
    const position = row.attrs.pos?.trim().split(/\s+/).map(Number);
    if (row.tag !== "cliffDoodad" || !row.attrs.name || position?.length !== 3 ||
        !position.every(Number.isFinite))
      throw Error("CLIFF_DOODAD_LIST_INVALID");
    const [oldX, oldY, oldZ] = position;
    if (row.attrs.name === digSiteId && oldX === x && oldY === y &&
        oldZ === 0 && row.attrs.rot === "0" && !same) {
      same = true;
      continue;
    }
    if (Math.abs(oldX - x) < 2 * halfWidth && Math.abs(oldY - y) < 2 * halfWidth)
      throw Error("CLIFF_DOODAD_OVERLAP");
  }

  let minZ = Infinity, maxZ = -Infinity;
  for (let cy = bottom; cy <= top; cy++) for (let cx = left; cx <= right; cx++) {
    const z = heights.z(cx, cy);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    if (cx === right || cy === top) continue;
    const flags = visibility.raw(cx, cy);
    if (cliffs.readUInt16LE(32 + (cy * width + cx) * 2) !== flatCliffLevel ||
        visibility.hidden(cx, cy) || !!(flags & TERRAIN_CLIFF_HOLE_BIT) !== same)
      throw Error("CLIFF_DOODAD_REQUIRES_CLEAR_LEVEL_ONE_GROUND");
  }
  if (maxZ - minZ > maxHeightRange) throw Error("CLIFF_DOODAD_REQUIRES_LEVEL_RIM");
  if (same) return false;

  const row = `<cliffDoodad ${attributesXml({ name: digSiteId, pos: `${x} ${y} 0 `, rot: 0 })}/>`;
  const content = list && !list.selfClosing ? xml.slice(list.startTagEnd, list.endTagStart) : "";
  const count = rows.length + 1;
  const fragment = `<cliffDoodadList ${attributesXml({ ...list?.attrs, num: count })}>${content}${row}</cliffDoodadList>`;
  const nextXml = list ? patchGeometrySection(xml, "cliffDoodadList", fragment) :
    xml.slice(0, descriptor.vert.start) + fragment + xml.slice(descriptor.vert.start);
  const nextDescriptor = new TerrainDescriptor(nextXml);
  for (let cy = bottom; cy < top; cy++) for (let cx = left; cx < right; cx++)
    visibility.setCliffHole(cx, cy);
  sources.set("t3Terrain.xml", Buffer.from(nextXml));
  state.descriptor = nextDescriptor;
  state.heights = new HeightMap(heights.bytes, nextDescriptor);
  return true;
}
