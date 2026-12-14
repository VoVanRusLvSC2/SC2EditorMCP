import { isDeepStrictEqual } from "node:util";
import type { TerrainOperation } from "../terrain/types.js";
import type { TerrainDepthFog } from "../terrain/lighting.js";
import type {WorldSpec, GroundLayout} from "./layoutContracts.js";
type WorldLayout = GroundLayout & {portFloors?:import("./portTypes.js").PortFloor[]};

type Preset = Extract<TerrainOperation, { op: "lighting.preset" }>;
type Binding = Extract<TerrainOperation, { op: "lighting.assign" }> & { parent?: never };

const campaignFog: Readonly<Record<string, TerrainDepthFog>> = {
  // The reference rail bed is at Z 8 and the generated rail bed is at Z 4.
  // Translate the fog height with the ground so the stock falloff reads alike.
  Tarsonis: { color: [255, 52, 87, 105], density: .09, falloff: .12, startHeight: -4 },
  Agria: { color: [255, 22, 43, 47], density: .06, falloff: .17, startHeight: -.9 },
  BelShir: { color: [255, 22, 33, 61], density: .07, falloff: .15, startHeight: 0 },
  Valhalla: { color: [255, 35, 115, 168], density: .07, falloff: .30, startHeight: -.9 },
  PortZion: { color: [255, 115, 191, 38], density: .08, falloff: .25, startHeight: -4 },
  // The regional surface sits lower than the stock volcanic mesas.
  Redstone: { color: [255, 170, 21, 0], density: .044, falloff: .22, startHeight: -1.05 },
};

/** Regional fog uses the WoL mission tints and the generated terrain's elevation. */
export function regionalDepthFog(theme: string, stockPort = false): TerrainDepthFog | undefined {
  if (theme === "PortZion" && stockPort) return { ...campaignFog.PortZion, startHeight: 0 };
  return Object.hasOwn(campaignFog, theme) ? campaignFog[theme] : undefined;
}

export function supportsCampaignFill(spec: WorldSpec) {
  return !!spec.architecture?.referenceMode && !!spec.stages && spec.zones.length > 0 &&
    spec.zones.every(zone => zone.tileSet === spec.zones[0].tileSet) &&
    ["Valhalla", "Tarsonis", "Agria", "BelShir", "Redstone"].includes(spec.zones[0].tileSet);
}

function ambientFill(gain = 1): [number, number, number] {
  const scale = (channel: number) => Math.round(channel * gain * 10000) / 10000;
  return [scale(.42), scale(.45), scale(.48)];
}

/** Bind the stock light where it fits, or apply a map-local overlay to that preset. */
export function regionalLighting(spec: WorldSpec): Preset | Binding | undefined {
  if (spec.architecture?.exposureRepair && supportsCampaignFill(spec))
    return {op:"lighting.preset",id:"CampaignFill",parent:spec.zones[0].tileSet,
      ambientColor:ambientFill(spec.architecture.ambientRepair),exposure:spec.architecture.exposureRepair,whitePoint:1.9,
      directional:[{index:"Fill",color:[.65,.72,.82],intensity:.7}]};
  if (spec.portLandscape?.lighting === "campaign") return { op: "lighting.assign", id: "PortZion" };
  if (spec.portLandscape?.lighting === "districts") return {
    op: "lighting.preset", id: "PortDistrictLighting", parent: "PortZion",
    ambientColor: [.38, .4, .41], colorize: true, exposure: 1.65, whitePoint: 1.9,
    parameters: { TerrainHDRDiffuse: .8, TerrainSpecularExp: 11.21, ColorizationBlend: .22 },
    directional: [
      { index: "Key", color: [.99, .9, .76], intensity: 1.11, direction: [.47, -.57, -.67] },
      { index: "Fill", color: [.43, .56, .63], intensity: .72 },
    ],
    regions: [
      { index: 1, useDefault: false, ambientColor: [.51, .55, .57],
        directional: [{ index: "Key", color: [1, .95, .83], intensity: 1.12 }] },
      { index: 2, useDefault: false, ambientColor: [.31, .4, .42],
        directional: [{ index: "Key", color: [.64, .83, .91], intensity: .75 }] },
      { index: 3, useDefault: false, ambientColor: [.48, .42, .37],
        directional: [{ index: "Key", color: [1, .78, .54], intensity: 1.03 }] },
    ],
  };
  if (spec.portLandscape?.style === "covert-industrial") return {
    op: "lighting.preset", id: "CovertPortDaylight", parent: "PortZion",
    ambientColor: [.46, .5, .53], colorize: true, exposure: 1.58, whitePoint: 1.9,
    parameters: { TerrainHDRDiffuse: .77, TerrainSpecularExp: 11.21, ColorizationBlend: .28 },
    directional: [
      { index: "Key", color: [1, .94, .82] },
      { index: "Fill", color: [.42, .56, .69] },
    ],
  };
  if (spec.portLandscape) return { op: "lighting.assign", id: "PortZion" };
  if (spec.mode !== "mission" || spec.landscape !== "campaign" ||
      spec.stages || spec.sharedPalette) return;
  const theme = spec.zones[0].tileSet;
  if (theme === "Valhalla" && spec.zones.every(zone => zone.tileSet === theme))
    return { op: "lighting.assign", id: theme };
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

export function portDistrictLights(spec: WorldSpec, layout: WorldLayout): TerrainOperation[] {
  if (spec.portLandscape?.lighting !== "districts") return [];
  const areas: TerrainOperation[] = [];
  for (const [region, role, radius] of [
    [1, "arrival", 24], [2, "pumping", 22], [3, "customs", 24], [3, "exchange", 17],
  ] as const) {
    const floor = layout.portFloors?.find(floor => floor.role === role && floor.zone);
    const site = layout.zones.find(zone => zone.id === floor?.zone);
    if (!site) continue;
    areas.push({ op: "lighting.region_paint", region, blend: 7, strength: .92,
      area: { type: "circle", center: site.center, radius } });
  }
  return areas;
}
export type CampaignFill={exposure:number;ambientGain?:number};

export function withCampaignFill(original:WorldSpec,patch:CampaignFill){
 if(!supportsCampaignFill(original)||!original.architecture)throw Error("WORLD_CAMPAIGN_FILL_UNAVAILABLE");
 const candidate=structuredClone(original);
 candidate.architecture!.exposureRepair=patch.exposure;
 if(patch.ambientGain!==undefined)candidate.architecture!.ambientRepair=patch.ambientGain;
 if(original.architecture.exposureRepair===patch.exposure && original.architecture.ambientRepair===candidate.architecture!.ambientRepair)
   throw Error("WORLD_CAMPAIGN_FILL_UNCHANGED");
 return candidate;
}

export function onlyCampaignFill(before:WorldSpec,after:WorldSpec):CampaignFill|undefined {
 const exposure=after.architecture?.exposureRepair,ambientGain=after.architecture?.ambientRepair;
 if(!exposure || !supportsCampaignFill(before)||
 (exposure===before.architecture?.exposureRepair && ambientGain===before.architecture?.ambientRepair))return;
 const patch={exposure,ambientGain};
 return isDeepStrictEqual(withCampaignFill(before,patch),after)?patch:undefined;
}
