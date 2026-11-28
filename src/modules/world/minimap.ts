import { minimapTga } from "../map/minimap.js";
import type { TerrainState } from "../terrain/operations.js";
import { riverDepth, type Structures } from "./structures.js";

const regionalColors: Record<string, [number, number, number]> = {
  AgriaConcrete: [124, 125, 116], AgriaCrops: [127, 125, 70], AgriaDirt: [103, 95, 73],
  AgriaDirtRough: [98, 85, 66], AgriaFoliage: [60, 88, 53], AgriaGrassGreen: [78, 103, 61],
  AgriaGrassYellow: [117, 120, 74], AgriaRock: [108, 105, 93],
  RedstoneDirt: [92, 86, 90], RedstoneFossils: [126, 117, 109], RedstoneLavaCracks: [104, 72, 68],
  RedstonePanels: [137, 139, 141], RedstoneRock: [86, 82, 97], RedstoneRockyDirt: [100, 100, 106],
  RedstoneRough: [76, 75, 84],
};

function materialColor(name: string): [number, number, number] {
  if (Object.hasOwn(regionalColors, name)) return regionalColors[name];
  if (/grass|foliage|crops|moss/i.test(name)) return [89, 110, 70];
  if (/panel|concrete|metal/i.test(name)) return [143, 148, 152];
  if (/dirt|sand|gravel/i.test(name)) return [134, 111, 88];
  if (/lava|crack/i.test(name)) return [113, 76, 68];
  return [107, 103, 99];
}

/** North-up terrain overview from the masks and relief of the generated world. */
export function worldTerrainMinimap(state: TerrainState, structures: Structures, volcanic: boolean, size: number) {
  const { heights, descriptor, masks, syncTextures } = state;
  const width = heights.width - 1, height = heights.height - 1;
  const pixelScale = size / Math.max(width, height);
  const offsetX = (size - width * pixelScale) / 2, offsetY = (size - height * pixelScale) / 2;
  const colors = syncTextures?.names.map(materialColor) ?? [materialColor("")];
  const water = volcanic ? [225, 104, 38] : [64, 112, 128];
  const rgb = new Uint8Array(size * size * 3);
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const x = (col + .5 - offsetX) / pixelScale;
      const y = height - (row + .5 - offsetY) / pixelScale;
      if (x < 0 || y < 0 || x >= width || y >= height || state.visibility?.atGrid(x, y)) continue;
      const low = heights.sample({ x: Math.max(0, x - .6), y: Math.min(height, y + .6) }).height;
      const high = heights.sample({ x: Math.min(width, x + .6), y: Math.max(0, y - .6) }).height;
      const light = Math.max(.56, Math.min(1.22, .96 + .20 * (high - low)));
      const wave = Math.min(1, riverDepth(x, y, structures) / .55);
      const bank = descriptor.blockSet(Math.floor(x), Math.floor(y));
      const weights = masks?.weights(Math.floor(x * 8), Math.floor(y * 8)) ?? [15];
      const out = (row * size + col) * 3;
      for (let channel = 0; channel < 3; channel++) {
        const ground = weights.reduce((sum, weight, slot) =>
          sum + weight * (colors[8 * bank + slot] ?? colors[0])[channel], 0) / 15;
        rgb[out + channel] = Math.round((1 - wave) * light * ground + wave * water[channel]);
      }
    }
  return minimapTga(rgb, size, size);
}
