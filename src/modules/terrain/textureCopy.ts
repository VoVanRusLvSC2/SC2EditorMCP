import type {TerrainState, TerrainTouches} from "./terrainState.js";
import type {TerrainRegionTransfer} from "./types.js";

export function supportsTerrainTextures(state: TerrainState): boolean {
  const { descriptor, masks, syncTextures } = state;
  if (!masks || !syncTextures || descriptor.scale.some(value => value !== 1)) return false;
  if ([114, 115].includes(descriptor.version)) return true;
  // The observed v113 maps have the legacy implicit bank and no per-block assignments.
  return descriptor.version === 113 && syncTextures.version === 100 &&
    descriptor.textures.every(({ slot, id }) => !id || syncTextures.names[slot] === id) &&
    !descriptor.parsed.nodes.some(node => node.tag === "blockTextureSet" && node.attrs.tileSet !== "0");
}

function palette(state: TerrainState) {
  const sync = state.syncTextures!;
  const declared = new Map(state.descriptor.textures.map(({slot, id}) => [slot, id]));
  return sync.names.map((id, slot) => id && id === declared.get(slot) ? id : undefined);
}

/** Copy exact native mask weights between aligned cell rectangles. */
export function copyTextureRegion(target: TerrainState, donor: TerrainState, op: TerrainRegionTransfer, touches?: TerrainTouches) {
  const {source, destination, width, height} = op;
  const sourceMasks = donor.masks, targetMasks = target.masks;
  if (!sourceMasks || !targetMasks || !donor.syncTextures || !target.syncTextures)
    throw new Error("TEXTURE_COMPONENTS_REQUIRED");
  if (!supportsTerrainTextures(donor))
    throw new Error("TEXTURE_COPY_DONOR_FORMAT_UNSUPPORTED");
  if (!supportsTerrainTextures(target))
    throw new Error("TEXTURE_COPY_TARGET_FORMAT_UNSUPPORTED");
  if (source.x + width > donor.syncTextures.width || source.y + height > donor.syncTextures.height ||
      destination.x + width > target.syncTextures.width || destination.y + height > target.syncTextures.height)
    throw new Error("TEXTURE_COPY_OUT_OF_BOUNDS");

  const sourcePalette = palette(donor), targetPalette = palette(target);
  const rows = height * 8, columns = width * 8;
  // Read the entire selection first so overlapping copies see the original masks.
  const weights = new Uint8Array(columns * rows * 8);
  const mappings = new Map<number, number[]>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const fromX = source.x + x, fromY = source.y + y;
      const toX = destination.x + x, toY = destination.y + y;
      const fromBank = donor.descriptor.blockSet(fromX, fromY);
      const toBank = target.descriptor.blockSet(toX, toY);
      if (!Number.isInteger(fromBank) || fromBank < 0 || fromBank >= donor.syncTextures.setCount ||
          !Number.isInteger(toBank) || toBank < 0 || toBank >= target.syncTextures.setCount)
        throw new Error("INVALID_BLOCK_TEXTURE_SET");
      const key = fromBank * 8 + toBank;
      let mapping = mappings.get(key);
      if (!mapping) {
        const destinationIds = targetPalette.slice(toBank * 8, toBank * 8 + 8);
        mapping = sourcePalette.slice(fromBank * 8, fromBank * 8 + 8).map((id, layer) => {
          if (!id) return -1;
          if (destinationIds[layer] === id) return layer;
          const index = destinationIds.indexOf(id);
          return index === destinationIds.lastIndexOf(id) ? index : -1;
        });
        mappings.set(key, mapping);
      }
      for (let dy = 0; dy < 8; dy++) {
        for (let dx = 0; dx < 8; dx++) {
          const offset = ((y * 8 + dy) * columns + x * 8 + dx) * 8;
          for (let layer = 0; layer < 8; layer++) {
            const weight = sourceMasks.get(fromX * 8 + dx, fromY * 8 + dy, layer);
            if (!weight) continue;
            const toLayer = mapping[layer];
            if (toLayer < 0)
              throw new Error(`TEXTURE_COPY_MATERIAL_UNAVAILABLE: ${sourcePalette[fromBank * 8 + layer] ?? `bank ${fromBank}, slot ${layer}`} at destination cell ${toX},${toY}`);
            if (weights[offset + toLayer])
              throw new Error(`TEXTURE_COPY_AMBIGUOUS_MATERIAL: ${sourcePalette[fromBank * 8 + layer]} at destination cell ${toX},${toY}`);
            weights[offset + toLayer] = weight;
          }
        }
      }
    }
  }

  const pixel = new Int16Array(8);
  const minX = destination.x * 8, minY = destination.y * 8;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const offset = (y * columns + x) * 8;
      for (let layer = 0; layer < 8; layer++) pixel[layer] = weights[offset + layer];
      if (pixel.every((weight, layer) => weight === targetMasks.get(minX + x, minY + y, layer))) continue;
      touches?.texture(minX + x, minY + y);
      targetMasks.setQuantizedWeights(minX + x, minY + y, pixel);
    }
  }
  return {minX, minY, maxX: minX + columns - 1, maxY: minY + rows - 1};
}
