import * as z from "zod/v4";
import { createLocationSchema } from "./locationSchemas.js";
import { measuredGroupSchema } from "./measuredGroups.js";
import { terrainLocationSchema } from "../../core/landscapeSchemas.js";

const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
export const landscapeUnitSchema = z
  .object({
    slot: name,
    id: z.string().min(1).max(160),
    owner: z.number().int().min(0).max(15),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    clearance: z.number().finite().min(0.25).max(8),
  })
  .strict();
export const landscapeConfigSchema = createLocationSchema
  .extend({
    terrain: terrainLocationSchema,
    includeUnits: z.literal(false).default(false),
    objectCount: z.number().int().min(0).max(5000).optional(),
    groups: z.array(measuredGroupSchema).max(16).default([]),
    units: z.array(landscapeUnitSchema).max(64).optional(),
  })
  .strict();
export const landscapeZoneSchema = z
  .object({
    id: name,
    dependsOn: z.array(name).max(31).default([]),
    purpose: z.string().max(160).default(""),
    condition: z.enum(["operational", "abandoned", "damaged", "destroyed"]).default("operational"),
    config: landscapeConfigSchema,
  })
  .strict();
