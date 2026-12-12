import { type TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import { structureLayout } from "./structures.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import { type WorldSpec, type WorldLayout } from "./plan.js";
import { prepareSurface } from "./prepareSurface.js";
import { shapeRelief } from "./shapeRelief.js";
import { paintMaterials } from "./paintMaterials.js";
import { finishDistricts } from "./finishDistricts.js";
import { serializeSurface } from "./serializeSurface.js";
export function compileWorldSurface(
  spec: WorldSpec,
  plan: WorldLayout,
  sets: TerrainSet[],
  campaign?: CampaignLandscape,
  structures = structureLayout(spec, plan),
  zonePalettes?: TerrainSet[],
) {
  const inputs = prepareSurface(spec, plan, sets, campaign, structures, zonePalettes);
  const relief = shapeRelief(inputs);
  const materials = paintMaterials({ ...inputs, ...relief });
  const districts = finishDistricts({ ...inputs, ...relief, ...materials });
  return serializeSurface({ ...inputs, ...relief, ...materials, ...districts });
}
