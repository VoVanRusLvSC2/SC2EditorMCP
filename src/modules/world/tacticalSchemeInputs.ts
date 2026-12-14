import * as z from "zod/v4";
import { plannedScene } from "./missionArchitecture.js";

export const tacticalStyle = z.enum(["tactical", "architecture"]);
export const architectureBrief = z
  .object({
    goal: z.string().trim().min(1).max(400),
    stages: z.array(z.string().trim().min(1).max(300)).max(12),
    zones: z.record(z.string().min(1).max(64), z.string().trim().min(1).max(450)),
  })
  .strict();
export const tacticalSchemeInput = z
  .object({ survey: z.string().min(1), style: tacticalStyle.optional() })
  .strict();
const point = z.tuple([z.number(), z.number()]);
const feature = z
  .object({
    title: z.string().trim().min(1).max(60),
    outline: z.array(point).min(3).max(256).optional(),
    xy: point.optional(),
    role: z.enum(["entry", "base", "checkpoint", "objective", "terrain"]).optional(),
  })
  .refine((row) => row.outline || row.xy);
const trace = z.array(point).min(2).max(512);
const surveySchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(64),
  source: z.object({
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    planId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    gridOrigin: z.literal("southwest"),
    evidence: z.record(z.string(), z.enum(["archive", "interpretation", "missing"])).optional(),
    mapInfoVersion: z.number().int().optional(),
  }),
  width: z.number().int().min(8).max(256),
  height: z.number().int().min(8).max(256),
  heightRows: z.array(z.array(z.number().min(-256).max(256)).max(257)).max(257),
  cliffLevels: z.array(z.array(z.number().int().min(0).max(15)).max(257)).max(257),
  cliffMeshCells: z
    .array(z.array(z.union([z.boolean(), z.literal(0), z.literal(1)])).max(256))
    .max(256),
  roads: z.record(z.string(), trace).default({}),
  directions: z
    .array(
      z
        .object({
          id: z.string().max(68),
          title: z.string().max(80),
          reason: z.string().max(220),
          kind: z.enum(["surveyed", "design", "interpretation"]),
          points: trace,
        })
        .strict(),
    )
    .max(4)
    .optional(),
  designedScenes: z
    .array(plannedScene.omit({ at: true }).extend({ at: point }).strict())
    .max(15)
    .optional(),
  designedActorRoute: z
    .object({ title: z.string().max(64), points: trace })
    .strict()
    .optional(),
  roadWidths: z.record(z.string(), z.number().positive().max(64)).optional(),
  firstLook: z
    .object({
      routes: z
        .array(
          z
            .object({
              kind: z.enum(["approach", "advance", "service", "attack"]),
              points: trace,
              uncertain: z.boolean().optional(),
            })
            .strict(),
        )
        .min(1)
        .max(12),
      serviceNote: z.string().max(130).optional(),
      stops: z
        .array(
          z
            .object({
              at: point,
              kind: z.enum(["approach", "base", "assault", "exit", "bonus"]),
              title: z.string().max(48),
              outline: z.array(point).min(3).max(32).optional(),
              outlineEvidence: z.enum(["photo", "plan"]).optional(),
            })
            .strict(),
        )
        .min(2)
        .max(13),
    })
    .strict()
    .optional(),
  walls: z.array(trace).max(512).optional(),
  ramps: z
    .array(z.tuple([point, point]))
    .max(96)
    .optional(),
  interiors: z
    .array(
      z
        .object({
          id: z.string().max(64),
          zone: z.string().max(64),
          title: z.string().max(56),
          purpose: z.string().max(170),
          at: point,
          floor: z.string().max(128),
          size: z.tuple([z.number().positive().max(64), z.number().positive().max(64)]).optional(),
          aisles: z
            .array(
              z.object({ from: point, to: point, width: z.number().positive().max(12) }).strict(),
            )
            .max(24),
        })
        .strict(),
    )
    .max(192)
    .optional(),
  platforms: z.array(z.array(point).min(3).max(64)).max(192).optional(),
  playable: z
    .object({ left: z.number(), bottom: z.number(), right: z.number(), top: z.number() })
    .optional(),
  zones: z
    .array(
      z
        .object({
          id: z.string().min(1).max(64),
          title: z.string().min(1).max(64),
          xy: point,
          outline: z.array(point).min(3).max(256).optional(),
        })
        .strict(),
    )
    .max(64)
    .optional(),
  brief: architectureBrief.optional(),
  materialCells: z
    .array(z.array(z.string().max(128)).max(256))
    .max(256)
    .optional(),
  waterCells: z
    .array(z.array(z.union([z.literal(0), z.literal(1), z.literal(2)])).max(256))
    .max(256)
    .optional(),
  cliffTiles: z
    .array(
      z.object({
        x: z.number().int().nonnegative().multipleOf(2),
        y: z.number().int().nonnegative().multipleOf(2),
        flags: z.number().int().min(1).max(0xffffffff),
        set: z.string().min(1).max(128).nullable(),
        variant: z.number().int().min(0).max(65535),
      }),
    )
    .max(16384)
    .optional(),
  coverageMarkers: z
    .array(z.object({ at: point, title: z.string().trim().min(1).max(38) }).strict())
    .max(4)
    .optional(),
  textureBlocks: z
    .array(
      z
        .object({
          paintedTexels: z.number().int().min(0).max(1600),
          mixedTexels: z.number().int().min(0).max(1600),
          weights: z.record(z.string().min(1).max(128), z.number().int().positive().max(192000)),
        })
        .strict(),
    )
    .max(2704)
    .optional(),
  cropPlots: z
    .array(
      z
        .object({
          center: point,
          radius: z.number().positive().max(24),
          outline: z.array(point).min(3).max(32).optional(),
        })
        .strict(),
    )
    .max(384)
    .optional(),
  features: z.array(feature).max(12).default([]),
  placements: z
    .array(
      z.object({
        kind: z.enum(["Unit", "Doodad", "TerrainObject"]),
        id: z.string().max(128),
        x: z.number(),
        y: z.number(),
        rotation: z.number().optional(),
        scale: z.number().positive().optional(),
        owner: z.number().int().min(0).max(16).optional(),
        extent: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
      }),
    )
    .max(20000)
    .default([]),
});
export const surveyAnnotations = surveySchema
  .pick({
    brief: true,
    directions: true,
    firstLook: true,
    zones: true,
    roads: true,
    features: true,
    interiors: true,
  })
  .partial()
  .strict();
export { point, feature, trace, surveySchema };

export type TacticalStyle = z.infer<typeof tacticalStyle>;
export type ArchitectureBrief = z.infer<typeof architectureBrief>;
export type TacticalSchemeInput = z.infer<typeof tacticalSchemeInput>;
export type Survey = z.infer<typeof surveySchema>;
