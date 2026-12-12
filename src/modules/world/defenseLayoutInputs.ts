import * as z from "zod/v4";
import { fortifiedAccessSchema } from "./fortifiedAccess.js";

export const zergBaseRole = z.enum(["stronghold", "brood", "satellite", "relay"]);
const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const barracksAddon = z
  .object({
    offset: point,
    radius: z.number().positive().max(4),
  })
  .strict()
  .refine(
    ({ offset, radius }) =>
      Math.abs(offset.x) <= 6 &&
      Math.abs(offset.y) <= 6 &&
      Math.max(Math.abs(offset.x), Math.abs(offset.y)) >= 2.5 &&
      radius <= Math.hypot(offset.x, offset.y),
    "Expected an adjacent pad outside the production building",
  );
const base = z
  .object({
    id: z.string().min(1).max(64),
    center: point,
    faction: z.enum(["terran", "zerg"]),
    zergBase: zergBaseRole.optional(),
    productionYard: z.literal(true).optional(),
    barracksAddon: barracksAddon.optional(),
    supportLayout: z.enum(["vary", "complete"]).optional(),
    zergGarrison: z.literal(true).optional(),
    zergEconomy: z.literal(true).optional(),
    // Approach points lie outside the base and may come from an authored road.
    approaches: z.array(point).max(8).default([]),
    halfWidth: z.number().int().min(8).max(22).default(12),
    halfHeight: z.number().int().min(8).max(22).default(10),
    minerals: z.number().int().min(4).max(10).default(8),
  })
  .strict();
export const defenseBrief = z
  .object({
    width: z.number().int().min(32).max(256),
    height: z.number().int().min(32).max(256),
    playable: z
      .object({ left: z.number(), right: z.number(), bottom: z.number(), top: z.number() })
      .strict()
      .optional(),
    seed: z.number().int().nonnegative().max(0x7fffffff),
    tileSet: z.enum(["MarSara", "Agria", "Redstone", "Tarsonis"]).default("MarSara"),
    bases: z.array(base).min(1).max(8),
    access: fortifiedAccessSchema.optional(),
    roads: z
      .array(
        z
          .object({
            points: z.array(point).min(2).max(100),
            width: z.number().min(2).max(16),
            central: z.literal(true).optional(),
            kind: z.enum(["road", "passage", "door", "bridge"]).optional(),
          })
          .strict(),
      )
      .max(48),
    obstacles: z
      .array(
        point
          .extend({
            radius: z.number().positive().max(12),
            type: z.string().max(64).optional(),
            objectId: z.number().int().positive().optional(),
            relocatable: z.literal(true).optional(),
          })
          .refine((o) => !o.relocatable || o.objectId !== undefined),
      )
      .max(512)
      .default([]),
  })
  .strict();
export { point, base };
