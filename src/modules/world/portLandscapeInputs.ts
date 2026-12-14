import * as z from "zod/v4";
import { portCellPlanSchema } from "./portCellsInputs.js";
import { portFrontagesSchema } from "./portFrontagesInputs.js";
import { portDistrictsSchema } from "./portDistrictsInputs.js";
import { portFinishingSchema } from "./portFinishingInputs.js";
import { portShorePassagesSchema } from "./portShorePassagesInputs.js";
import { portSurfaceWorksSchema } from "./portSurfaceWorksInputs.js";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
const outline = z.array(point).min(4).max(28);
const portRole = z.enum([
  "arrival",
  "exchange",
  "customs",
  "mining",
  "breaking",
  "pumping",
  "utility",
  "scrap",
  "shore",
  "rim",
]);
const industry = z.enum(["drydock", "foundry", "tankFarm", "sorter", "warehouse"]);
const portFloor = z
  .object({
    role: portRole,
    zone: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
      .optional(),
    outline,
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    uniformFinish: z.enum(["Tiles", "Grating", "Mesh", "Dirt"]).optional(),
    rock: z.literal(true).optional(),
    industry: industry.optional(),
    sceneryOnly: z.literal(true).optional(),
    machinery: point.optional(),
    props: z.array(point).max(14).default([]),
    ramps: z
      .array(
        z
          .object({
            center: point,
            direction: z.enum(["north", "east", "south", "west"]),
          })
          .strict(),
      )
      .max(4)
      .default([]),
  })
  .strict();
export const portLandscapeSchema = z
  .object({
    floors: z.array(portFloor).min(6).max(32),
    articulatedYards: z.literal(true).optional(),
    referenceDoodads: z.number().int().min(300).max(1500).optional(),
    floorWear: z.literal(true).optional(),
    arrivalTilesOnly: z.literal(true).optional(),
    cellPlan: z.union([z.literal("auto"), portCellPlanSchema]).optional(),
    style: z.enum(["covert-industrial"]).optional(),
    lighting: z.enum(["districts", "campaign"]).optional(),
    frontages: portFrontagesSchema.optional(),
    districts: portDistrictsSchema.optional(),
    shorePassages: portShorePassagesSchema.optional(),
    surfaceWorks: portSurfaceWorksSchema.optional(),
    finishing: portFinishingSchema.optional(),
    approachScenes: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
            center: point,
            radius: z.number().min(5).max(14),
            type: z.enum(["inspection", "transfer", "drainage", "checkpoint"]),
          })
          .strict(),
      )
      .min(1)
      .max(12)
      .optional(),
    drains: z
      .array(
        z
          .object({
            basin: z.number().int().min(0).max(8),
            id: z
              .string()
              .regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/)
              .optional(),
            purpose: z.enum(["perimeter", "crossing", "forecourt", "service"]).optional(),
            bank: z.enum(["rock", "bulkhead"]),
            inset: z.number().min(1.25).max(5).default(2),
          })
          .strict(),
      )
      .min(1)
      .max(9)
      .optional(),
    shoreRoutes: z
      .array(
        z
          .object({
            basin: z.string(),
            route: z.tuple([z.string(), z.string()]),
            at: point,
            maxBankDistance: z.number().min(2).max(12),
          })
          .strict(),
      )
      .max(24)
      .optional(),
    approaches: z
      .array(
        z
          .object({
            base: z.string(),
            route: z.tuple([z.string(), z.string()]),
            stages: z
              .array(
                z
                  .object({
                    at: point,
                    role: z.enum(["bend", "forecourt", "ramp", "arrival"]),
                  })
                  .strict(),
              )
              .min(2)
              .max(8),
          })
          .strict(),
      )
      .max(12)
      .optional(),
    garrisons: z
      .object({
        profile: z.enum(["distributed", "compound"]).optional(),
        reinforced: z.literal(true).optional(),
        outposts: z
          .array(
            z
              .object({
                id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
                site: z.enum(["breaking", "mining", "pumping"]),
                at: point,
                minerals: z.number().int().min(4).max(8),
              })
              .strict(),
          )
          .min(1)
          .max(3)
          .optional(),
        patrols: z
          .array(
            z
              .object({
                id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
                at: point,
                level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
                side: z.enum(["player", "fort", "exchange"]),
                units: z
                  .array(
                    z.enum([
                      "Marine",
                      "Marauder",
                      "Medic",
                      "Firebat",
                      "Goliath",
                      "Diamondback",
                      "HammerSecurity",
                      "SCV",
                      "Vulture",
                      "SiegeTank",
                      "SiegeTankSieged",
                      "SiegeBreaker",
                      "SiegeBreakerSieged",
                      "SpartanCompany",
                      "WarPig",
                    ]),
                  )
                  .min(1)
                  .max(10),
              })
              .strict(),
          )
          .min(1)
          .max(24)
          .optional(),
        colors: z
          .object({
            player: z.number().int().min(0).max(16),
            fort: z.number().int().min(0).max(16),
            exchange: z.number().int().min(0).max(16),
          })
          .strict()
          .refine((colors) => new Set(Object.values(colors)).size === 3),
      })
      .strict()
      .optional(),
  })
  .strict();
export { point, outline, industry, portFloor };
