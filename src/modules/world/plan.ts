import { zoneSpec, decorTargetSchema, worldSpec } from "./planInputs.js";
export { worldId, worldSize, railwaySchema, worldSpec, worldPlanInput } from "./planInputs.js";
import { railCampaignBrief, railCampaignSpec } from "./railCampaign.js";
import type { TerrainArea } from "../terrain/types.js";
import { fitRuralMeander } from "./ruralMeanders.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { bindMissionStages } from "./stages.js";
import { insidePlayableBounds, measureRoute, seedFor } from "./worldGeometry.js";
import * as z from "zod/v4";
import { planPortDrains, planPortFloors, validatePortCirculation, validatePortLandscape } from "./portLandscape.js";
import { resolvePortCells } from "./portCells.js";
import { validatePortFrontages } from "./portFrontages.js";
import { validatePortDistrictAccess } from "./portDistricts.js";
import { planPortShorePassages } from "./portShorePassages.js";
import { validatePortSurfaceWorks } from "./portSurfaceWorks.js";
import { dependencySchema } from "../../core/formats/documentSchemas.js";
import { valueNoise } from "../../core/geometry.js";
import { campaignPoolShape } from "./campaignPools.js";
import { planDefenseSkeleton, worldDefenseBrief } from "./defenseLayout.js";
import { sharedTerrainId } from "./palettes.js";
import { agriaFarmTarget, planAgriaPlots, type FarmPlot } from "./agriaPlanting.js";
import { fitShoreRoad } from "./shoreRoad.js";
import { fitMassifAroundFields, fitRegionalMassif } from "./regionalMassif.js";
import type { Point2 } from "../terrain/types.js";
import { planRailInterchanges } from "./railInterchanges.js";
import { planRailways, railDistance, railClearWidth } from "./railways.js";
import { planFreightArchitecture } from "./freightArchitecture.js";
import { planMarSaraWorkYards } from "./workYards.js";
import { supportsCampaignFill } from "./regionalLighting.js";
import { resolveArchitecture } from "./missionArchitecture.js";

export { insidePlayableBounds, routeEdgeDistance, seedFor, smoothstep } from "./worldGeometry.js";
export type { MeasuredWorldRoute, RouteFootprint } from "./worldGeometry.js";
export function worldDependencies(
  mode: z.input<typeof worldSpec>["mode"],
  request?: z.output<typeof dependencySchema>,
  railTraffic = false,
) {
  return (
    request ??
    (railTraffic
      ? { mode: "standard" as const, expansion: "liberty" as const, campaign: true }
      : mode === "ladder"
      ? { mode: "custom" as const, entries: [{ file: "Mods/VoidMulti.SC2Mod" }] }
      : { mode: "standard" as const, expansion: "void" as const, campaign: false })
  );
}
export function resolveWorldSpec(input: unknown) {
  if (!(typeof input === "object" && input !== null && "generator" in input)) return resolveDetailedSpec(input);
  const brief = railCampaignBrief.parse(input);
  const district = (adjust?: { id: string; offset: Point2 }) => {
    let failure: Error | undefined;
    for (const basinScale of brief.drainage === "dry" ? [1, .9, .8, .7] : [1]) {
      try {
        return resolveDetailedSpec(railCampaignSpec(brief, adjust, basinScale));
      } catch (error) {
        if (!(error instanceof Error && /^WORLD_DISTRICT_(RAIL|STREET)_UNREACHABLE/.test(error.message))) throw error;
        failure ??= error;
      }
    }
    throw failure ?? Error("WORLD_DISTRICT_ROUTE_FIT_UNAVAILABLE");
  };
  const first = district();
  try {
    planWorld(first,false);
    return first;
  } catch (error) {
    // Mineral fans and ramp mouths snap to native cells. Try the neighbouring
    // town-hall sites before committing the district, keeping the seed and graph.
    const id = error instanceof Error && /^WORLD_DEFENSE_NO_MINERAL_SECTOR: (.+)$/.exec(error.message)?.[1];
    if (!id) throw error;
    for (const [x,y] of [[2,0],[-2,0],[0,2],[0,-2],[3,3],[-3,3],[3,-3],[-3,-3]]) {
      try {
        const candidate=district({id,offset:{x,y}});
        planWorld(candidate,false);
        return candidate;
      } catch (fit) {
        if (!(fit instanceof Error && /^WORLD_(DEFENSE_|DISTRICT_RAIL_UNREACHABLE|DISTRICT_STREET_UNREACHABLE|RAILWAY_BASE_OVERLAP)/.test(fit.message))) throw fit;
      }
    }
    throw error;
  }
}
function resolveDetailedSpec(input:unknown) {
  const missionWavesStage = validateMissionWaves(input);
  const regionalThemesStage = validateRegionalThemes(missionWavesStage);
  const templeAssaultStage = validateTempleAssault(regionalThemesStage);
  const { spec, marsaraMission, agriaMission, redstoneMission, jungleMission, tarsonisMission } = templeAssaultStage;
  if ((spec.decorTarget !== undefined || spec.referenceDensity) && !marsaraMission && !agriaMission && !redstoneMission && !jungleMission && !tarsonisMission)
    throw Error("WORLD_DECOR_TARGET_REQUIRES_REGIONAL_CAMPAIGN");
  const viewport = spec.playableBounds;
  if (viewport && (viewport.right > spec.width || viewport.top > spec.height ||
    viewport.right - viewport.left < 30 || viewport.top - viewport.bottom < 30))
    throw Error("WORLD_INVALID_PLAYABLE_BOUNDS");
  const denseMission = marsaraMission && Math.min(spec.width, spec.height) >= 96 &&
    Math.max(spec.width, spec.height) <= 160 && spec.width * spec.height >= 10240 &&
    spec.zones.some(zone => zone.artRole) && spec.zones.every(zone => zone.density > 0);
  const hasBases = spec.zones.some(z=>z.artRole==="terran") &&
    (spec.zones.some(z=>z.artRole==="zerg") || tarsonisMission && spec.zones.filter(z=>z.artRole==="terran").length >= 2);
  const openGround = spec.zones.every(z=>!z.facility && !z.composition && !z.room) && spec.connections.every(c=>c.kind==="road");
  const supportedCampaignGround = (agriaMission || redstoneMission) &&
    spec.zones.every(z => !z.facility && !z.room && !z.composition?.edges.some(edge => edge.ledge)) &&
    spec.connections.every(c => c.kind === "road");
  const supportedRailGround = tarsonisMission &&
    spec.zones.every(z => !z.facility && !z.room && !z.composition?.edges.some(edge => edge.ledge)) &&
    spec.connections.every(c => c.kind === "road");
  if (spec.fortifiedBases && !((marsaraMission && openGround || supportedRailGround || supportedCampaignGround) && hasBases))
    throw Error("WORLD_FORTIFIED_BASES_REQUIRE_OPEN_CAMPAIGN_MISSION");
  if (spec.fortifiedAccess && !marsaraMission) throw Error("WORLD_FORTIFIED_ACCESS_REQUIRES_MARSARA");
  const fortifiedBases = spec.fortifiedBases ?? (marsaraMission && hasBases && openGround ? true : undefined);
  if (spec.zones.some(zone => (zone.supportLayout || zone.barracksAddon) &&
      !(fortifiedBases && zone.artRole==="terran")))
    throw Error("WORLD_SUPPORT_REQUIRES_FORTIFIED_TERRAN_ZONE");
  if (spec.zones.some(zone => zone.defensePost) && !(fortifiedBases && supportedCampaignGround))
    throw Error("WORLD_DEFENSE_POST_REQUIRES_REGIONAL_CAMPAIGN");
  if (spec.zones.some(zone => zone.zergEconomy && !zone.zergBase))
    throw Error("WORLD_ZERG_ECONOMY_REQUIRES_BASE_ROLE");
  if (spec.zones.some(zone => zone.zergBase && !(zone.artRole === "zerg" && fortifiedBases && supportedCampaignGround)))
    throw Error("WORLD_ZERG_BASE_PROFILE_REQUIRES_REGIONAL_FORTIFIED_ZONE");
  if (spec.zones.some(zone => zone.zergGarrison && !(zone.artRole === "zerg" && fortifiedBases && supportedCampaignGround)))
    throw Error("WORLD_ZERG_GARRISON_REQUIRES_REGIONAL_FORTIFIED_ZONE");
  if (spec.fortifiedAccess && !fortifiedBases) throw Error("WORLD_ACCESS_REQUIRES_FORTIFIED_BASES");
  if (spec.campaignRelays && !(fortifiedBases && supportedCampaignGround))
    throw Error("WORLD_RELAYS_REQUIRE_REGIONAL_FORTIFIED_MISSION");
  let decorTarget = spec.decorTarget;
  if (spec.referenceDensity) {
    const { width, height, doodads } = spec.referenceDensity;
    const scaled = Math.round(doodads * ((spec.width * spec.height) / (width * height)));
    if (!decorTargetSchema.safeParse(scaled).success) throw Error("WORLD_REFERENCE_DECOR_TARGET_OUT_OF_RANGE");
    if (decorTarget !== undefined && decorTarget !== scaled) throw Error("WORLD_REFERENCE_DECOR_TARGET_CONFLICT");
    decorTarget = scaled;
  }
  decorTarget ??= denseMission ? 1000 : undefined;
  if (spec.zones.some(zone => zone.farmPlot)) {
    if (!agriaMission || !decorTarget ||
      (spec.sharedPalette && !spec.sharedPalette.some(slot => slot.id === "AgriaCrops")))
      throw Error("WORLD_FARM_PLOTS_REQUIRE_AGRIA_CAMPAIGN");
    for (const zone of spec.zones)
      if (zone.farmPlot && (zone.biome !== "natural" || zone.landform !== "plain" || !zone.density ||
          zone.terrainOnly || zone.artRole || zone.room || zone.facility))
        throw Error("WORLD_FARM_PLOTS_REQUIRE_CLEAR_PLAIN: " + zone.id);
  }
  // Keep the schema's property order for content-addressed plans and readback.
  const resolved = decorTarget === spec.decorTarget && fortifiedBases === spec.fortifiedBases ? spec : worldSpec.parse({ ...spec, decorTarget, fortifiedBases });
  return { ...resolved,
    dependencies: worldDependencies(spec.mode, spec.dependencies, spec.railTraffic) };
}
export type WorldSpec = ReturnType<typeof resolveDetailedSpec>;

export function bridgeAxis(points: { x: number; y: number }[], bankStart?: number) {
  const [a, b] = points;
  const alongY = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x);
  const start = bankStart ?? Math.floor(((alongY ? a.y + b.y : a.x + b.x) / 2 - 4) / 8) * 8;
  return { alongY, start };
}

type TerrainZoneDistance = Pick<z.output<typeof zoneSpec>, "biome" | "influence"> & {
  center: { x: number; y: number };
  terrainSeed: number;
};

export function zoneTerrainDistance(zone: TerrainZoneDistance, x: number, y: number) {
  const dx = x - zone.center.x, dy = y - zone.center.y;
  const distance = zone.biome === "natural"
    ? Math.hypot(dx, dy) + 5 * valueNoise(x / 16, y / 16, zone.terrainSeed)
    : Math.max(Math.abs(dx), Math.abs(dy));
  return distance / zone.influence;
}

export function planWorld(spec: WorldSpec, fitRegionalTerrain = true) {
  const roadNetworkStage = resolveRoadNetwork(spec, fitRegionalTerrain);
  const terrainBlocksStage = assignTerrainBlocks(roadNetworkStage);
  const worldExpansionsStage = planWorldExpansions(terrainBlocksStage);
  const regionalRoadsStage = fitRegionalRoads(worldExpansionsStage);
  const {
    massifFit, defense, resolvedRoutes, regionalFields, zones, blocks, pools, baseAreas, requiredFields,
    bounds, railways, sets, counts, expansions, decorGroups, campaignRelays, shoreRoad
  } = regionalRoadsStage;
  let regionalMassif;
  let farmPlots: FarmPlot[] | undefined;
  if (massifFit && defense) {
    const { road, points, junction, ...fit } = massifFit;
    const approach = resolvedRoutes[road];
    const { from, to } = approach;
    const bent = measureRoute(points);
    if (regionalFields) {
      const fieldRoads = resolvedRoutes.map((route, index) => index === road ? { ...route, ...bent } : route);
      farmPlots = planAgriaPlots(spec, zones, blocks, fieldRoads, pools, [...baseAreas, ...fit.rows], true, undefined, requiredFields);
      if (farmPlots.length < agriaFarmTarget(spec)) {
        const adapt = (fields: readonly FarmPlot[]) => fitMassifAroundFields(fit, approach, fields);
        const fittedFields = planAgriaPlots(spec, zones, blocks, fieldRoads, pools, baseAreas, true,
          fields => adapt(fields) !== undefined, requiredFields);
        const adjusted = fittedFields.length > farmPlots.length && adapt(fittedFields);
        if (adjusted) {
          Object.assign(fit, adjusted);
          farmPlots = fittedFields;
        }
      }
    }
    Object.assign(approach, bent);
    defense.roads[road].points = points;
    const shared = junction && resolvedRoutes[junction.road];
    regionalMassif = { from, to, ...fit,
      ...(junction && shared ? { junction: { at: junction.at, from: shared.from, to: shared.to } } : {}) };
  }
  if (!farmPlots && (regionalFields || zones.some(zone => zone.farmPlot)))
    farmPlots = planAgriaPlots(spec, zones, blocks, resolvedRoutes, pools,
      [...baseAreas, ...(regionalMassif?.rows ?? [])], regionalFields, undefined, requiredFields);
  const ruralMeanders = [];
  if (fitRegionalTerrain && ruralWoodlandPalette(spec) && Math.min(spec.width, spec.height) >= 80 &&
      Math.max(spec.width, spec.height) <= 160) {
    const protectedAreas: TerrainArea[] = [
      ...baseAreas, ...(regionalMassif?.rows ?? []), ...pools.map(pool => pool.outline ?? pool.bounds),
      ...(defense?.bases ?? []).flatMap(base => base.gates.map(gate => ({
        type: "corridor" as const, width: 10, points: [gate.top, gate.landing],
      }))),
    ];
    for (const [i, route] of resolvedRoutes.entries()) {
      if (defense?.bases.some(b => b.id === route.from || b.id === route.to)) continue;
      const bend = fitRuralMeander(route, resolvedRoutes, bounds, protectedAreas, farmPlots ?? [], spec.seed);
      if (!bend) continue;
      Object.assign(route, measureRoute(bend.points));
      if (defense) defense.roads[i].points = bend.points;
      ruralMeanders.push({ from: route.from, to: route.to, displacement: bend.displacement });
    }
  }
  if (spec.playableBounds) for (const route of resolvedRoutes) {
    const outside = route.segments.some(({ from, dx, dy }) => !insidePlayableBounds(spec.playableBounds, from) ||
      !insidePlayableBounds(spec.playableBounds, { x: from.x + dx, y: from.y + dy }));
    if (outside) throw Error("WORLD_PLAYABLE_ROUTE_OUT_OF_BOUNDS: " + route.from + "/" + route.to);
  }
  const interchanges = spec.railInterchanges ? planRailInterchanges(spec, railways!, { routes: resolvedRoutes, defense }) : undefined;
  const freightArchitecture = fitRegionalTerrain && spec.districtDrainage === "dry" && defense && railways
    ? planFreightArchitecture(spec, resolvedRoutes, railways, defense.bases, [
      ...pools.map(pool => pool.outline ?? pool.bounds),
      ...(interchanges ?? []).flatMap(junction => junction.decks),
    ], zones.flatMap(zone => [zone.center, ...(zone.landmark ? [{
      x: zone.center.x + zone.landmark.offset.x, y: zone.center.y + zone.landmark.offset.y,
    }] : [])])) : undefined;
  const workYards = fitRegionalTerrain && spec.mode === "mission" && spec.landscape !== "custom" &&
    zones.every(zone => zone.tileSet === "MarSara" && !zone.room && !zone.facility && !zone.composition) &&
    resolvedRoutes.every(route => route.kind === "road")
    ? planMarSaraWorkYards(spec, resolvedRoutes, defense?.bases ?? [], zones,
      pools.map(pool => pool.outline ?? pool.bounds)) : [];
  const portFloors = planPortFloors(spec, resolvedRoutes);
  if (spec.portLandscape?.surfaceWorks) validatePortSurfaceWorks(spec, resolvedRoutes);
  if (spec.portLandscape?.districts) validatePortDistrictAccess(spec, resolvedRoutes);
  if (spec.portLandscape) validatePortCirculation(spec, resolvedRoutes);
  if (spec.portLandscape?.frontages && portFloors) validatePortFrontages(spec, portFloors, resolvedRoutes);
  const portDrains = planPortDrains(spec, resolvedRoutes);
  const portShorePassages = portFloors && planPortShorePassages(spec, resolvedRoutes, portFloors);
  const portCells = portFloors && resolvePortCells(spec, portFloors, resolvedRoutes, portShorePassages);
  const architecture = resolveArchitecture(spec, { zones, routes: resolvedRoutes });
  return { zones, sets, blocks, routes:resolvedRoutes, counts, expansions, decorGroups,
    ...(architecture ? { architecture } : {}), ...(railways ? { railways } : {}),
    ...(portFloors ? { portFloors } : {}),
    ...(portDrains ? { portDrains } : {}),
    ...(portShorePassages ? { portShorePassages } : {}),
    ...(portCells ? { portCells } : {}),
    ...(freightArchitecture ? { freightArchitecture } : {}),
    ...(workYards.length ? { workYards } : {}),
    ...(interchanges ? { interchanges } : {}), ...(farmPlots?.length ? { farmPlots } : {}),
    ...(campaignRelays ? { campaignRelays } : {}), ...(defense ? { defense } : {}), ...(shoreRoad ? { shoreRoad } : {}),
    ...(regionalMassif ? { regionalMassif } : {}),
    ...(ruralMeanders.length ? { ruralMeanders, ...(zones[0].tileSet === "Agria" ? { agriaMeanders: ruralMeanders } : {}) } : {}) };
}
export type WorldLayout = ReturnType<typeof planWorld>;


function resolveRoadNetwork(spec: WorldSpec, fitRegionalTerrain = true) {
  if (spec.architecture?.ambientRepair && (!spec.architecture.exposureRepair || !supportsCampaignFill(spec)))
    throw Error("WORLD_AMBIENT_REPAIR_REQUIRES_CAMPAIGN_FILL");
  if (spec.blendNaturalBoundaries && (!spec.sharedPalette || spec.mode !== "mission"))
    throw Error("WORLD_NATURAL_TRANSITIONS_REQUIRE_SHARED_MISSION");
  const railways = spec.railways && planRailways(spec.railways, spec.width, spec.height);
  const ids = new Set(spec.zones.map((z) => z.id));
  if (ids.size !== spec.zones.length) throw Error("WORLD_DUPLICATE_ZONE");
  const centers = new Map(
    spec.zones.map((zone) => [
      zone.id,
      {
        x: Math.round(10 + zone.anchor.x * (spec.width - 20)),
        y: Math.round(10 + zone.anchor.y * (spec.height - 20)),
      },
    ]),
  );
  for (const railway of railways ?? [])
    if (railway.interception && !centers.has(railway.interception.zone)) throw Error("WORLD_RAILWAY_INTERCEPTION_ZONE");
  const outside = spec.zones.find(zone => !zone.terrainOnly &&
    !insidePlayableBounds(spec.playableBounds, centers.get(zone.id)!));
  if (outside) throw Error("WORLD_PLAYABLE_ZONE_OUT_OF_BOUNDS: " + outside.id);
  const sets = spec.sharedPalette
    ? [sharedTerrainId(spec.zones[0].tileSet, spec.sharedPalette)]
    : [...new Set(spec.zones.map((z) => z.tileSet))];
  if (sets.length > 8) throw Error("WORLD_TEXTURE_SET_BUDGET");
  const requiredStarts = spec.mode === "mission" ? 1 : 2;
  if (
    spec.starts.length !== requiredStarts ||
    new Set(spec.starts).size !== requiredStarts ||
    spec.starts.some((start) => !ids.has(start))
  )
    throw Error("WORLD_START_ZONES");
  if (
    spec.mode !== "ladder" &&
    (!spec.objective || !ids.has(spec.objective) || spec.starts.includes(spec.objective))
  )
    throw Error("WORLD_OBJECTIVE_ZONE");
  if (spec.objective && !ids.has(spec.objective)) throw Error("WORLD_UNKNOWN_OBJECTIVE");
  const campaignRelays = spec.campaignRelays?.map(choice => {
    const relay = typeof choice === "string" ? { id: choice } : choice;
    const zone = spec.zones.find(z => z.id === relay.id);
    const position = centers.get(relay.id);
    if (!position || zone?.terrainOnly || spec.starts.includes(relay.id) || relay.id === spec.objective)
      throw Error("WORLD_INVALID_CAMPAIGN_RELAY: " + relay.id);
    if (relay.captureGarrison && !zone?.zergGarrison)
      throw Error("WORLD_RELAY_CAPTURE_REQUIRES_GARRISON: " + relay.id);
    if (relay.captureGarrison && relay.defenders)
      throw Error("WORLD_RELAY_CAPTURE_USES_EXISTING_DEFENDERS: " + relay.id);
    return { ...relay, position, radius: 5 };
  });
  if (campaignRelays) {
    if (spec.mode !== "mission" || spec.stages) throw Error("WORLD_RELAYS_REQUIRE_REGION_MISSION");
    if (new Set(campaignRelays.map(relay => relay.id)).size !== campaignRelays.length)
      throw Error("WORLD_DUPLICATE_CAMPAIGN_RELAY");
    if (!spec.zones.some(zone => zone.id === spec.starts[0] && zone.artRole === "terran"))
      throw Error("WORLD_RELAYS_REQUIRE_TERRAN_START");
    const goal = centers.get(spec.objective!)!;
    for (const [i, relay] of campaignRelays.entries()) {
      const { x, y } = relay.position;
      if ([goal, ...campaignRelays.slice(0, i).map(site => site.position)].some(p =>
        Math.hypot(p.x - x, p.y - y) <= relay.radius * 2))
        throw Error("WORLD_CAMPAIGN_RELAY_OVERLAP: " + relay.id);
    }
  }
  const inBounds = (p: { x: number; y: number }) => p.x <= spec.width - 4 && p.y <= spec.height - 4;
  const routes = bindMissionStages(
    spec.mode,
    spec.starts[0],
    spec.objective,
    spec.connections,
    spec.missionPack,
    spec.stages,
  ).map((e) => {
    if (e.kind === "passage" && (spec.mode !== "mission" || e.trail))
      throw Error("WORLD_PASSAGE_REQUIRES_UNPAINTED_MISSION_ROUTE");
    if (e.markings && (spec.mode !== "mission" || e.kind !== "road"))
      throw Error("WORLD_MARKINGS_REQUIRE_MISSION_ROAD");
    if (e.stoneRoad && (e.kind !== "road" || spec.mode !== "mission" || spec.landscape !== "campaign" ||
        spec.sharedPalette || spec.zones.some(zone => zone.tileSet !== "BelShir" || zone.biome !== "natural")))
      throw Error("WORLD_STONE_ROAD_REQUIRES_BELSHIR_MISSION");
    const from = centers.get(e.from),
      to = centers.get(e.to);
    if (!from || !to || from === to)
      throw Error("WORLD_INVALID_CONNECTION: " + e.from + "/" + e.to);
    if (
      (e.kind === "bridge" && e.waypoints?.length) ||
      (e.bankStart !== undefined && (e.kind !== "bridge" || spec.mode !== "mission")) ||
      ((e.bankRise !== undefined ||
        e.bankWallActor ||
        e.bankCliffActors ||
        e.bankLift !== undefined) &&
        !e.raisedBank) ||
      (e.raisedBank && (e.kind !== "bridge" || !e.bankBoundary || spec.mode !== "mission"))
    )
      throw Error("WORLD_INVALID_BRIDGE_GEOMETRY: " + e.from + "/" + e.to);
    if (e.waypoints?.some((p) => p.x > spec.width - 4 || p.y > spec.height - 4))
      throw Error("WORLD_ROUTE_WAYPOINT_OUT_OF_BOUNDS");
    if (
      e.shoreline &&
      (spec.mode !== "mission" || e.kind !== "bridge" || e.raisedBank ||
        (!e.bankBoundary && !spec.sharedPalette &&
          spec.zones.find(z => z.id === e.from)?.tileSet !== spec.zones.find(z => z.id === e.to)?.tileSet))
    )
      throw Error("WORLD_INVALID_SHORELINE");
    if (
      e.trail &&
      (spec.mode !== "mission" ||
        e.kind === "door" ||
        e.trail[0].at !== 0 ||
        e.trail.at(-1)!.at !== 1 ||
        e.trail.some((k, i, all) => i > 0 && k.at <= all[i - 1].at))
    )
      throw Error("WORLD_INVALID_TRAIL_PROFILE");
    const points = [from, ...(e.waypoints ?? []), to].filter(
      (p, i, all) => i === 0 || p.x !== all[i - 1].x || p.y !== all[i - 1].y,
    );
    if (points.length < 2) throw Error("WORLD_OVERLAPPING_CONNECTION");
    if (spec.mode === "ladder" && e.waypoints?.length)
      throw Error("WORLD_LADDER_WAYPOINTS_UNSUPPORTED");
    return { ...e, ...measureRoute(points) };
  });
  const keys = routes.map((r) => [r.from, r.to].sort().join("/"));
  if (new Set(keys).size !== keys.length) throw Error("WORLD_DUPLICATE_CONNECTION");
  const terrainOnly = new Set(spec.zones.filter(zone => zone.terrainOnly).map(zone => {
    if (spec.mode !== "mission" || zone.biome !== "natural" || !zone.landform || zone.landform === "plain" ||
      zone.artRole || zone.defensePost || zone.facility || zone.room || spec.starts.includes(zone.id) ||
      spec.objective === zone.id)
      throw Error("WORLD_TERRAIN_ONLY_REQUIRES_NATURAL_LANDFORM: " + zone.id);
    return zone.id;
  }));
  if (routes.some(r => terrainOnly.has(r.from) || terrainOnly.has(r.to)))
    throw Error("WORLD_TERRAIN_ONLY_CANNOT_END_ROUTE");
  const connected = new Set([spec.starts[0]]);
  for (let i = 0; i < ids.size; i++)
    for (const e of routes) {
      if (connected.has(e.from) || connected.has(e.to)) {
        connected.add(e.from);
        connected.add(e.to);
      }
    }
  if (connected.size !== ids.size - terrainOnly.size) throw Error("WORLD_DISCONNECTED_ZONES");
  return { spec, centers, sets, inBounds, ids, routes, railways, fitRegionalTerrain, campaignRelays };
}

function assignTerrainBlocks(stageInput: ReturnType<typeof resolveRoadNetwork>) {
  const { spec, centers, sets, inBounds, ids, routes, railways, fitRegionalTerrain, campaignRelays } = stageInput;
  const zones = spec.zones.map((zone) => ({
    ...zone,
    center: centers.get(zone.id)!,
    bank: spec.sharedPalette ? 0 : sets.indexOf(zone.tileSet),
    terrainSeed: seedFor(spec.seed, zone.id + "/terrain"),
    decorSeed: seedFor(spec.seed, zone.id + "/decor"),
  }));
  for (const zone of zones) {
    if (zone.jungleBaseSize && zone.jungleSite !== "expedition" && zone.jungleSite !== "garrison")
      throw Error("WORLD_JUNGLE_BASE_SIZE_REQUIRES_BASE: " + zone.id);
    if (zone.jungleSite && (spec.mode !== "mission" || spec.landscape !== "campaign" || spec.sharedPalette ||
        spec.stages || zones.some(peer => peer.biome !== "natural" || peer.tileSet !== "BelShir")))
      throw Error("WORLD_JUNGLE_SITE_REQUIRES_BELSHIR_MISSION: " + zone.id);
    if (zone.composition) {
      if (spec.mode !== "mission" || (zone.biome === "natural" && zone.composition.pavingRadius))
        throw Error("WORLD_COMPOSITION_REQUIRES_COMPATIBLE_MISSION_ZONE: " + zone.id);
      if (zone.composition.pavingTexture && !zone.composition.pavingRadius)
        throw Error("WORLD_COMPOSITION_PAVING_REQUIRES_RADIUS: " + zone.id);
      for (const pocket of zone.composition.pockets) {
        if (pocket.understory && (zone.biome !== "natural" || !spec.architecture?.sites[zone.id]?.actionArea))
          throw Error("WORLD_UNDERSTORY_REQUIRES_NATURAL_ACTION: " + zone.id);
        if (!inBounds(pocket.center))
          throw Error("WORLD_COMPOSITION_POCKET_OUT_OF_BOUNDS: " + zone.id);
      }
      for (const run of zone.composition.edges) {
        if (!run.points.every(inBounds)) throw Error("WORLD_EDGE_OUT_OF_BOUNDS: " + zone.id);
        for (let i = 1; i < run.points.length; i++) {
          const a = run.points[i - 1],
            b = run.points[i];
          if (a.x === b.x && a.y === b.y) throw Error("WORLD_EDGE_DUPLICATE_POINT: " + zone.id);
          if (run.ledge) {
            const vertical = a.x === b.x;
            const end = vertical ? a.x + run.ledge : a.y + run.ledge;
            if (
              (!vertical && a.y !== b.y) ||
              end < 2 ||
              end > (vertical ? spec.width : spec.height) - 2
            )
              throw Error("WORLD_INVALID_EDGE_LEDGE: " + zone.id);
            if ([a.x, a.y, b.x, b.y, end].some((value) => value % 2))
              throw Error("WORLD_EDGE_LEDGE_REQUIRES_TWO_CELL_GRID: " + zone.id);
          }
        }
      }
    }
    if (!zone.landmark) continue;
    if (zone.landmark.faceZone && !ids.has(zone.landmark.faceZone))
      throw Error("WORLD_UNKNOWN_FACING_ZONE: " + zone.landmark.faceZone);
    const x = zone.center.x + zone.landmark.offset.x;
    const y = zone.center.y + zone.landmark.offset.y;
    if (spec.mode !== "mission" || Math.min(x, y, spec.width - x, spec.height - y) < 4)
      throw Error("WORLD_MISSION_LANDMARK_OUT_OF_BOUNDS: " + zone.id);
  }
  const boundaries = routes
    .filter((r) => r.bankBoundary)
    .map((r) => {
      const from = zones.find((z) => z.id === r.from)!;
      const to = zones.find((z) => z.id === r.to)!;
      if (r.kind !== "bridge" || from.biome === to.biome || spec.mode !== "mission")
        throw Error("WORLD_BANK_BOUNDARY_REQUIRES_MISSION_BRIDGE_BETWEEN_BIOMES");
      const { alongY, start } = bridgeAxis(r.points, r.bankStart);
      const axis = alongY ? "y" : "x";
      const before = from.center[axis] < to.center[axis] ? from.biome : to.biome;
      // The ramp for a framed single bank crosses the shoreline into the river
      // block. Use the facility's native tiles on the whole water band.
      const framedSingle = r.raisedBank && r.bankWallActor && (r.bankRise ?? 1) === 1;
      const boundary = framedSingle && before === "natural" ? start : start + 8;
      if (zones.some((z) => z.center[axis] < boundary !== (z.biome === before)))
        throw Error("WORLD_BANK_BOUNDARY_ZONE_CONFLICT");
      return { axis, boundary, before };
    });
  const blocks: number[] = [];
  const counts = zones.map(() => 0);
  for (let y = 4; y < spec.height; y += 8)
    for (let x = 4; x < spec.width; x += 8) {
      let best = Infinity,
        owner = 0;
      for (const [i, zone] of zones.entries()) {
        if (
          boundaries.some(
            (b) => (b.axis === "x" ? x : y) < b.boundary !== (zone.biome === b.before),
          )
        )
          continue;
        const distance = zoneTerrainDistance(zone, x, y);
        if (distance < best) {
          best = distance;
          owner = i;
        }
      }
      if (!Number.isFinite(best)) throw Error("WORLD_BANK_BOUNDARY_BLOCK_CONFLICT");
      blocks.push(owner);
      counts[owner]++;
    }
  for (const [i, count] of counts.entries()) {
    const zone = zones[i];
    if (
      !count ||
      blocks[Math.floor(zone.center.y / 8) * (spec.width / 8) + Math.floor(zone.center.x / 8)] !== i
    )
      throw Error("WORLD_ZONE_HAS_NO_CENTER_BLOCK: " + zone.id);
  }
  return { spec, routes, centers, zones, blocks, counts, railways, fitRegionalTerrain, sets, campaignRelays };
}

function planWorldExpansions(stageInput: ReturnType<typeof assignTerrainBlocks>) {
  const { spec, routes, centers, zones, blocks, counts, railways, fitRegionalTerrain, sets, campaignRelays } = stageInput;
  if (spec.mode === "ladder") {
    if (routes.some((r) => r.kind === "door"))
      throw Error("WORLD_LADDER_DYNAMIC_GATES_UNSUPPORTED");
    const [a, b] = spec.starts.map((start) => centers.get(start)!);
    if (a.x + b.x !== spec.width || a.y + b.y !== spec.height)
      throw Error("WORLD_LADDER_START_SYMMETRY");
  }
  const expansions: { x: number; y: number }[] = [];
  if (spec.mode === "ladder") {
    const mirrors = zones.map((z) =>
      zones.findIndex(
        (other) =>
          other.center.x + z.center.x === spec.width && other.center.y + z.center.y === spec.height,
      ),
    );
    if (mirrors.some((i) => i < 0)) throw Error("WORLD_LADDER_MIRRORED_ZONES_REQUIRED");
    for (const [i, j] of mirrors.entries()) {
      const a = zones[i],
        b = zones[j];
      if (
        a.tileSet !== b.tileSet ||
        a.biome !== b.biome ||
        a.relief !== b.relief ||
        a.walls !== b.walls ||
        JSON.stringify(a.room) !== JSON.stringify(b.room) ||
        a.wallActor !== b.wallActor ||
        JSON.stringify(a.materials) !== JSON.stringify(b.materials) ||
        a.influence !== b.influence ||
        a.density !== b.density ||
        a.distinctActors !== b.distinctActors ||
        JSON.stringify(a.actors) !== JSON.stringify(b.actors)
      )
        throw Error("WORLD_LADDER_ASYMMETRIC_ZONE: " + a.id);
    }
    for (const r of routes) {
      const mirror = (id: string) => zones[mirrors[zones.findIndex((z) => z.id === id)]].id;
      if (
        !routes.some(
          (e) =>
            e.kind === r.kind &&
            e.width === r.width &&
            [e.from, e.to].sort().join("/") === [mirror(r.from), mirror(r.to)].sort().join("/"),
        )
      )
        throw Error("WORLD_LADDER_ASYMMETRIC_CONNECTION");
    }
    for (let i = 0; i < blocks.length / 2; i++) blocks[blocks.length - 1 - i] = mirrors[blocks[i]];
    counts.fill(0);
    for (const i of blocks) counts[i]++;
    const home = centers.get(spec.starts[0])!;
    const choices = [
      { x: home.x + 18, y: home.y },
      { x: home.x - 18, y: home.y },
      { x: home.x, y: home.y + 18 },
      { x: home.x, y: home.y - 18 },
    ];
    const site = choices.find(
      (p) =>
        p.x >= 10 &&
        p.y >= 10 &&
        spec.width - p.x >= 10 &&
        spec.height - p.y >= 10 &&
        Math.hypot(spec.width - 2 * p.x, spec.height - 2 * p.y) >= 18 &&
        Math.hypot(p.x - (spec.width - home.x), p.y - (spec.height - home.y)) >= 18,
    );
    if (!site) throw Error("WORLD_LADDER_EXPANSION_CLEARANCE");
    expansions.push(site, { x: spec.width - site.x, y: spec.height - site.y });
  }
  for (const [i, z] of zones.entries())
    if (z.areaBlocks && (counts[i] < z.areaBlocks.min || counts[i] > z.areaBlocks.max))
      throw Error("WORLD_ZONE_AREA_UNSATISFIED: " + z.id + " blocks=" + counts[i]);
  const groups = zones.flatMap(zone => (zone.decorGroups ?? []).map(group => ({ ...group, zone: zone.id })));
  if (groups.length && spec.mode === "ladder") throw Error("WORLD_DECOR_GROUPS_REQUIRE_MIRRORED_PLACEMENT");
  if (groups.reduce((sum, group) => sum + group.members.reduce((n, member) => n + member.count, 0), 0) > 768)
    throw Error("WORLD_DECOR_GROUP_OBJECT_BUDGET");
  const groupById = new Map(groups.map(group => [group.id, group]));
  if (groupById.size !== groups.length) throw Error("WORLD_DUPLICATE_DECOR_GROUP");
  const decorGroups: typeof groups = [];
  const visiting = new Set<string>();
  const complete = new Set<string>();
  function orderGroup(group: (typeof groups)[number]) {
    if (group.minPivotDistance && group.formation !== "run") throw Error("WORLD_PIVOT_SPACING_REQUIRES_RUN");
    if (complete.has(group.id)) return;
    if (visiting.has(group.id)) throw Error("WORLD_DECOR_GROUP_CYCLE: " + group.id);
    visiting.add(group.id);
    if (group.placement.kind === "relative") {
      const parent = groupById.get(group.placement.target);
      if (!parent) throw Error("WORLD_UNKNOWN_DECOR_GROUP_TARGET: " + group.placement.target);
      if (parent.afterDressing !== group.afterDressing) throw Error("WORLD_DECOR_GROUP_PHASE: " + group.id);
      orderGroup(parent);
    }
    visiting.delete(group.id);
    complete.add(group.id);
    decorGroups.push(group);
  }
  for (const group of groups) orderGroup(group);
  return { spec, zones, routes, railways, fitRegionalTerrain, blocks, sets, counts, expansions, decorGroups, campaignRelays };
}

function fitRegionalRoads(stageInput: ReturnType<typeof planWorldExpansions>) {
  const { spec, zones, routes, railways, fitRegionalTerrain, blocks, sets, counts, expansions, decorGroups, campaignRelays } = stageInput;
  const defenseInput = worldDefenseBrief(spec, { zones, routes });
  const pools = spec.pools?.map((pool, i) => campaignPoolShape(pool, seedFor(spec.seed, "pool/" + i))) ?? [];
  const defense = defenseInput && planDefenseSkeleton(defenseInput, pools);
  if (railways && defense) for (const base of defense.bases) {
    const { minX, minY, maxX, maxY } = base.bounds;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++)
      if (railways.some(rail => railDistance({ x, y }, rail.segments) < railClearWidth + 2))
        throw Error("WORLD_RAILWAY_BASE_OVERLAP: " + base.id);
  }
  const resolvedRoutes = defense ? routes.map((route, i) => ({
    ...route, ...measureRoute(defense.roads[i].points), paintWidth: defense.roads[i].paintWidth,
    ...(i === defense.central ? { central: true as const } : {}),
  })) : routes;
  const bounds = spec.playableBounds ?? { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const shore = spec.shoreRoads && spec.mode === "mission" && spec.landscape === "campaign" &&
    !spec.fortifiedAccess && !spec.stages && ["Agria", "Redstone", "BelShir"].includes(zones[0].tileSet) &&
    zones.every(zone => zone.tileSet === zones[0].tileSet && zone.biome === "natural") &&
    resolvedRoutes.every(route => route.kind === "road" || route.kind === "passage") &&
    fitShoreRoad(resolvedRoutes, pools, { type: "rectangle", minX: bounds.left, minY: bounds.bottom,
      maxX: bounds.right, maxY: bounds.top }, defense?.bases.map(base => base.bounds) ?? [], zones.map(z => z.center));
  let shoreRoad;
  if (shore) {
    const { road, basin, points, before, after, offset } = shore;
    const { from, to } = resolvedRoutes[road];
    Object.assign(resolvedRoutes[road], measureRoute(points));
    if (defense) defense.roads[road].points = points;
    shoreRoad = { from, to, basin, before, after, offset };
  }
  const regionalFields = fitRegionalTerrain && !!defense && spec.landscape === "campaign" &&
    !spec.stages && !spec.sharedPalette && !spec.fortifiedAccess && (spec.decorTarget ?? 0) >= 460 &&
    zones.every(zone => zone.tileSet === "Agria" && zone.biome === "natural" && !zone.composition) &&
    resolvedRoutes.every(route => route.kind === "road" || route.kind === "passage");
  const baseAreas = defense?.bases.map(base => base.bounds) ?? [];
  const requiredFields: FarmPlot[] = regionalFields && zones.some(zone => zone.farmPlot)
    ? planAgriaPlots(spec, zones, blocks, resolvedRoutes, pools, baseAreas) : [];
  const massifFit = fitRegionalTerrain && defense && spec.shoreRoads &&
    !spec.stages && !spec.sharedPalette && !spec.fortifiedAccess && Math.max(spec.width, spec.height) <= 120 &&
    ["Agria", "Redstone"].includes(zones[0].tileSet) &&
    zones.every(zone => zone.tileSet === zones[0].tileSet && zone.biome === "natural" &&
      !zone.composition && !zone.terrainOnly && (!zone.landform || zone.landform === "plain")) &&
    resolvedRoutes.every(route => route.kind === "road") &&
    fitRegionalMassif(resolvedRoutes, pools, { type: "rectangle", minX: bounds.left, minY: bounds.bottom,
      maxX: bounds.right, maxY: bounds.top }, defense.bases, zones.map(zone => zone.center),
      seedFor(spec.seed, "regional massif"), shore ? shore.road : undefined, requiredFields);
  return {
    massifFit, defense, resolvedRoutes, regionalFields, zones, blocks, pools, baseAreas, requiredFields,
    bounds, railways, sets, counts, expansions, decorGroups, campaignRelays, shoreRoad
  };
}


function validateMissionWaves(input:unknown) {
  const parsed = worldSpec.parse(input);
  const spec = parsed.railTraffic && parsed.landscape === undefined
    ? worldSpec.parse({ ...parsed, landscape: "campaign" }) : parsed;
  validatePortLandscape(spec);
  if (spec.missionLead) {
    const lead = spec.architecture?.forceGroups?.find(group => group.id === spec.missionLead);
    if (!spec.stages || !lead || lead.owner !== 1 || lead.site !== spec.starts[0] ||
        lead.members.length !== 1 || lead.members[0].count !== 1 || lead.members[0].stationary)
      throw Error("WORLD_MISSION_LEAD_REQUIRES_SINGLE_START_UNIT: " + spec.missionLead);
  }
  const escortSites = new Map<string, string>();
  const waveIds = new Set<string>();
  let departure = spec.starts[0];
  for (const stage of spec.stages ?? []) {
    for (const wave of stage.waves ?? []) {
      const mechanic = spec.missionPack?.mechanics.find(m => m.id === stage.mechanic);
      if (!mechanic || wave.afterSeconds >= mechanic.seconds || stage.escortGroup || stage.clearGroup ||
          spec.portLandscape || spec.templeAssault)
        throw Error("WORLD_WAVE_REQUIRES_HOLD_WINDOW: " + wave.id);
      if (waveIds.has(wave.id) || waveIds.size >= 3)
        throw Error("WORLD_DUPLICATE_OR_EXCESS_WAVES: " + wave.id);
      waveIds.add(wave.id);
      const stops = [wave.from, ...wave.through, stage.zone];
      if (new Set(stops).size !== stops.length)
        throw Error("WORLD_WAVE_ROUTE_LOOP: " + wave.id);
      let points = 1;
      for (let i = 1; i < stops.length; i++) {
        const from = stops[i - 1], to = stops[i];
        const road = spec.connections.find(x => x.from === from && x.to === to || x.to === from && x.from === to);
        if (!road) throw Error("WORLD_WAVE_MISSING_ROAD: " + wave.id + "/" + from + "/" + to);
        points += 1 + (road.waypoints?.length ?? 0);
      }
      if (points > 12) throw Error("WORLD_WAVE_TOO_MANY_WAYPOINTS: " + wave.id);
    }
    if (stage.escortGroup) {
      const group = spec.architecture?.forceGroups?.find(g => g.id === stage.escortGroup);
      if (!group || !spec.missionLead || group.id === spec.missionLead || group.owner !== 1 ||
          group.members.length !== 1 || group.members[0].count !== 1 || group.members[0].stationary)
        throw Error("WORLD_ESCORT_REQUIRES_DISTINCT_SINGLE_MOBILE_GROUP: " + stage.id);
      if (stage.clearGroup || (escortSites.get(group.id) ?? group.site) !== departure ||
          (!stage.via?.length && stage.zone === departure))
        throw Error("WORLD_ESCORT_DEPARTURE: " + stage.id + "/" + departure);
      escortSites.set(group.id, stage.zone);
    }
    departure = stage.zone;
    if (!stage.clearGroup) continue;
    const group = spec.architecture?.forceGroups?.find(group => group.id === stage.clearGroup);
    if (!group || group.site !== stage.zone || group.owner <= 1)
      throw Error("WORLD_STAGE_REQUIRES_ENEMY_GROUP_AT_SITE: " + stage.id + "/" + stage.clearGroup);
  }
  if (spec.sideObjectives) {
    if (!spec.missionLead || !spec.stages || spec.portLandscape)
      throw Error("WORLD_SIDE_OBJECTIVES_REQUIRE_STAGED_MISSION");
    const identifiers = new Set(spec.stages.map(stage => stage.id));
    const rewards = new Set<string>();
    for (const objective of spec.sideObjectives) {
      if (identifiers.has(objective.id) || rewards.has(objective.rescueGroup))
        throw Error("WORLD_DUPLICATE_SIDE_OBJECTIVE_OR_REWARD: " + objective.id);
      identifiers.add(objective.id);
      rewards.add(objective.rescueGroup);
      if (objective.after && !spec.stages.slice(0, -1).some(stage => stage.id === objective.after))
        throw Error("WORLD_SIDE_OBJECTIVE_ACTIVATION: " + objective.id);
      const group = spec.architecture?.forceGroups?.find(g => g.id === objective.rescueGroup);
      if (!group || group.site !== objective.zone || group.owner !== 0 || group.resourceLine ||
          group.role !== "reserve" || group.members.some(m => m.stationary))
        throw Error("WORLD_SIDE_OBJECTIVE_REQUIRES_NEUTRAL_SQUAD_AT_SITE: " + objective.id);
    }
  }
  return { spec };
}

function validateRegionalThemes(stageInput: ReturnType<typeof validateMissionWaves>) {
  const { spec } = stageInput;
  if (spec.railways && (spec.mode === "ladder" || spec.sharedPalette || spec.zones.some(zone => zone.tileSet !== "Tarsonis")))
    throw Error("WORLD_RAILWAY_REQUIRES_TARSONIS");
  if (spec.railTraffic && (!spec.railways || spec.mode !== "mission"))
    throw Error("WORLD_TRAIN_SERVICE_REQUIRES_MISSION_RAILWAYS");
  if (spec.railInterchanges && !spec.railTraffic) throw Error("WORLD_RAIL_INTERCHANGES_REQUIRE_TRAFFIC");
  const tarsonisMission = spec.mode === "mission" && spec.landscape === "campaign" &&
    spec.zones.every(zone => zone.tileSet === "Tarsonis");
  const marsaraMission = spec.mode === "mission" && spec.landscape !== "custom" &&
    spec.zones.every(zone => zone.tileSet === "MarSara");
  const agriaMission = spec.mode === "mission" && spec.landscape === "campaign" &&
    spec.zones.every(zone => zone.tileSet === "Agria");
  const redstoneMission = spec.mode === "mission" && spec.landscape === "campaign" &&
    spec.zones.every(zone => zone.tileSet === "Redstone");
  const jungleMission = spec.mode === "mission" && spec.landscape === "campaign" &&
    spec.zones.every(zone => zone.tileSet === "BelShir" && zone.biome === "natural");
  if (spec.districtDrainage && (!tarsonisMission || !spec.railInterchanges || !spec.pools ||
      !spec.fortifiedBases || !spec.railways?.every(r=>r.interception) ||
      spec.zones.some(z=>z.artRole && (z.artRole!=="terran" || !z.commander)) ||
      spec.zones.some(z=>z.commander && (z.artRole!=="terran" || (z.commander==="player")!==spec.starts.includes(z.id))) ||
      !spec.zones.some(z=>z.commander==="player") || !spec.zones.some(z=>z.commander==="opponent")))
    throw Error("WORLD_DISTRICT_MISSION_PROFILE");
  if (!spec.districtDrainage && spec.zones.some(z=>z.commander)) throw Error("WORLD_COMMANDER_REQUIRES_RAIL_DISTRICT");
  if (spec.cityRidges && (!tarsonisMission || !spec.railInterchanges ||
      spec.cityRidges.some(r => r.some(p => p.x >= spec.width || p.y >= spec.height))))
    throw Error("WORLD_CITY_RIDGES_REQUIRE_RAIL_DISTRICT");
  if (spec.pools && !tarsonisMission && !agriaMission && !redstoneMission && !jungleMission && !spec.portLandscape) throw Error("WORLD_POOLS_REQUIRE_SINGLE_CAMPAIGN_TILESET");
  if (!jungleMission && spec.pools?.some(pool => "shape" in pool &&
      (pool.shape === "terraced" || pool.shape === "temple")))
    throw Error("WORLD_TERRACED_POOL_REQUIRES_BELSHIR_MISSION");
  return { spec, jungleMission, marsaraMission, agriaMission, redstoneMission, tarsonisMission };
}

function validateTempleAssault(stageInput: ReturnType<typeof validateRegionalThemes>) {
  const { spec, jungleMission, marsaraMission, agriaMission, redstoneMission, tarsonisMission } = stageInput;
  if (spec.templeAssault) {
    const { targets, reserve, rescue, terrazineCache, precinct, outposts, gateRelays } = spec.templeAssault;
    const zones = new Map(spec.zones.map(zone => [zone.id, zone]));
    const start = zones.get(spec.starts[0]);
    if (!jungleMission || spec.stages || spec.campaignRelays ||
        start?.jungleSite !== "expedition" || !start.jungleBaseSize ||
        spec.pools?.filter(pool => "shape" in pool && pool.shape === "temple").length !== 1)
      throw Error("WORLD_TEMPLE_ASSAULT_REQUIRES_EXPEDITION_AND_TEMPLE");
    const forts = reserve ? [...targets, reserve] : targets;
    if (new Set(forts).size !== forts.length || forts.some(id => {
      const fort = zones.get(id);
      return fort?.jungleSite !== "garrison" || !fort.jungleBaseSize;
    })) throw Error("WORLD_TEMPLE_ASSAULT_REQUIRES_DISTINCT_GARRISONS");
    if (outposts) {
      const pairs = outposts.map(({ from, to }) => [from, to].sort().join("/"));
      if (!precinct || new Set(pairs).size !== pairs.length || outposts.some(({ from, to }) =>
        !spec.connections.some(road => road.kind === "road" &&
          ((road.from === from && road.to === to) || (road.from === to && road.to === from)))))
        throw Error("WORLD_TEMPLE_OUTPOST_REQUIRES_DISTINCT_ROADS");
    }
    if (gateRelays) {
      const { refuge, guarded } = gateRelays;
      if (zones.get(refuge)?.jungleSite !== "ruins" ||
          !outposts?.some(({ from, to }) => (from === guarded.from && to === guarded.to) ||
            (from === guarded.to && to === guarded.from)))
        throw Error("WORLD_TEMPLE_ACCESS_REQUIRES_REFUGE_AND_GUARDED_OUTPOST");
      if (!spec.connections.some(road => road.kind === "road" &&
          ((road.from === spec.starts[0] && road.to === refuge) ||
            (road.to === spec.starts[0] && road.from === refuge))))
        throw Error("WORLD_TEMPLE_REFUGE_REQUIRES_DIRECT_FRIENDLY_ROAD");
    }
    if (rescue && zones.get(rescue)?.jungleSite !== "ruins") throw Error("WORLD_TEMPLE_ASSAULT_RESCUE_NEEDS_RUINS");
    if (terrazineCache && zones.get(terrazineCache)?.jungleSite !== "ruins") throw Error("WORLD_TERRAZINE_CACHE_NEEDS_RUINS");
  }
  return { spec, marsaraMission, agriaMission, redstoneMission, jungleMission, tarsonisMission };
}
