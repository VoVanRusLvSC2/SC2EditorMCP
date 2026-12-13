import { buildForces } from "./buildForces.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Workspace } from "../../core/workspace.js";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import {
  componentListWithGameData,
  gameDataIndexWithCatalog,
} from "../data/catalogRegistration.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { ModelMeasurements } from "../assets/measurement.js";
import { parseState } from "../terrain/operations.js";
import { compileWorldSurface } from "./surface.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { regionalDepthFog, regionalLighting } from "./regionalLighting.js";
import type { BuildInputs } from "./workspace.js";

export async function buildFoundation({
  attempt,
  spec,
  finishStage,
  layout,
  resources,
  structures,
  courts,
  draftLayout,
  scope,
  legacy,
  landscapeOnly,
  key,
  getProviders,
}: BuildInputs) {
  const dir = path.join(attempt, "components"),
    archive = path.join(attempt, "world.SC2Map"),
    providers = getProviders();
  const prepareComponents = async () => {
    const foundation = await providers.document.plan({
      kind: "map",
      name: spec.name,
      destination: key(dir),
      dependencies: spec.dependencies,
      map: { width: spec.width, height: spec.height },
      terrain: { enabled: true, tileSet: spec.zones[0].tileSet, baseHeight: 4 },
    });
    await providers.document.create(foundation.id, false);
    finishStage("document");
    const surface = compileWorldSurface(
      spec,
      layout,
      resources.sets,
      resources.campaign,
      structures,
      resources.zonePalettes,
    );
    for (const [name, bytes] of surface.files) await fs.writeFile(path.join(dir, name), bytes);
    if (resources.sharedCatalog) {
      const catalogPath = "GameData/TerrainData.xml";
      const catalog = path.join(dir, "Base.SC2Data", catalogPath);
      const index = path.join(dir, "Base.SC2Data/GameData.xml");
      const components = path.join(dir, "ComponentList.SC2Components");
      await fs.mkdir(path.dirname(catalog), { recursive: true });
      await fs.writeFile(catalog, resources.sharedCatalog, { flag: "wx" });
      await fs.writeFile(
        index,
        gameDataIndexWithCatalog(await fs.readFile(index, "utf8"), catalogPath),
      );
      await fs.writeFile(
        components,
        componentListWithGameData(await fs.readFile(components, "utf8")),
      );
    }
    const copy = new Workspace(dir),
      state = parseState(surface.files);
    finishStage("surface");
    const lighting = regionalLighting(spec);
    const depthFog =
      lighting &&
      regionalDepthFog(spec.zones[0].tileSet, spec.portLandscape?.lighting === "campaign");
    const native = await nativeCatalogs(providers, !!lighting);
    const browse = await prepareMissionCatalog(copy, providers.casc, foundation, native);
    finishStage("catalog");
    return { state, surface, copy, browse, lighting, depthFog };
  };
  const { state, surface, copy, browse, lighting, depthFog } = await prepareComponents();
  const {
    defenseReserved,
    addGroundUnit,
    pointOnGround,
    freightBlocks,
    garrisonDefenders,
    railSegments,
    objects,
    authoredForces,
    permanentFootprints,
    economy,
    authoredIds,
    starts,
    placedGroups,
    regionalMission,
    jungleUnits,
    templeAssault,
    roster,
    regionalHeadquarters,
    goal,
    miningOrders,
    templeRescue,
    addonChecks,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
  } = buildForces({
    layout,
    courts,
    structures,
    spec,
    state,
    surface,
    draftLayout,
    scope,
    legacy,
    landscapeOnly,
  });
  const measurements = new ModelMeasurements(copy, providers.casc);
  const palette = new DecorPalette(browse, measurements, undefined, true);
  const localLights = spec.architecture?.localLights ?? [];
  const placedLocalLights: {
    actor: string;
    asset: string;
    x: number;
    y: number;
    z: number;
    purpose: string;
  }[] = [];
  const access = surface.defense?.access;
  const rescueUnits = access?.rescue.map(({ catalogId, position }) => {
    defenseReserved.push({ ...position, radius: 2 });
    return addGroundUnit(catalogId, 0, position);
  });
  const outposts: { zone: string; position: { x: number; y: number } }[] = [];
  return {
    browse,
    palette,
    pointOnGround,
    state,
    defenseReserved,
    localLights,
    placedLocalLights,
    access,
    surface,
    addGroundUnit,
    outposts,
    freightBlocks,
    garrisonDefenders,
    dir,
    railSegments,
    objects,
    lighting,
    copy,
    depthFog,
    authoredForces,
    permanentFootprints,
    economy,
    authoredIds,
    starts,
    placedGroups,
    regionalMission,
    jungleUnits,
    providers,
    templeAssault,
    roster,
    regionalHeadquarters,
    goal,
    miningOrders,
    templeRescue,
    rescueUnits,
    archive,
    addonChecks,
    workYards,
    portUnits,
    neutralRailStation,
    tarsonisPosts,
  };
}

export async function nativeCatalogs(
  providers: ReturnType<BuildInputs["getProviders"]>,
  lighting: boolean,
) {
  const nativeCatalogs = new Set([...implicitSc2CatalogFiles, ...(await providers.catalogFiles())]);
  if (lighting) nativeCatalogs.add("lightdata.xml");
  // These stock catalogs are loaded implicitly from declared Blizzard packages.
  for (const file of [
    "actordata.xml",
    "modeldata.xml",
    "unitdata.xml",
    "abildata.xml",
    "waterdata.xml",
    "footprintdata.xml",
  ])
    nativeCatalogs.add(file);
  return nativeCatalogs;
}
