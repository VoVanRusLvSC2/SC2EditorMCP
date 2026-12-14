import {seededRandom} from "../../core/seededRandom.js";
import {areaBounds, areaWeight} from "../../core/geometry.js";
import type {TerrainState} from "./terrainState.js";
import {DLFT_HEADER_BYTES, DLFT_V103_MAX_RECORDS, DLFT_V103_RECORD_BYTES, FLUFF_DOODAD_MAGIC} from "./surface/format/formats/fluff-doodad.js";
import {TERRAIN_FOLIAGE_BIT} from "./visibility.js";
import type {Point2, TerrainOperation} from "./types.js";

type FoliageBrush = Extract<TerrainOperation, {op: "foliage.paint"}>;
type FoliageGenerate = Extract<TerrainOperation, {op: "foliage.generate"}>;
const component = "t3FluffDoodad";
const countOffset = DLFT_HEADER_BYTES - 4;

function candidateCount(bytes: Buffer) {
  if (bytes.length < DLFT_HEADER_BYTES || bytes.toString("ascii", 0, 4) !== FLUFF_DOODAD_MAGIC ||
      bytes.readUInt32LE(4) !== 103) return undefined;
  const count = bytes.readUInt32LE(countOffset);
  return count <= DLFT_V103_MAX_RECORDS && bytes.length === DLFT_HEADER_BYTES + count * DLFT_V103_RECORD_BYTES
    ? count : undefined;
}

export function supportsFoliageBrush(state: TerrainState) {
  return !!state.visibility && [114, 115].includes(state.descriptor.version) &&
    state.descriptor.scale.every(value => value === 1);
}

export function supportsFoliageGeneration(state: TerrainState) {
  const {descriptor, visibility: flags, syncTextures: sync, masks} = state;
  const bytes = state.sources.get(component);
  if (!flags || !sync || !masks || !bytes || !supportsFoliageBrush(state) || descriptor.version !== 115 ||
      flags.width > 256 || flags.height > 256 || descriptor.offset.some(value => value !== 0) ||
      candidateCount(bytes) === undefined) return false;
  const textures = new Map(descriptor.textures.map(({slot, id}) => [slot, id]));
  if (descriptor.textures.some(({slot, id}) => id && sync.names[slot] !== id) ||
      sync.names.some((id, slot) => id && textures.get(slot) !== id)) return false;
  for (let y = 0; y < flags.height; y++) {
    for (let x = 0; x < flags.width; x++) {
      const bank = descriptor.blockSet(x, y);
      if (bank >= sync.setCount || bank !== sync.bankAt(x, y)) return false;
    }
  }
  return true;
}

export function inspectFoliage(state: TerrainState, cells: Point2[]) {
  const flags = state.visibility;
  if (!flags) throw new Error("FOLIAGE_LFCT_PROFILE_UNSUPPORTED");
  const bytes = state.sources.get(component);
  let allowedCells = 0;
  for (let y = 0; y < flags.height; y++)
    for (let x = 0; x < flags.width; x++)
      if (flags.foliageAllowed(x, y)) allowedCells++;
  return {permissionComponent: "t3CellFlags", permissionBit: TERRAIN_FOLIAGE_BIT,
    cells: [flags.width, flags.height], allowedCells,
    candidateComponent: component, candidateCount: bytes?.length ? candidateCount(bytes) ?? null : 0,
    generationSupported: supportsFoliageGeneration(state),
    samples: cells.map(({x, y}) => ({x, y, rawFlags: flags.raw(x, y), allowed: flags.foliageAllowed(x, y)}))};
}

export function paintFoliage(state: TerrainState, op: FoliageBrush) {
  if (!supportsFoliageBrush(state)) throw new Error("FOLIAGE_LFCT_PROFILE_UNSUPPORTED");
  const flags = state.visibility!;
  const allowed = op.mode === "allow";
  if (op.cells) {
    for (const {x, y} of op.cells) flags.setFoliageAllowed(x, y, allowed);
    return;
  }
  const area = op.area!, [ox, oy] = state.descriptor.offset;
  const {minX, minY, maxX, maxY} = areaBounds(area);
  for (let y = Math.max(0, Math.ceil(minY - oy - 0.5)); y <= Math.min(flags.height - 1, Math.floor(maxY - oy - 0.5)); y++)
    for (let x = Math.max(0, Math.ceil(minX - ox - 0.5)); x <= Math.min(flags.width - 1, Math.floor(maxX - ox - 0.5)); x++)
      if (areaWeight(area, {x: ox + x + 0.5, y: oy + y + 0.5}) > 0) flags.setFoliageAllowed(x, y, allowed);
}

/** Replace the candidate layer using seeded positions and the painted texture weights. */
export function generateFoliage(state: TerrainState, {density, seed}: FoliageGenerate) {
  if (!supportsFoliageGeneration(state)) throw new Error("FOLIAGE_GENERATION_PROFILE_UNSUPPORTED");
  const flags = state.visibility!, mask = state.masks!, names = state.syncTextures!.names;
  const random = seededRandom(seed);
  const count = Math.floor(flags.width * flags.height * density);
  const next = Buffer.alloc(DLFT_HEADER_BYTES + count * DLFT_V103_RECORD_BYTES);
  state.sources.get(component)!.copy(next, 0, 0, DLFT_HEADER_BYTES);
  const weights = new Uint8Array(8);
  let written = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.fround(random() * flags.width), y = Math.fround(random() * flags.height);
    const cellX = Math.floor(x), cellY = Math.floor(y);
    if (cellX >= flags.width || cellY >= flags.height || !flags.foliageAllowed(cellX, cellY)) continue;
    const texelX = Math.floor(8 * x), texelY = Math.floor(8 * y);
    const firstSlot = state.descriptor.blockSet(cellX, cellY) * 8;
    let total = 0;
    for (let slot = 0; slot < weights.length; slot++) {
      weights[slot] = names[firstSlot + slot] ? mask.get(texelX, texelY, slot) : 0;
      total += weights[slot];
    }
    if (!total) continue;
    let pick = random() * total;
    let slot = 0;
    while (pick >= weights[slot]) pick -= weights[slot++];
    const offset = DLFT_HEADER_BYTES + written * DLFT_V103_RECORD_BYTES;
    next.writeFloatLE(x, offset);
    next.writeFloatLE(y, offset + 4);
    // DLFT v103 stores the bank-local layer. The bank comes from the position.
    next[offset + 8] = slot;
    written++;
  }
  next.writeUInt32LE(written, countOffset);
  state.sources.set(component, next.subarray(0, DLFT_HEADER_BYTES + written * DLFT_V103_RECORD_BYTES));
}
