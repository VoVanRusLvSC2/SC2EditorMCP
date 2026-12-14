import { buildFoundation } from "./buildFoundation.js";
import { assembleScene } from "./assembleScene.js";
import { buildMission } from "./buildMission.js";

import type {BuildInputs} from "./planSession.js";
import { compileCellIndex } from "./cellIndex.js";

export async function resolveScene(inputs: BuildInputs) {
  const foundation = await buildFoundation(inputs);
  const scene = await assembleScene({ ...inputs, ...foundation });
  const mission = await buildMission({ ...inputs, ...foundation, ...scene });
  return { ...foundation, ...scene, ...mission };
}
export type Scene = Awaited<ReturnType<typeof resolveScene>>;

// Persist only description and audit inputs. Never serialize services, callbacks or handles.
export function evidence(s: Scene) {
  const { files, ...surface } = s.surface;
  const { measuredActor, ...decoration } = s.decoration;
  const {
    authoredForces,
    permanentFootprints,
    economy,
    addonChecks,
    lighting,
    depthFog,
    placedLocalLights,
    outposts,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
    jungleUnits,
    templeAssault,
    templeRescue,
    relays,
    assembled,
    baseYards,
    routeYard,
    canyonLava,
    baseScenes,
    yardMarkings,
    stageMarkers,
    architectureColors,
    colors,
    stages,
    sideObjectives,
  } = s;
  return {
    surface,
    decoration,
    authoredIds: [...s.authoredIds],
    scenicTypes: [...s.scenicTypes],
    authoredForces,
    permanentFootprints,
    economy,
    addonChecks,
    lighting,
    depthFog,
    placedLocalLights,
    outposts,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
    jungleUnits,
    templeAssault,
    templeRescue,
    relays,
    assembled,
    baseYards,
    routeYard,
    canyonLava,
    baseScenes,
    yardMarkings,
    stageMarkers,
    architectureColors,
    colors,
    stages,
    sideObjectives,
  };
}
export type Snapshot = {
  files: [string, string][];
  evidence: ReturnType<typeof evidence>;
  index: ReturnType<typeof compileCellIndex>;
  preflight?: string;
};
