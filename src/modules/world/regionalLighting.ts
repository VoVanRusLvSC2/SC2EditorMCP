import type { TerrainOperation } from "../terrain/types.js";
import type { TerrainDepthFog } from "../terrain/lighting.js";
import type { WorldSpec } from "./plan.js";

type Preset = Extract<TerrainOperation, { op: "lighting.preset" }>;
type Binding = Extract<TerrainOperation, { op: "lighting.assign" }> & { parent?: never };

const campaignFog: Readonly<Record<string, TerrainDepthFog>> = {
  // The reference rail bed is at Z 8 and the generated rail bed is at Z 4.
  // Translate the fog height with the ground so the stock falloff reads alike.
  Tarsonis: { color: [255, 52, 87, 105], density: .09, falloff: .12, startHeight: -4 },
  Agria: { color: [255, 22, 43, 47], density: .06, falloff: .17, startHeight: -.9 },
  BelShir: { color: [255, 22, 33, 61], density: .07, falloff: .15, startHeight: 0 },
  // The regional surface sits lower than the stock volcanic mesas.
  Redstone: { color: [255, 170, 21, 0], density: .044, falloff: .22, startHeight: -1.05 },
};

/** Regional fog uses the WoL mission tints and the generated terrain's elevation. */
export function regionalDepthFog(theme: string): TerrainDepthFog | undefined {
  return Object.hasOwn(campaignFog, theme) ? campaignFog[theme] : undefined;
}

/** Bind the stock light where it fits, or apply a map-local overlay to that preset. */
export function regionalLighting(spec: WorldSpec): Preset | Binding | undefined {
  if (spec.mode !== "mission" || spec.landscape !== "campaign" ||
      spec.stages || spec.sharedPalette) return;
  const theme = spec.zones[0].tileSet;
  if (theme === "Tarsonis" && spec.districtDrainage) return {
    op: "lighting.preset", id: "FreightDistrictDaylight", parent: "Tarsonis",
    ambientColor: [.450980, .427451, .388235], colorize: true, exposure: 1.5, whitePoint: 1.85,
    // Exposed concrete covers more sunlit ground in these yards. Attenuate its
    // diffuse response while retaining the campaign key, fill and specular light.
    parameters: { ...(spec.districtDrainage === "dry" ? { TerrainHDRDiffuse: .64 } : {}), TerrainSpecularExp: 11.21, TerrainHDRSpecular: 3.75, CreepSpecularExp: 30,
      CreepHDRSpecMultiplier: 3, ColorizationContrast: 1.066, ColorizationHue: .001,
      ColorizationBlend: .3, AONoOcclusion: 3 },
    directional: [
      { index: "Key", color: [1, 1, .854902] },
      { index: "Fill", color: [.258824, .349020, .466667] },
    ],
  };
  if (theme === "Tarsonis" && spec.railTraffic) return { op: "lighting.assign", id: "Tarsonis" };
  if (spec.zones.some(zone => zone.tileSet !== theme || zone.biome !== "natural" ||
      zone.composition || zone.room || zone.facility)) return;
  if (theme === "BelShir" && spec.connections.some(road => road.surfaceClass === "main")) return {
    op: "lighting.assign", id: "BelShir",
  };
  if (!spec.fortifiedBases) return;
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
