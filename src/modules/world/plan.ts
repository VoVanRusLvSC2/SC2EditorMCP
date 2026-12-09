import { railCampaignBrief, railCampaignSpec } from "./railCampaign.js";
import type { TerrainArea } from "../terrain/types.js";
import { fitRuralMeander } from "./ruralMeanders.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { missionPackSchema, missionSideObjectiveSchema, missionStageSchema } from "../../mission-sdk.js";
import { bindMissionStages } from "./stages.js";
import { createHash } from "node:crypto";
import * as z from "zod/v4";
import { planPortDrains, planPortFloors, portLandscapeSchema, validatePortCirculation, validatePortLandscape } from "./portLandscape.js";
import { resolvePortCells } from "./portCells.js";
import { validatePortFrontages } from "./portFrontages.js";
import { validatePortDistrictAccess } from "./portDistricts.js";
import { planPortShorePassages } from "./portShorePassages.js";
import { validatePortSurfaceWorks, valhallaFloorObjectsSchema } from "./portSurfaceWorks.js";
import { dependencySchema } from "../document/schemas.js";
import { valueNoise } from "../terrain/geometry.js";
import { campaignPool, campaignPoolShape } from "./campaignPools.js";
import { fortifiedAccessSchema } from "./fortifiedAccess.js";
import { planDefenseSkeleton, worldDefenseBrief, zergBaseRole } from "./defenseLayout.js";
import { marsaraSiteRole } from "./marsaraArt.js";
import { worldFacility } from "./facility.js";
import { doodadTintSchema } from "../placement/decorationSchemas.js";
import { sharedTerrainId } from "./palettes.js";
import { agriaFarmTarget, planAgriaPlots, type FarmPlot } from "./agriaPlanting.js";
import { fitShoreRoad } from "./shoreRoad.js";
import { fitMassifAroundFields, fitRegionalMassif } from "./regionalMassif.js";
import type { Point2 } from "../terrain/types.js";
import { planRailInterchanges } from "./railInterchanges.js";
import { planRailways, railDistance, railClearWidth } from "./railways.js";
import { planFreightArchitecture } from "./freightArchitecture.js";
import { planMarSaraWorkYards } from "./workYards.js";
import { missionArchitectureSchema, resolveArchitecture } from "./missionArchitecture.js";
import { landscapeScene } from "./landscapeSemantics.js";

export const worldId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
export const worldSize = z.number().int().min(64).max(256).multipleOf(8);
const id = worldId;
const campaignRelay = z.union([
  id,
  z.object({
    id,
    holdSeconds: z.number().int().min(1).max(90).optional(),
    defenders: z.array(z.enum(["Zergling", "Roach", "Hydralisk"])).min(1).max(8).optional(),
    captureGarrison: z.literal(true).optional(),
    reinforcements: z.array(z.enum(["Marine", "Medic", "Firebat"])).min(1).max(8).optional(),
  }).strict(),
]);
const mapPoint = z
  .object({
    x: z.number().int().min(4).max(252),
    y: z.number().int().min(4).max(252),
  })
  .strict();
export const cliffEdgePattern = z.object({
  actors: z.array(id).min(1).max(8),
  spacing: z.number().min(3).max(16),
  inset: z.number().min(1.5).max(9),
  scale: z.number().min(0.35).max(1.5).default(1),
}).strict();
const decorGroup = z.object({
  id,
  placement: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("anchor"),
      offset: z.object({ x: z.number().min(-32).max(32), y: z.number().min(-32).max(32) }).strict()
        .default({ x: 0, y: 0 }),
      heading: z.number().min(-360).max(360).default(0),
    }).strict(),
    z.object({
      kind: z.literal("relative"),
      target: id,
      side: z.enum(["front", "back", "left", "right"]),
      distance: z.number().min(1).max(48),
      facing: z.enum(["match", "toward", "away"]).default("match"),
    }).strict(),
  ]),
  formation: z.enum(["row", "grid", "run"]).default("row"),
  material: id.optional(),
  gap: z.number().min(0).max(6).default(0.5),
  tolerance: z.number().min(0).max(8).default(2),
  members: z.array(z.object({
    actor: id,
    variation: z.number().int().min(0).max(127).default(0),
    count: z.number().int().min(1).max(12).default(1),
    alignLongAxis: z.boolean().optional(),
    rotationOffset: z.number().min(-360).max(360).default(0),
  }).strict()).min(1).max(8),
}).strict();
const edgeRun = z
  .object({
    points: z.array(mapPoint).min(2).max(12),
    actor: id,
    spacing: z.number().min(1.5).max(10),
    height: z.number().min(0.15).max(9),
    depth: z.number().min(0.5).max(10),
    roughness: z.number().min(0).max(1).optional(),
    ledge: z.number().int().min(-16).max(16).optional(),
    blocking: z.literal(true).optional(),
    gateClearance: z.number().min(0.5).max(5).optional(),
  })
  .strict().refine(run => run.gateClearance === undefined || (run.blocking && !run.ledge),
    "Gates require a blocking wall on the existing terrain");
const zoneSpec = z
  .object({
    id,
    biome: z.enum(["natural", "engineered"]),
    tileSet: id,
    style: id.optional(),
    artRole: marsaraSiteRole.optional(),
    commander: z.enum(["player","opponent"]).optional(),
    jungleSite: z.enum(["expedition", "ruins", "sanctuary", "garrison"]).optional(),
    jungleBaseSize: z.object({
      width: z.number().int().min(24).max(48).multipleOf(4),
      depth: z.number().int().min(24).max(48).multipleOf(4),
    }).strict().optional(),
    zergBase: zergBaseRole.optional(),
    zergGarrison: z.literal(true).optional(),
    zergEconomy: z.literal(true).optional(),
    defensePost: z.literal(true).optional(),
    anchor: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict(),
    areaBlocks: z
      .object({ min: z.number().int().positive(), max: z.number().int().positive() })
      .strict()
      .optional(),
    influence: z.number().min(0.5).max(2).default(1),
    relief: z.number().min(0).max(1.5).default(0.6),
    landform: z.enum(["plain", "hill", "basin", "ravine", "massif"]).optional(),
    terrainOnly: z.literal(true).optional(),
    materials: z
      .object({
        ground: id.optional(),
        road: id.optional(),
        roadEdge: id.optional(),
        trim: id.optional(),
        scatter: z.array(id).min(1).max(8).optional(),
        continuousGround: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    walls: z.boolean().optional(),
    room: z
      .object({
        width: z.number().int().min(10).max(60).multipleOf(2),
        height: z.number().int().min(10).max(60).multipleOf(2),
        floor: id,
        trim: id.optional(),
        doorActor: id.optional(),
      })
      .strict()
      .optional(),
    wallActor: id.optional(),
    facility: worldFacility.optional(),
    farmPlot: z.object({
      radius: z.number().int().min(6).max(12),
    }).strict().optional(),
    composition: z
      .object({
        edges: z.array(edgeRun).max(16).default([]),
        pockets: z
          .array(
            z
              .object({
                center: mapPoint,
                radius: z.number().min(4).max(24),
                actors: z.array(id).min(1).max(32).optional(),
                count: z.number().int().min(2).max(80).optional(),
                material: id.optional(),
                paint: z.literal(true).optional(),
                deck: z.object({
                  length: z.number().min(8).max(56),
                  width: z.number().min(5).max(28),
                  trim: id,
                  focalActors: z.array(id).min(1).max(6),
                }).strict().optional(),
                facing: z.number().min(-360).max(360).optional(),
              })
              .strict()
              .refine(pocket => !pocket.paint || pocket.material, "Painted pockets require a material")
              .refine(pocket => !pocket.count || pocket.actors, "Dressed pockets require an actor palette")
              .refine(pocket => !pocket.deck || pocket.count && pocket.paint && pocket.facing !== undefined,
                "A work deck requires a bearing, material and dressing"),
          )
          .min(1)
          .max(12),
        pavingRadius: z.number().min(5).max(22).optional(),
        pavingTexture: id.optional(),
      })
      .strict()
      .optional(),
    landmark: z
      .object({
        actor: id,
        faceZone: id.optional(),
        variation: z.number().int().min(0).max(127).optional(),
        offset: z
          .object({ x: z.number().min(-20).max(20), y: z.number().min(-20).max(20) })
          .strict(),
      })
      .strict()
      .optional(),
    actors: z.array(id).max(128).default([]),
    decorTints: z.record(id, doodadTintSchema).refine(value => Object.keys(value).length <= 128).optional(),
    decorGroups: z.array(decorGroup).min(1).max(16).optional(),
    landscapeScene: landscapeScene.optional(),
    distinctActors: z.number().int().min(0).max(64).default(0),
    density: z.number().min(0).max(1).default(0.3),
  })
  .strict();
const edge = z
  .object({
    model: id.optional(),
    bankBoundary: z.boolean().default(false),
    bankStart: z.number().int().min(8).max(240).multipleOf(8).optional(),
    raisedBank: z.boolean().optional(),
    bankRise: z.number().int().min(1).max(2).optional(),
    bankWallActor: id.optional(),
    bankLift: z.number().min(0).max(1.5).optional(),
    bankCliffActors: z.array(id).min(1).max(4).optional(),
    shoreline: z
      .object({
        reach: z.number().min(6).max(23),
        naturalRock: id,
        builtRock: id,
        rockActors: z.array(id).min(1).max(4),
      })
      .strict()
      .optional(),
    trail: z
      .array(
        z
          .object({
            at: z.number().min(0).max(1),
            width: z.number().min(2).max(16),
          })
          .strict(),
      )
      .min(2)
      .max(10)
      .optional(),
    waypoints: z.array(mapPoint).max(8).optional(),
    pavement: z.object({
      floor: id,
      trim: id,
      shoulder: z.number().min(.5).max(5),
    }).strict().optional(),
    markings: z.array(z.object({
      variation: z.number().int().min(0).max(127),
      material: id,
      spacing: z.number().min(2).max(12),
      offset: z.number().min(-5).max(5).default(0),
      start: z.number().min(0.01).max(0.98),
      end: z.number().min(0.02).max(0.99),
      rotationOffset: z.number().min(-360).max(360).default(0),
    }).strict().refine(run => run.start < run.end, "Markings require an increasing interval")).min(1).max(4).optional(),
    from: id,
    to: id,
    central:z.literal(true).optional(),
    surfaceClass: z.enum(["main", "service", "trail"]).optional(),
    stoneRoad: z.literal(true).optional(),
    kind: z.enum(["road", "door", "bridge", "passage"]),
    width: z.number().min(3).max(12).default(5),
  })
  .strict();
const decorTargetSchema = z.number().int().min(100).max(5000);
const referenceDensitySchema = z.object({
  width: z.number().int().min(1).max(256),
  height: z.number().int().min(1).max(256),
  doodads: z.number().int().positive(),
}).strict();

export const railwaySchema = z.object({
  id,
  interception: z.object({ zone: id, approach: z.enum(["depot", "high-cut", "quayside"]) }).strict().optional(),
  points: z.array(z.object({ x: z.number().min(2).max(254), y: z.number().min(2).max(254) }).strict()).min(2).max(24),
}).strict();

export const worldSpec = z
  .object({
    version: z.literal(1),
    name: z.string().trim().min(1).max(160),
    mode: z.enum(["mission", "ladder", "arcade"]),
    seed: z.number().int().nonnegative().max(0x7fffffff),
    width: worldSize,
    height: worldSize,
    architecture: missionArchitectureSchema.optional(),
    siteContours: z.array(z.object({
      id, zone: id, purpose: z.string().trim().min(1).max(170),
      points: z.array(mapPoint).min(3).max(32),
      cliffLevel: z.union([z.literal(0), z.literal(2), z.literal(3)]).optional(),
      cliff: id.optional(),
      dressing: z.object({
        edge: z.array(mapPoint).min(2).max(12),
        upperSide: z.enum(["left", "right"]),
        pattern: cliffEdgePattern,
      }).strict().optional(),
      terrace: id.optional(),
      joins: z.array(id).max(4).optional(),
      material: id,
      edgeBlend: z.number().min(0).max(4).default(1.5),
      strength: z.number().gt(0).max(1).optional(),
      grade: z.object({ offset: z.number().min(-2).max(3), feather: z.number().min(2).max(12) }).strict().optional(),
    }).strict().refine(contour => !contour.cliff || contour.cliffLevel !== undefined,
      "A cliff type requires a tier").refine(contour => !contour.dressing || contour.cliffLevel !== undefined,
      "Edge dressing requires a cliff tier").refine(contour => !contour.terrace || contour.cliffLevel === 3 && !contour.grade,
      "A terrace rim requires tier 3 and cannot carry a separate grade")).min(1).max(80).optional(),
    valhallaFloorObjects: valhallaFloorObjectsSchema.optional(),
    reliefDressing: z.object({
      large: z.array(id).min(1).max(8),
      small: z.array(id).min(1).max(8),
      limit: z.number().int().min(20).max(1000),
    }).strict().optional(),
    fortifiedBases: z.boolean().optional(),
    fortifiedAccess: fortifiedAccessSchema.optional(),
    landscape: z.enum(["campaign", "custom"]).optional(),
    portLandscape: z.lazy(() => portLandscapeSchema).optional(),
    pools: z.array(campaignPool).min(1).max(9).optional(),
    shoreRoads: z.literal(true).optional(),
    decorTarget: decorTargetSchema.optional(),
    referenceDensity: referenceDensitySchema.optional(),
    playableBounds: z.object({
      left: z.number().int().min(0), bottom: z.number().int().min(0),
      right: z.number().int().positive(), top: z.number().int().positive(),
    }).strict().optional(),
    sharedPalette: z.array(z.object({id, tileSet: id}).strict()).min(1).max(8)
      .refine((slots) => new Set(slots.map((slot) => slot.id)).size === slots.length, "Duplicate terrain textures")
      .optional(),
    blendNaturalBoundaries: z.literal(true).optional(),
    decorReference: id.optional(),
    decorBudget: z
      .object({ min: z.number().int().min(38).max(65), max: z.number().int().min(38).max(65) })
      .strict()
      .refine((b) => b.min <= b.max)
      .optional(),
    zones: z.array(zoneSpec).min(1).max(32),
    connections: z.array(edge).max(96),
    districtDrainage: z.enum(["dry","flooded"]).optional(),
    cityRidges: z.array(z.array(mapPoint).min(3).max(32)).min(1).max(20).optional(),
    railways: z.array(railwaySchema).min(1).max(8).optional(),
    railTraffic: z.literal(true).optional(),
    railInterchanges: z.literal(true).optional(),
    missionPack: missionPackSchema.optional(),
    stages: z.array(missionStageSchema).min(1).max(24).optional(),
    sideObjectives: z.array(missionSideObjectiveSchema).min(1).max(3).optional(),
    missionLead: id.optional(),
    starts: z.array(id).min(1).max(2),
    objective: id.optional(),
    campaignRelays: z.array(campaignRelay).min(2).max(4).optional(),
    templeAssault: z.object({
      targets: z.array(id).min(2).max(4),
      reserve: id.optional(),
      rescue: id.optional(),
      terrazineCache: id.optional(),
      precinct: z.literal(true).optional(),
      outposts: z.array(z.object({ from: id, to: id }).strict()).min(2).max(4).optional(),
      gateRelays: z.object({
        refuge: id,
        guarded: z.object({ from: id, to: id }).strict(),
        seconds: z.number().int().min(5).max(30).default(8),
      }).strict().optional(),
      holdSeconds: z.number().int().min(20).max(180).default(45),
      waveSeconds: z.number().int().min(25).max(180).default(55),
      waveCount: z.number().int().min(1).max(12).default(7),
    }).strict().optional(),
    dependencies: dependencySchema.optional(),
  })
  .strict();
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
export const worldPlanInput = z.union([worldSpec, railCampaignBrief]);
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

export function smoothstep(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function measureRoute(points: Point2[]) {
  let length = 0;
  const segments = points.slice(1).map((to, i) => {
    const from = points[i], dx = to.x - from.x, dy = to.y - from.y;
    const segment = { from, dx, dy, length: Math.hypot(dx, dy), offset: length };
    length += segment.length;
    return segment;
  });
  return { points, segments, length };
}

export interface RouteFootprint {
  halfWidth: number;
  along: number;
}

export interface MeasuredWorldRoute {
  width: number;
  length: number;
  segments: ReturnType<typeof measureRoute>["segments"];
  trail?: { at: number; width: number }[];
}

export function routeEdgeDistance(
  point: { x: number; y: number },
  route: MeasuredWorldRoute,
  footprint?: RouteFootprint,
) {
  let distance = Infinity;
  let along = 0;
  for (const { from, dx, dy, length, offset } of route.segments) {
    const x = point.x - from.x,
      y = point.y - from.y;
    const t = Math.max(0, Math.min(length, (x * dx + y * dy) / length));
    const current = Math.hypot(x - (t * dx) / length, y - (t * dy) / length);
    if (current >= distance) continue;
    distance = current;
    along = offset + t;
  }
  let halfWidth = route.width / 2;
  if (route.trail) {
    const at = along / route.length;
    const index = Math.max(1, route.trail.findIndex(knot => knot.at >= at));
    const a = route.trail[index - 1], b = route.trail[index];
    halfWidth = (a.width + (b.width - a.width) * smoothstep((at - a.at) / (b.at - a.at))) / 2;
  }
  if (footprint) {
    footprint.halfWidth = halfWidth;
    footprint.along = along;
  }
  return distance - halfWidth;
}

export function bridgeAxis(points: { x: number; y: number }[], bankStart?: number) {
  const [a, b] = points;
  const alongY = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x);
  const start = bankStart ?? Math.floor(((alongY ? a.y + b.y : a.x + b.x) / 2 - 4) / 8) * 8;
  return { alongY, start };
}

export function seedFor(seed: number, key: string) {
  return createHash("sha256")
    .update(seed + "/" + key)
    .digest()
    .readInt32LE();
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

export function insidePlayableBounds(bounds: WorldSpec["playableBounds"], point: { x: number; y: number }) {
  return !bounds || (point.x >= bounds.left && point.x < bounds.right &&
    point.y >= bounds.bottom && point.y < bounds.top);
}

export function planWorld(spec: WorldSpec, fitRegionalTerrain = true) {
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
      for (const pocket of zone.composition.pockets)
        if (!inBounds(pocket.center))
          throw Error("WORLD_COMPOSITION_POCKET_OUT_OF_BOUNDS: " + zone.id);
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
    if (complete.has(group.id)) return;
    if (visiting.has(group.id)) throw Error("WORLD_DECOR_GROUP_CYCLE: " + group.id);
    visiting.add(group.id);
    if (group.placement.kind === "relative") {
      const parent = groupById.get(group.placement.target);
      if (!parent) throw Error("WORLD_UNKNOWN_DECOR_GROUP_TARGET: " + group.placement.target);
      orderGroup(parent);
    }
    visiting.delete(group.id);
    complete.add(group.id);
    decorGroups.push(group);
  }
  for (const group of groups) orderGroup(group);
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
