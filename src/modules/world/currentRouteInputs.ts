import * as z from "zod/v4";
import { landscapeUnitSchema, landscapeZoneSchema } from "../terrain/landscapeOwnership.js";
import { nativeTopologyIntentSchema } from "../terrain/schemas.js";
import { intentSeed } from "./intentInputs.js";

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const protectedObject = z
  .object({
    id: z.number().int().positive(),
    radius: z.number().positive().max(64),
  })
  .strict();
export const currentRouteSchema = z
  .object({
    zone: landscapeZoneSchema.shape.id,
    points: z.array(point).min(2).max(32),
    width: z.number().min(3).max(12).default(5),
    texture: z.string().min(1).max(128),
    seed: intentSeed,
    protect: z.array(protectedObject).max(30).default([]),
    expectedRequestHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    outpost: z
      .object({
        plateau: nativeTopologyIntentSchema.shape.cliffs.unwrap().element,
        ramp: nativeTopologyIntentSchema.shape.ramps.unwrap().element,
        defenders: z.array(landscapeUnitSchema).min(1).max(32),
      })
      .strict()
      .optional(),
  })
  .strict();
