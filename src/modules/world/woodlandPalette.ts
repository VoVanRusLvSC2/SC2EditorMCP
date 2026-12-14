import { valueNoise } from "../../core/geometry.js";
import { smoothstep } from "./worldGeometry.js";
import type {WorldSpec} from "./layoutContracts.js";

export function jungleGroveCover(x: number, y: number, seed: number) {
  const warp = 4 * valueNoise(x / 9, y / 9, seed + 1);
  const canopy = valueNoise((x + .56 * y + warp) / 16, (y - .22 * x - warp) / 11, seed);
  return smoothstep((canopy + .22) / .79);
}

export function jungleFringeCover(x: number, y: number, bounds: WorldSpec["playableBounds"], seed: number) {
  if (!bounds) return 0;
  const distance = Math.min(x - bounds.left, bounds.right - x, y - bounds.bottom, bounds.top - y);
  const sweep = 4.6 * valueNoise(x / 17, y / 17, seed + 2) + 2.3 * valueNoise(x / 6, y / 6, seed + 4);
  return 1 - smoothstep((distance + sweep + 2) / 23);
}

export function jungleBackdropLift(x: number, y: number, bounds: NonNullable<WorldSpec["playableBounds"]>, seed: number) {
  const outside = Math.max(bounds.left - x, x - bounds.right, bounds.bottom - y, y - bounds.top);
  if (outside <= 0) return 0;
  const ridge = valueNoise(x / 14, y / 14, seed);
  const shoulder = valueNoise(x / 6, y / 6, seed + 3);
  const strength = smoothstep((ridge + .52) / 1.18);
  return smoothstep(outside / 6.5) * strength * (1.45 + 1.85 * strength + .55 * shoulder);
}

const woodlandPalettes = {
  Agria: {
    track: "AgriaDirtRough", wear: "AgriaDirt", verge: "AgriaGrassYellow", grass: "AgriaGrassGreen",
    floor: "AgriaFoliage", stone: "AgriaRock", soil: "AgriaDirtRough",
    tree: "AgriaTree", underbrush: "AgriaUnderbrush", shrub: "AgriaShrub",
  },
  BelShir: {
    track: "BelShirDirtDark", wear: "BelShirDirtLight", verge: "BelShirBrush", grass: "BelShirGrassLight",
    floor: "BelShirGrassDark", stone: "BelShirSmallTiles", soil: "BelShirDirtDark",
    tree: "BelShirTree", underbrush: "BelShirUnderbrush", shrub: "BelShirShrub",
  },
  Haven: {
    track: "HavenDirt", wear: "HavenRockSmooth", verge: "HavenGrassRocky", grass: "HavenGrass",
    floor: "HavenLeaves", stone: "HavenRockSmooth", soil: "HavenDirt",
    tree: "HavenTree", underbrush: "HavenUnderbrush", shrub: "HavenFoliage",
  },
} as const;

export type WoodlandPalette = (typeof woodlandPalettes)[keyof typeof woodlandPalettes];

export function woodlandPalette(zones: readonly { tileSet: string; biome: string }[]): WoodlandPalette | undefined {
  const terrain = zones[0]?.tileSet;
  if (!terrain || !Object.hasOwn(woodlandPalettes, terrain) ||
      zones.some(zone => zone.tileSet !== terrain || zone.biome !== "natural")) return;
  return woodlandPalettes[terrain as keyof typeof woodlandPalettes];
}

export function ruralWoodlandPalette(spec: WorldSpec) {
  if (spec.mode !== "mission" || spec.landscape !== "campaign" || spec.stages || spec.sharedPalette ||
      spec.fortifiedAccess || spec.zones.some(zone => zone.facility || zone.room || zone.composition) ||
      !spec.connections.some(road => road.kind === "road" && road.surfaceClass === "main") ||
      spec.connections.some(road => road.kind !== "road" && road.kind !== "passage")) return;
  return woodlandPalette(spec.zones);
}
