import { type RetryAccent } from "./accentTrials.js";
import type { DecorPalette } from "../placement/decorPalette.js";
import type { TerrainState } from "../terrain/operations.js";
import { type Structures } from "./structures.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import { type DecorCoverage } from "./decorCoverage.js";
import { type WorldSpec, type WorldLayout } from "./plan.js";
import { type planRedstoneWaysides } from "./redstoneWaysides.js";
import { type planRedstoneTalus } from "./redstoneDressing.js";
import type { RedstoneRidge } from "./redstoneRidges.js";
import { type planRedstoneCanyons } from "./redstoneCanyons.js";
import { type shapeRedstoneShore } from "./redstoneShore.js";
import { type shapeRuralWoodland } from "./ruralWoodland.js";
import { type fitJungleSites } from "./jungleSites.js";
import { type planJungleStonework } from "./jungleStonework.js";
import { type planJungleWaterworks } from "./jungleWaterworks.js";
import type { planJungleExpedition } from "./jungleExpedition.js";
import { type planAgriaRoadside, type shapeRedstoneDrainage } from "./roadside.js";
import { type planAgriaForestCrests } from "./agriaForestCrests.js";
import type { FitCourtDecor } from "./operationalCourts.js";
import { prepareDecor } from "./prepareDecor.js";
import { placeDistricts } from "./placeDistricts.js";
import { placeMarkings } from "./placeMarkings.js";
import { dressZones } from "./dressZones.js";
import { dressDetails } from "./dressDetails.js";
import { finishDecor } from "./finishDecor.js";
export async function worldDecor(
  spec: WorldSpec,
  plan: WorldLayout,
  structures: Structures,
  palette: DecorPalette,
  surface: TerrainState,
  campaign?: CampaignLandscape,
  structureActors: string[] = [],
  reserved: { x: number; y: number; radius: number }[] = [],
  coverage?: DecorCoverage,
  ridges: RedstoneRidge[] = [],
  regionalPavedYards = false,
  talus: ReturnType<typeof planRedstoneTalus> = [],
  canyons: ReturnType<typeof planRedstoneCanyons>["cuts"] = [],
  forestCrests: ReturnType<typeof planAgriaForestCrests> = [],
  waysides: ReturnType<typeof planRedstoneWaysides> = [],
  ruralWoodland: ReturnType<typeof shapeRuralWoodland> = [],
  roadsideYards: ReturnType<typeof planAgriaRoadside> = [],
  redstoneDrainage?: ReturnType<typeof shapeRedstoneDrainage>,
  canyonLiquid?: (x: number, y: number) => boolean,
  lavaShore?: ReturnType<typeof shapeRedstoneShore>,
  jungleSites: ReturnType<typeof fitJungleSites> = [],
  jungleStonework?: ReturnType<typeof planJungleStonework>,
  jungleWaterworks?: ReturnType<typeof planJungleWaterworks>,
  jungleExpedition?: ReturnType<typeof planJungleExpedition>,
  fitCourtDecor?: FitCourtDecor,
  shoreWater?: readonly (readonly number[])[],
  retryAccent?: RetryAccent,
) {
  const inputs = await prepareDecor(
    spec,
    plan,
    structures,
    palette,
    surface,
    campaign,
    structureActors,
    reserved,
    coverage,
    ridges,
    regionalPavedYards,
    talus,
    canyons,
    forestCrests,
    waysides,
    ruralWoodland,
    roadsideYards,
    redstoneDrainage,
    canyonLiquid,
    lavaShore,
    jungleSites,
    jungleStonework,
    jungleWaterworks,
    jungleExpedition,
    fitCourtDecor,
    shoreWater,
    retryAccent,
  );
  const districts = await placeDistricts(inputs);
  const markings = await placeMarkings(inputs);
  const planting = await dressZones(inputs);
  const details = await dressDetails({ ...inputs, ...districts, ...markings });
  // Occupy only space left by the original scene, including frontage and accents.
  for (const plant of planting) await plant();
  return await finishDecor({ ...inputs, ...districts, ...markings, ...details });
}
