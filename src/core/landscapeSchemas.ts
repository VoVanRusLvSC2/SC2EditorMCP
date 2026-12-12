import * as z from "zod/v4";
import { MAX_NATIVE_CLIFF_LEVEL } from "./cliffLimits.js";
const number = z.number().finite();
export const protectedEdgeBlend = number.nonnegative().max(32).optional();
export const terrainPointSchema = z.object({ x: number, y: number }).strict();
export const terrainRectangleSchema = z
  .object({
    type: z.literal("rectangle"),
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  })
  .strict()
  .refine((a) => a.maxX > a.minX && a.maxY > a.minY, "Rectangle must have positive dimensions");
export const terrainAreaSchema = z.discriminatedUnion("type", [
  terrainRectangleSchema,
  z
    .object({
      type: z.literal("circle"),
      center: terrainPointSchema,
      radius: number.positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal("polygon"),
      points: z.array(terrainPointSchema).min(3).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal("corridor"),
      points: z.array(terrainPointSchema).min(2).max(100),
      width: number.positive(),
    })
    .strict(),
]);
export const patternSeed = z.number().int().min(-2147483648).max(2147483647);
export const terrainTexturePatternSchema = z
  .object({
    seed: patternSeed.default(1),
    wavelength: number.min(0.25).max(512).default(8),
    threshold: number.min(-0.99).max(0.99).default(0),
    transition: number.positive().max(2).default(0.35),
  })
  .strict();
export const terrainMaterialPatchSchema = z
  .object({
    texture: z.string().min(1),
    ...terrainTexturePatternSchema.shape,
    seed: patternSeed.optional(),
    strength: number.min(0).max(1).default(0.65),
    minHeight: number.optional(),
    maxHeight: number.optional(),
    minSlope: number.nonnegative().optional(),
    maxSlope: number.nonnegative().optional(),
  })
  .strict()
  .refine(
    (p) => p.minHeight === undefined || p.maxHeight === undefined || p.minHeight <= p.maxHeight,
    "Material patch height range is reversed",
  )
  .refine(
    (p) => p.minSlope === undefined || p.maxSlope === undefined || p.minSlope <= p.maxSlope,
    "Material patch slope range is reversed",
  );
export const terrainStyleSchema = z.enum([
  "forest",
  "desert",
  "city",
  "snow",
  "jungle",
  "swamp",
  "volcanic",
  "badlands",
  "coastal",
  "space_platform",
]);
export const terrainGenerateOptions = {
  directory: z.string().default(""),
  style: terrainStyleSchema,
  heightMode: z.enum(["generate", "preserve"]).default("generate"),
  baseHeight: number.optional(),
  textureMode: z.enum(["generate", "preserve"]).default("generate"),
  seed: z.number().int().default(1),
  relief: number.nonnegative().max(128).optional(),
  wavelength: number.positive().optional(),
  edgeBlend: number.nonnegative().optional(),
  materials: z
    .object({
      base: z.string().min(1).optional(),
      rock: z.string().min(1).optional(),
      patches: z.array(terrainMaterialPatchSchema).min(1).max(6).optional(),
    })
    .strict()
    .optional(),
  protectedAreas: z.array(terrainAreaSchema).max(50).optional(),
  protectedEdgeBlend,
};
export const terrainGenerateSchema = z
  .object({ ...terrainGenerateOptions, area: terrainAreaSchema })
  .strict();
export const nativeTopologyIntentSchema = z
  .object({
    cliffs: z
      .array(
        z
          .object({
            area: terrainRectangleSchema,
            level: z.number().int().min(0).max(MAX_NATIVE_CLIFF_LEVEL),
            cliffSet: z.number().int().min(0).max(63).default(0),
            variation: z.number().int().min(0).max(3).default(0),
          })
          .strict(),
      )
      .max(16)
      .default([]),
    ramps: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
            center: terrainPointSchema,
            direction: z.enum(["west", "south", "east", "north"]),
            lowerLevel: z
              .number()
              .int()
              .min(1)
              .max(MAX_NATIVE_CLIFF_LEVEL - 1)
              .default(1),
            cliffSet: z.number().int().min(0).max(63).default(0),
            width: z.literal(4).default(4),
          })
          .strict(),
      )
      .max(16)
      .default([]),
  })
  .strict()
  .refine(
    (v) => new Set(v.ramps.map((r) => r.id)).size === v.ramps.length,
    "Duplicate native ramp id",
  );
export const terrainLocationSchema = z
  .object({
    ...terrainGenerateOptions,
    topology: nativeTopologyIntentSchema.optional(),
    routes: z
      .array(
        z
          .object({
            points: z.array(terrainPointSchema).min(2).max(100),
            width: number.positive(),
            texture: z.string().min(1).optional(),
            flatten: z.boolean().default(false),
            height: number.optional(),
            edgeBlend: number.nonnegative().optional(),
          })
          .strict(),
      )
      .max(16)
      .default([]),
  })
  .strict();
