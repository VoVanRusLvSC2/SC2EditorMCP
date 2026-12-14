import { interceptionAccess } from "./interceptionAccess.js";
import { landscapeStories } from "./landscapeSemantics.js";
import { digest, geometrySha, summarizeCoverage } from "./buildSupport.js";
import type { BuildInputs } from "./workspace.js";
import type { restoreScene } from "./frozenScene.js";
import type { renderBuildPreviews } from "./renderBuildPreviews.js";
import type { verifyBuild } from "./verifyBuild.js";

export async function describeBuild(input: BuildInputs &
  Omit<Awaited<ReturnType<typeof restoreScene>>, "description" | "previousIndex"> &
  Awaited<ReturnType<typeof renderBuildPreviews>> &
  Awaited<ReturnType<typeof verifyBuild>>) {
  const campaignInputsStage = await describeCampaignInputs(input);
  const terrainDetailsStage = describeTerrainDetails(campaignInputsStage);
  const regionalFeaturesStage = describeRegionalFeatures(terrainDetailsStage);
  const {
    assembled, structures, previews, elapsedMs, architecture, revalidationMs, layout, decor, spec,
    decoration, objects, resources, scenicTypes, state, receipt, surfaceDetails, regionalFeatures
  } = regionalFeaturesStage;
  const placedStructures = {
    ...(assembled.edgeObjects.length ? { edgeObjects: assembled.edgeObjects } : {}),
    ...(assembled.rampFlanks.length ? { rampFlanks: assembled.rampFlanks } : {}),
    ...(assembled.floorJointObjects.length
      ? { facilityFloorJoints: assembled.floorJointObjects }
      : {}),
    ...(assembled.facilityObjects.length ? { facilityObjects: assembled.facilityObjects } : {}),
    ...(assembled.roomCompositions.length ? { roomCompositions: assembled.roomCompositions } : {}),
    ...(assembled.perimeterObjects.length ? { facilityPerimeter: assembled.perimeterObjects } : {}),
    ...(structures.facility.terraces.length
      ? {
          facilityTerraces: structures.facility.terraces.map((t) => ({
            id: t.id,
            stairs: t.stairs.length,
          })),
        }
      : {}),
    previews,
    elapsedMs,
    ...(architecture && { revalidationMs }),
    zones: layout.zones.map((zone, i) => {
      const placed = decor.filter(
        (d) =>
          layout.blocks[
            (Math.floor(d.position.y / 8) * spec.width) / 8 + Math.floor(d.position.x / 8)
          ] === i,
      );
      return {
        id: zone.id,
        distinctActors: new Set(placed.map((d) => d.catalogId)).size,
        ...(zone.decorTints
          ? {
              decorTintCounts: Object.fromEntries(
                Object.keys(zone.decorTints).map((actor) => [
                  actor,
                  placed.filter((d) => d.catalogId === actor && d.tint !== undefined).length,
                ]),
              ),
            }
          : {}),
      };
    }),
    decorTypes: [...new Set(decor.map((d) => d.catalogId))],
    ...(Object.keys(decoration.marsaraDetails).length
      ? { marsaraDetails: decoration.marsaraDetails }
      : {}),
    ...(Object.keys(decoration.agriaDetails).length
      ? { agriaDetails: decoration.agriaDetails }
      : {}),
    ...(decoration.farmPlots ? { farmPlots: decoration.farmPlots } : {}),
    ...(Object.keys(decoration.redstoneDetails).length
      ? { redstoneDetails: decoration.redstoneDetails }
      : {}),
    ...(Object.keys(decoration.jungleDetails).length
      ? { jungleDetails: decoration.jungleDetails }
      : {}),
    ...(Object.keys(decoration.landscapeVariants).length
      ? { landscapeVariants: decoration.landscapeVariants }
      : {}),
    ...(spec.decorTarget === undefined
      ? {}
      : {
          decorTarget: spec.decorTarget,
          doodads: objects.list().filter((row) => row.kind === "ObjectDoodad").length,
        }),
    ...(decoration.markings.length ? { markings: decoration.markings } : {}),
    ...(decoration.frontage.length ? { frontage: decoration.frontage } : {}),
    ...(decoration.decorGroups.length ? { decorGroups: decoration.decorGroups } : {}),
    ...(decoration.cliffDressing.length ? { cliffDressing: decoration.cliffDressing } : {}),
    ...(decoration.shoreDressing.length ? { shoreDressing: decoration.shoreDressing } : {}),
    ...(resources.coverage
      ? {
          decorCoverage: {
            ...summarizeCoverage(resources.coverage),
            placedTypes: decoration.qualifyingTypes.length,
            placedByRole: decoration.qualifyingByRole,
            types: decoration.qualifyingTypes,
          },
        }
      : {}),
    ...(resources.campaign
      ? {
          landscape: {
            distinctScenicTypes: scenicTypes.size,
            ...(resources.coverage ? {} : { decorBudget: resources.campaign.decorBudget }),
            requiredDecor: decoration.requiredDecor,
            nativeCliffCells: state.descriptor.parsed.nodes.filter((n) => n.tag === "cc").length,
            nativeCliffFeatures: resources.campaign.features
              .filter((f) => f.strokes.length)
              .map(({ strokes, peak, rotation, ...feature }) => feature),
          },
        }
      : {}),
    objects: objects.list().length,
    archiveReopened: true,
    editorVerification: "not_run",
    gameVerification: "not_run",
  };
  return { ...receipt, ...surfaceDetails, ...regionalFeatures, ...placedStructures };
}


async function describeCampaignInputs({
  planId,
  revision,
  scope,
  draftLayout,
  legacy,
  authoredForces,
  architectureColors,
  spec,
  archive,
  architecturePreflight,
  architectureOutput,
  surface,
  finished,
  architecture,
  districtVerification,
  layout,
  decoration,
  workYards,
  workYardVerification,
  colors,
  portUnits,
  minimap,
  frame,
  baseYards,
  routeYard,
  stages,
  sideObjectives,
  structures,
  neutralRailStation,
  tarsonisPosts,
  jungleUnits,
  templeAssault,
  templeRescue,
  canyonLava,
  placedLocalLights,
  lighting,
  depthFog,
  outposts,
  baseScenes,
  yardMarkings,
  relays,
  assembled,
  previews,
  elapsedMs,
  revalidationMs,
  decor,
  objects,
  resources,
  scenicTypes,
  state,
  key,
}: BuildInputs &
  Omit<Awaited<ReturnType<typeof restoreScene>>, "description" | "previousIndex"> &
  Awaited<ReturnType<typeof renderBuildPreviews>> &
  Awaited<ReturnType<typeof verifyBuild>>) {
  const receipt = {
    planId,
    revision,
    ...(scope !== "full" ? { scope } : {}),
    ...(draftLayout ||
    (scope === "full" && !legacy && (authoredForces.length || architectureColors.length))
      ? { authoredForces, ...(architectureColors.length && { playerColors: architectureColors }) }
      : {}),
    landscapeStories: await landscapeStories(spec),
    archive: key(archive),
    ...(architecturePreflight ? { architecturePreflight } : {}),
    ...(architectureOutput
      ? {
          architecture: architectureOutput,
          campaignReview: { status: "draft", tool: "world.critic" },
        }
      : {}),
    ...(surface.valhallaFloorObjects.length
      ? { valhallaFloorObjects: surface.valhallaFloorObjects }
      : {}),
    ...(finished && !architecture ? { landscapeAtlas: finished.atlas } : {}),
    ...(districtVerification ? { districtVerification } : {}),
    ...(layout.freightArchitecture
      ? {
          freightArchitecture: {
            ...layout.freightArchitecture,
            builtYards: decoration.builtWorkYards,
            builtBlocks: decoration.builtFreightBlocks,
          },
        }
      : {}),
    ...(workYards.length ? { workYards, builtWorkYards: decoration.builtWorkYards } : {}),
    ...(workYardVerification ? { workYardVerification } : {}),
    mode: spec.mode,
    ...(spec.portLandscape
      ? {
          portLandscape: {
            sceneryOnly: !colors,
            floors: decoration.builtPortFloors,
            ...(decoration.builtPortApproaches.length
              ? { approaches: decoration.builtPortApproaches }
              : {}),
            ...(decoration.builtPortFrontages.length
              ? { frontages: decoration.builtPortFrontages }
              : {}),
            ...(decoration.builtPortDistricts.length
              ? { districts: decoration.builtPortDistricts }
              : {}),
            ...(layout.portShorePassages ? { shorePassages: layout.portShorePassages } : {}),
            ...(surface.portSurfaceWorks.length ? { surfaceWorks: surface.portSurfaceWorks } : {}),
            ...(decoration.builtPortFinishing.length
              ? { finishing: decoration.builtPortFinishing }
              : {}),
            ...(layout.portCells
              ? {
                  cellPlan: {
                    step: layout.portCells.step,
                    columns: layout.portCells.columns,
                    rows: layout.portCells.rows,
                    cells: layout.portCells.cells.length,
                    sha256: digest(JSON.stringify(layout.portCells)),
                  },
                }
              : {}),
            ...(layout.portDrains
              ? {
                  drains: layout.portDrains.map(({ basin, bank, cellCount }) => ({
                    basin,
                    bank,
                    cellCount,
                  })),
                }
              : {}),
            ...(colors ? { colors, units: portUnits } : {}),
          },
        }
      : {}),
  };
  return {
    spec, minimap, frame, decoration, baseYards, routeYard, surface, stages, sideObjectives, layout,
    structures, neutralRailStation, tarsonisPosts, jungleUnits, templeAssault, templeRescue, canyonLava,
    placedLocalLights, authoredForces, lighting, depthFog, outposts, baseScenes, yardMarkings, relays,
    assembled, previews, elapsedMs, architecture, revalidationMs, decor, objects, resources, scenicTypes,
    state, receipt
  };
}

function describeTerrainDetails(stageInput: Awaited<ReturnType<typeof describeCampaignInputs>>) {
  const {
    spec, minimap, frame, decoration, baseYards, routeYard, surface, stages, sideObjectives, layout,
    structures, neutralRailStation, tarsonisPosts, jungleUnits, templeAssault, templeRescue, canyonLava,
    placedLocalLights, authoredForces, lighting, depthFog, outposts, baseScenes, yardMarkings, relays,
    assembled, previews, elapsedMs, architecture, revalidationMs, decor, objects, resources, scenicTypes,
    state, receipt
  } = stageInput;
  const surfaceDetails = {
    ...(spec.playableBounds ? { playableBounds: spec.playableBounds } : {}),
    minimap,
    visualQuality: frame?.visualReview ?? { status: "native_frame_not_requested" },
    ...(decoration.workDecks.length ? { workDecks: decoration.workDecks } : {}),
    paintedTextures:
      baseYards.length || routeYard
        ? [
            ...new Set(
              surface.textureBanks.flatMap((bank) =>
                bank.layers.filter((layer) => layer.maskWeight > 0).map((layer) => layer.id),
              ),
            ),
          ].sort()
        : surface.paintedTextures,
    ...(stages ? { missionStages: stages } : {}),
    ...(sideObjectives ? { sideObjectives } : {}),
    geometrySha256: geometrySha(surface.files),
    ...(layout.railways?.some((rail) => rail.interception)
      ? { interceptions: interceptionAccess(layout, spec.starts[0]) }
      : {}),
    ...(layout.interchanges
      ? {
          railInterchanges: layout.interchanges,
          tarsonisQuarters: {
            ...(decoration.railScenes.length ? { railScenes: decoration.railScenes } : {}),
            lots: decoration.tarsonisQuarters,
            banks: decoration.tarsonisBanks,
            blocks: decoration.tarsonisBlocks,
            pools: structures.pools.map(({ x, y, outline, channelPoints }) => ({
              x,
              y,
              outline,
              ...(channelPoints ? { channelPoints } : {}),
            })),
          },
          tarsonisControl: {
            signalTerraces: surface.signalTerraces,
            ...(neutralRailStation ? { neutralStation: neutralRailStation } : {}),
            posts: tarsonisPosts,
            clearings: decoration.tarsonisClearings,
            borderWoodland: decoration.marsaraDetails["tarsonis-rim-woodland"] ?? 0,
            borderFrontages: decoration.marsaraDetails["tarsonis-frontage"] ?? 0,
          },
        }
      : {}),
    ...(layout.railways
      ? {
          tarsonisRuins: decoration.tarsonisRuins,
          tarsonisSites: decoration.tarsonisSites,
          railways: {
            sha256: digest(surface.files.get("t3HardTile")!),
            routes: layout.railways.map(({ id, length, knots }) => ({
              id,
              length,
              placements: knots.length,
            })),
          },
        }
      : {}),
    ...(surface.reliefSelection ? { reliefSelection: surface.reliefSelection } : {}),
    ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
    ...(surface.regionalMassif ? { regionalMassif: surface.regionalMassif } : {}),
    ...(surface.valleyWall ? { valleyWall: surface.valleyWall } : {}),
    ...(surface.naturalEscarpments ? { naturalEscarpments: surface.naturalEscarpments } : {}),
    ...(surface.regionalDryFloors.length ? { regionalDryFloors: surface.regionalDryFloors } : {}),
    ...(surface.volcanicLowlands ? { volcanicLowlands: surface.volcanicLowlands } : {}),
    ...(surface.volcanicRims ? { volcanicRims: surface.volcanicRims } : {}),
    ...(surface.redstoneTalus.length ? { redstoneTalus: surface.redstoneTalus } : {}),
    ...(surface.redstoneCliffFinish ? { redstoneCliffFinish: surface.redstoneCliffFinish } : {}),
    ...(surface.redstoneWaysides.length
      ? {
          redstoneWaysides: surface.redstoneWaysides,
          redstoneWaysideDecor: decoration.redstoneWaysideDecor,
        }
      : {}),
    ...(surface.redstoneCanyons.length ? { redstoneCanyons: surface.redstoneCanyons } : {}),
    ...(surface.agriaForestCrests.length ? { agriaForestCrests: surface.agriaForestCrests } : {}),
    ...(surface.ruralWoodland.length
      ? {
          ruralWoodland: surface.ruralWoodland,
          woodlandDecor: decoration.woodlandDecor,
          ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: surface.ruralWoodland } : {}),
        }
      : {}),
    ...(surface.roadsideYards.length ? { roadsideYards: surface.roadsideYards } : {}),
    ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
    ...(surface.jungleSites.length ? { jungleSites: surface.jungleSites, jungleUnits } : {}),
    ...(surface.jungleExpedition
      ? {
          jungleExpedition: {
            workYard: surface.jungleExpedition.workYard,
            depotLane: surface.jungleExpedition.depotLane,
            waysides: surface.jungleExpedition.waysides,
          },
        }
      : {}),
    ...(templeAssault ? { templeAssault, templeRescue } : {}),
    ...(surface.jungleStonework
      ? {
          jungleStonework: {
            pads: surface.jungleStonework.pads,
            roads: surface.jungleStonework.roads,
          },
        }
      : {}),
  };
  return {
    surface, layout, canyonLava, decoration, placedLocalLights, structures, spec, authoredForces,
    lighting, depthFog, outposts, baseScenes, routeYard, baseYards, yardMarkings, relays, assembled,
    previews, elapsedMs, architecture, revalidationMs, decor, objects, resources, scenicTypes, state,
    receipt, surfaceDetails
  };
}

function describeRegionalFeatures(stageInput: ReturnType<typeof describeTerrainDetails>) {
  const {
    surface, layout, canyonLava, decoration, placedLocalLights, structures, spec, authoredForces,
    lighting, depthFog, outposts, baseScenes, routeYard, baseYards, yardMarkings, relays, assembled,
    previews, elapsedMs, architecture, revalidationMs, decor, objects, resources, scenicTypes, state,
    receipt, surfaceDetails
  } = stageInput;
  const regionalFeatures = {
    ...(surface.jungleWaterworks
      ? {
          jungleWaterworks: {
            banks: surface.jungleWaterworks.banks,
            approaches: surface.jungleWaterworks.approaches,
            islets: surface.jungleWaterworks.islets,
            ...(surface.jungleWaterworks.precinct
              ? { precinct: surface.jungleWaterworks.precinct }
              : {}),
            ...(surface.jungleWaterworks.complexes.length
              ? {
                  complexes: surface.jungleWaterworks.complexes.map(
                    ({
                      pool,
                      area,
                      courts,
                      walls,
                      entrance,
                      quay,
                      waterline,
                      gradeCourt,
                      height,
                      roadHeight,
                    }) => ({
                      pool,
                      area,
                      courts,
                      walls,
                      entrance,
                      quay,
                      waterline,
                      ...(gradeCourt ? { gradedFoundation: { height, roadHeight } } : {}),
                    }),
                  ),
                }
              : {}),
          },
        }
      : {}),
    ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
    ...(surface.redstoneCauseway ? { redstoneCauseway: surface.redstoneCauseway } : {}),
    ...(surface.redstoneLavaArms
      ? {
          redstoneLavaArms: {
            arms: surface.redstoneLavaArms.arms,
            centralCells: surface.redstoneLavaArms.centralCells,
            islands: surface.redstoneLavaArms.shoreline.islands,
            bankVertices: surface.redstoneLavaArms.shoreline.bankVertices,
            sharpBanks: surface.redstoneLavaArms.sharpBanks,
          },
        }
      : {}),
    ...(surface.redstoneDrainage ? { redstoneDrainage: surface.redstoneDrainage } : {}),
    ...(canyonLava
      ? {
          redstoneCanyonLava: {
            blocks: canyonLava.blocks,
            level: canyonLava.level,
            floodedCells: canyonLava.floodedCells,
            centralCells: canyonLava.centralCells,
          },
        }
      : {}),
    ...(decoration.roadsideDecor.length ? { roadsideDecor: decoration.roadsideDecor } : {}),
    ...(surface.regionalBaseContours.length
      ? { regionalBaseContours: surface.regionalBaseContours }
      : {}),
    textureBanks: surface.textureBanks,
    ...(placedLocalLights.length ? { localLights: placedLocalLights } : {}),
    ...(structures.eastPerimeter.length ? { eastPerimeter: structures.eastPerimeter } : {}),
    ...(spec.architecture?.forceGroups?.some((group) => group.resourceLine)
      ? {
          resourceLines: spec.architecture.forceGroups
            .filter((group) => group.resourceLine)
            .map((group) => ({
              site: group.site,
              group: group.id,
              deposits: authoredForces
                .filter((force) => force.group === group.id)
                .map(({ x, y, catalogId }) => ({ x, y, catalogId })),
            })),
        }
      : {}),
    ...(lighting
      ? {
          terrainLighting: {
            preset: lighting.id,
            parent: lighting.parent,
            ...(depthFog ? { depthFog } : {}),
          },
        }
      : {}),
    ...(outposts.length ? { outposts } : {}),
    ...(baseScenes?.scenes.length ? { regionalBaseScenes: baseScenes.scenes } : {}),
    ...(baseScenes?.objective ? { regionalObjectiveLandmark: baseScenes.objective } : {}),
    ...(baseScenes?.routeLandmark ? { regionalRouteLandmark: baseScenes.routeLandmark } : {}),
    ...(routeYard ? { regionalRouteYard: routeYard } : {}),
    ...(surface.objectivePad ? { regionalObjectivePad: surface.objectivePad } : {}),
    ...(baseYards.length
      ? {
          regionalBaseYards: baseYards.map((yard) => ({
            ...yard,
            markings: yardMarkings
              .filter((mark) => mark.base === yard.base)
              .map((mark) => mark.object),
          })),
        }
      : {}),
    ...(relays ? { campaignRelays: relays } : {}),
    ...(surface.defense
      ? {
          fortifiedBases: surface.defense.bases.map(
            ({
              id,
              townHall,
              zergBase,
              zergGarrison,
              center,
              gates,
              minerals,
              support,
              garrison,
            }) => ({
              id,
              townHall,
              zergBase,
              center,
              gates,
              minerals,
              support,
              ...(zergGarrison ? { zergGarrison, garrison } : {}),
            }),
          ),
          canyonSpurs: surface.defense.spurs.length,
        }
      : {}),
    ...(surface.ridges.length
      ? { regionalRidges: surface.ridges.map(({ rows, ...ridge }) => ridge) }
      : {}),
    ...(surface.regionalRanges.length
      ? { regionalRanges: surface.regionalRanges.map(({ rows, ...range }) => range) }
      : {}),
    ...(surface.regionalUplands.length
      ? { regionalUplands: surface.regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) }
      : {}),
    ...(surface.regionalOutcrops.length
      ? { regionalOutcrops: surface.regionalOutcrops.map(({ rows, ...form }) => form) }
      : {}),
    ...(surface.regionalHills?.length
      ? { regionalHills: surface.regionalHills, hillTerraces: surface.hillTerraces }
      : {}),
    ...(surface.transitionTexels !== undefined
      ? { transitionTexels: surface.transitionTexels }
      : {}),
    ...(surface.agriaGroundTexels !== undefined
      ? { agriaGroundTexels: surface.agriaGroundTexels }
      : {}),
    ...(surface.redstoneGroundTexels !== undefined
      ? { redstoneGroundTexels: surface.redstoneGroundTexels }
      : {}),
  };
  return {
    assembled, structures, previews, elapsedMs, architecture, revalidationMs, layout, decor, spec,
    decoration, objects, resources, scenicTypes, state, receipt, surfaceDetails, regionalFeatures
  };
}
