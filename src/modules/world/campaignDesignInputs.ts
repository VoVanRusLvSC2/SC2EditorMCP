import { campaignCatalog } from "./campaignCatalog.js";
import { sceneRole } from "./sceneEvidenceInputs.js";
import { z } from "zod/v4";
import { courtFinish, pocketActors, worldId, worldSize, worldSpec } from "./planInputs.js";
import { missionArchitectureSchema } from "./missionArchitecture.js";
import { sectors } from "./sectors.js";
import { roadFlank } from "./roadReliefInputs.js";
import { missionSideObjectiveSchema, missionWaveSchema } from "../../mission-sdk.js";
const phrase = z.string().trim().min(1).max(170);
const title = z.string().trim().min(1).max(48);
const coord = z.tuple([z.number().finite(), z.number().finite()]);
const zone = worldSpec.shape.zones.element.shape;
const force = missionArchitectureSchema.shape.forceGroups.unwrap().element.shape;
const road = worldSpec.shape.connections.element.shape;
const movement = z.enum(["infantry", "vehicle", "column"]);
const member = z
  .object({ ...force.members.element.shape, plots: z.array(coord).min(1).max(24).optional() })
  .strict();
const group = z
  .object({
    id: worldId,
    purpose: phrase,
    at: coord,
    owner: force.owner,
    role: force.role,
    radius: z.number().min(1).max(24),
    members: z.array(member).min(1).max(12),
    resourceLine: force.resourceLine,
  })
  .strict();
const yard = z
  .object({
    width: z.number().min(10).max(52),
    depth: z.number().min(10).max(48),
    floor: worldId,
    markings: courtFinish.optional(),
    form: z.enum(["apron", "dogleg", "fork"]).default("apron"),
    outline: z.array(coord).min(3).max(32).optional(),
    aisle: z.number().min(3).max(10).default(5),
    clearArea: z.number().positive().optional(),
    workplaces: missionArchitectureSchema.shape.courts.unwrap().element.shape.workplaces,
    floorShare: z.number().gt(0).max(1).optional(),
  })
  .strict();
const site = z
  .object({
    id: worldId,
    title,
    purpose: phrase,
    trace: phrase,
    operationRole: z.enum(["approach", "base", "assault", "exit"]).optional(),
    at: z.union([coord, z.enum(sectorsKeys())]),
    biome: zone.biome,
    tileSet: worldId.optional(),
    landform: zone.landform,
    relief: zone.relief.optional(),
    material: zone.materials,
    dressing: z
      .object({
        actors: z.array(worldId).min(1).max(128),
        density: zone.density,
        clusters: z
          .array(
            z
              .object({
                at: coord,
                radius: z.number().min(4).max(24),
                actors: pocketActors.optional(),
                understory: z.literal(true).optional(),
              })
              .strict()
              .refine((cluster) => !cluster.understory || !!cluster.actors, "Understory needs actors"),
          )
          .min(1)
          .max(12),
      })
      .strict()
      .optional(),
    surfaces: zone.landscapeScene.unwrap().shape.surfaces,
    landmark: zone.landmark,
    decor: zone.decorGroups,
    facility: zone.facility,
    artRole: zone.artRole,
    viewLight: phrase.optional(),
    lights: z
      .array(missionArchitectureSchema.shape.localLights.unwrap().element.extend({ at: coord }))
      .min(1)
      .max(4)
      .optional(),
    yard: yard.optional(),
    groups: z.array(group).max(12).default([]),
  })
  .strict();
function sectorsKeys(): [keyof typeof sectors, ...(keyof typeof sectors)[]] {
  return Object.keys(sectors) as [keyof typeof sectors, ...(keyof typeof sectors)[]];
}
const task = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reach") }).strict(),
  z
    .object({
      kind: z.literal("hold"),
      seconds: z.number().int().min(2).max(600),
      waves: z.array(missionWaveSchema).min(1).max(3).optional(),
    })
    .strict(),
  z.object({ kind: z.literal("clear"), group: worldId }).strict(),
  z.object({ kind: z.literal("escort"), group: worldId }).strict(),
]);
const beat = z
  .object({
    id: worldId,
    title,
    site: worldId,
    through: z.array(worldId).max(16).default([]),
    task,
    why: phrase,
    outcome: phrase,
    risk: z.number().int().min(0).max(3).default(1),
    radius: z.number().min(1).max(12).default(4),
    width: road.width.optional(),
  })
  .strict();
const link = z
  .object({
    from: worldId,
    to: worldId,
    why: phrase,
    bends: z.array(coord).max(8).optional(),
    flanks: z.array(roadFlank).max(4).optional(),
    width: road.width.optional(),
    kind: road.kind.default("road"),
    pavement: road.pavement,
    role: missionArchitectureSchema.shape.routes.unwrap().element.shape.role.default("main"),
    risk: z.number().int().min(0).max(3).default(0),
    reward: phrase.optional(),
  })
  .strict();
export const campaignDesign = z
  .object({
    version: z.literal(1),
    name: worldSpec.shape.name,
    goal: phrase,
    compositionSearch: z
      .object({
        catalog: campaignCatalog.optional(),
        mode: z.enum(["fast", "explore"]).default("explore"),
        inferSurroundings: z.literal(true).optional(),
        attempts: z.number().int().min(1).max(16).default(6),
        budgetMs: z.number().int().positive().max(3600000).optional(),
        eventStudy: z
          .string()
          .regex(/^[a-z0-9_]{1,48}$/)
          .optional(),
        concepts: z.number().int().min(1).max(3).optional(),
        previousPlanIds: z
          .array(z.string().regex(/^[0-9a-f]{64}$/))
          .max(32)
          .optional(),
        minimumDifference: z.number().min(0.01).max(1).optional(),
        optionalLinks: z.array(link).max(4).optional(),
        excludeStructures: z
          .array(z.string().regex(/^[0-9a-f]{64}$/))
          .max(512)
          .optional(),
        sites: z.record(
          worldId,
          z
            .object({
              role: sceneRole,
              surroundings: z
                .enum(["woodland", "buffer", "service", "settlement", "pasture"])
                .optional(),
              vary: z
                .array(
                  z.enum([
                    "form",
                    "proportions",
                    "clusters",
                    "approach",
                    "stations",
                    "landform",
                    "frontage",
                    "landmark",
                    "landmarkSide",
                  ]),
                )
                .max(9)
                .default([])
                .refine(
                  (v) => !v.includes("landmarkSide") || v.includes("landmark"),
                  "landmarkSide requires landmark freedom",
                ),
              reference: z
                .object({
                  mission: z.string().regex(/^[a-z0-9_]{1,48}$/),
                  revision: z.string().regex(/^[a-f0-9]{64}$/),
                })
                .strict()
                .optional(),
              rule: z
                .object({
                  source: phrase,
                  revision: z.string().regex(/^[a-f0-9]{64}$/),
                  widthDepthRatio: z.number().min(0.4).max(2.5),
                  required: z.boolean().default(false),
                })
                .strict()
                .optional(),
            })
            .strict(),
        ),
      })
      .strict()
      .optional(),
    size: z.tuple([worldSize, worldSize]),
    tileSet: worldId,
    material: zone.materials,
    mainPavement: road.pavement,
    facings: worldSpec.shape.missionPack.unwrap().shape.facings.default([]),
    start: worldId,
    lead: worldId.optional(),
    sites: z.array(site).min(2).max(16),
    beats: z.array(beat).min(1).max(9),
    sideObjectives: z
      .array(
        missionSideObjectiveSchema.omit({ zone: true }).extend({
          site: worldId,
          through: z.array(worldId).max(4).default([]),
          reward: phrase,
        }),
      )
      .max(3)
      .default([]),
    roads: z.array(link).max(48).default([]),
    profiles: z.array(movement).min(1).max(3).default(["infantry"]),
    bounds: worldSpec.shape.playableBounds,
    dependencies: worldSpec.shape.dependencies,
    terrain: worldSpec.shape.siteContours,
    pools: worldSpec.shape.pools,
    reliefDressing: worldSpec.shape.reliefDressing,
    baseCliffs: missionArchitectureSchema.shape.baseCliffs,
    decorBudget: worldSpec.shape.decorBudget,
    playerColors: missionArchitectureSchema.shape.playerColors,
  })
  .strict();
export { title, zone, road, group, yard, site, task, beat, link };
