import {TerrainDescriptor, HeightMap} from "./document.js";
import {attributesXml, patchGeometrySection, requireGeometryListContents} from "./nativeGeometry.js";
import type {TerrainState} from "./terrainState.js";
import {parseTerrainXml, type TerrainRamp} from "./surface/format/terrain-params.js";
import {readVertexColor, writeVertexColor, type VtclEntry} from "./surface/format/formats/vertex-color.js";
import type {Point2, TerrainRegionTransfer} from "./types.js";
import { TERRAIN_CLIFF_HOLE_BIT as cliffHole } from "./visibility.js";

export const geometryCopyComponents = [
  "t3HeightMap", "t3SyncHeightMap", "t3SyncCliffLevel", "t3CellFlags", "t3VertCol", "Terrain",
] as const;
interface Bounds {minX: number; minY: number; maxX: number; maxY: number}

export function supportsGeometryCopy(state: TerrainState) {
  const {descriptor: d, sync, visibility} = state;
  const cliff = state.sources.get("t3SyncCliffLevel");
  const width = d.width - 1, height = d.height - 1;
  return d.version === 115 && d.offset.every(v => v === 0) && d.scale.every(v => v === 1) &&
    width % 2 === 0 && height % 2 === 0 && !!visibility && !!sync &&
    [16, 20, 24].every(o => sync.bytes.readInt32LE(o) === 0) &&
    [28, 32, 36].every(o => sync.bytes.readInt32LE(o) === 4096) &&
    !state.sources.get("Terrain")?.length && cliff?.length === 32 + width * height * 2 &&
    cliff.toString("ascii", 0, 4) === "CLIF" && cliff.readUInt32LE(4) === 100 &&
    cliff.readUInt32LE(8) === width && cliff.readUInt32LE(12) === height;
}

function selection(state: TerrainState, origin: Point2, width: number, height: number): Bounds {
  if (!supportsGeometryCopy(state)) throw new Error("GEOMETRY_COPY_NATIVE_PROFILE_UNSUPPORTED");
  const {x, y} = origin;
  if (![x, y, width, height].every(v => Number.isInteger(v) && v % 2 === 0))
    throw new Error("GEOMETRY_COPY_REQUIRES_TWO_CELL_GRID");
  if (width <= 0 || height <= 0 || x < 0 || y < 0 || x + width >= state.heights.width || y + height >= state.heights.height)
    throw new Error("GEOMETRY_COPY_OUT_OF_BOUNDS");
  return {minX: x, minY: y, maxX: x + width, maxY: y + height};
}

const intersects = (a: Bounds, b: Bounds) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
const contains = (a: Bounds, b: Bounds) => a.minX <= b.minX && a.maxX >= b.maxX && a.minY <= b.minY && a.maxY >= b.maxY;
const inset = (b: Bounds, n: number) => ({minX: b.minX + n, minY: b.minY + n, maxX: b.maxX - n, maxY: b.maxY - n});

function rampBounds(ramp: TerrainRamp): Bounds {
  const frames = Object.values(ramp.frames);
  if (!ramp.frames.mid || !frames.length) throw new Error("GEOMETRY_COPY_UNBOUND_RAMP_FRAME");
  const frameBounds = frames.map(frame => {
    const {center: [x, y], width, height, up, right} = frame;
    const dx = Math.abs(up[0] * width) + Math.abs(right[0] * height) + 2;
    const dy = Math.abs(up[1] * width) + Math.abs(right[1] * height) + 2;
    return {minX: x - dx, minY: y - dy, maxX: x + dx, maxY: y + dy};
  });
  return {
    minX: Math.min(...frameBounds.map(b => b.minX)), minY: Math.min(...frameBounds.map(b => b.minY)),
    maxX: Math.max(...frameBounds.map(b => b.maxX)), maxY: Math.max(...frameBounds.map(b => b.maxY)),
  };
}

function geometryRows(state: TerrainState, area: Bounds) {
  const {descriptor: d} = state;
  requireGeometryListContents(d.source);
  const parsed = parseTerrainXml(d.source);
  const nodes = (tag: string) => {
    const list = d.parsed.nodes.find(n => n.tag === tag && n.parentId === d.heightMap.id);
    return {list, rows: list?.childIds.map(id => d.parsed.nodes[id]) ?? []};
  };
  const columnCount = (d.width - 1) / 2, cellCount = columnCount * (d.height - 1) / 2;
  const cliffs = nodes("cliffCellList"), ramps = nodes("rampList");
  const cliffCells = parsed.cliffCells ?? [], rampList = parsed.ramps ?? [];
  if (parsed.cliffCellCount !== cellCount || cliffCells.length !== cliffs.rows.length ||
      rampList.length !== ramps.rows.length ||
      new Set(cliffCells.map(cell => cell.index)).size !== cliffCells.length ||
      cliffCells.some(cell => cell.index >= cellCount))
    throw new Error("GEOMETRY_COPY_INVALID_TOPOLOGY_LIST");
  if (parsed.cliffDoodads?.some(({position: [x, y]}) =>
    x >= area.minX - 2 && x <= area.maxX + 2 && y >= area.minY - 2 && y <= area.maxY + 2))
    throw new Error("GEOMETRY_COPY_CLIFF_DOODAD_UNSUPPORTED");
  const cells = cliffCells.map((cell, index) => {
    const x = 2 * (cell.index % columnCount), y = 2 * Math.floor(cell.index / columnCount);
    const bounds = {minX: x, minY: y, maxX: x + 2, maxY: y + 2};
    const selected = intersects(area, bounds);
    if (cell.flags !== 0 && selected && !contains(inset(area, 2), bounds))
      throw new Error(`GEOMETRY_COPY_CLIFF_AT_SEAM: ${x},${y}`);
    return {...cell, x, y, selected, xml: d.source.slice(cliffs.rows[index].start, cliffs.rows[index].end)};
  });
  const rampRows = rampList.map((ramp, index) => {
    const bounds = rampBounds(ramp), selected = intersects(area, bounds);
    if (selected && (!contains(area, bounds) || ramp.rampHardTileHandles))
      throw new Error("GEOMETRY_COPY_RAMP_CONTACTS_SEAM_OR_HARD_TILE");
    return {ramp, selected, xml: d.source.slice(ramps.rows[index].start, ramps.rows[index].end)};
  });
  return {parsed, cells, ramps: rampRows, columnCount, cellCount, cliffAttributes: cliffs.list?.attrs, rampAttributes: ramps.list?.attrs};
}

function shiftedGeometryColors(target: TerrainState, donor: TerrainState, source: Bounds, destination: Bounds, dx: number, dy: number) {
  const old = target.sources.get("t3VertCol"), incoming = donor.sources.get("t3VertCol");
  const read = (bytes?: Buffer) => bytes?.length ? readVertexColor(bytes) : undefined;
  const targetData = read(old), donorData = read(incoming);
  const selected = ({header}: VtclEntry, area: Bounds) => {
    if (header.layerIndex !== 2 && header.layerIndex !== 4) return false;
    if (![header.minX, header.minY, header.maxX, header.maxY].every(Number.isFinite))
      throw new Error("GEOMETRY_COPY_COLOR_BOUNDS_UNSUPPORTED");
    if (!intersects(header, area)) return false;
    if (!contains(area, header) || ![header.minX, header.minY, header.maxX, header.maxY].every(Number.isSafeInteger))
      throw new Error("GEOMETRY_COPY_COLOR_RECORD_CONTACTS_SEAM");
    return true;
  };
  const copied = donorData?.entries.filter(entry => selected(entry, source)) ?? [];
  const kept = targetData?.entries.filter(entry => !selected(entry, destination)) ?? [];
  if (!copied.length && kept.length === (targetData?.entries.length ?? 0)) return old;
  if (!targetData || targetData.version !== 104 || (copied.length > 0 && donorData?.version !== 104))
    throw new Error("GEOMETRY_COPY_COLOR_VERSION_UNSUPPORTED");
  for (const {header, data} of copied) {
    const raw = new Uint8Array(header.raw), view = new DataView(raw.buffer);
    const minX = header.minX + dx, minY = header.minY + dy, maxX = header.maxX + dx, maxY = header.maxY + dy;
    [minX, minY, maxX, maxY].forEach((value, i) => view.setFloat32(8 + i * 4, value, true));
    kept.push({header: {...header, raw, minX, minY, maxX, maxY}, data});
  }
  return Buffer.from(writeVertexColor({...targetData, entries: kept}));
}

/** Exact cell and frame transport with a closed, compatible boundary. */
export function copyGeometryRegion(target: TerrainState, donor: TerrainState, op: TerrainRegionTransfer) {
  const {source, destination, width, height} = op;
  const src = selection(donor, source, width, height), dst = selection(target, destination, width, height);
  const dx = destination.x - source.x, dy = destination.y - source.y;
  if (target === donor && !dx && !dy) return false;

  const from = geometryRows(donor, src), into = geometryRows(target, dst);
  const cliffSet = (slot: number) => {
    const id = from.parsed.cliffSets?.[slot];
    if (id && into.parsed.cliffSets?.[slot] === id) return slot;
    const resolved = id ? into.parsed.cliffSets?.indexOf(id) : undefined;
    if (resolved === undefined || resolved < 0) throw new Error(`GEOMETRY_COPY_CLIFF_SET_UNAVAILABLE: ${id ?? slot}`);
    return resolved;
  };
  const rows = into.cells.filter(cell => !cell.selected);
  for (const cell of from.cells.filter(cell => cell.selected)) {
    const index = (cell.y + dy) / 2 * into.columnCount + (cell.x + dx) / 2;
    rows.push({...cell, index, xml: `<cc ${attributesXml({...cell.attributes, i: index, cid: cliffSet(cell.cliffSetIndex)})}/>`});
  }
  const ramps = into.ramps.filter(row => !row.selected).map(row => row.xml);
  for (const {ramp} of from.ramps.filter(row => row.selected)) {
    const attrs: Record<string, string> = {...ramp.rawAttributes, cid: String(cliffSet(ramp.cliffSetIndex))};
    for (const key of Object.keys(ramp.frames) as Array<keyof TerrainRamp["frames"]>) {
      const [x, y] = ramp.frames[key]!.center;
      attrs[key] = attrs[key].replace(/c=\([^)]*\)/, `c=(${x + dx}, ${y + dy})`);
    }
    ramps.push(`<ramp ${attributesXml(attrs)}/>`);
  }

  // All readers continue to see the original source when the rectangles overlap.
  const sourceHeight = donor.heights, destinationHeight = target.heights;
  const sourceSync = donor.sync!.bytes, originalSync = target.sync!.bytes;
  const sourceCliffs = donor.sources.get("t3SyncCliffLevel")!, originalCliffs = target.sources.get("t3SyncCliffLevel")!;
  const sourceFlags = donor.visibility!.bytes, originalFlags = target.visibility!.bytes;
  const heightBytes = Buffer.from(destinationHeight.bytes), syncBytes = Buffer.from(originalSync);
  const cliffBytes = Buffer.from(originalCliffs), flagBytes = Buffer.from(originalFlags);
  const sourceDescriptor = sourceHeight.descriptor, targetDescriptor = destinationHeight.descriptor;
  const sameQuantization = sourceDescriptor.quantizeScale === targetDescriptor.quantizeScale &&
    sourceDescriptor.quantizeBias === targetDescriptor.quantizeBias;
  const tolerance = sourceDescriptor.quantizeScale + targetDescriptor.quantizeScale;
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) {
    const sx = source.x + x, sy = source.y + y, tx = destination.x + x, ty = destination.y + y;
    const sourceIndex = sy * sourceHeight.width + sx, targetIndex = ty * destinationHeight.width + tx;
    if (!x || !y || x === width || y === height) {
      if (sourceHeight.mask(sx, sy) !== destinationHeight.mask(tx, ty) ||
          Math.abs(sourceHeight.z(sx, sy) - destinationHeight.z(tx, ty)) > tolerance ||
          sourceSync.readUInt32LE(64 + sourceIndex * 4) !== originalSync.readUInt32LE(64 + targetIndex * 4))
        throw new Error(`GEOMETRY_COPY_SEAM_MISMATCH: ${tx},${ty}`);
      continue; // Shared boundary vertices retain the destination byte representation.
    }
    const sourceOffset = 32 + sourceIndex * 6, targetOffset = 32 + targetIndex * 6;
    sourceHeight.bytes.copy(heightBytes, targetOffset, sourceOffset, sourceOffset + 6);
    if (!sameQuantization) for (const lane of [0, 2]) {
      const raw = sourceHeight.bytes.readUInt16LE(sourceOffset + lane);
      const height = raw * sourceDescriptor.quantizeScale - sourceDescriptor.quantizeBias;
      const mapped = Math.round((height + targetDescriptor.quantizeBias) / targetDescriptor.quantizeScale);
      if (mapped < 0 || mapped > 65535) throw new Error(`GEOMETRY_COPY_QUANTIZATION_RANGE: ${tx},${ty}`);
      heightBytes.writeUInt16LE(mapped, targetOffset + lane);
    }
    sourceSync.copy(syncBytes, 64 + targetIndex * 4, 64 + sourceIndex * 4, 68 + sourceIndex * 4);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sourceIndex = (source.y + y) * (sourceHeight.width - 1) + source.x + x;
    const targetIndex = (destination.y + y) * (destinationHeight.width - 1) + destination.x + x;
    cliffBytes.writeUInt16LE(sourceCliffs.readUInt16LE(32 + 2 * sourceIndex), 32 + 2 * targetIndex);
    flagBytes[32 + targetIndex] = (originalFlags[32 + targetIndex] & ~cliffHole) | (sourceFlags[32 + sourceIndex] & cliffHole);
  }

  let xml = target.descriptor.source;
  if (into.cells.some(cell => cell.selected) || from.cells.some(cell => cell.selected)) {
    const cc = rows.sort((left, right) => left.index - right.index).map(row => row.xml).join("");
    const attrs = {...into.cliffAttributes, num: into.cellCount, numOccupied: rows.filter(row => row.flags !== 0).length};
    xml = patchGeometrySection(xml, "cliffCellList", `<cliffCellList ${attributesXml(attrs)}>${cc}</cliffCellList>`);
  }
  if (into.ramps.some(row => row.selected) || from.ramps.some(row => row.selected)) {
    const attrs = {...into.rampAttributes, num: ramps.length};
    xml = patchGeometrySection(xml, "rampList", `<rampList ${attributesXml(attrs)}>${ramps.join("")}</rampList>`);
  }
  const colors = shiftedGeometryColors(target, donor, src, dst, dx, dy);
  const changed = xml !== target.descriptor.source || !heightBytes.equals(destinationHeight.bytes) ||
    !syncBytes.equals(originalSync) || !cliffBytes.equals(originalCliffs) ||
    !flagBytes.equals(originalFlags) || !!colors && !colors.equals(target.sources.get("t3VertCol")!);
  if (!changed) return false;
  target.descriptor = new TerrainDescriptor(xml);
  target.heights = new HeightMap(heightBytes, target.descriptor);
  syncBytes.copy(originalSync);
  flagBytes.copy(originalFlags);
  target.sources.set("t3Terrain.xml", Buffer.from(xml));
  target.sources.set("t3HeightMap", heightBytes);
  target.sources.set("t3SyncCliffLevel", cliffBytes);
  if (colors) target.sources.set("t3VertCol", colors);
  return true;
}
