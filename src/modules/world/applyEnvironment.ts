import { promises as fs } from "node:fs";
import path from "node:path";
import { TerrainWorkspace } from "../terrain/workspace.js";
import type { TerrainOperation } from "../terrain/types.js";
import { LightingCatalog } from "../terrain/lighting.js";
import type { buildFoundation } from "./buildFoundation.js";
import type { WorldSpec, WorldLayout } from "./plan.js";
import { portDistrictLights } from "./regionalLighting.js";

type Foundation = Pick<
  Awaited<ReturnType<typeof buildFoundation>>,
  "copy" | "browse" | "dir" | "lighting" | "depthFog"
>;
export async function applyEnvironment(
  {
    spec,
    layout,
    copy,
    browse,
    dir,
    lighting,
    depthFog,
  }: Foundation & { spec: WorldSpec; layout: WorldLayout },
  water: TerrainOperation[] = [],
) {
  if (water.length || lighting) {
    const terrain = new TerrainWorkspace(copy, browse);
    const planned = await terrain.plan({
      operations: [
        ...water,
        ...(lighting?.op === "lighting.preset"
          ? [lighting, { op: "lighting.assign" as const, id: lighting.id }]
          : lighting
            ? [lighting]
            : []),
        ...portDistrictLights(spec, layout),
      ],
    });
    if (!planned.valid)
      throw Error(
        (lighting ? "WORLD_LANDSCAPE_INVALID: " : "WORLD_WATER_INVALID: ") +
          JSON.stringify(planned.issues),
      );
    const result = await terrain.apply(planned.id, {
      dryRun: false,
      stage: false,
      backup: false,
    });
    if (!result.accepted)
      throw Error(lighting ? "WORLD_LANDSCAPE_APPLY_FAILED" : "WORLD_WATER_APPLY_FAILED");
    if (depthFog) {
      const terrainData = path.join(dir, "Base.SC2Data/GameData/TerrainData.xml");
      const catalog = new LightingCatalog(await fs.readFile(terrainData, "utf8"), "CTerrain");
      await fs.writeFile(terrainData, catalog.depthFog(spec.zones[0].tileSet, depthFog), "utf8");
    }
  }
}
