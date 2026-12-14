import { areaBounds, areaWeight } from "../../core/geometry.js";
import type { TerrainDescriptor } from "./document.js";
import type { TerrainArea } from "./types.js";

export const lightingMapFile = "LightingMap.tga";
const samplesPerCell = 4;
const headerBytes = 18;
const footer = Buffer.concat([Buffer.alloc(8), Buffer.from("TRUEVISION-XFILE.\0", "ascii")]);
const channels = [2, 1, 0, 3] as const; // RGBA region weights in native BGRA storage.
import type { LightingRegionIndex } from "./lighting.js";
export type { LightingRegionIndex } from "./lighting.js";

function dimensions(terrain: TerrainDescriptor) {
  const width = (terrain.width - 1) * samplesPerCell;
  const height = (terrain.height - 1) * samplesPerCell;
  if (width * height > 16_777_216) throw Error("LIGHTING_MAP_PIXEL_LIMIT");
  return { width, height };
}

function readLightingMap(bytes: Buffer, width: number, height: number) {
  const end = headerBytes + width * height * 4;
  if (
    bytes.length !== end + footer.length || !bytes.subarray(end).equals(footer) ||
    bytes[2] !== 2 || bytes[16] !== 32 || bytes[17] !== 40 ||
    bytes[0] !== 0 || bytes[1] !== 0 || bytes.subarray(3, 12).some(Boolean)
  ) throw Error("LIGHTING_MAP_TGA_PROFILE_UNSUPPORTED");
  if (bytes.readUInt16LE(12) !== width || bytes.readUInt16LE(14) !== height)
    throw Error("LIGHTING_MAP_TERRAIN_DIMENSIONS_MISMATCH");
  return bytes.subarray(headerBytes, end);
}

export function inspectLightingMap(terrain: TerrainDescriptor, bytes: Buffer | undefined) {
  const size = dimensions(terrain);
  if (!bytes?.length) return { present: false, ...size, samplesPerCell };
  const pixels = readLightingMap(bytes, size.width, size.height);
  const pixelsByRegion = [0, 0, 0, 0];
  for (let offset = 0; offset < pixels.length; offset += 4)
    for (let region = 0; region < 4; region++)
      if (pixels[offset + channels[region]] > 0) pixelsByRegion[region]++;
  return { present: true, ...size, samplesPerCell, pixelsByRegion };
}

/** Blend a single region into the selected area, preserving weights outside it. */
export function paintLightingMap(
  terrain: TerrainDescriptor,
  existing: Buffer | undefined,
  area: TerrainArea,
  region: LightingRegionIndex,
  blend: number,
  strength: number,
): Buffer | undefined {
  const { width, height } = dimensions(terrain);
  const [originX, originY] = terrain.offset;
  const [stepX, stepY] = terrain.scale.map(scale => scale / samplesPerCell);
  const bounds = areaBounds(area);
  const left = Math.max(0, Math.floor((bounds.minX - originX) / stepX));
  const right = Math.min(width, Math.ceil((bounds.maxX - originX) / stepX));
  const bottom = Math.max(0, Math.floor((bounds.minY - originY) / stepY));
  const top = Math.min(height, Math.ceil((bounds.maxY - originY) / stepY));
  if (!strength || left >= right || bottom >= top) return undefined;

  const old = existing?.length ? readLightingMap(existing, width, height) : undefined;
  // Region zero is the default for a newly painted native map.
  if (!old && region === 0) return undefined;
  const result = old ? Buffer.from(existing!) : Buffer.alloc(headerBytes + width * height * 4 + footer.length);
  if (!old) {
    result[2] = 2;
    result.writeUInt16LE(width, 12);
    result.writeUInt16LE(height, 14);
    result[16] = 32;
    result[17] = 40;
    footer.copy(result, result.length - footer.length);
    for (let offset = headerBytes; offset < result.length - footer.length; offset += 4)
      result[offset + channels[0]] = 255;
  }

  const target = channels[region];
  let changed = false;
  for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) {
    const weight = strength * areaWeight(area, {
      x: originX + (x + 0.5) * stepX,
      y: originY + (y + 0.5) * stepY,
    }, blend);
    if (!weight) continue;
    const offset = headerBytes + ((height - y - 1) * width + x) * 4;
    const sum = result[offset] + result[offset + 1] + result[offset + 2] + result[offset + 3];
    // Existing maps can have small rounding deficits or fully transparent holes.
    const from = sum ? result[offset + target] / sum : Number(region === 0);
    const to = Math.round((from + (1 - from) * weight) * 255);
    const other = sum - result[offset + target];
    let cumulative = 0;
    let written = 0;
    for (const channel of channels) {
      if (channel === target) continue;
      cumulative += sum ? result[offset + channel] : Number(channel === channels[0]);
      const next = Math.round(cumulative * (255 - to) / (other || 1));
      changed ||= result[offset + channel] !== next - written;
      result[offset + channel] = next - written;
      written = next;
    }
    changed ||= result[offset + target] !== to;
    result[offset + target] = to;
  }
  return changed ? result : undefined;
}
