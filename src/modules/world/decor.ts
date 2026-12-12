import {courtMarkings,CourtMarkingConflict} from "./courtMarkings.js";
import {propFrame} from "./gameSilhouette.js";
import {markerBackdrop} from "./frameMarker.js";
import {tryAccents,type RetryAccent} from "./accentTrials.js";
import { railDistrictEnsemble } from "./railDistrictScenes.js";
import { portApproachProps, portDeckMarkings, portDetailGroups, portDressing, portServiceStops } from "./portLandscape.js";
import { portFrontageGroups } from "./portFrontages.js";
import { portDistrictArea, portDistrictGroups } from "./portDistricts.js";
import { portFinishProtection, portFinishingGroup, portFinishingPositions, resolvePortFinishing } from "./portFinishing.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { plannedWorkYards, workYardClearance, type WorkYard } from "./workYards.js";
import { tarsonisDressing, tarsonisRuinGroups, tarsonisRuinedFrontages, tarsonisRailTerminals, tarsonisBaseApproaches, tarsonisQuarterProps, tarsonisBankProps, tarsonisCornerBlockProps, tarsonisOpenCrossings } from "./tarsonisDressing.js";
import { railClearWidth, railDistance } from "./railways.js";
import { agriaRoadWoodland, farmMarginDetails, regionalFronts } from "./regionalFronts.js";
import type { DecorPalette } from "../placement/decorPalette.js";
import type { PlacementObject } from "../placement/types.js";
import { areaDistance, gridAreaRows, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import { fittedPanel, riverDepth, roomDistance, type Structures } from "./structures.js";
import { readDoodadDescriptions } from "../browse/doodadDescriptions.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import { readDecorEvidence, scenicActor } from "../placement/decorEvidence.js";
import { acceptsAutomaticDecor, fitsAgriaHabitat, type DecorCoverage } from "./decorCoverage.js";
import {
  facilityPassageDistance,
  facilitySpaceDistance,
  onFacilityStair,
  perimeterBlocks,
} from "./facility.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor, type WorldSpec, type WorldLayout } from "./plan.js";

import { redstoneWaysideAisles, redstoneWaysideProps, type planRedstoneWaysides } from "./redstoneWaysides.js";
import { redstoneCliffDressing, redstoneDressing, redstoneRidgeDressing, redstoneTalusProps,
  type planRedstoneTalus } from "./redstoneDressing.js";
import type { RedstoneRidge } from "./redstoneRidges.js";
import { redstoneCanyonProps, type planRedstoneCanyons } from "./redstoneCanyons.js";
import { agriaBankPlanting, agriaFarmStations, agriaFarmSupplies, agriaPlanting, farmBed, farmClearance } from "./agriaPlanting.js";
import { agriaHabitat } from "./agriaHabitat.js";
import { redstoneIslandProps, type shapeRedstoneShore } from "./redstoneShore.js";
import { ruralRouteProfile, ruralWoodlandProps, ruralWoodlandUnderstory, type shapeRuralWoodland } from "./ruralWoodland.js";
import { jungleDressing } from "./jungleDressing.js";
import { jungleRampPoint, jungleReservoirProps, jungleSiteClearance, jungleSiteProps, type fitJungleSites } from "./jungleSites.js";
import { stoneworkClearance, type planJungleStonework } from "./jungleStonework.js";
import { waterworksClearance, type planJungleWaterworks } from "./jungleWaterworks.js";
import type { planJungleExpedition } from "./jungleExpedition.js";
import { sceneFrontage } from "./sceneFrontage.js";
import {fringeProposals} from "./rockFringe.js";
import { woodlandSamples, woodlandOrder, crownClearance } from "./sceneWoodland.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { drainageMarkerOptions, homesteadFenceOptions, roadsideAisles, roadsideProps,
  type planAgriaRoadside, type shapeRedstoneDrainage } from "./roadside.js";
import { agriaCrestProps, type planAgriaForestCrests } from "./agriaForestCrests.js";
import { isCargoProp } from "./cargo.js";
import { companionPoint, wallCourseHeight, wallSections, yardPoint } from "./composition.js";
import { templeWallWidth } from "./jungleTempleComplex.js";
import { naturalBoundarySampler } from "./naturalTransitions.js";
import type { FitCourtDecor } from "./operationalCourts.js";
import { dominantMaterial, placeLinkedDecor } from "./linkedDecor.js";
import { marsaraDensityCandidates, marsaraDressing, marsaraRouteClearance, type MarsaraArtInput, type MarsaraProp } from "./marsaraArt.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../terrain/visibility.js";
import { edgeStations } from "./edgeDressing.js";

function modelVariationIndices(files: readonly string[]) {
  return [...new Set(files.map(file => Number(file.match(/_(\d+)\.m3$/i)?.[1])).filter(Number.isFinite))]
    .sort((a, b) => a - b);
}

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
  retryAccent?:RetryAccent,
) {
  const { browse, catalog } = palette;
  const placements: PlacementObject[] = [];
  const dressedEdges = structures.contours.filter(contour => contour.dressing);
  const dressedCuts = dressedEdges.filter(contour => contour.cliffLevel === 0);
  const inDressedCut = (p: { x: number; y: number }, radius: number) =>
    dressedCuts.some(contour => areaDistance(contour.area, p) > -radius);
  const tarsonisClearings = spec.railInterchanges ? tarsonisOpenCrossings(plan) : [];
  const workYards = plannedWorkYards(plan);
  const freightBlocks = plan.freightArchitecture?.blocks ?? [];
  const reservedYardClearance = (p: { x: number; y: number }) => plan.freightArchitecture
    ? freightPlanClearance(plan.freightArchitecture, p) : workYardClearance(workYards, p);
  const used = [...reserved, ...tarsonisClearings];
  let initialReservations = used.length;
  const looseLights: {site:string;object:PlacementObject;support:typeof used[number]}[]=[];
  const localLimits = plan.architecture?.sites.flatMap(site => site.actionArea && site.scene?.actorCaps ?
    [{ area: site.actionArea, caps: site.scene.actorCaps }] : []) ?? [];
  const respectsScene = (actor: string, position: { x: number; y: number }) => localLimits.every(({ area, caps }) => {
    if (!Object.hasOwn(caps, actor)) return true;
    const contains = (p: { x: number; y: number }) => Math.hypot(p.x - area.x, p.y - area.y) <= area.radius + 3;
    return !contains(position) || placements.filter(p => p.catalogId === actor && contains(p.position)).length < caps[actor];
  });
  const railSegments = plan.railways?.flatMap(route => route.segments) ?? [];
  const railBlocks = (point: { x: number; y: number }, radius: number) =>
    railDistance(point, railSegments) < railClearWidth + radius;
  const scenicTypes = new Set(structureActors);
  const evidence = coverage || campaign ? await readDecorEvidence() : undefined;
  const qualifying = new Set(
    coverage && evidence ? structureActors.filter((id) => scenicActor(evidence, id)) : [],
  );
  const backfill: (() => Promise<void>)[] = [];
  const naturalBoundary = naturalBoundarySampler(spec, plan, structures.crossings);
  const sourceTileSets = new Map(plan.zones.map((zone) => [zone.id, zone.tileSet]));
  const edgeActors = new Set(structures.edges.map((edge) => edge.actor));
  const requiredDecor: { zone: string; role: string; actor: string }[] = [];
  const descriptions = campaign ? await readDoodadDescriptions() : undefined;
  const habitat = agriaHabitat(spec, plan, structures);
  const focusWoodland = habitat && plan.defense && spec.shoreRoads &&
    spec.decorTarget !== undefined && Math.max(spec.width, spec.height) <= 120;
  const target = coverage
    ? Math.max(campaign ? 55 : 12, coverage.minimum)
    : campaign
      ? Math.floor((campaign.decorBudget.min + campaign.decorBudget.max) / 2)
      : 0;
  const measured = new Map<string, Awaited<ReturnType<DecorPalette["resolve"]>> | undefined>();
  async function measuredActor(id: string, variation: number) {
    const key = id + "/" + variation;
    if (!measured.has(key)) {
      try {
        measured.set(key, await palette.resolve({ id, variation, preview: false }));
      } catch {
        measured.set(key, undefined);
      }
    }
    return measured.get(key);
  }
  // Reserve authored groups first. Refinement groups must fit the finished
  // scene without competing for the original selection or moving its props.
  const accents = plan.decorGroups.filter(group => group.afterDressing);
  const basePlan = accents.length ? { ...plan, decorGroups: plan.decorGroups.filter(group => !group.afterDressing) } : plan;
  const linked = await placeLinkedDecor(spec, basePlan, structures, surface, measuredActor, used, fitCourtDecor);
  for(const zone of plan.zones){
    const m=zone.landmark;
    if(!m||spec.architecture?.sites[zone.id]?.composition?.landmarkFrame!=="east28")continue;
    const asset=await measuredActor(m.actor,m.variation??0);
    if(!asset)throw Error("WORLD_MARKER_ASSET_CHANGED: "+zone.id);
    const {min,max}=asset.measured.measurement.bounds;
    const radius=Math.hypot(Math.max(Math.abs(min[0]),Math.abs(max[0])),Math.max(Math.abs(min[1]),Math.abs(max[1])));
    const guard=markerBackdrop({x:zone.center.x+m.offset.x,y:zone.center.y+m.offset.y,radius},max[2]);
    used.splice(initialReservations,0,...guard);
    initialReservations+=guard.length;
  }
  placements.push(...linked.objects);
  const linkedTypes = new Set(linked.objects.map(object => object.catalogId));
  for (const id of linkedTypes) {
    scenicTypes.add(id);
    if (evidence && scenicActor(evidence, id)) qualifying.add(id);
  }
  const marsaraDetails: Record<string, number> = {};
  const agriaDetails: Record<string, number> = {};
  const redstoneDetails: Record<string, number> = {};
  const jungleDetails: Record<string, number> = {};
  const landscapeVariants: Record<string, Record<number, number>> = {};
  const availableVariants = new Map<string, number[]>();
  const routes = plan.routes.map(route => ({ points: route.points, width: route.width }));
  const sites: MarsaraArtInput["sites"] = [];
  const marsaraInput = { width: spec.width, height: spec.height, seed: spec.seed, routes, sites };
  const inFarmPlot = (x: number, y: number, margin: number) =>
    plan.farmPlots?.some(plot => farmClearance(plot, { x, y }) < margin);
  const woodlandPalette = ruralWoodlandPalette(spec);
  const junction = ruralWoodland.find(belt => belt.junction)?.junction;
  const junctionRoads = junction && plan.routes.map(road => road.from === junction || road.to === junction
    ? ruralRouteProfile(road, junction) : road);
  const crestBudget = Math.round((spec.decorTarget ?? 0) * .16);
  let sitingRejection = "";
  const appendLandscape = async (props: (Omit<MarsaraProp, "role"> & {role: string})[], limit: number,
                                  site?: Pick<WorkYard, "floor"> & Partial<Pick<WorkYard, "approach">>) => {
    let placed = 0;
    for (const prop of props) {
      if (placed >= limit) break;
      sitingRejection = "actor unavailable or outside decor budget";
      if (campaign && !scenicTypes.has(prop.actor) && scenicTypes.size >= campaign.decorBudget.max) continue;
      if (prop.role === "grove" && ["MarSaraConcrete", "MarSaraPanels"].includes(dominantMaterial(surface, prop.x, prop.y) ?? "")) continue;
      if (prop.actor === "RedstoneTree" && (redstoneDetails["tree"] ?? 0) >= (spec.decorTarget ?? 0) * .11) continue;
      if (prop.role === "agria-canopy" && (agriaDetails[prop.role] ?? 0) >= (spec.decorTarget ?? 0) * .67) continue;
      if (prop.role === "agria-crest-grove" && (agriaDetails[prop.role] ?? 0) >= crestBudget) continue;
      let model = await measuredActor(prop.actor, 0);
      if (!model) continue;
      const agria = prop.role.startsWith("agria-");
      const redstone = prop.role.startsWith("redstone-");
      const woodland = prop.role.startsWith("woodland-");
      const jungle = prop.role.startsWith("jungle-");
      const poolIslet = prop.role === "jungle-pool-islet";
      const jungleScene = poolIslet || ["jungle-site", "jungle-stonework", "jungle-waterworks", "jungle-temple",
        "jungle-terrazine", "jungle-base-service", "jungle-service-stop", "jungle-wayside-ruin"].includes(prop.role);
      const jungleCanopy = prop.role.startsWith("jungle-canopy");
      const frontage = prop.role === "tarsonis-frontage";
      const cityWoodland = prop.role === "tarsonis-rim-woodland";
      const port = prop.role.startsWith("port-");
      const quarter = !!site || prop.role === "tarsonis-quarter" || prop.role === "tarsonis-corner-block" || port;
      const orientedFootprint = frontage || quarter;
      const ruin = prop.role === "tarsonis-ruin";
      const tarsonisStructure = orientedFootprint || ruin || prop.role === "tarsonis-portal" || prop.role === "tarsonis-approach";
      const workPocket = prop.role === "authored-work-pocket" || prop.role === "work-deck-focal";
      const natural = workPocket || prop.role.startsWith("relief-") || tarsonisStructure || cityWoodland || prop.role === "tarsonis-district" || (jungle && !jungleScene) || woodland || redstone || (agria && prop.role !== "agria-crop");
      if (natural && !site) {
        let variants = availableVariants.get(prop.actor);
        if (!variants) {
          variants = modelVariationIndices(model.variants);
          availableVariants.set(prop.actor, variants);
        }
        if (variants.length > 1) {
          const rank = seedFor(spec.seed, prop.actor + "/" + Math.round(prop.x * 8) + "/" + Math.round(prop.y * 8)) >>> 0;
          model = (await measuredActor(prop.actor, variants[rank % variants.length])) ?? model;
        }
      }
      const { width, depth } = model.measured.measurement.dimensions;
      const plants = prop.actor === "RedstonePlant" || prop.actor === "RedstoneTree";
      const junctionGrove = prop.role === "woodland-junction-grove";
      const junctionUnderstory = prop.role === "woodland-junction-understory";
      const islandRock = prop.role === "redstone-lava-island";
      const sceneCrown = prop.role === "woodland-scenic-crown";
      const woodlandTree = sceneCrown || (woodland && prop.actor === woodlandPalette?.tree);
      if (sceneCrown && plan.routes.some(route => !crownClearance(width,depth,prop.scale,routeEdgeDistance(prop,route)))) continue;
      const softPlants = jungle && !jungleCanopy && !jungleScene || woodland && !woodlandTree || prop.role === "agria-bank" ||
        ["agria-crest-grove", "agria-slope-belt"].includes(prop.role) && prop.actor === "AgriaUnderbrush" ||
        prop.role === "agria-understory" && !prop.actor.startsWith("Rock") || redstone && plants;
      const plantingFootprint = cityWoodland ? .14 : jungleCanopy ? .092 : woodlandTree || prop.role === "agria-canopy" ||
        ["agria-crest-grove", "agria-slope-belt", "agria-road-woodland"].includes(prop.role) && prop.actor === "AgriaTree" ? .15 :
        prop.role === "agria-crop" ? .28 : softPlants ? .31 : .5;
      const shorelineDetail = prop.role === "redstone-dry-reserve";
      const bounds = model.measured.measurement.bounds;
      const compactPortDetail = prop.role === "port-working-margin";
      const radius = compactPortDetail ? Math.max(.38, prop.scale * .56 * Math.hypot(width, depth))
        : orientedFootprint ? Math.max(quarter ? 1.1 : 2.9, prop.scale * Math.min(width, depth) * .28) : tarsonisStructure
        ? .22 + prop.scale * Math.hypot(
          Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0])),
          Math.max(Math.abs(bounds.min[1]), Math.abs(bounds.max[1])))
        : Math.max(jungle || agria || woodland ? .48 : shorelineDetail ? .43 : .52,
          prop.scale * Math.hypot(width, depth) * (junctionGrove ? .10 : islandRock ? .31 : plantingFootprint));
      const { x, y } = prop;
      const cliffEquipment = prop.role === "cliff-edge-equipment";
      const shoreEquipment = prop.role === "shore-equipment";
      if (inDressedCut(prop, radius)) continue;
      if (!respectsScene(model.actor.id, prop)) continue;
      if (!site && reservedYardClearance(prop) < radius + .5) continue;
      if (prop.role !== "agria-crop" && inFarmPlot(x, y, radius)) continue;
      const points = [{ x, y }, { x: x + radius, y }, { x: x - radius, y }, { x, y: y + radius }, { x, y: y - radius }];
      const clearance = (junctionGrove || junctionUnderstory) && junctionRoads
        ? Math.min(...junctionRoads.map(route => routeEdgeDistance(prop, route)))
        : tarsonisStructure || jungle || prop.role === "agria-homestead" || prop.role === "redstone-drainage" || shorelineDetail
        ? Math.min(...plan.routes.map(route => routeEdgeDistance(prop, route))) : marsaraRouteClearance(prop, routes);
      sitingRejection = "footprint";
      const ground = surface.heights.sample(prop);
      if (orientedFootprint) {
        const footprint = [];
        const cos = Math.cos(prop.rotation), sin = Math.sin(prop.rotation);
        for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
          const u = prop.scale * (bounds.min[0] + width * i / 4);
          const v = prop.scale * (bounds.min[1] + depth * j / 4);
          const point = { x: x + u * cos - v * sin, y: y + u * sin + v * cos };
          if (quarter || point.x > 0 && point.x < spec.width && point.y > 0 && point.y < spec.height)
            footprint.push(point);
        }
        if (footprint.some(p => railBlocks(p, 1.2) ||
            site && (areaDistance(site.floor, p) < 0 || site.approach && areaDistance(site.approach, p) >= 0) ||
            !site && reservedYardClearance(p) < .35 ||
            quarter && (p.x < 1 || p.y < 1 || p.x > spec.width - 1 || p.y > spec.height - 1 ||
              riverDepth(p.x, p.y, structures) > .12) ||
            port && (Math.abs(surface.heights.sample(p).height - ground.height) > 1.15 ||
              ((surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) !== 0 ||
              reserved.some(unit => Math.hypot(unit.x - p.x, unit.y - p.y) < unit.radius)) ||
            plan.routes.some(route => routeEdgeDistance(p, route) < 1.35) ||
            plan.defense?.bases.some(base => areaDistance(base.bounds, p) > -2.5))) continue;
      }
      const overlap = used.find(p => Math.hypot(p.x - x, p.y - y) < p.radius + radius);
      sitingRejection = overlap ? "occupied near " + JSON.stringify(overlap) : "clearance or hidden terrain";
      if ((!orientedFootprint && (clearance < radius + .48 || railBlocks(prop, radius))) ||
          ruin && plan.defense?.bases.some(base => areaDistance(base.bounds, prop) > -radius - 2) ||
          !jungleScene && jungleSiteClearance(jungleSites, prop) < radius ||
          !jungleScene && jungleStonework && stoneworkClearance(jungleStonework, prop) < radius ||
          !jungleScene && jungleWaterworks && waterworksClearance(jungleWaterworks, prop) < radius ||
          plan.zones.some(z => Math.hypot(z.center.x - x, z.center.y - y) < radius + 3.5) ||
          overlap ||
          structures.facility.spaces.some(space => facilitySpaceDistance(space, prop) > -radius) ||
          structures.facility.passages.some(pass => facilityPassageDistance(pass, prop) < radius) ||
          structures.perimeter.some(edge => perimeterBlocks(edge, prop, radius)) ||
          !workPocket && structures.facility.grounds.some(ground => areaDistance(ground.area, prop) > -radius) ||
          structures.chambers.some(room => roomDistance(room, x, y) < radius) ||
          points.some(p => {
            if (p.x < 1 || p.y < 1 || p.x >= spec.width - 1 || p.y >= spec.height - 1)
              return !frontage;
            return ((surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) !== 0 ||
            (shoreEquipment && !!shoreWater?.[Math.floor(p.y)]?.[Math.floor(p.x)]) ||
            (poolIslet ? (surface.heights.sample(p).mask & 255) !== 2 :
              islandRock ? !lavaShore?.dryIsland(p.x, p.y) : riverDepth(p.x, p.y, structures) > .1) ||
              canyonLiquid?.(p.x, p.y);
          })) continue;
      if (regionalPavedYards && (agria || redstone && prop.role !== "redstone-work-yard") &&
          ["AgriaConcrete", "RedstonePanels"].includes(dominantMaterial(surface, x, y) ?? "")) continue;
      const rootedTree = cityWoodland || jungleCanopy || woodlandTree || prop.actor === "AgriaTree" &&
        ["agria-slope-belt", "agria-crest-grove", "agria-road-woodland"].includes(prop.role);
      const maxSlope = rootedTree || orientedFootprint ? .53 : shorelineDetail ? .47 : ruin ? .44 : .33;
      sitingRejection = "slope or elevation change";
      if (ground.slope > maxSlope || points.some(p => {
        if (frontage && (p.x < 1 || p.y < 1 || p.x >= spec.width - 1 || p.y >= spec.height - 1))
          return false;
        const sample = surface.heights.sample(p);
        return Math.abs(sample.height - ground.height) > (orientedFootprint ? 1.15 : rootedTree ? .8 : ruin ? .82 : shorelineDetail ? .72 : .62) ||
          (rootedTree || cliffEquipment || shoreEquipment) && (sample.mask & 255) !== (ground.mask & 255);
      })) continue;
      if (fitCourtDecor?.([{ x, y, radius }]) === false) {
        sitingRejection = "operational court clearance";
        continue;
      }
      const { scale } = prop;
      placements.push({ kind: "Doodad", catalogId: model.actor.id, variation: model.variation ?? 0,
        position: { x, y, z: ground.height }, rotation: prop.rotation % (Math.PI * 2),
        flags: { HeightAbsolute: "1" }, scale: { x: scale, y: scale, z: scale } });
      used.push({ x, y, radius });
      if (natural) {
        const counts = landscapeVariants[model.actor.id] ??= {};
        const variant = model.variation ?? 0;
        counts[variant] = (counts[variant] ?? 0) + 1;
      }
      scenicTypes.add(model.actor.id);
      if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
      const details = agria ? agriaDetails : redstone ? redstoneDetails : jungle ? jungleDetails : marsaraDetails;
      details[prop.role] = (details[prop.role] ?? 0) + 1;
      if (redstone && prop.actor === "RedstoneTree") details.tree = (details.tree ?? 0) + 1;
      placed++;
    }
  };
  const placeDistricts = async () => {
    const cliffDressing = [];
    for (const contour of dressedEdges) {
      const stations = edgeStations(contour.dressing!);
      const start = placements.length;
      for (const station of stations) {
        await appendLandscape(station.filter(point => {
          const tier = surface.heights.sample(point).mask & 255;
          return contour.cliffLevel === 0 ? tier > 0 : tier === contour.cliffLevel;
        }), 1);
      }
      cliffDressing.push({ id: contour.id, stations: stations.length, placed: placements.slice(start).map(prop => ({
        actor: prop.catalogId, x: prop.position.x, y: prop.position.y,
      })) });
    }
    const shoreDressing = [];
    for (const [pool, basin] of structures.pools.entries()) for (const shore of basin.shore ?? []) {
      const stations = edgeStations(shore, "shore-equipment");
      const start = placements.length;
      for (const station of stations) await appendLandscape(station, 1);
      shoreDressing.push({ pool, id: shore.id, purpose: shore.purpose, stations: stations.length,
        placed: placements.slice(start).map(({catalogId, position}) => ({
          actor: catalogId, x: position.x, y: position.y,
        })) });
    }
    const builtPortFloors: { role: string; landmarks: number; landmarkActors: string[]; props: number }[] = [];
    const portFloors = portDressing(spec, plan).sort((a, b) => b.floor.level - a.floor.level);
    for (const { role, groups, machinery } of portFloors) {
      const start = placements.length;
      if (machinery.length) {
        await appendLandscape(machinery, 1);
        if (placements.length === start) throw Error("WORLD_PORT_SCRAP_MACHINERY: " + role + " / " + sitingRejection);
      }
      for (const group of groups) await appendLandscape(group, 1);
      const landmarks = placements.length - start;
      if (groups.length && !landmarks) throw Error("WORLD_PORT_LANDMARK: " + role + " / " + sitingRejection);
      builtPortFloors.push({ role, landmarks, props: landmarks,
        landmarkActors: placements.slice(start).map(prop => prop.catalogId) });
    }
    const builtPortApproaches = [];
    for (const { id, clusters, roadside } of portApproachProps(spec, plan)) {
      const start = placements.length;
      for (const group of clusters) await appendLandscape(group, 3);
      if (placements.length - start < 3) await appendLandscape(roadside, 3 - (placements.length - start));
      builtPortApproaches.push({ id, props: placements.length - start });
    }
    const builtPortFrontages = [];
    for (const frontage of spec.portLandscape?.frontages ?? []) {
      const start = placements.length;
      for (const group of portFrontageGroups(plan, frontage)) await appendLandscape(group, 1);
      const props = placements.slice(start).map(({ catalogId, position }) => ({ catalogId, position }));
      if (!props.length) throw Error("WORLD_PORT_FRONTAGE_NO_EQUIPMENT: " + frontage.id);
      builtPortFrontages.push({ id: frontage.id, props });
    }
    const builtPortDistricts = [];
    for (const district of spec.portLandscape?.districts ?? []) {
      const start = placements.length;
      const floor = portDistrictArea(district);
      for (const group of portDistrictGroups(plan, district)) await appendLandscape(group, 1, { floor });
      const props = placements.slice(start).map(({ catalogId, position }) => ({ catalogId, position }));
      if (district.equipment && !props.length) throw Error("WORLD_PORT_DISTRICT_NO_EQUIPMENT: " + district.id);
      builtPortDistricts.push({ id: district.id, props });
    }
    const finishRuns = resolvePortFinishing(spec, plan.portFloors ?? []).map(run => ({
      run, points: portFinishingPositions(run), props: [] as PlacementObject[],
    }));
    const finishProtected = portFinishProtection(spec, plan.portFloors ?? []);
    for (const { run, points, props } of finishRuns) {
      const start = placements.length;
      for (const [index, point] of points.entries()) {
        if (point.variation !== undefined || finishProtected(point, 1.4)) continue;
        const candidates = portFinishingGroup(run, point, index).filter(p => !finishProtected(p, 1.4));
        await appendLandscape(candidates, 1);
      }
      props.push(...placements.slice(start));
    }
    for (const [index, { equipment, details }] of portFloors.entries()) {
      const start = placements.length;
      await appendLandscape(equipment, Infinity);
      await appendLandscape(details, Infinity);
      builtPortFloors[index].props += placements.length - start;
    }
    const portTarget = spec.portLandscape?.referenceDoodads;
    if (portTarget) {
      const rounds = Math.max(0, ...portFloors.map(({ apron }) => apron.length));
      for (let round = 0; round < rounds && placements.length < portTarget; round++)
        for (const [index, { apron }] of portFloors.entries()) if (apron[round]) {
          const start = placements.length;
          await appendLandscape(apron[round], portTarget - start);
          builtPortFloors[index].props += placements.length - start;
        }
      for (const stop of portServiceStops(spec, plan)) {
        if (placements.length >= portTarget) break;
        await appendLandscape(stop, Math.min(5, portTarget - placements.length));
      }
      if (spec.portLandscape?.floorWear && placements.length < portTarget)
        for (const group of portDetailGroups(spec, plan)) {
          if (placements.length >= portTarget) break;
          await appendLandscape(group, 1);
        }
      if (placements.length < portTarget && !finishRuns.length) {
        const { actor } = await palette.resolveAsset("Decal", 1);
        const paved = new Set(["PortZionTiles", "PortZionGrating", "PortZionMesh", "PortZionConveyorBelt"]);
        for (const row of portDeckMarkings(plan)) {
          const run = row.filter(p => {
            const ground = surface.heights.sample(p);
            const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
            return ground.slope <= .24 && ground.height > 3.28 && (flags & 5) === 0 &&
              paved.has(dominantMaterial(surface, p.x, p.y) ?? "") &&
              used.every(other => Math.hypot(other.x - p.x, other.y - p.y) > other.radius + .25);
          });
          if (run.length < 3) continue;
          const available = portTarget - placements.length;
          if (available < 3) break;
          for (const p of run.slice(0, available))
            placements.push({ kind: "Doodad", catalogId: actor.id, variation: 1,
              position: { x: p.x, y: p.y, z: surface.heights.sample(p).height + .015 },
              flags: { HeightAbsolute: "1" }, rotation: p.rotation });
          scenicTypes.add(actor.id);
          marsaraDetails["port-deck-marking"] = (marsaraDetails["port-deck-marking"] ?? 0) +
            Math.min(available, run.length);
        }
      }
    }
    if (finishRuns.length) {
      const materials = new Set(["PortZionTiles", "PortZionGrating", "PortZionMesh", "PortZionConveyorBelt"]);
      const actors = new Map<number, string>();
      const painted: { x: number; y: number }[] = [];
      for (const { run, points, props } of finishRuns) {
        const variation = points[0]?.variation;
        if (variation === undefined) continue;
        let actorId = actors.get(variation);
        if (!actorId) {
          actorId = (await palette.resolveAsset("Decal", variation)).actor.id;
          actors.set(variation, actorId);
        }
        for (const p of points) {
          if (p.x < 1 || p.y < 1 || p.x >= spec.width - 1 || p.y >= spec.height - 1 || finishProtected(p, .4)) continue;
          const ground = surface.heights.sample(p);
          const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
          const labelSpacing = run.style === "stripe" ? .85 : 1.4;
          if (ground.slope > .26 || ground.height < 3.28 || (flags & 5) ||
              !materials.has(dominantMaterial(surface, p.x, p.y) ?? "") ||
              used.some(other => Math.hypot(other.x - p.x, other.y - p.y) < other.radius + .18) ||
              painted.some(other => Math.hypot(other.x - p.x, other.y - p.y) < labelSpacing)) continue;
          const object: PlacementObject = {
            kind: "Doodad", catalogId: actorId, variation,
            position: { x: p.x, y: p.y, z: ground.height + .015 },
            flags: { HeightAbsolute: "1" }, rotation: (p.rotation + 2.5 * Math.PI) % (2 * Math.PI),
          };
          placements.push(object);
          props.push(object);
          painted.push(p);
        }
      }
      if (painted.length) scenicTypes.add("Decal");
    }
    const builtPortFinishing = finishRuns.map(({ run, props }) => ({
      id: run.id, style: run.style, trace: run.trace,
      props: props.map(({ catalogId, position, variation }) => ({ catalogId, position, variation })),
    }));
    const builtWorkYards = [];
    for (const yard of workYards) {
      const first = placements.length;
      for (const prop of yard.props) {
        const before = placements.length;
        await appendLandscape([{ ...prop, role: plan.freightArchitecture ? "tarsonis-yard" : "marsara-work-yard" }], 1, yard);
        if (placements.length === before)
          throw Error("WORLD_WORK_YARD_MEMBER_REJECTED: " + yard.role + "/" + prop.actor + " (" + sitingRejection + ")");
      }
      builtWorkYards.push({ role: yard.role, center: yard.center, street: yard.street, ...("base" in yard ? { base: yard.base } : {}),
        members: placements.slice(first).map(({ catalogId, position, rotation, variation }) => ({ catalogId, position, rotation, variation })) });
    }
    const builtFreightBlocks = [];
    for (const block of freightBlocks) {
      const first = placements.length;
      for (const prop of block.props) {
        const before = placements.length;
        await appendLandscape([{ ...prop, role: "tarsonis-street-block" }], 1, block);
        if (placements.length === before)
          throw Error("WORLD_FREIGHT_BLOCK_MEMBER_REJECTED: " + block.role + "/" + prop.actor + " (" + sitingRejection + ")");
      }
      const edges = block.floor.points.map(point => ({
        x: .72 * point.x + .28 * block.center.x, y: .72 * point.y + .28 * block.center.y,
      }));
      await appendLandscape(edges.map((point, index) => ({ ...point, role: "tarsonis-street-block",
        actor: ["BraxisAlphaBarrels", "RubbleWallCorner", "Rubble", "Floodlight"][index % 4],
        scale: index % 4 === 3 ? .8 : .75, rotation: block.props[0].rotation,
      })), 3, block);
      const upperSlots = gridAreaRows(block.ledge, 2).flatMap(row =>
        Array.from({ length: (row.maxX - row.minX) * 2 }, (_, i) =>
          [0.25, 0.75, 1.25, 1.75].map(inset => ({ x: row.minX + .25 + .5 * i, y: row.minY + inset }))).flat())
        .filter(point => (surface.heights.sample(point).mask & 255) === 2);
      const upperStart = placements.length;
      await appendLandscape([
        { actor: "Garage", scale: .76 },
        { actor: "WreckedMule", scale: .82 },
        { actor: "RubbleWallCorner", scale: 1.28 },
        { actor: "Crate", scale: 1.3 },
      ].flatMap(entry => upperSlots.map(point => ({ ...entry, ...point, role: "tarsonis-ledge-ruin",
        rotation: block.props[0].rotation,
      }))), 1, { floor: block.ledge });
      builtFreightBlocks.push({ role: block.role, center: block.center, street: block.street,
        upperRuins: placements.length - upperStart,
        members: placements.slice(first).map(({ catalogId, position, rotation, variation }) => ({ catalogId, position, rotation, variation })) });
    }
    used.push(...redstoneWaysideAisles(waysides), ...roadsideAisles(roadsideYards, redstoneDrainage));
    const roadsideDecor = [];
    const roadsideBudget = () => Math.max(0, (spec.decorTarget ?? Infinity) - structureActors.length - placements.length);
    const addedActors = (first: number) => placements.slice(first).map(({ catalogId }) => catalogId);
    const woodlandDecor = [];
    if (jungleExpedition) {
      for (const path of jungleExpedition.passages) for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
        for (let j = 0; j <= steps; j++) used.push({
          x: a.x + (b.x - a.x) * j / steps, y: a.y + (b.y - a.y) * j / steps, radius: .96,
        });
      }
      for (const group of jungleExpedition.groups)
        await appendLandscape(group, Math.min(1, roadsideBudget()));
    }
    const cache = jungleSites.find(site => site.zone === spec.templeAssault?.terrazineCache);
    if (cache) {
      const tanks = [-7.35, 7.35, -5.9, 5.9, -9.3, 9.3].flatMap(side => [-3.6, -.35, 3.2].map(along => ({
        ...jungleRampPoint({ entrance: cache.center, forward: cache.forward }, along, side),
        actor: "TerrazineTankDoodad", scale: .88, rotation: Math.atan2(cache.forward.y, cache.forward.x) + Math.PI / 2,
        role: "jungle-terrazine",
      }))).filter(point => [-1.6, 1.6].every(inset =>
        insidePlayableBounds(spec.playableBounds, { x: point.x + inset, y: point.y + inset })));
      await appendLandscape(tanks, Math.min(2, roadsideBudget()));
    }
    if (jungleSites.some(site => site.elevated)) {
      const stone = await measuredActor("TempleWall90", 0);
      if (stone) {
        const spanOf = (model: typeof stone) =>
          Math.max(model.measured.measurement.dimensions.width, model.measured.measurement.dimensions.depth);
        const clearGround = (p: { x: number; y: number }) =>
          !((surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) &&
          riverDepth(p.x, p.y, structures) < .1;
        const add = (model: typeof stone, p: { x: number; y: number; z: number }, angle: number,
          span: number, height: number, depth: number, key: string, reverse = false) => {
          placements.push(fittedPanel(model, p, false, span, spanOf(model), { height, depth, reverse }, angle));
          scenicTypes.add(model.actor.id);
          if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
          jungleDetails[key] = (jungleDetails[key] ?? 0) + 1;
        };
        for (const site of jungleSites.filter(site => site.elevated)) {
          const heading = Math.atan2(site.forward.y, site.forward.x);
          const earthworks = site.role === "expedition";
          const parapet = earthworks ? (await measuredActor("SpacePlatformBarrier", 0) ?? stone) : stone;
          // The native ramp carries movement. The treads follow its surface and carry no footprint.
          for (const along of [-1.6, -.8, 0, .8, 1.6]) {
            if (!roadsideBudget() || ![-.9, 0, .9].every(side => clearGround(jungleRampPoint(site, along, side)))) continue;
            const p = jungleRampPoint(site, along);
            const ground = surface.heights.sample(p);
            add(stone, { ...p, z: ground.height - .06 }, heading + Math.PI / 2, 2.4, .18, .66, "jungle-ramp-treads");
          }
          for (const side of [-1, 1]) for (const { along, level } of [{ along: -4.15, level: 1 }, { along: 4.45, level: 2 }]) {
            if (!roadsideBudget()) continue;
            for (const gap of [3.45, 4.2, 5.05]) {
              const p = jungleRampPoint(site, along, side * gap);
              const ground = surface.heights.sample(p);
              const probes = [-1.12, 0, 1.12].flatMap(delta => [-.52, .52].map(inset =>
                jungleRampPoint(site, along + delta, side * (gap + inset))));
              if (used.some(other => Math.hypot(p.x - other.x, p.y - other.y) < other.radius + 1.15) ||
                  probes.some(q => {
                    if (!clearGround(q)) return true;
                    const terrain = surface.heights.sample(q);
                    return (terrain.mask & 255) !== level || Math.abs(terrain.height - ground.height) > .40;
                  })) continue;
              add(parapet, { ...p, z: ground.height - .08 }, heading, 2.35,
                earthworks ? .88 : site.role === "sanctuary" ? 1.55 : 1.27, 1.02, "jungle-ramp-walls", side < 0);
              used.push({ ...p, radius: 1.15 });
              break;
            }
          }
        }
      }
    }
    await appendLandscape(jungleSiteProps(jungleSites), roadsideBudget());
    if (jungleWaterworks?.complexes.length) {
      const wall = await measuredActor("TempleWall90", 0);
      if (!wall) throw Error("WORLD_TEMPLE_WALL_UNAVAILABLE");
      const { width, depth, height } = wall.measured.measurement.dimensions;
      const span = Math.max(width, depth);
      if (span < .25 || !Number.isFinite(span)) throw Error("WORLD_TEMPLE_WALL_DIMENSIONS");
      const before = placements.length;
      for (const { walls } of jungleWaterworks.complexes) for (const { from, to, height: liningHeight } of walls) {
        const dx = to.x - from.x, dy = to.y - from.y;
        const length = Math.hypot(dx, dy);
        const at = (t: number) => ({ x: from.x + dx * t / length, y: from.y + dy * t / length });
        const sections = wallSections(0, length, 1.08 * span);
        if (sections.length > roadsideBudget()) throw Error("WORLD_TEMPLE_WALL_BUDGET");
        const elev = wallCourseHeight(sections.flatMap(part =>
          [part.from, part.center, part.to].map(t => surface.heights.sample(at(t)).height)), .34);
        if (elev === undefined) throw Error("WORLD_TEMPLE_WALL_GRADE");
        for (const section of sections) {
          const center = at(section.center);
          placements.push(fittedPanel(wall, { ...center, z: elev }, false, section.span + .04, span,
            { height: liningHeight ?? Math.max(2.4, Math.min(4.0, height)), depth: templeWallWidth, reverse: false }, Math.atan2(dy, dx)));
          used.push({ ...center, radius: Math.max(templeWallWidth / 2, section.span / 2) });
        }
      }
      scenicTypes.add(wall.actor.id);
      if (evidence && scenicActor(evidence, wall.actor.id)) qualifying.add(wall.actor.id);
      jungleDetails["temple-wall-sections"] = placements.length - before;
    }
    if (jungleWaterworks) await appendLandscape(jungleWaterworks.props, roadsideBudget());
    if (jungleStonework) await appendLandscape(jungleStonework.props, roadsideBudget());
    if (woodlandPalette?.tree === "BelShirTree")
      await appendLandscape(jungleReservoirProps(structures), roadsideBudget());
    const jungleLayer = spec.decorTarget && plan.zones.every(zone => zone.tileSet === "BelShir" && zone.biome === "natural")
      ? jungleDressing(spec, plan, surface, structures, reserved) : undefined;
    if (jungleLayer && spec.decorTarget) {
      await appendLandscape(jungleLayer.ruins, Math.min(roadsideBudget(), Math.round(spec.decorTarget * .023)));
      await appendLandscape(jungleLayer.ledges, Math.min(roadsideBudget(), Math.round(spec.decorTarget * .033)));
      await appendLandscape(jungleLayer.shore, Math.min(roadsideBudget(), Math.round(spec.decorTarget * .045)));
      const budget = Math.min(roadsideBudget(), Math.round(spec.decorTarget * .47));
      const before = placements.length;
      await appendLandscape(jungleLayer.fringe, Math.round(budget * .63));
      await appendLandscape(jungleLayer.canopy, budget - (placements.length - before));
    }
    if (woodlandPalette) for (const [i, belt] of ruralWoodland.entries()) {
      const first = placements.length;
      const limit = belt.junction ? belt.cells.length * (belt.westShoulder ? .69 : .49) : belt.length * belt.width * .58;
      await appendLandscape(ruralWoodlandProps(belt, seedFor(spec.seed, "central belt/" + i), woodlandPalette),
        Math.min(roadsideBudget(), Math.ceil(limit)));
      if (belt.westShoulder) await appendLandscape(
        ruralWoodlandUnderstory(belt, seedFor(spec.seed, "western understory"), woodlandPalette),
        Math.min(roadsideBudget(), Math.ceil(belt.cells.length * .25)));
      woodlandDecor.push({ center: belt.center, junction: belt.junction, side: belt.side,
        westShoulder: belt.westShoulder, actors: addedActors(first) });
    }
    if (lavaShore) for (const island of lavaShore.islands)
      await appendLandscape(redstoneIslandProps([island]), Math.min(2, roadsideBudget()));
    for (const [index, props] of roadsideProps(roadsideYards).entries()) {
      const first = placements.length;
      await appendLandscape(props, roadsideBudget());
      if (!addedActors(first).includes("ChainLinkFenceStraight"))
        await appendLandscape(homesteadFenceOptions(roadsideYards[index]), Math.min(2, roadsideBudget()));
      roadsideDecor.push(addedActors(first));
    }
    if (redstoneDrainage) {
      for (const exit of drainageMarkerOptions(surface, spec, plan, structures, redstoneDrainage, waysides)) {
        const first = placements.length;
        for (const side of exit) await appendLandscape(side, Math.min(1, roadsideBudget()));
        roadsideDecor.push(addedActors(first));
      }
    }
    const theme = spec.zones[0].tileSet;
    if (spec.decorTarget !== undefined && spec.shoreRoads && plan.defense && !spec.stages &&
        Math.max(spec.width, spec.height) <= 120 && ["Agria", "Redstone"].includes(theme)) {
      if (theme === "Agria") for (const field of farmMarginDetails(spec, plan, surface))
        for (const candidates of field) await appendLandscape(candidates, Math.min(1, roadsideBudget()));
      const fronts = regionalFronts(spec, plan, surface, structures, canyonLiquid);
      const count = spec.decorTarget;
      if (theme === "Agria") await appendLandscape(agriaRoadWoodland(spec, plan, surface),
        Math.min(Math.round(count * .07), roadsideBudget()));
      await appendLandscape(fronts.edge, Math.min(Math.round(count * (canyonLiquid ? .137 : .095)), roadsideBudget()));
      await appendLandscape(fronts.mass, Math.min(Math.round(count * (theme === "Agria" ? .29 : .075)), roadsideBudget()));
      await appendLandscape(fronts.accents, Math.min(Math.round(count * .045), roadsideBudget()));
    }
    const redstoneWaysideDecor = [];
    for (const scene of waysides) {
      const before = placements.length;
      await appendLandscape(redstoneWaysideProps(scene),
        Math.max(0, (spec.decorTarget ?? Infinity) - structureActors.length - before));
      redstoneWaysideDecor.push({ kind: scene.kind, center: scene.center, placed: placements.length - before });
    }
    if ((talus.length || canyons.length) && spec.decorTarget !== undefined) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining > 0) await appendLandscape(
        [...redstoneCanyonProps(canyons, spec.seed), ...redstoneTalusProps(talus, true)], remaining);
    }
    if (plan.zones[0].tileSet === "Agria" && Math.max(spec.width, spec.height) <= 120 && spec.decorTarget !== undefined)
      for (const station of agriaFarmStations(plan.farmPlots ?? [])) {
        if (structureActors.length + placements.length >= spec.decorTarget) break;
        await appendLandscape(station, 1);
      }
    if (campaign && plan.zones.every(zone => zone.tileSet === "MarSara")) {
      for (const [index, zone] of plan.zones.entries()) {
        if (zone.density <= 0) continue;
        const role = zone.artRole ?? (spec.starts.includes(zone.id) ? "terran" : undefined);
        if (role && !plan.workYards?.some(yard => yard.zone === zone.id))
          sites.push({ role, center: zone.center, radius: role === "terran" ? 12 : 9 });
        if (zone.biome !== "natural" || role === "zerg") continue;
        const candidates = plan.blocks.flatMap((owner, i) => {
          if (owner !== index) return [];
          const columns = spec.width / 8;
          const center = { x: (i % columns) * 8 + 4, y: Math.floor(i / columns) * 8 + 4 };
          return marsaraRouteClearance(center, routes) > 4 && Math.hypot(center.x - zone.center.x, center.y - zone.center.y) > 10
            ? [{ center, rank: seedFor(zone.decorSeed, String(i)) }] : [];
        }).sort((a, b) => a.rank - b.rank);
        for (const { center } of candidates.slice(0, role === "grove" ? 3 : 2)) sites.push({ role: "grove", center, radius: 8 });
      }
      await appendLandscape(marsaraDressing(marsaraInput), Infinity);
    }
    const railScenes = [];
    for (const scene of structures.railScenes) {
      if (scene.architecture) continue;
      const first = placements.length;
      for (const options of railDistrictEnsemble(scene))
        await appendLandscape(options, Math.min(1, roadsideBudget()));
      railScenes.push({route:scene.route, kind:scene.kind, center:scene.center, atCrossing:scene.atCrossing,
        ...(scene.street ? {street:scene.street} : {}), ...(scene.neutralStation ? {neutralStation:true} : {}),
        members:addedActors(first)});
    }
    const tarsonisQuarters = [];
    for (const lot of structures.tarsonisQuarters) {
      const [main, ...details] = tarsonisQuarterProps(lot);
      const first = placements.length;
      await appendLandscape(main, Math.min(1, roadsideBudget()));
      if (placements.length === first) continue;
      for (const options of details) await appendLandscape(options, Math.min(1, roadsideBudget()));
      const objects = placements.slice(first);
      tarsonisQuarters.push({ ...lot, anchor: objects[0].catalogId, members: objects.map(o => o.catalogId) });
    }
    const tarsonisBanks = [];
    for (const bank of structures.tarsonisBanks) {
      const first = placements.length;
      for (const props of tarsonisBankProps(bank))
        await appendLandscape(props, Math.min(1, roadsideBudget()));
      tarsonisBanks.push({ ...bank, members: placements.slice(first).map(p => p.catalogId) });
    }
    const tarsonisSites = [];
    if (plan.railways) for (const site of [...tarsonisRailTerminals(plan), ...tarsonisBaseApproaches(plan)]) {
      const first = placements.length;
      for (const options of site.props) await appendLandscape(options, Math.min(1, roadsideBudget()));
      const members = placements.length - first;
      tarsonisSites.push("route" in site ? { route: site.route, end: site.end, members } :
        { base: site.base, members });
    }
    const frontages = spec.railInterchanges ? tarsonisRuinedFrontages(spec, plan, structures.pools) : [];
    if (spec.districtDrainage === "dry") for (const frontage of frontages)
      await appendLandscape(frontage, Math.min(1, roadsideBudget()));
    const tarsonisBlocks = [];
    for (const block of structures.tarsonisBlocks) {
      const first = placements.length;
      await appendLandscape(tarsonisCornerBlockProps(block), Math.min(1, roadsideBudget()));
      const placed = placements[first];
      if (placed) tarsonisBlocks.push({ corner: block.corner, habitat: block.habitat, position: placed.position, actor: placed.catalogId });
    }
    if (spec.districtDrainage !== "dry") for (const frontage of frontages)
      await appendLandscape(frontage, Math.min(1, roadsideBudget()));
    const tarsonisRuins: {
      band: "rim" | "shoulder"; center: PlacementObject["position"]; anchor: string;
      members: number; railGap: number; roadGap: number;
    }[] = [];
    if (plan.railways) for (const group of tarsonisRuinGroups(spec, plan, structures.pools)) {
      if (tarsonisRuins.some(({ center }) => Math.hypot(center.x - group.center.x, center.y - group.center.y)
          < (group.band === "rim" ? 8.5 : 15))) continue;
      const first = placements.length;
      await appendLandscape(group.anchors, Math.min(1, roadsideBudget()));
      const anchor = placements[first];
      if (!anchor) continue;
      for (const options of group.companions(anchor.position))
        await appendLandscape(options, Math.min(1, roadsideBudget()));
      const footprints = used.slice(used.length - (placements.length - first));
      tarsonisRuins.push({ band: group.band, center: anchor.position, anchor: anchor.catalogId,
        members: placements.length - first,
        railGap: Math.min(...footprints.map(p => railDistance(p, railSegments) - p.radius - railClearWidth)),
        roadGap: Math.min(...footprints.flatMap(p => plan.routes.map(route => routeEdgeDistance(p, route) - p.radius))),
      });
    }
    return {
      jungleLayer, roadsideBudget, redstoneWaysideDecor, roadsideDecor, woodlandDecor,
      builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts,
      builtPortFinishing, cliffDressing, shoreDressing, tarsonisRuins, tarsonisSites, railScenes,
      tarsonisQuarters, builtWorkYards, builtFreightBlocks, tarsonisBanks, tarsonisBlocks,
    };
  };
  const {
    jungleLayer, roadsideBudget, redstoneWaysideDecor, roadsideDecor, woodlandDecor,
    builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts,
    builtPortFinishing, cliffDressing, shoreDressing, tarsonisRuins, tarsonisSites, railScenes,
    tarsonisQuarters, builtWorkYards, builtFreightBlocks, tarsonisBanks, tarsonisBlocks,
  } = await placeDistricts();
  const placeMarkings = async () => {
    const markings = [];
    for (const route of plan.routes) {
      for (const run of route.markings ?? []) {
        const { actor } = await palette.resolveAsset("Decal", run.variation);
        const first = placements.length;
        for (let distance = route.length * run.start; distance <= route.length * run.end; distance += run.spacing) {
          const segment = route.segments.find(s => distance < s.offset + s.length)!;
          const { dx, dy, length, from, offset } = segment;
          const along = (distance - offset) / length;
          const x = from.x + along * dx - run.offset * dy / length;
          const y = from.y + along * dy + run.offset * dx / length;
          const cellX = Math.floor(x), cellY = Math.floor(y);
          if (cellX < 0 || cellY < 0 || cellX >= spec.width || cellY >= spec.height) continue;
          if (dominantMaterial(surface, x, y) !== run.material) continue;
          const floor = surface.heights.sample({ x, y });
          if (surface.visibility?.hidden(cellX, cellY) || riverDepth(x, y, structures) > .1 || canyonLiquid?.(x, y) ||
              floor.slope > 0.28 || used.some(p => Math.hypot(x - p.x, y - p.y) < p.radius))
            continue;
          placements.push({
            kind: "Doodad", catalogId: actor.id, variation: run.variation,
            position: { x, y, z: floor.height + 0.015 }, flags: { HeightAbsolute: "1" },
            rotation: (Math.atan2(dy, dx) + run.rotationOffset * Math.PI / 180 + Math.PI * 4) % (Math.PI * 2),
          });
        }
        const count = placements.length - first;
        if (!count) throw Error("WORLD_MARKING_RUN_HAS_NO_SUPPORT: " + route.from + "/" + route.to + "/" + run.material);
        scenicTypes.add(actor.id);
        if (evidence && scenicActor(evidence, actor.id)) qualifying.add(actor.id);
        markings.push({ from: route.from, to: route.to, material: run.material, variation: run.variation, count });
      }
    }
    return { markings };
  };
  const { markings } = await placeMarkings();
  const dressZones = async () => {
    for (const [index, zone] of plan.zones.entries()) {
      const styled = campaign?.zones[index];
      const reference = coverage?.zones[index];
      const natural = zone.biome === "natural";
      const forest = (styled?.profile ?? reference?.profile) === "forest" && natural;
      if (!zone.distinctActors && !styled && !reference) continue;
      const mirror =
        spec.mode === "ladder"
          ? plan.zones.findIndex(
              (z) =>
                z.center.x + zone.center.x === spec.width &&
                z.center.y + zone.center.y === spec.height,
            )
          : -1;
      if (mirror >= 0 && mirror < index) continue;
      const pockets = zone.composition?.pockets?.filter(pocket => !pocket.count);
      const assignedActors = pockets?.flatMap(pocket => pocket.actors ?? []) ?? [];
      let candidates = [...new Set([...zone.actors, ...assignedActors])];
      if (styled && !candidates.length) {
        const reference = await catalog.pack(zone.tileSet).catch(() => undefined);
        const roles = reference?.sections ?? {};
        const terms = [...new Set([zone.tileSet.replace(/Ex\d+$/, ""), ...styled.tags])].slice(0, 4);
        const explicit = [...(roles.decor ?? []), ...(roles.vegetation ?? [])].map((r) => r.id);
        const extra =
          explicit.length < 90
            ? (
                await Promise.all(
                  terms.map((query) =>
                    browse.search({
                      query,
                      catalogType: "Actor",
                      doodads: {
                        kind: styled.style === "hard_zones" ? "built" : "natural",
                      },
                      limit: 32,
                    }),
                  ),
                )
              ).flatMap((r) => r.results.map((r) => r.id))
            : [];
        const preferred = new Set(styled.preferredActors);
        const stock = evidence
          ? Object.values(evidence.missions)
            .filter(mission => mission?.tileset === zone.tileSet && mission.mapRole !== "test")
            .flatMap(mission => Object.keys(mission?.actors ?? {}))
            .filter(id => scenicActor(evidence, id) && (
              evidence.actors[id]?.kind === (natural ? "natural" : "built") ||
              styled.style === "mixed"
            ))
          : [];
        const observed = new Set(stock);
        const engineered =
          styled.style === "hard_zones" || (styled.style === "by_intent" && !natural);
        candidates = [...new Set([...preferred, ...styled.actors, ...explicit, ...stock, ...extra])].filter(
          (id) => {
            const d = descriptions?.get(id)?.description;
            return (
              (!styled.candidatePrefixes.length ||
                preferred.has(id) ||
                styled.candidatePrefixes.some((prefix) => id.startsWith(prefix))) &&
              d?.role !== "effect" &&
              !/blocker|invisible|dummy|camera|crashing|corpse|^lightomni|^fog|unused|^actor/i.test(
                id,
              ) &&
              (!/wrecked|destroyed/i.test(id) ||
                (styled.spatial === "temple" && preferred.has(id))) &&
              (engineered || d?.kind !== "built" || styled.style === "mixed" || preferred.has(id))
            );
          },
        );
        candidates.sort((a, b) => {
          const rank = (id: string) => {
            const tags = descriptions?.get(id)?.description.biome ?? [];
            return (
              8 * Number(forest && /canopy|tree/i.test(id) && !/log|stump|roots/i.test(id)) +
              4 * Number(preferred.has(id)) +
                2 * Number(explicit.includes(id) || observed.has(id)) +
              Number(tags.some((tag) => styled.tags.includes(tag)))
            );
          };
          return rank(b) - rank(a) || seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b);
        });
      }
      if (!styled && !candidates.length) {
        const pack = await catalog.pack(zone.tileSet).catch((error) => {
          if (!reference || !String(error).includes("CATALOG_TILESET_UNKNOWN")) throw error;
          return undefined;
        });
        const section = natural ? "vegetation" : "decor";
        const kind = natural ? "natural" : "built";
        const terms =
          zone.biome === "natural"
            ? ["tree", "fern", "forest", "shrub", "rock"]
            : [
                zone.tileSet.replace(/Ex\d+$/, ""),
                "laboratory",
                "console",
                "industrial",
                "storage",
                "lab",
              ];
        const searches = await Promise.all(
          terms.map((query) =>
            browse.search({ query, catalogType: "Actor", doodads: { kind }, limit: 32 }),
          ),
        );
        const lists = [pack?.sections[section] ?? [], ...searches.map((s) => s.results)];
        candidates = [
          ...new Set(
            Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) =>
              lists.flatMap((rows) => (rows[i] ? [rows[i].id] : [])),
            ).flat(),
          ),
        ];
      }
      const referenceActors = new Set(reference?.observedActors);
      const nativeActors = new Set(reference?.nativeActors);
      const priorityActors = new Set(styled?.preferredActors ?? reference?.preferredActors);
      if (reference && evidence && !zone.actors.length) {
        const groups = new Map<string, string[]>();
        const canopyNeedsEvidence =
          reference.profile && evidence.nativeCanopyProfiles.includes(reference.profile);
        const prefixes = styled?.candidatePrefixes ?? reference.candidatePrefixes;
        for (const id of new Set([...candidates, ...reference.candidates])) {
          if (!acceptsAutomaticDecor(evidence, id, natural)) continue;
          // A tileset with an explicit faction palette keeps it when adding reference candidates.
          if (
            prefixes.length &&
            !priorityActors.has(id) &&
            !prefixes.some((prefix) => id.startsWith(prefix))
          )
            continue;
          const key = evidence.actors[id]!.role;
          if (canopyNeedsEvidence && key === "canopy" && !nativeActors.has(id)) continue;
          const group = groups.get(key) ?? [];
          if (!groups.has(key)) groups.set(key, group);
          group.push(id);
        }
        const rolePriority = reference.composition?.roleOrder ?? [];
        const rows = [
          ...rolePriority.flatMap((role) => (groups.get(role) ? [groups.get(role)!] : [])),
          ...[...groups].flatMap(([role, group]) => (rolePriority.includes(role) ? [] : [group])),
        ];
        for (const group of rows)
          group.sort(
            (a, b) =>
              Number(priorityActors.has(b)) - Number(priorityActors.has(a)) ||
              Number(referenceActors.has(b)) - Number(referenceActors.has(a)) ||
              seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b),
          );
        candidates = Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, i) =>
          rows.flatMap((row) => (row[i] === undefined ? [] : [row[i]])),
        ).flat();
      }
      if (zone.tileSet === "Agria" && natural && evidence) {
        const authored = new Set([...zone.actors, ...assignedActors]);
        candidates = candidates.filter(id => authored.has(id) ||
          (fitsAgriaHabitat(evidence, id, nativeActors) &&
            (!focusWoodland || evidence.actors[id]?.size !== "large" || referenceActors.has(id))));
      }
      const actors = new Set<string>();
      const failures: string[] = [];
      const blocks = plan.blocks.flatMap((owner, i) => (owner === index ? [i] : []));
      const composed = spec.mode === "mission";
      const framedCourt = composed && !natural && mirror < 0 &&
        spec.architecture?.sites[zone.id]?.composition?.landmarkFrame === "east28";
      const courtZ = framedCourt ? surface.heights.sample(zone.center).height : 0;
      // Cargo comes from measured rows in storage bays or at room edges.
      const placedCargo = new Set(
        structures.facility.spaces
          .filter((space) => space.zone === zone.id)
          .flatMap((space) => space.fixtures.map((fixture) => fixture.actor))
          .filter(isCargoProp),
      );
      const room = structures.chambers.find((c) => c.id === zone.id);
      const grounds = structures.facility.grounds.filter((ground) =>
        sourceTileSets.get(ground.zone) === zone.tileSet,
      );
      const localGround = grounds.find((ground) => ground.zone === zone.id);
      const compactGround =
        spec.width === 64 &&
        spec.height === 64 &&
        grounds.length === 1 &&
        grounds[0].area.maxX - grounds[0].area.minX >= 44 &&
        grounds[0].area.maxY - grounds[0].area.minY >= 44
          ? grounds[0]
          : undefined;
      const annex = styled?.spatial === "annex" ? grounds[0]?.area : undefined;
      let interiorProps = 0;
      const placedInZone: { x: number; y: number; radius: number; role: string }[] = [];
      const interiorLimit = room?.room ? Math.ceil((room.hx * room.hy) / 12) : 5;
      const types = reference ? qualifying : scenicTypes;
      const before = types.size;
      const remaining = plan.zones.length - index;
      const shareWeight = structures.chambers.some((entry) => entry.room)
        ? blocks.length / plan.counts.slice(index).reduce((sum, count) => sum + count, 0)
        : 1 / remaining;
      const share = styled || reference ? Math.max(0, Math.ceil((target - before) * shareWeight)) : 0;
      const existingRole = new Set<string>();
      const linkedInZone = new Set(linked.groups.filter(group => group.zone === zone.id).flatMap(group => group.actors));
      const localRoutes = plan.routes.filter(({ from, to }) => from === zone.id || to === zone.id);
      const segments = localRoutes.flatMap(({ points }) =>
        points.slice(1).map((to, i) => ({ from: points[i], to })),
      );
      const regionalGroups = natural && !pockets && plan.defense && spec.landscape === "campaign" &&
        !spec.stages && ["Agria", "Redstone"].includes(zone.tileSet)
        ? blocks.map(block => {
            const x = (block % (spec.width / 8) + .5) * 8;
            const y = (Math.floor(block / (spec.width / 8)) + .5) * 8;
            const point = { x, y };
            return { point, rank: valueNoise(x / 11, y / 11, zone.decorSeed) };
          }).filter(({ point }) =>
            Math.min(...localRoutes.map(route => routeEdgeDistance(point, route))) > 4 &&
            !inFarmPlot(point.x, point.y, 2) && riverDepth(point.x, point.y, structures) <= .1 &&
            !canyonLiquid?.(point.x, point.y))
          .sort((a, b) => b.rank - a.rank)
          .filter(({ point }, index, sorted) => !sorted.slice(0, index).some(other =>
            Math.hypot(point.x - other.point.x, point.y - other.point.y) < 10))
          .slice(0, Math.max(1, Math.ceil(blocks.length / 7)))
        : [];
      let monument: { x: number; y: number } | undefined;
      const landscapeAnchors: { point: { x: number; y: number }; radius: number }[] = [];
      const place = async (id: string, role?: string, supplement?: number, fitScale?: number) => {
        const authored = pockets?.filter(pocket => pocket.actors?.includes(id));
        const localPockets = authored?.length ? authored : pockets?.filter(pocket => !pocket.actors);
        if (spec.districtDrainage && id === "TarsonisArrow") return false;
        if (actors.has(id) || (linkedTypes.has(id) && !authored?.length && !zone.actors.includes(id)) ||
            (pockets && !localPockets?.length) ||
            (!natural && isCargoProp(id) && !authored?.length)) return false;
        const automatic = reference && !zone.actors.length && !role && !authored?.some(pocket => pocket.paint);
        const placementRole = automatic ? evidence?.actors[id]?.role : undefined;
        const companions =
          natural && placementRole && ["understory", "ground_detail"].includes(placementRole)
            ? placedInZone.filter((p) => evidence!.rules[placementRole].groupWith.includes(p.role))
            : [];
        const candidateIndex =
          styled || reference ? seedFor(zone.decorSeed, id) & 0xffff : candidates.indexOf(id);
        let model = await measuredActor(id, 0);
        if (!model) {
          failures.push(id);
          return false;
        }
        if ((styled || reference) && model.variants.length > 1) {
          const variants = modelVariationIndices(model.variants).filter(v => v > 0);
          if (variants.length)
            model = (await measuredActor(id, variants[candidateIndex % variants.length])) ?? model;
        }
        const size = model.measured.measurement.dimensions;
        const grove = styled?.spatial === "groves" && natural;
        const canopy =
          natural &&
          (grove
            ? /(?:Tree|Canopy)/i.test(id) && !/(?:Shadow|Root|Stump|Log)/i.test(id)
            : size.height > 2.7 && size.width < 13);
        const nurseryProp = /Egg|Chrysalis|Swamp|TarPit|BonePile|CharHorn/i.test(id);
        const rocky = /Rock|Cliff|Cave|Spire/i.test(id);
        const ceremonial = /Temple|Altar|Inlay|Brazier|Statue|Banner|Pillar/i.test(id);
        const vegetated = /Tree|Moss|GroundCover|Plant|Vines|Overgrowth/i.test(id);
        if (supplement && (size.height > 5 || Math.max(size.width, size.depth) > 6)) return false;
        const scale = fitScale ?? (supplement
          ? supplement
          : composed && natural
            ? (canopy ? 1.07 : 0.88) + 0.14 * valueNoise(candidateIndex, 0, zone.decorSeed)
            : 1);
        const bounds = model.measured.measurement.bounds;
        const radius = Math.max(
          0.5,
          scale *
            Math.hypot(
              Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0])),
              Math.max(Math.abs(bounds.min[1]), Math.abs(bounds.max[1])),
            ),
        );
        const repeats = composed && natural ? (canopy ? 3.8 : 2.5) : 1;
        const repetition = !natural && styled?.candidatePrefixes.length ? 1.65 : 4;
        const repetitions =
          role === "landmark"
            ? forest || (grove && canopy)
              ? Math.min(6, Math.max(3, Math.ceil(blocks.length / 30)))
              : 1
            : pockets
              ? 2 + Math.floor(zone.density * 5)
              : grounds.length
                ? 1 + Math.floor(zone.density * 2)
                : styled || reference
                  ? 2 +
                    Math.floor(
                      ((zone.density + 0.55) * repetition * blocks.length) / Math.max(10, share),
                    )
                  : 1 + Math.floor((zone.density * repeats * blocks.length) / zone.distinctActors);
        const requestedCount = supplement
          ? 1
          : grove
            ? Math.min(repetitions, canopy ? 8 : nurseryProp ? 4 : 7)
            : styled?.spatial === "temple" && role === "landmark"
              ? 1
              : automatic && !pockets
                ? focusWoodland
                  ? Math.min(repetitions, nativeActors.has(id) ? 2 : 1)
                  : Math.min(repetitions, natural ? (canopy ? 4 : 3) : 2)
                : repetitions;
        const count = spec.districtDrainage
          ? Math.min(requestedCount, role === "landmark" ? 1 : role === "support" ? 2 : 3)
          : requestedCount;
        let placed = 0;
        for (let i = 0; i < 256 && placed < count; i++) {
          const ordinal = i + candidateIndex * 263;
          const noise = (channel: number) => (1 + valueNoise(ordinal, channel, zone.decorSeed)) / 2;
          const block = blocks[Math.min(blocks.length - 1, Math.floor(noise(1) * blocks.length))];
          const pocket = localPockets?.[(i + candidateIndex) % localPockets.length];
          const angle = noise(2) * Math.PI * 2;
          const spread = pocket ? Math.sqrt(noise(3)) * (pocket.radius - Math.min(radius, 3)) : 0;
          const interior =
            composed &&
            room &&
            radius < (room.room ? 4 : 2.3) &&
            interiorProps < interiorLimit &&
            i < 110 &&
            (!room.room || i % 3 !== 2);
          const reachX = room ? Math.max(0, room.hx - radius - 1.3) : 0;
          const reachY = room ? Math.max(0, room.hy - radius - 1.3) : 0;
          const anchor =
            natural &&
            styled &&
            !pocket &&
            !interior &&
            !supplement &&
            !canopy &&
            role !== "landmark" &&
            radius < 3.6 &&
            i < 88 &&
            landscapeAnchors.length
              ? landscapeAnchors[(candidateIndex + Math.floor(i / 8)) % landscapeAnchors.length]
              : undefined;
          const group = !role && !interior && i < 136 && regionalGroups.length
            ? regionalGroups[(Math.floor(candidateIndex / 3) + Math.floor(i / 32)) % regionalGroups.length]
            : undefined;
          const { x, y } = pocket
            ? companionPoint(pocket.center, angle, spread)
            : interior
              ? {
                  x: room.c.x + reachX * (2 * noise(2) - 1),
                  y: room.c.y + reachY * (2 * noise(3) - 1),
                }
              : anchor
                ? companionPoint(anchor.point, angle, anchor.radius + radius + 0.45 + noise(3) * 3.5)
                : group
                  ? companionPoint(group.point, angle, Math.sqrt(noise(3)) * (canopy ? 5.5 : 4.5))
                  : {
                    x: ((block % (spec.width / 8)) + noise(2)) * 8,
                    y: (Math.floor(block / (spec.width / 8)) + noise(3)) * 8,
                  };
          if (x < 0 || y < 0 || x >= spec.width || y >= spec.height) continue;
          const owner = plan.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)];
          if (owner !== index && (!interior || !room.room)) continue;
          if (pocket?.material && dominantMaterial(surface, x, y) !== pocket.material) continue;
          if (inFarmPlot(x, y, radius)) continue;
          if (canopy && /Tree|Canopy|Palm/i.test(id)) {
            const boundary = naturalBoundary?.(index, x, y);
            if (boundary && noise(17) < Math.min(0.92, 1.35 * boundary.weight(x, y))) continue;
          }
          const wallDistance = room ? roomDistance(room, x, y) : Infinity;
          const point = { x, y };
          const routeDistance = Math.min(
            ...localRoutes.map((route) => routeEdgeDistance(point, route)),
          );
          const hasRoad = Number.isFinite(routeDistance);
          if (annex && !compactGround && !pocket && i < 210) {
            const yardEdge = -areaDistance(annex, point);
            const alongSide = Math.min(Math.abs(y - annex.minY), Math.abs(y - annex.maxY));
            const side = x < annex.minX || x > annex.maxX;
            const cornerBay = side && alongSide <= 18;
            const loadingApproach = y < annex.minY && hasRoad && routeDistance < 20;
            if (yardEdge < radius + 1 || (!cornerBay && !loadingApproach)) continue;
          }
          if (grove && !pocket) {
            const canopyDepth = valueNoise(x / 18, y / 18, zone.terrainSeed);
            const openValley = valueNoise((x + 15) / 29, y / 29, zone.terrainSeed + 47);
            const treeline = 7 + 7 * Math.max(0, openValley);
            if (
              canopy &&
              ((hasRoad && routeDistance < radius + treeline) ||
                (canopyDepth < (i < 190 ? -0.02 : -0.32) && role !== "landmark"))
            )
              continue;
            // Reserve a varied low shoulder and group the nursery off the path.
            if (nurseryProp && (canopyDepth < (i < 190 ? 0.17 : -0.1) || routeDistance < radius + 5))
              continue;
            if (
              !canopy &&
              !rocky &&
              !nurseryProp &&
              hasRoad &&
              canopyDepth < 0.13 &&
              routeDistance > radius + (i < 200 ? 5.5 : 8.5)
            )
              continue;
          }
          if (styled?.spatial === "temple" && !pocket && !localGround) {
            const center = monument ?? zone.center;
            const distance = Math.hypot(x - center.x, y - center.y);
            if (
              role === "landmark" &&
              distance > Math.min(spec.width, spec.height) * (i < 180 ? 0.33 : 0.46)
            )
              continue;
            if (
              monument &&
              (role === "support" || role === "detail" || ceremonial) &&
              distance > radius + (i < 205 ? 17 : 27)
            )
              continue;
            if (monument && vegetated && size.height > 3.2 && distance < radius + 11) continue;
          }
          if (
            styled?.spatial === "citadel" &&
            !localGround &&
            monumentalFace(id) &&
            hasRoad &&
            routeDistance < radius + 6
          )
            continue;
          if (placementRole && !pocket) {
            if (natural) {
              const ridge = campaign?.features.find((feature) => feature.zone === zone.id);
              if (
                placementRole === "rock" &&
                ridge &&
                i < 180 &&
                Math.hypot(x - ridge.x, y - ridge.y) > Math.max(ridge.rx, ridge.ry) + radius + 12
              )
                continue;
              if (
                i < 124 &&
                companions.length &&
                !companions.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius + radius + 8)
              )
                continue;
            } else {
              const edgeDistance = localGround
                ? -areaDistance(localGround.area, { x, y })
                : Math.min(...plan.routes.map((route) => routeEdgeDistance({ x, y }, route)));
              if (localGround && edgeDistance > radius + 15) continue;
              if (
                !localGround &&
                placementRole === "light" &&
                Number.isFinite(edgeDistance) &&
                edgeDistance > radius + 9
              )
                continue;
            }
          }
          if (composed && natural && placed > 0 && !grove) {
            const patch = valueNoise(x / 21, y / 21, zone.decorSeed);
            const distance = Math.hypot(x - zone.center.x, y - zone.center.y);
            if (
              patch < (canopy ? -0.02 : -0.33) ||
              distance > Math.min(spec.width, spec.height) * 0.46
            )
              continue;
          }
          // Reserve the wall rim and gate approaches. Keep service props near their room.
          if (
            room &&
            (Math.abs(wallDistance) < radius + 1.2 ||
              (placed > 0 && composed && wallDistance > (room.room ? 9 : 17)))
          )
            continue;
          if (
            structures.chambers.some(
              (other) => other !== room && other.room && roomDistance(other, x, y) < radius + 1.2,
            ) ||
            Math.min(x, y, spec.width - x, spec.height - y) < radius + 2 ||
            plan.zones.some(
              (z) => {
                const authoredYard = pocket?.paint && z === zone;
                return Math.hypot(x - z.center.x, y - z.center.y) <
                  radius + (authoredYard || composed && !natural ? 4 : 9);
              },
            ) ||
            plan.expansions.some((p) => Math.hypot(x - p.x, y - p.y) < radius + 10) ||
            (!pocket &&
              grounds.some(
                (ground) =>
                  ground !== compactGround && areaDistance(ground.area, point) > -radius - 1,
              )) ||
            structures.perimeter.some((edge) => perimeterBlocks(edge, { x, y }, radius + 0.5)) ||
            structures.facility.terraces.some((t) => {
              const distance = areaDistance(t.area, { x, y });
              return (
                distance > -radius - 3 &&
                (!pocket ||
                  distance < radius + 1.5 ||
                  t.stairs.some((stair) => onFacilityStair(stair, { x, y }, radius)))
              );
            }) ||
            structures.facility.spaces.some(
              (space) => facilitySpaceDistance(space, { x, y }) > -radius - 0.5,
            ) ||
            structures.facility.passages.some(
              (pass) => facilityPassageDistance(pass, { x, y }) < radius + 0.5,
            ) ||
            inDressedCut(point, radius) ||
            railBlocks({ x, y }, radius) || plan.routes.some((r) => routeEdgeDistance({ x, y }, r) < radius + 1) ||
            used.some((p) => Math.hypot(x - p.x, y - p.y) < p.radius + radius)
          )
            continue;
          const sample = surface.heights.sample({ x, y });
          if (sample.slope > .34 || riverDepth(x, y, structures) > .1 || canyonLiquid?.(x, y)) continue;
          if (
            (styled || reference) &&
            [
              [radius, 0],
              [-radius, 0],
              [0, radius],
              [0, -radius],
            ].some(
              ([dx, dy]) =>
                Math.abs(surface.heights.sample({ x: x + dx, y: y + dy }).height - sample.height) >
                0.8,
            )
          )
            continue;
          if (styled && role === "landmark" && i < 160 && styled.spatial !== "temple") {
            const cliff = campaign?.features.find((f) => f.zone === zone.id);
            if (cliff && Math.hypot(x - cliff.x, y - cliff.y) > Math.max(cliff.rx, cliff.ry) + 12)
              continue;
          }
          const positions = [{ x, y }];
          if (mirror >= 0) {
            const reflected = { x: spec.width - x, y: spec.height - y };
            if (
              Math.hypot(x - reflected.x, y - reflected.y) < 2 * radius ||
              inDressedCut(reflected, radius) ||
              riverDepth(reflected.x, reflected.y, structures) > 0.1
            )
              continue;
            positions.push(reflected);
          }
          const align =
            Boolean(compactGround) ||
            styled?.spatial === "streets" ||
            ((styled?.spatial === "temple" || styled?.spatial === "citadel") && monumentalFace(id));
          const angleToRoute =
            align && segments.length ? facingNearestRoute(point, segments) : undefined;
          const facing =
            (pocket?.facing === undefined ? angleToRoute : pocket.facing * Math.PI / 180) ??
            (composed && !natural ? Math.floor(noise(4) * 4) / 4 : noise(4)) * Math.PI * 2;
          // Filter before fitCourtDecor commits the footprint. Authored groups, natural
          // boundaries and explicit actor pockets keep their own placement rules.
          if (framedCourt && pocket && !pocket.actors && !pocket.paint && !role &&
              (radius >= 1 || size.height * scale >= 2)) {
            const frame = propFrame([zone.center.x,zone.center.y,courtZ],
              {at:[x,y,sample.height],scale:[scale,scale,scale],rotation:facing},bounds);
            if (frame === "rim") continue;
          }
          if (styled?.spatial === "temple" && role === "landmark" && !monument) monument = point;
          if (!positions.every(position => respectsScene(model.actor.id, position)) ||
              fitCourtDecor?.(positions.map(position => ({ ...position, radius }))) === false) continue;
          for (const [side, position] of positions.entries()) {
            const owner = side === 0 ? zone : plan.zones[mirror];
            const tint = owner.decorTints && Object.hasOwn(owner.decorTints, model.actor.id)
              ? owner.decorTints[model.actor.id]
              : undefined;
            placements.push({
              kind: "Doodad",
              catalogId: model.actor.id,
              variation: model.variation ?? 0,
              flags: { HeightAbsolute: "1" },
              ...(tint ? { tint } : {}),
              position: { ...position, z: surface.heights.sample(position).height },
              rotation: (((facing + side * Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2),
              ...(scale === 1 ? {} : { scale: { x: scale, y: scale, z: scale } }),
            });
            used.push({ ...position, radius });
            if (framedCourt && pocket && !pocket.actors && !pocket.paint &&
                pocket.facing===undefined && !align && !role && scale===1 &&
                model.actor.id==="Floodlight" && model.variation===2) {
              looseLights.push({site:zone.id,object:placements.at(-1)!,support:used.at(-1)!});
            }
          }
          if (
            natural &&
            styled &&
            (role === "landmark" || ((canopy || rocky) && radius >= 1.2)) &&
            landscapeAnchors.length < 16
          ) {
            landscapeAnchors.push({ point, radius });
          }
          if (placementRole) placedInZone.push({ x, y, radius, role: placementRole });
          if (interior) interiorProps++;
          placed++;
          actors.add(model.actor.id);
          scenicTypes.add(model.actor.id);
          if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
        }
        return placed > 0;
      };
      // A rail district with an authored pocket palette may be a tank yard or
      // scrap bank. Its explicit landmarks and props define its role.
      const usesRailDistrictPalette = !!plan.railways && pockets?.some(pocket => pocket.actors?.length);
      for (const rule of usesRailDistrictPalette ? [] : styled?.roles ?? []) {
        const linkedActor = rule.actors.find(id => linkedInZone.has(id) && !existingRole.has(id));
        if (linkedActor) {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: linkedActor });
          existingRole.add(linkedActor);
          continue;
        }
        if (zone.composition && rule.role === "landmark" && zone.landmark) {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: zone.landmark.actor });
          continue;
        }
        const edge = structures.edges.find(
          (entry) =>
            entry.zone === zone.id &&
            rule.actors.includes(entry.actor) &&
            scenicTypes.has(entry.actor),
        );
        if (edge && rule.role === "support") {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: edge.actor });
          continue;
        }
        // A compact approach and its facility share one furnishings palette.
        // A role already represented by an assembled fixture needs no scatter duplicate.
        const fixture =
          compactGround &&
          rule.actors.find((id) => structureActors.includes(id) && !existingRole.has(id));
        if (fixture) {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: fixture });
          existingRole.add(fixture);
          continue;
        }
        const cargo = rule.actors.find((id) => placedCargo.has(id) && !existingRole.has(id));
        if (cargo) {
          requiredDecor.push({ zone: zone.id, role: rule.label, actor: cargo });
          existingRole.add(cargo);
          continue;
        }
        const candidatesBySeed = [...rule.actors].sort(
          (a, b) => seedFor(zone.decorSeed, a) - seedFor(zone.decorSeed, b),
        );
        const compactSite = spec.fortifiedBases && zone.tileSet !== "MarSara";
        const compactActors = compactSite && natural && Math.max(spec.width, spec.height) <= 104
          ? rule.compactActors ?? [] : [];
        let found = false;
        for (const id of [...candidatesBySeed, ...compactActors]) {
          if (!edgeActors.has(id) && !existingRole.has(id) &&
              (await place(id, rule.role) || compactSite && await place(id, rule.role, undefined, .62))) {
            requiredDecor.push({ zone: zone.id, role: rule.label, actor: id });
            existingRole.add(id);
            found = true;
            break;
          }
        }
        if (!found && canyonLiquid && compactSite && natural && zone.tileSet === "Redstone") {
          for (const id of compactActors) {
            if (edgeActors.has(id) || existingRole.has(id) || !await place(id, rule.role, undefined, .44)) continue;
            requiredDecor.push({ zone: zone.id, role: rule.label, actor: id });
            existingRole.add(id);
            found = true;
            break;
          }
        }
        if (!found)
          throw Error(
            "WORLD_REQUIRED_DECOR_UNAVAILABLE: " +
              zone.id +
              "/" +
              rule.label +
              " " +
              [...rule.actors, ...compactActors].join(", "),
          );
      }
      const padActors = new Set(pockets?.flatMap(pocket => pocket.paint ? pocket.actors ?? [] : []) ?? []);
      for (const id of padActors) {
        if (!edgeActors.has(id) && !(await place(id))) await place(id, undefined, undefined, .72);
      }
      let candidateCursor = 0;
      for (; candidateCursor < candidates.length; candidateCursor++) {
        const id = candidates[candidateCursor];
        if (
          styled || reference
            ? types.size - before >= share && actors.size >= zone.distinctActors
            : actors.size >= zone.distinctActors
        )
          break;
        if (
          edgeActors.has(id) ||
          ((styled || reference) && types.has(id) && actors.size >= zone.distinctActors)
        )
          continue;
        await place(id);
      }
      if (campaign && styled && !reference && Math.min(spec.width, spec.height) <= 80)
        backfill.push(async () => {
          for (const scale of [0.74, 0.62])
            for (const id of candidates) {
              if (scenicTypes.size >= campaign.decorBudget.min) return;
              if (!scenicTypes.has(id) && !edgeActors.has(id)) await place(id, undefined, scale);
            }
        });
      if (reference && coverage)
        backfill.push(async () => {
          for (
            ;
            candidateCursor < candidates.length && qualifying.size < coverage.minimum;
            candidateCursor++
          ) {
            const id = candidates[candidateCursor];
            if (!qualifying.has(id) && !edgeActors.has(id)) await place(id);
          }
        });
      if (actors.size < zone.distinctActors)
        throw Error(
          "WORLD_DECOR_QUOTA: " +
            JSON.stringify({
              zone: zone.id,
              requested: zone.distinctActors,
              placed: [...actors],
              candidates: candidates.length,
              failures: failures.slice(0, 3),
            }),
        );
    }
    for (const fill of backfill) await fill();
  };
  await dressZones();
  const workDecks: { zone: string; center: { x: number; y: number }; focal?: string; objects: number }[] = [];
  for (const deck of structures.workDecks) {
    const { center, heading, length, width, actors } = deck;
    const start = placements.length;
    const focalPositions = [-.22, .18, -.03, .31].flatMap(along =>
      [.15, -.17, 0].map(across => yardPoint(center, heading, along * length, across * width)));
    await appendLandscape(deck.focalActors.flatMap(actor => focalPositions.map(pos => ({
      ...pos, actor, rotation: heading, scale: 1, role: "work-deck-focal",
    }))), 1);
    const focal = placements[start]?.catalogId;
    const machinery = [-.31, .30, -.15, .12, 0].flatMap(along =>
      [-.27, .29].flatMap(across => actors.map(actor => ({
        ...yardPoint(center, heading, along * length, across * width),
        actor, rotation: heading, scale: .8, role: "authored-work-pocket",
      }))));
    await appendLandscape(machinery, Math.min(deck.count, 12));
    workDecks.push({ zone: deck.zone, center, ...(focal && { focal }), objects: placements.length - start });
  }
  for (const zone of plan.zones) {
    for (const [index, pocket] of (zone.composition?.pockets ?? []).entries()) {
      if (pocket.deck || !pocket.count || !pocket.actors?.length) continue;
      const { actors, center, count, radius } = pocket;
      const phase = ((seedFor(spec.seed, zone.id + "/" + index) >>> 0) % 628) / 100;
      const heading = pocket.facing === undefined ? undefined : pocket.facing * Math.PI / 180;
      const props = Array.from({ length: count * 8 }, (_, i) => {
        const angle = phase + i * Math.PI * (3 - Math.sqrt(5));
        const reach = radius * Math.sqrt((i + .5) / (count * 8));
        const hash = seedFor(spec.seed, zone.id + "/pocket/" + index + "/" + i) >>> 0;
        return { x: center.x + Math.cos(angle) * reach, y: center.y + Math.sin(angle) * reach,
          actor: actors[i < actors.length ? i : hash % actors.length],
          rotation: heading ?? angle,
          scale: .58 + (hash % 47) / 100,
          role: "authored-work-pocket" };
      });
      await appendLandscape(props, count);
    }
  }
  if (spec.architecture?.referenceMode && !spec.decorTarget) {
    const samples = woodlandSamples(spec,plan,{left:0,bottom:0,right:spec.width,top:spec.height}).sort(woodlandOrder);
    // Keep an understory reserve. Explicit pockets and stations have already won their space.
    const treeLimit = Math.min(420,Math.ceil(samples.length * .21));
    await appendLandscape(samples.filter(p=>p.role==="woodland-scenic-crown"),treeLimit);
    await appendLandscape(samples.filter(p=>p.role==="woodland-scenic-edge"),Math.min(610,Math.ceil(samples.length*.39)));
  }
  if (spec.reliefDressing) {
    const { large, small, limit } = spec.reliefDressing;
    const ridgeline: (Omit<MarsaraProp, "role"> & { role: string })[] = [];
    const chips: typeof ridgeline = [];
    // Sample both sides of baked ledges. Use one patch field for both prop sizes.
    const inset = [{x: 4, y: 0}, {x: 0, y: 4}, {x: -4, y: 0}, {x: 0, y: -4}];
    for (let y = 6; y < spec.height - 6; y += 2)
      for (let x = 6; x < spec.width - 6; x += 2) {
        const jitter = valueNoise(x / 4, y / 4, spec.seed);
        const point = {x: x + .85 * jitter, y: y + .85 * valueNoise(x / 4, y / 4, spec.seed + 11)};
        const ground = surface.heights.sample(point);
        const ledge = inset.find(side =>
          (surface.heights.sample({x: point.x + side.x, y: point.y + side.y}).mask & 255) !== (ground.mask & 255));
        if (!ledge || ground.slope > .33 ||
            plan.routes.some(route => routeEdgeDistance(point, route) < 2)) continue;
        const hash = seedFor(spec.seed, "relief/" + x + "/" + y) >>> 0;
        const rockPatch = valueNoise(x / 11, y / 11, spec.seed + 3);
        if (rockPatch < .28) continue;
        const rotation = Math.atan2(ledge.y, ledge.x) + Math.PI / 2 + (jitter - .5) * 1.2;
        if (hash % 4 === 0)
          ridgeline.push({ ...point, rotation, actor: large[hash % large.length],
            scale: .58 + .36 * jitter, role: "relief-ridge" });
        else
          chips.push({ ...point, rotation, actor: small[hash % small.length],
            scale: .52 + .38 * jitter, role: "relief-scree" });
      }
    await appendLandscape(ridgeline, Math.floor(limit * .45));
    await appendLandscape(chips, limit - (marsaraDetails["relief-ridge"] ?? 0));
  }
  if (spec.architecture?.referenceMode && !spec.decorTarget)
    for (const fringe of fringeProposals(spec,plan,placements))
      await appendLandscape(fringe.props,fringe.limit);
  if (spec.decorTarget !== undefined) {
    const tileSet = plan.zones[0].tileSet;
    const woodlandBounds = focusWoodland && (spec.playableBounds ??
      { left: 3, bottom: 3, right: spec.width - 3, top: spec.height - 3 });
    const fringe: ReturnType<typeof agriaPlanting> = [];
    const appendWoodland = async (plants: ReturnType<typeof agriaPlanting>, limit: number) => {
      if (!woodlandBounds) return appendLandscape(plants, limit);
      const { left, bottom, right, top } = woodlandBounds;
      const interior = plants.filter(prop => {
        if (prop.role === "agria-crop" ||
            prop.x >= left + 1.5 && prop.x <= right - 1.5 && prop.y >= bottom + 1.5 && prop.y <= top - 1.5) return true;
        fringe.push(prop);
        return false;
      });
      return appendLandscape(interior, limit);
    };
    if (tileSet === "Agria") {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      await appendLandscape(agriaFarmSupplies(plan.farmPlots ?? []), Math.max(0, remaining));
      for (const pool of structures.pools) {
        const remaining = spec.decorTarget - structureActors.length - placements.length;
        if (remaining <= 0) break;
        await appendLandscape(agriaBankPlanting(pool, spec.seed), Math.min(28, remaining));
      }
      if (forestCrests.length) {
        const remaining = spec.decorTarget - structureActors.length - placements.length;
        await appendWoodland(agriaCrestProps(forestCrests, spec.seed), Math.min(remaining, crestBudget));
      }
      // Reserve canopy and crop rows before low ground cover uses their footprint.
      for (let pass = 0; pass < 3; pass++) {
        const seed = pass ? seedFor(spec.seed, "planting/" + pass) >>> 1 : spec.seed;
        const candidates = agriaPlanting(spec, plan, seed, habitat);
        await appendWoodland(candidates.filter(prop => prop.role !== "agria-understory"),
          Math.max(0, spec.decorTarget - structureActors.length - placements.length));
      }
      if (woodlandBounds) for (let pass = 0; pass < 3; pass++) {
        const remaining = spec.decorTarget - structureActors.length - placements.length -
          Math.round(spec.decorTarget * .055);
        if (remaining <= 0) break;
        const rooted = placements.filter(item => item.catalogId === "AgriaTree").map(item => item.position);
        const seed = seedFor(spec.seed, "woodland infill/" + pass) >>> 1;
        const infill = agriaPlanting(spec, plan, seed, habitat, true).filter(prop =>
          rooted.some(tree => Math.hypot(tree.x - prop.x, tree.y - prop.y) <= 4.4));
        await appendWoodland(infill, remaining);
      }
    }
    if (jungleLayer) await appendLandscape(jungleLayer.undergrowth, roadsideBudget());
    for (const ridge of ridges) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining <= 0) break;
      await appendLandscape(redstoneRidgeDressing(ridge, spec.seed), Math.min(remaining, 9));
    }
    if (tileSet === "Redstone" && plan.defense && Math.max(spec.width, spec.height) <= 120) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining > 0) {
        const edging = redstoneCliffDressing(spec.width, spec.height,
          (x, y) => surface.heights.mask(x, y) & 255, seedFor(spec.seed, "redstone cliff dressing"));
        await appendLandscape(edging, Math.min(remaining, Math.round(spec.decorTarget * .065)));
      }
    }
    for (const ridge of ridges) {
      const remaining = spec.decorTarget - structureActors.length - placements.length;
      if (remaining <= 0) break;
      await appendLandscape(redstoneRidgeDressing(ridge, spec.seed), Math.min(remaining, 9));
    }
    for (let pass=0;pass<3;pass++) {
      const missing=spec.decorTarget-structureActors.length-placements.length;
      if (missing<=0) break;
      const input=pass ? {...marsaraInput,seed:seedFor(spec.seed,"density-reserve/"+pass)>>>1} : marsaraInput;
      // Explore beyond crowded clusters when a protected economy takes up their space.
      const plants = tileSet === "Agria" ? agriaPlanting(spec, plan, input.seed, habitat).filter(prop => prop.role === "agria-understory") :
        tileSet === "Redstone" ? redstoneDressing(spec, plan, structures.pools, input.seed) :
        tileSet === "BelShir" ? jungleDressing(spec, plan, surface, structures, reserved, pass + 1).undergrowth :
        tileSet === "Tarsonis" ? tarsonisDressing(spec, plan, input.seed, structures.pools, structures.railScenes) :
          marsaraDensityCandidates(input, Math.max(missing, pass ? 256 : 1));
      if (tileSet === "Agria") await appendWoodland(plants, missing);
      else if (tileSet === "Redstone" && plan.defense && pass === 0) {
        const columns = spec.width / 8;
        const block = (p: { x: number; y: number }) => Math.floor(p.y / 8) * columns + Math.floor(p.x / 8);
        const occupied = new Set(placements.map(prop => block(prop.position)));
        const open = new Map<number, (typeof plants)[number][]>();
        for (const prop of plants) {
          const id = block(prop);
          const x = (id % columns) * 8, y = Math.floor(id / columns) * 8;
          if (occupied.has(id) || x === 0 || y === 0 || x >= spec.width - 8 || y >= spec.height - 8) continue;
          const group = open.get(id);
          if (group) group.push(prop);
          else open.set(id, [prop]);
        }
        for (let row = 1; row < spec.height / 8 - 1; row++) for (let col = 1; col < columns - 1; col++) {
          const id = row * columns + col;
          if (occupied.has(id)) continue;
          const x = col * 8, y = row * 8;
          const sites = [];
          for (let dy = 1; dy < 8; dy += 2) for (let dx = 1; dx < 8; dx += 2) {
            const point = { x: x + dx, y: y + dy };
            if ((surface.heights.mask(point.x, point.y) & 255) &&
                riverDepth(point.x, point.y, structures) < .08) sites.push(point);
          }
          const remaining = spec.decorTarget - structureActors.length - placements.length;
          if (sites.length < 12 || remaining <= 0) continue;
          const lowProps = sites.map(point => {
            const grain = valueNoise(point.x, point.y, spec.seed);
            return { ...point, actor: grain > -.12 ? "RedstonePlant" : "RockSmall",
              scale: .49 + .10 * grain, rotation: Math.PI * (grain + 1), role: "redstone-dry-pocket" };
          });
          await appendLandscape([...(open.get(id) ?? []), ...lowProps], Math.min(2, remaining));
        }
        await appendLandscape(plants, spec.decorTarget - structureActors.length - placements.length);
      } else await appendLandscape(plants, missing);
    }
    if (fringe.length)
      await appendLandscape(fringe, spec.decorTarget - structureActors.length - placements.length);
    if (tileSet === "Redstone" && canyonLiquid && roadsideBudget() > 0) {
      const bounds = spec.playableBounds ?? { left: 3, bottom: 3, right: spec.width - 3, top: spec.height - 3 };
      const dryGround = [];
      const seed = seedFor(spec.seed, "dry canyon reserve");
      for (let y = Math.max(3, bounds.bottom - 3); y <= Math.min(spec.height - 3, bounds.top + 3); y += .93) {
        for (let x = Math.max(3, bounds.left - 3); x <= Math.min(spec.width - 3, bounds.right + 3); x += .93) {
          const grain = valueNoise(x / 4, y / 4, seed);
          const point = { x: x + .36 * grain, y: y + .31 * valueNoise(x, y, seed + 5) };
          if (canyonLiquid(point.x, point.y) || !(surface.heights.sample(point).mask & 255)) continue;
          dryGround.push({ ...point, actor: grain > .3 ? "RedstonePlant" : "RockSmall",
            scale: .41 + .11 * grain, rotation: Math.PI * (grain + 1), role: "redstone-dry-reserve",
            grain: grain + .3 * Number(canyonLiquid(point.x + 2.4, point.y) ||
              canyonLiquid(point.x - 2.4, point.y) || canyonLiquid(point.x, point.y + 2.4)) });
        }
      }
      dryGround.sort((a, b) => b.grain - a.grain);
      await appendLandscape(dryGround, roadsideBudget());
    }
    const count = structureActors.length + placements.length;
    if (count < spec.decorTarget) throw Error(`WORLD_DECOR_TARGET_SHORTFALL: placed ${count} of ${spec.decorTarget}`);
  }
  const frontage = await sceneFrontage([spec,plan,structures,surface,measuredActor,used,fitCourtDecor],
    scenicTypes,campaign?.decorBudget.max??Infinity);
  for(const {catalogId} of frontage.objects){
    scenicTypes.add(catalogId);
    if(evidence && scenicActor(evidence,catalogId))qualifying.add(catalogId);
  }
  placements.push(...frontage.objects);
  linked.groups.push(...frontage.groups);
  if (accents.length) {
    const fit = (groups: typeof accents) => placeLinkedDecor(spec, { ...plan, decorGroups: groups }, structures,
      surface, measuredActor, used, fitCourtDecor);
    const extra: Awaited<ReturnType<typeof fit>> = {objects:[],groups:[]};
    for(const part of await tryAccents(accents,fit,retryAccent)){
      extra.objects.push(...part.objects);
      extra.groups.push(...part.groups);
    }
    for (const {catalogId} of extra.objects) {
      scenicTypes.add(catalogId);
      if (evidence && scenicActor(evidence, catalogId)) qualifying.add(catalogId);
    }
    if (campaign && scenicTypes.size > campaign.decorBudget.max)
      throw Error("WORLD_DECOR_GROUP_BUDGET: accents exceed " + campaign.decorBudget.max);
    placements.push(...extra.objects);
    linked.groups.push(...extra.groups);
  }
  for(const zone of spec.zones.filter(z=>z.courtMarkings)){
    const rejected:Record<string,number>={};
    const reject=(why:string)=>{rejected[why]=(rejected[why]??0)+1;return false;};
    const paint=courtMarkings(spec,zone.id,(p,material)=>{
      const x=Math.floor(p.x),y=Math.floor(p.y);
      if(x<1||y<1||x>=spec.width-1||y>=spec.height-1)return reject("bounds");
      if(dominantMaterial(surface,p.x,p.y)!==material)return reject("material");
      if(surface.heights.sample(p).slope>.24)return reject("slope");
      if((surface.visibility?.raw(x,y)??0)&5)return reject("flags");
      if(riverDepth(p.x,p.y,structures)>.1||canyonLiquid?.(p.x,p.y))return reject("water");
      if(used.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<q.radius+.18))return reject("reserved");
      if(placements.some(q=>q.catalogId==="Decal"&&Math.hypot(q.position.x-p.x,q.position.y-p.y)<1))
        return reject("overlap");
      return true;
    });
    if(!paint.length)throw new CourtMarkingConflict(zone.id,"NO_SUPPORT",rejected);
    if(paint.length>roadsideBudget())throw new CourtMarkingConflict(zone.id,"BUDGET");
    for(const variation of new Set(paint.map(p=>p.variation))){
      const {actor}=await palette.resolveAsset("Decal",variation);
      if(campaign&&!scenicTypes.has(actor.id)&&scenicTypes.size>=campaign.decorBudget.max)
        throw new CourtMarkingConflict(zone.id,"BUDGET");
      scenicTypes.add(actor.id);
      if(evidence&&scenicActor(evidence,actor.id))qualifying.add(actor.id);
      const row=paint.filter(p=>p.variation===variation);
      for(const p of row){
        if(!respectsScene(actor.id,p))throw new CourtMarkingConflict(zone.id,"CAP");
        placements.push({kind:"Doodad",catalogId:actor.id,variation,
        position:{x:p.x,y:p.y,z:surface.heights.sample(p).height+.015},
        flags:{HeightAbsolute:"1"},rotation:p.rotation});
      }
      markings.push({from:zone.id,to:zone.id,material:dominantMaterial(surface,row[0].x,row[0].y)!,variation,count:row.length});
    }
  }
  const finishDressing = () => {
    const qualifyingByRole: Record<string, number> = {};
    const farmPlots = plan.farmPlots?.map(plot => {
      const bed = farmBed(plot);
      const crops = placements.filter(prop => prop.catalogId === "AgriaCrops" &&
        areaDistance(bed, prop.position) >= 0).length;
      if (!crops) throw Error("WORLD_FARM_PLOT_HAS_NO_CROPS: " + plot.zone);
      return { ...plot, crops };
    });
    for (const id of qualifying) {
      const role = evidence!.actors[id]!.role;
      qualifyingByRole[role] = 1 + (qualifyingByRole[role] ?? 0);
    }
    // Finalize after layout so a removed lamp cannot reroll later groups.
    const spares: import("./sceneSpill.js").LooseLight[]=[];
    for(const light of looseLights){
      const {site,object,support}=light;
      const {x,y,z}=object.position;
      const omit=spec.architecture?.sites[site]?.composition?.omitSpareLight;
      if(omit && Math.hypot(x-omit.x,y-omit.y)<0.001 &&
         looseLights.some(o=>o.site===site && o.object!==object)){
        const index=placements.indexOf(object),foot=used.indexOf(support);
        if(index<0||foot<initialReservations)throw Error("WORLD_LIGHT_SUPPORT_CHANGED");
        placements.splice(index,1);
        used.splice(foot,1);
      }else spares.push({site,x,y,z:z??0,rotation:object.rotation??0});
    }
    return { spares, farmPlots, qualifyingByRole };
  };
  const { spares, farmPlots, qualifyingByRole } = finishDressing();
  return {
    spares,
    placements,
    measuredActor,
    architectureFootprints: plan.architecture ? used.slice(initialReservations) : [],
    workDecks,
    ...(farmPlots ? { farmPlots } : {}),
    marsaraDetails,
    agriaDetails,
    redstoneDetails,
    jungleDetails,
    redstoneWaysideDecor, roadsideDecor, woodlandDecor,
    landscapeVariants, builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts, builtPortFinishing,
    frontage: frontage.decisions,
    decorGroups: linked.groups,
    cliffDressing,
    shoreDressing,
    tarsonisRuins,
    tarsonisSites,
    railScenes, tarsonisQuarters, builtWorkYards, builtFreightBlocks,
    tarsonisBanks,
    tarsonisBlocks,
    tarsonisClearings,
    scenicTypes: [...scenicTypes],
    requiredDecor,
    markings,
    qualifyingTypes: [...qualifying],
    qualifyingByRole,
  };
}

function monumentalFace(id: string) {
  return /Temple|Altar|Archway|Statue|Inlay|Facade|Wall|Banner/.test(id);
}

function facingNearestRoute(
  point: { x: number; y: number },
  segments: { from: { x: number; y: number }; to: { x: number; y: number } }[],
) {
  const nearest = segments.reduce((best, segment) =>
    segmentDistance(point, segment.from, segment.to) < segmentDistance(point, best.from, best.to)
      ? segment
      : best,
  );
  const dx = nearest.to.x - nearest.from.x;
  const dy = nearest.to.y - nearest.from.y;
  const cross = dx * (point.y - nearest.from.y) - dy * (point.x - nearest.from.x);
  // SC2 building assets use a cardinal local front. Face the side of the street.
  const normal = Math.atan2(dy, dx) + (cross < 0 ? Math.PI / 2 : -Math.PI / 2);
  return Math.round(normal / (Math.PI / 2)) * (Math.PI / 2);
}
