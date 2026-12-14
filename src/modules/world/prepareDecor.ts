import { markerBackdrop } from "./frameMarker.js";
import { type RetryAccent } from "./accentTrials.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { plannedWorkYards, workYardClearance, type WorkYard } from "./workYards.js";
import { tarsonisOpenCrossings } from "./tarsonisDressing.js";
import { railClearWidth, railDistance } from "./railways.js";
import type { DecorPalette } from "../placement/decorPalette.js";
import type { PlacementObject } from "../placement/types.js";
import { areaDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import { riverDepth, roomDistance, type Structures } from "./structures.js";
import { readDoodadDescriptions } from "../browse/doodadDescriptions.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import { readDecorEvidence, scenicActor } from "../../core/authoring/decorEvidence.js";
import { type DecorCoverage } from "./decorCoverage.js";
import { facilityPassageDistance, facilitySpaceDistance, perimeterBlocks } from "./facility.js";
import { routeEdgeDistance, seedFor, type WorldSpec, type WorldLayout } from "./plan.js";
import { type planRedstoneWaysides } from "./redstoneWaysides.js";
import { type planRedstoneTalus } from "./redstoneDressing.js";
import type { RedstoneRidge } from "./redstoneRidges.js";
import { type planRedstoneCanyons } from "./redstoneCanyons.js";
import { farmClearance } from "./agriaPlanting.js";
import { agriaHabitat } from "./agriaHabitat.js";
import { type shapeRedstoneShore } from "./redstoneShore.js";
import { ruralRouteProfile, type shapeRuralWoodland } from "./ruralWoodland.js";
import { jungleSiteClearance, type fitJungleSites } from "./jungleSites.js";
import { stoneworkClearance, type planJungleStonework } from "./jungleStonework.js";
import { waterworksClearance, type planJungleWaterworks } from "./jungleWaterworks.js";
import type { planJungleExpedition } from "./jungleExpedition.js";
import { crownClearance } from "./sceneWoodland.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { type planAgriaRoadside, type shapeRedstoneDrainage } from "./roadside.js";
import { type planAgriaForestCrests } from "./agriaForestCrests.js";
import { naturalBoundarySampler } from "./naturalTransitions.js";
import type { FitCourtDecor } from "./operationalCourts.js";
import { dominantMaterial, placeLinkedDecor } from "./linkedDecor.js";
import { marsaraRouteClearance, type MarsaraArtInput, type MarsaraProp } from "./marsaraArt.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { modelVariationIndices } from "./decorGeometry.js";
export async function prepareDecor(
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
  const landscapeReservationsStage = await prepareLandscapeReservations(spec, plan, structures, palette, surface, campaign, structureActors, reserved, coverage, ridges, regionalPavedYards, talus, canyons, forestCrests, waysides, ruralWoodland, roadsideYards, redstoneDrainage, canyonLiquid, lavaShore, jungleSites, jungleStonework, jungleWaterworks, jungleExpedition, fitCourtDecor, shoreWater, retryAccent);
  const {
    feedback, scenicTypes, redstoneDetails, agriaDetails, crestBudget, measuredActor, woodlandPalette,
    inDressedCut, respectsScene, inFarmPlot, routes, railBlocks, used, placements, landscapeVariants,
    evidence, qualifying, jungleDetails, marsaraDetails, dressedEdges, workYards, freightBlocks, sites,
    marsaraInput, railSegments, catalog, browse, descriptions, focusWoodland, sourceTileSets, target,
    linked, linkedTypes, naturalBoundary, looseLights, requiredDecor, edgeActors, backfill, habitat,
    accents, initialReservations, tarsonisClearings
  } = landscapeReservationsStage;
  const appendLandscape = async (
    props: (Omit<MarsaraProp, "role"> & { role: string })[],
    limit: number,
    site?: Pick<WorkYard, "floor"> & Partial<Pick<WorkYard, "approach">>,
  ) => {
    let placed = 0;
    for (const prop of props) {
      if (placed >= limit) break;
      if(await placeLandscapeProp(landscapeReservationsStage,prop,site,feedback)) placed++;
    }
  };
  const rejectionReason = () => feedback.reason;
  return {
    dressedEdges,
    placements,
    appendLandscape,
    surface,
    structures,
    spec,
    plan,
    rejectionReason,
    palette,
    used,
    scenicTypes,
    marsaraDetails,
    workYards,
    freightBlocks,
    waysides,
    roadsideYards,
    redstoneDrainage,
    structureActors,
    jungleExpedition,
    jungleSites,
    measuredActor,
    evidence,
    qualifying,
    jungleDetails,
    jungleWaterworks,
    jungleStonework,
    woodlandPalette,
    reserved,
    ruralWoodland,
    lavaShore,
    canyonLiquid,
    talus,
    canyons,
    campaign,
    sites,
    routes,
    marsaraInput,
    railSegments,
    coverage,
    catalog,
    browse,
    descriptions,
    focusWoodland,
    sourceTileSets,
    target,
    linked,
    inFarmPlot,
    linkedTypes,
    naturalBoundary,
    inDressedCut,
    railBlocks,
    respectsScene,
    fitCourtDecor,
    looseLights,
    requiredDecor,
    edgeActors,
    backfill,
    forestCrests,
    crestBudget,
    habitat,
    ridges,
    accents,
    retryAccent,
    initialReservations,
    agriaDetails,
    redstoneDetails,
    landscapeVariants,
    tarsonisClearings,
  };
}

export function sceneLimits(plan:WorldLayout,placements:PlacementObject[]) {
  const localLimits =
    plan.architecture?.sites.flatMap((site) =>
      site.actionArea && site.scene?.actorCaps
        ? [{ area: site.actionArea, caps: site.scene.actorCaps }]
        : [],
    ) ?? [];
  return (actor: string, position: { x: number; y: number }) =>
    localLimits.every(({ area, caps }) => {
      if (!Object.hasOwn(caps, actor)) return true;
      const contains = (p: { x: number; y: number }) =>
        Math.hypot(p.x - area.x, p.y - area.y) <= area.radius + 3;
      return (
        !contains(position) ||
        placements.filter((p) => p.catalogId === actor && contains(p.position)).length < caps[actor]
      );
    });
}


async function prepareLandscapeReservations(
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
  retryAccent?: RetryAccent,) {
  const { browse, catalog } = palette;
  const placements: PlacementObject[] = [];
  const dressedEdges = structures.contours.filter((contour) => contour.dressing);
  const dressedCuts = dressedEdges.filter((contour) => contour.cliffLevel === 0);
  const inDressedCut = (p: { x: number; y: number }, radius: number) =>
    dressedCuts.some((contour) => areaDistance(contour.area, p) > -radius);
  const tarsonisClearings = spec.railInterchanges ? tarsonisOpenCrossings(plan) : [];
  const workYards = plannedWorkYards(plan);
  const freightBlocks = plan.freightArchitecture?.blocks ?? [];
  const reservedYardClearance = (p: { x: number; y: number }) =>
    plan.freightArchitecture
      ? freightPlanClearance(plan.freightArchitecture, p)
      : workYardClearance(workYards, p);
  const used = [...reserved, ...tarsonisClearings];
  let initialReservations = used.length;
  const looseLights: { site: string; object: PlacementObject; support: (typeof used)[number] }[] =
    [];
  const respectsScene = sceneLimits(plan, placements);
  const railSegments = plan.railways?.flatMap((route) => route.segments) ?? [];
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
  const focusWoodland =
    habitat &&
    plan.defense &&
    spec.shoreRoads &&
    spec.decorTarget !== undefined &&
    Math.max(spec.width, spec.height) <= 120;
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
  const accents = plan.decorGroups.filter((group) => group.afterDressing);
  const basePlan = accents.length
    ? { ...plan, decorGroups: plan.decorGroups.filter((group) => !group.afterDressing) }
    : plan;
  const linked = await placeLinkedDecor(
    spec,
    basePlan,
    structures,
    surface,
    measuredActor,
    used,
    fitCourtDecor,
  );
  for (const zone of plan.zones) {
    const m = zone.landmark;
    if (!m || spec.architecture?.sites[zone.id]?.composition?.landmarkFrame !== "east28") continue;
    const asset = await measuredActor(m.actor, m.variation ?? 0);
    if (!asset) throw Error("WORLD_MARKER_ASSET_CHANGED: " + zone.id);
    const { min, max } = asset.measured.measurement.bounds;
    const radius = Math.hypot(
      Math.max(Math.abs(min[0]), Math.abs(max[0])),
      Math.max(Math.abs(min[1]), Math.abs(max[1])),
    );
    const guard = markerBackdrop(
      { x: zone.center.x + m.offset.x, y: zone.center.y + m.offset.y, radius },
      max[2],
    );
    used.splice(initialReservations, 0, ...guard);
    initialReservations += guard.length;
  }
  placements.push(...linked.objects);
  const linkedTypes = new Set(linked.objects.map((object) => object.catalogId));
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
  const routes = plan.routes.map((route) => ({ points: route.points, width: route.width }));
  const sites: MarsaraArtInput["sites"] = [];
  const marsaraInput = { width: spec.width, height: spec.height, seed: spec.seed, routes, sites };
  const inFarmPlot = (x: number, y: number, margin: number) =>
    plan.farmPlots?.some((plot) => farmClearance(plot, { x, y }) < margin);
  const woodlandPalette = ruralWoodlandPalette(spec);
  const junction = ruralWoodland.find((belt) => belt.junction)?.junction;
  const junctionRoads =
    junction &&
    plan.routes.map((road) =>
      road.from === junction || road.to === junction ? ruralRouteProfile(road, junction) : road,
    );
  const crestBudget = Math.round((spec.decorTarget ?? 0) * 0.16);
  const feedback = {reason:""};
  return {
    feedback, campaign, scenicTypes, surface, redstoneDetails, spec, agriaDetails, crestBudget,
    measuredActor, availableVariants, woodlandPalette, plan, inDressedCut, respectsScene,
    reservedYardClearance, inFarmPlot, junctionRoads, routes, railBlocks, structures, reserved, used,
    jungleSites, jungleStonework, jungleWaterworks, shoreWater, lavaShore, canyonLiquid,
    regionalPavedYards, fitCourtDecor, placements, landscapeVariants, evidence, qualifying,
    jungleDetails, marsaraDetails, dressedEdges, palette, workYards, freightBlocks, waysides,
    roadsideYards, redstoneDrainage, structureActors, jungleExpedition, ruralWoodland, talus, canyons,
    sites, marsaraInput, railSegments, coverage, catalog, browse, descriptions, focusWoodland,
    sourceTileSets, target, linked, linkedTypes, naturalBoundary, looseLights, requiredDecor, edgeActors,
    backfill, forestCrests, habitat, ridges, accents, retryAccent, initialReservations, tarsonisClearings
  };
}


async function placeLandscapeProp(context:Awaited<ReturnType<typeof prepareLandscapeReservations>>, prop:Omit<MarsaraProp, "role"> & {role:string}, site:Pick<WorkYard,"floor"> & Partial<Pick<WorkYard,"approach">> | undefined, feedback:{reason:string}) {
  const landscapeModelStage = await resolveLandscapeModel(context, prop, site, feedback);
  if (landscapeModelStage.done) return landscapeModelStage.result;
  const landscapeClearanceStage = measureLandscapeClearance(landscapeModelStage.value);
  if (landscapeClearanceStage.done) return landscapeClearanceStage.result;
  const {
    surface, orientedFootprint, bounds, width, depth, x, y, quarter, spec, railBlocks,
    reservedYardClearance, structures, port, reserved, plan, used, radius, clearance, ruin, jungleScene,
    jungleSites, jungleStonework, jungleWaterworks, workPocket, points, frontage, shoreEquipment,
    shoreWater, poolIslet, islandRock, lavaShore, canyonLiquid, regionalPavedYards, agria, redstone,
    cityWoodland, jungleCanopy, woodlandTree, shorelineDetail, cliffEquipment, fitCourtDecor, placements,
    model, natural, landscapeVariants, scenicTypes, evidence, qualifying, agriaDetails, redstoneDetails,
    jungle, jungleDetails, marsaraDetails
  } = landscapeClearanceStage.value;
      const ground = surface.heights.sample(prop);
      if (orientedFootprint) {
        const footprint = [];
        const cos = Math.cos(prop.rotation),
          sin = Math.sin(prop.rotation);
        for (let j = 0; j <= 4; j++)
          for (let i = 0; i <= 4; i++) {
            const u = prop.scale * (bounds.min[0] + (width * i) / 4);
            const v = prop.scale * (bounds.min[1] + (depth * j) / 4);
            const point = { x: x + u * cos - v * sin, y: y + u * sin + v * cos };
            if (
              quarter ||
              (point.x > 0 && point.x < spec.width && point.y > 0 && point.y < spec.height)
            )
              footprint.push(point);
          }
        if (
          footprint.some(
            (p) =>
              railBlocks(p, 1.2) ||
              (site &&
                (areaDistance(site.floor, p) < 0 ||
                  (site.approach && areaDistance(site.approach, p) >= 0))) ||
              (!site && reservedYardClearance(p) < 0.35) ||
              (quarter &&
                (p.x < 1 ||
                  p.y < 1 ||
                  p.x > spec.width - 1 ||
                  p.y > spec.height - 1 ||
                  riverDepth(p.x, p.y, structures) > 0.12)) ||
              (port &&
                (Math.abs(surface.heights.sample(p).height - ground.height) > 1.15 ||
                  ((surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) !== 0 ||
                  reserved.some((unit) => Math.hypot(unit.x - p.x, unit.y - p.y) < unit.radius))) ||
              plan.routes.some((route) => routeEdgeDistance(p, route) < 1.35) ||
              plan.defense?.bases.some((base) => areaDistance(base.bounds, p) > -2.5),
          )
        )
          return false;
      }
      const overlap = used.find((p) => Math.hypot(p.x - x, p.y - y) < p.radius + radius);
      feedback.reason = overlap
        ? "occupied near " + JSON.stringify(overlap)
        : "clearance or hidden terrain";
      if (
        (!orientedFootprint && (clearance < radius + 0.48 || railBlocks(prop, radius))) ||
        (ruin &&
          plan.defense?.bases.some((base) => areaDistance(base.bounds, prop) > -radius - 2)) ||
        (!jungleScene && jungleSiteClearance(jungleSites, prop) < radius) ||
        (!jungleScene && jungleStonework && stoneworkClearance(jungleStonework, prop) < radius) ||
        (!jungleScene &&
          jungleWaterworks &&
          waterworksClearance(jungleWaterworks, prop) < radius) ||
        plan.zones.some((z) => Math.hypot(z.center.x - x, z.center.y - y) < radius + 3.5) ||
        overlap ||
        structures.facility.spaces.some((space) => facilitySpaceDistance(space, prop) > -radius) ||
        structures.facility.passages.some((pass) => facilityPassageDistance(pass, prop) < radius) ||
        structures.perimeter.some((edge) => perimeterBlocks(edge, prop, radius)) ||
        (!workPocket &&
          structures.facility.grounds.some(
            (ground) => areaDistance(ground.area, prop) > -radius,
          )) ||
        structures.chambers.some((room) => roomDistance(room, x, y) < radius) ||
        points.some((p) => {
          if (p.x < 1 || p.y < 1 || p.x >= spec.width - 1 || p.y >= spec.height - 1)
            return !frontage;
          return (
            ((surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) &
              (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) !==
              0 ||
            (shoreEquipment && !!shoreWater?.[Math.floor(p.y)]?.[Math.floor(p.x)]) ||
            (poolIslet
              ? (surface.heights.sample(p).mask & 255) !== 2
              : islandRock
                ? !lavaShore?.dryIsland(p.x, p.y)
                : riverDepth(p.x, p.y, structures) > 0.1) ||
            canyonLiquid?.(p.x, p.y)
          );
        })
      )
        return false;
      if (
        regionalPavedYards &&
        (agria || (redstone && prop.role !== "redstone-work-yard")) &&
        ["AgriaConcrete", "RedstonePanels"].includes(dominantMaterial(surface, x, y) ?? "")
      )
        return false;
      const rootedTree =
        cityWoodland ||
        jungleCanopy ||
        woodlandTree ||
        (prop.actor === "AgriaTree" &&
          ["agria-slope-belt", "agria-crest-grove", "agria-road-woodland"].includes(prop.role));
      const maxSlope =
        rootedTree || orientedFootprint ? 0.53 : shorelineDetail ? 0.47 : ruin ? 0.44 : 0.33;
      feedback.reason = "slope or elevation change";
      if (
        ground.slope > maxSlope ||
        points.some((p) => {
          if (frontage && (p.x < 1 || p.y < 1 || p.x >= spec.width - 1 || p.y >= spec.height - 1))
            return false;
          const sample = surface.heights.sample(p);
          return (
            Math.abs(sample.height - ground.height) >
              (orientedFootprint
                ? 1.15
                : rootedTree
                  ? 0.8
                  : ruin
                    ? 0.82
                    : shorelineDetail
                      ? 0.72
                      : 0.62) ||
            ((rootedTree || cliffEquipment || shoreEquipment) &&
              (sample.mask & 255) !== (ground.mask & 255))
          );
        })
      )
        return false;
      if (fitCourtDecor?.([{ x, y, radius }]) === false) {
        feedback.reason = "operational court clearance";
        return false;
      }
      const { scale } = prop;
      placements.push({
        kind: "Doodad",
        catalogId: model.actor.id,
        variation: model.variation ?? 0,
        position: { x, y, z: ground.height },
        rotation: prop.rotation % (Math.PI * 2),
        flags: { HeightAbsolute: "1" },
        scale: { x: scale, y: scale, z: scale },
      });
      used.push({ x, y, radius });
      if (natural) {
        const counts = (landscapeVariants[model.actor.id] ??= {});
        const variant = model.variation ?? 0;
        counts[variant] = (counts[variant] ?? 0) + 1;
      }
      scenicTypes.add(model.actor.id);
      if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
      const details = agria
        ? agriaDetails
        : redstone
          ? redstoneDetails
          : jungle
            ? jungleDetails
            : marsaraDetails;
      details[prop.role] = (details[prop.role] ?? 0) + 1;
      if (redstone && prop.actor === "RedstoneTree") details.tree = (details.tree ?? 0) + 1;
 return true;
}


async function resolveLandscapeModel(context:Awaited<ReturnType<typeof prepareLandscapeReservations>>, prop:Omit<MarsaraProp, "role"> & {role:string}, site:Pick<WorkYard,"floor"> & Partial<Pick<WorkYard,"approach">> | undefined, feedback:{reason:string}) {
  const {
    campaign, scenicTypes, surface, redstoneDetails, spec, agriaDetails, crestBudget, measuredActor,
    availableVariants, woodlandPalette, plan, inDressedCut, respectsScene, reservedYardClearance,
    inFarmPlot, junctionRoads, routes, railBlocks, structures, reserved, used, jungleSites,
    jungleStonework, jungleWaterworks, shoreWater, lavaShore, canyonLiquid, regionalPavedYards,
    fitCourtDecor, placements, landscapeVariants, evidence, qualifying, jungleDetails, marsaraDetails
  } = context;
      feedback.reason = "actor unavailable or outside decor budget";
      if (campaign && !scenicTypes.has(prop.actor) && scenicTypes.size >= campaign.decorBudget.max)
        return { done: true as const, result: false };
      if (
        prop.role === "grove" &&
        ["MarSaraConcrete", "MarSaraPanels"].includes(
          dominantMaterial(surface, prop.x, prop.y) ?? "",
        )
      )
        return { done: true as const, result: false };
      if (
        prop.actor === "RedstoneTree" &&
        (redstoneDetails["tree"] ?? 0) >= (spec.decorTarget ?? 0) * 0.11
      )
        return { done: true as const, result: false };
      if (
        prop.role === "agria-canopy" &&
        (agriaDetails[prop.role] ?? 0) >= (spec.decorTarget ?? 0) * 0.67
      )
        return { done: true as const, result: false };
      if (prop.role === "agria-crest-grove" && (agriaDetails[prop.role] ?? 0) >= crestBudget)
        return { done: true as const, result: false };
      let model = await measuredActor(prop.actor, 0);
      if (!model) return { done: true as const, result: false };
      const agria = prop.role.startsWith("agria-");
      const redstone = prop.role.startsWith("redstone-");
      const woodland = prop.role.startsWith("woodland-");
      const jungle = prop.role.startsWith("jungle-");
      const poolIslet = prop.role === "jungle-pool-islet";
      const jungleScene =
        poolIslet ||
        [
          "jungle-site",
          "jungle-stonework",
          "jungle-waterworks",
          "jungle-temple",
          "jungle-terrazine",
          "jungle-base-service",
          "jungle-service-stop",
          "jungle-wayside-ruin",
        ].includes(prop.role);
      const jungleCanopy = prop.role.startsWith("jungle-canopy");
      const frontage = prop.role === "tarsonis-frontage";
      const cityWoodland = prop.role === "tarsonis-rim-woodland";
      const port = prop.role.startsWith("port-");
      const quarter =
        !!site || prop.role === "tarsonis-quarter" || prop.role === "tarsonis-corner-block" || port;
      const orientedFootprint = frontage || quarter;
      const ruin = prop.role === "tarsonis-ruin";
      const tarsonisStructure =
        orientedFootprint ||
        ruin ||
        prop.role === "tarsonis-portal" ||
        prop.role === "tarsonis-approach";
      const workPocket = prop.role === "authored-work-pocket" || prop.role === "work-deck-focal";
      const natural =
        workPocket ||
        prop.role.startsWith("relief-") ||
        tarsonisStructure ||
        cityWoodland ||
        prop.role === "tarsonis-district" ||
        (jungle && !jungleScene) ||
        woodland ||
        redstone ||
        (agria && prop.role !== "agria-crop");
      if (natural && !site) {
        let variants = availableVariants.get(prop.actor);
        if (!variants) {
          variants = modelVariationIndices(model.variants);
          availableVariants.set(prop.actor, variants);
        }
        if (variants.length > 1) {
          const rank =
            seedFor(
              spec.seed,
              prop.actor + "/" + Math.round(prop.x * 8) + "/" + Math.round(prop.y * 8),
            ) >>> 0;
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
      if (
        sceneCrown &&
        plan.routes.some(
          (route) => !crownClearance(width, depth, prop.scale, routeEdgeDistance(prop, route)),
        )
      )
        return { done: true as const, result: false };
      const softPlants =
        (jungle && !jungleCanopy && !jungleScene) ||
        (woodland && !woodlandTree) ||
        prop.role === "agria-bank" ||
        (["agria-crest-grove", "agria-slope-belt"].includes(prop.role) &&
          prop.actor === "AgriaUnderbrush") ||
        (prop.role === "agria-understory" && !prop.actor.startsWith("Rock")) ||
        (redstone && plants);
      const plantingFootprint = cityWoodland
        ? 0.14
        : jungleCanopy
          ? 0.092
          : woodlandTree ||
              prop.role === "agria-canopy" ||
              (["agria-crest-grove", "agria-slope-belt", "agria-road-woodland"].includes(
                prop.role,
              ) &&
                prop.actor === "AgriaTree")
            ? 0.15
            : prop.role === "agria-crop"
              ? 0.28
              : softPlants
                ? 0.31
                : 0.5;
      const shorelineDetail = prop.role === "redstone-dry-reserve";
      const bounds = model.measured.measurement.bounds;
      const compactPortDetail = prop.role === "port-working-margin";
      const radius = compactPortDetail
        ? Math.max(0.38, prop.scale * 0.56 * Math.hypot(width, depth))
        : orientedFootprint
          ? Math.max(quarter ? 1.1 : 2.9, prop.scale * Math.min(width, depth) * 0.28)
          : tarsonisStructure
            ? 0.22 +
              prop.scale *
                Math.hypot(
                  Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0])),
                  Math.max(Math.abs(bounds.min[1]), Math.abs(bounds.max[1])),
                )
            : Math.max(
                jungle || agria || woodland ? 0.48 : shorelineDetail ? 0.43 : 0.52,
                prop.scale *
                  Math.hypot(width, depth) *
                  (junctionGrove ? 0.1 : islandRock ? 0.31 : plantingFootprint),
              );
  return { done: false as const, value:  { prop, inDressedCut, radius, respectsScene, model, site, reservedYardClearance, inFarmPlot, junctionGrove, junctionUnderstory, junctionRoads, tarsonisStructure, jungle, shorelineDetail, plan, routes, feedback, surface, orientedFootprint, bounds, width, depth, quarter, spec, railBlocks, structures, port, reserved, used, ruin, jungleScene, jungleSites, jungleStonework, jungleWaterworks, workPocket, frontage, shoreWater, poolIslet, islandRock, lavaShore, canyonLiquid, regionalPavedYards, agria, redstone, cityWoodland, jungleCanopy, woodlandTree, fitCourtDecor, placements, natural, landscapeVariants, scenicTypes, evidence, qualifying, agriaDetails, redstoneDetails, jungleDetails, marsaraDetails } };
}

function measureLandscapeClearance(stageInput: Extract<Awaited<ReturnType<typeof resolveLandscapeModel>>, {done:false}>["value"]) {
  const {
    prop, inDressedCut, radius, respectsScene, model, site, reservedYardClearance, inFarmPlot,
    junctionGrove, junctionUnderstory, junctionRoads, tarsonisStructure, jungle, shorelineDetail, plan,
    routes, feedback, surface, orientedFootprint, bounds, width, depth, quarter, spec, railBlocks,
    structures, port, reserved, used, ruin, jungleScene, jungleSites, jungleStonework, jungleWaterworks,
    workPocket, frontage, shoreWater, poolIslet, islandRock, lavaShore, canyonLiquid, regionalPavedYards,
    agria, redstone, cityWoodland, jungleCanopy, woodlandTree, fitCourtDecor, placements, natural,
    landscapeVariants, scenicTypes, evidence, qualifying, agriaDetails, redstoneDetails, jungleDetails,
    marsaraDetails
  } = stageInput;
      const { x, y } = prop;
      const cliffEquipment = prop.role === "cliff-edge-equipment";
      const shoreEquipment = prop.role === "shore-equipment";
      if (inDressedCut(prop, radius)) return { done: true as const, result: false };
      if (!respectsScene(model.actor.id, prop)) return { done: true as const, result: false };
      if (!site && reservedYardClearance(prop) < radius + 0.5) return { done: true as const, result: false };
      if (prop.role !== "agria-crop" && inFarmPlot(x, y, radius)) return { done: true as const, result: false };
      const points = [
        { x, y },
        { x: x + radius, y },
        { x: x - radius, y },
        { x, y: y + radius },
        { x, y: y - radius },
      ];
      const clearance =
        (junctionGrove || junctionUnderstory) && junctionRoads
          ? Math.min(...junctionRoads.map((route) => routeEdgeDistance(prop, route)))
          : tarsonisStructure ||
              jungle ||
              prop.role === "agria-homestead" ||
              prop.role === "redstone-drainage" ||
              shorelineDetail
            ? Math.min(...plan.routes.map((route) => routeEdgeDistance(prop, route)))
            : marsaraRouteClearance(prop, routes);
      feedback.reason = "footprint";
  return { done: false as const, value:  { surface, orientedFootprint, bounds, width, depth, x, y, quarter, spec, railBlocks, reservedYardClearance, structures, port, reserved, plan, used, radius, clearance, ruin, jungleScene, jungleSites, jungleStonework, jungleWaterworks, workPocket, points, frontage, shoreEquipment, shoreWater, poolIslet, islandRock, lavaShore, canyonLiquid, regionalPavedYards, agria, redstone, cityWoodland, jungleCanopy, woodlandTree, shorelineDetail, cliffEquipment, fitCourtDecor, placements, model, natural, landscapeVariants, scenicTypes, evidence, qualifying, agriaDetails, redstoneDetails, jungle, jungleDetails, marsaraDetails } };
}
