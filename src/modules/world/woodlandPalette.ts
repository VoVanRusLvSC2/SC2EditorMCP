import type { WorldSpec } from "./plan.js";

const woodlandPalettes = {
  Agria: {
    track: "AgriaDirtRough", wear: "AgriaDirt", verge: "AgriaGrassYellow", grass: "AgriaGrassGreen",
    floor: "AgriaFoliage", stone: "AgriaRock", soil: "AgriaDirtRough",
    tree: "AgriaTree", underbrush: "AgriaUnderbrush", shrub: "AgriaShrub",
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
