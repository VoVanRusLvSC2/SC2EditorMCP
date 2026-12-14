import { railCampaignBrief } from "./railCampaign.js";
import {
  missionPackSchema,
  missionSideObjectiveSchema,
  missionStageSchema,
} from "../../mission-sdk.js";
import * as z from "zod/v4";
import { portLandscapeSchema } from "./portLandscapeInputs.js";
import { valhallaFloorObjectsSchema } from "./portSurfaceWorksInputs.js";
import { dependencySchema } from "../../core/formats/documentSchemas.js";
import { campaignPool } from "./campaignPools.js";
import { fortifiedAccessSchema } from "./fortifiedAccess.js";
import { barracksAddon, zergBaseRole } from "./defenseLayoutInputs.js";
import { marsaraSiteRole } from "./marsaraArt.js";
import { worldFacility } from "./facilityInputs.js";
import { doodadTintSchema } from "../placement/decorationSchemas.js";
import { missionArchitectureSchema } from "./missionArchitectureInputs.js";
import { landscapeScene } from "./landscapeSemanticsInputs.js";
import { edgePattern } from "./edgeDressing.js";
export const worldId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
export const worldSize = z.number().int().min(64).max(256).multipleOf(8);
const id = worldId;
const campaignRelay = z.union([
  id,
  z
    .object({
      id,
      holdSeconds: z.number().int().min(1).max(90).optional(),
      defenders: z
        .array(z.enum(["Zergling", "Roach", "Hydralisk"]))
        .min(1)
        .max(8)
        .optional(),
      captureGarrison: z.literal(true).optional(),
      reinforcements: z
        .array(z.enum(["Marine", "Medic", "Firebat"]))
        .min(1)
        .max(8)
        .optional(),
    })
    .strict(),
]);
const mapPoint = z
  .object({
    x: z.number().int().min(4).max(252),
    y: z.number().int().min(4).max(252),
  })
  .strict();
const decorGroup = z
  .object({
    id,
    afterDressing: z.literal(true).optional(),
    placement: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("anchor"),
          offset: z
            .object({ x: z.number().min(-32).max(32), y: z.number().min(-32).max(32) })
            .strict()
            .default({ x: 0, y: 0 }),
          heading: z.number().min(-360).max(360).default(0),
        })
        .strict(),
      z
        .object({
          kind: z.literal("relative"),
          target: id,
          side: z.enum(["front", "back", "left", "right"]),
          distance: z.number().min(1).max(48),
          facing: z.enum(["match", "toward", "away"]).default("match"),
        })
        .strict(),
    ]),
    formation: z.enum(["row", "grid", "run"]).default("row"),
    material: id.optional(),
    gap: z.number().min(0).max(6).default(0.5),
    minPivotDistance: z.number().positive().max(6).optional(),
    tolerance: z.number().min(0).max(8).default(2),
    members: z
      .array(
        z
          .object({
            actor: id,
            variation: z.number().int().min(0).max(127).default(0),
            count: z.number().int().min(1).max(12).default(1),
            alignLongAxis: z.boolean().optional(),
            rotationOffset: z.number().min(-360).max(360).default(0),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();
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
  .strict()
  .refine(
    (run) => run.gateClearance === undefined || (run.blocking && !run.ledge),
    "Gates require a blocking wall on the existing terrain",
  );
export const courtFinish = z.enum(["safety", "freight", "landing"]);
export const pocketActors = z.array(id).min(1).max(32);
const zoneSpec = z
  .object({
    id,
    biome: z.enum(["natural", "engineered"]),
    tileSet: id,
    style: id.optional(),
    artRole: marsaraSiteRole.optional(),
    commander: z.enum(["player", "opponent"]).optional(),
    jungleSite: z.enum(["expedition", "ruins", "sanctuary", "garrison"]).optional(),
    jungleBaseSize: z
      .object({
        width: z.number().int().min(24).max(48).multipleOf(4),
        depth: z.number().int().min(24).max(48).multipleOf(4),
      })
      .strict()
      .optional(),
    supportLayout: z.enum(["vary", "complete"]).optional(),
    barracksAddon: barracksAddon.optional(),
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
    farmPlot: z
      .object({
        radius: z.number().int().min(6).max(12),
      })
      .strict()
      .optional(),
    composition: z
      .object({
        edges: z.array(edgeRun).max(16).default([]),
        pockets: z
          .array(
            z
              .object({
                center: mapPoint,
                radius: z.number().min(4).max(24),
                actors: pocketActors.optional(),
                understory: z.literal(true).optional(),
                count: z.number().int().min(2).max(80).optional(),
                material: id.optional(),
                paint: z.literal(true).optional(),
                deck: z
                  .object({
                    length: z.number().min(8).max(56),
                    width: z.number().min(5).max(28),
                    trim: id,
                    focalActors: z.array(id).min(1).max(6),
                  })
                  .strict()
                  .optional(),
                facing: z.number().min(-360).max(360).optional(),
              })
              .strict()
              .refine(
                (pocket) => !pocket.understory || (pocket.actors && !pocket.paint && !pocket.count),
                "Understory requires an explicit palette without paint or fixed counts",
              )
              .refine(
                (pocket) => !pocket.paint || pocket.material,
                "Painted pockets require a material",
              )
              .refine(
                (pocket) => !pocket.count || pocket.actors,
                "Dressed pockets require an actor palette",
              )
              .refine(
                (pocket) =>
                  !pocket.deck || (pocket.count && pocket.paint && pocket.facing !== undefined),
                "A work deck requires a bearing, material and dressing",
              ),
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
    decorTints: z
      .record(id, doodadTintSchema)
      .refine((value) => Object.keys(value).length <= 128)
      .optional(),
    courtMarkings: z.union([z.literal(true), courtFinish]).optional(),
    holdApron: z.union([z.literal(true), z.literal("rim")]).optional(),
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
    pavement: z
      .object({
        floor: id,
        trim: id,
        shoulder: z.number().min(0.5).max(5),
      })
      .strict()
      .optional(),
    markings: z
      .array(
        z
          .object({
            variation: z.number().int().min(0).max(127),
            material: id,
            spacing: z.number().min(2).max(12),
            offset: z.number().min(-5).max(5).default(0),
            start: z.number().min(0.01).max(0.98),
            end: z.number().min(0.02).max(0.99),
            rotationOffset: z.number().min(-360).max(360).default(0),
          })
          .strict()
          .refine((run) => run.start < run.end, "Markings require an increasing interval"),
      )
      .min(1)
      .max(4)
      .optional(),
    from: id,
    to: id,
    central: z.literal(true).optional(),
    surfaceClass: z.enum(["main", "service", "trail"]).optional(),
    stoneRoad: z.literal(true).optional(),
    kind: z.enum(["road", "door", "bridge", "passage"]),
    width: z.number().min(3).max(12).default(5),
  })
  .strict();
const decorTargetSchema = z.number().int().min(100).max(5000);
const referenceDensitySchema = z
  .object({
    width: z.number().int().min(1).max(256),
    height: z.number().int().min(1).max(256),
    doodads: z.number().int().positive(),
  })
  .strict();
export const railwaySchema = z
  .object({
    id,
    interception: z
      .object({ zone: id, approach: z.enum(["depot", "high-cut", "quayside"]) })
      .strict()
      .optional(),
    points: z
      .array(z.object({ x: z.number().min(2).max(254), y: z.number().min(2).max(254) }).strict())
      .min(2)
      .max(24),
  })
  .strict();
export const worldSpec = z
  .object({
    version: z.literal(1),
    name: z.string().trim().min(1).max(160),
    mode: z.enum(["mission", "ladder", "arcade"]),
    seed: z.number().int().nonnegative().max(0x7fffffff),
    width: worldSize,
    height: worldSize,
    architecture: missionArchitectureSchema.optional(),
    siteContours: z
      .array(
        z
          .object({
            id,
            zone: id,
            purpose: z.string().trim().min(1).max(170),
            points: z.array(mapPoint).min(3).max(32),
            cliffLevel: z.union([z.literal(0), z.literal(2), z.literal(3)]).optional(),
            cliff: id.optional(),
            dressing: z
              .object({
                edge: z.array(mapPoint).min(2).max(12),
                upperSide: z.enum(["left", "right"]),
                pattern: edgePattern,
              })
              .strict()
              .optional(),
            terrace: id.optional(),
            joins: z.array(id).max(4).optional(),
            material: id,
            edgeBlend: z.number().min(0).max(4).default(1.5),
            strength: z.number().gt(0).max(1).optional(),
            grade: z
              .object({ offset: z.number().min(-2).max(3), feather: z.number().min(2).max(12) })
              .strict()
              .optional(),
          })
          .strict()
          .refine(
            (contour) => !contour.cliff || contour.cliffLevel !== undefined,
            "A cliff type requires a tier",
          )
          .refine(
            (contour) => !contour.dressing || contour.cliffLevel !== undefined,
            "Edge dressing requires a cliff tier",
          )
          .refine(
            (contour) => !contour.terrace || (contour.cliffLevel === 3 && !contour.grade),
            "A terrace rim requires tier 3 and cannot carry a separate grade",
          ),
      )
      .min(1)
      .max(80)
      .optional(),
    valhallaFloorObjects: valhallaFloorObjectsSchema.optional(),
    reliefDressing: z
      .object({
        large: z.array(id).min(1).max(8),
        small: z.array(id).min(1).max(8),
        limit: z.number().int().min(20).max(1000),
      })
      .strict()
      .optional(),
    fortifiedBases: z.boolean().optional(),
    fortifiedAccess: fortifiedAccessSchema.optional(),
    landscape: z.enum(["campaign", "custom"]).optional(),
    portLandscape: z.lazy(() => portLandscapeSchema).optional(),
    pools: z.array(campaignPool).min(1).max(9).optional(),
    shoreRoads: z.literal(true).optional(),
    decorTarget: decorTargetSchema.optional(),
    referenceDensity: referenceDensitySchema.optional(),
    playableBounds: z
      .object({
        left: z.number().int().min(0),
        bottom: z.number().int().min(0),
        right: z.number().int().positive(),
        top: z.number().int().positive(),
      })
      .strict()
      .optional(),
    sharedPalette: z
      .array(z.object({ id, tileSet: id }).strict())
      .min(1)
      .max(8)
      .refine(
        (slots) => new Set(slots.map((slot) => slot.id)).size === slots.length,
        "Duplicate terrain textures",
      )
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
    districtDrainage: z.enum(["dry", "flooded"]).optional(),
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
    templeAssault: z
      .object({
        targets: z.array(id).min(2).max(4),
        reserve: id.optional(),
        rescue: id.optional(),
        terrazineCache: id.optional(),
        precinct: z.literal(true).optional(),
        outposts: z
          .array(z.object({ from: id, to: id }).strict())
          .min(2)
          .max(4)
          .optional(),
        gateRelays: z
          .object({
            refuge: id,
            guarded: z.object({ from: id, to: id }).strict(),
            seconds: z.number().int().min(5).max(30).default(8),
          })
          .strict()
          .optional(),
        holdSeconds: z.number().int().min(20).max(180).default(45),
        waveSeconds: z.number().int().min(25).max(180).default(55),
        waveCount: z.number().int().min(1).max(12).default(7),
      })
      .strict()
      .optional(),
    dependencies: dependencySchema.optional(),
  })
  .strict();
export const worldPlanInput = z.union([worldSpec, railCampaignBrief]);
export { id, zoneSpec, edge, decorTargetSchema };
