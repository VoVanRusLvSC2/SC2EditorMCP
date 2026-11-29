import type { TerrainOperation } from "../terrain/types.js";
import type { TerrainDepthFog } from "../terrain/lighting.js";
import type { WorldSpec } from "./plan.js";

type Preset = Extract<TerrainOperation, { op: "lighting.preset" }>;

export const redstoneCanyonFog: TerrainDepthFog = {
  color: [255, 45, 38, 42], density: .018, falloff: .13, startHeight: -1.85,
};

/** Local overlays on the installed terrain lighting. The parent keeps the native sky and HDR setup. */
export function regionalLighting(spec: WorldSpec): Preset | undefined {
  if (spec.mode !== "mission" || spec.landscape !== "campaign" || !spec.fortifiedBases ||
      spec.stages || spec.sharedPalette) return;
  const theme = spec.zones[0].tileSet;
  if (spec.zones.some(zone => zone.tileSet !== theme || zone.biome !== "natural" ||
      zone.composition || zone.room || zone.facility)) return;
  if (theme === "Redstone") return {
    op: "lighting.preset", id: "WorldRedstoneRim", parent: theme,
    ambientColor: [.31, .35, .44], exposure: 1.64, whitePoint: 2.2,
    directional: [
      { index: "Key", color: [.84, .82, .77], intensity: 1.03 },
      { index: "Fill", color: [.62, .58, .54], direction: [-.49, -.82, -.28], intensity: .62 },
    ],
  };
  if (theme === "Agria") return {
    op: "lighting.preset", id: "WorldAgriaDaylight", parent: theme,
    ambientColor: [.45, .47, .42], exposure: 1.53, whitePoint: 2,
    directional: [
      { index: "Key", color: [.98, .97, .86], intensity: 1 },
      { index: "Fill", color: [.48, .57, .42], direction: [-.46, -.81, -.24], intensity: .5 },
    ],
  };
}
