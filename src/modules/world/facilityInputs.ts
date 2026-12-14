import * as z from "zod/v4";

import { cargoBay } from "./cargo.js";
import { roomComposition, workstation } from "./workstations.js";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const point = z
  .object({ x: z.number().int().min(4).max(252), y: z.number().int().min(4).max(252) })
  .strict();
export const side = z.enum(["south", "east", "north", "west"]);
export const wallFaces = z.enum(["single", "double"]);
export const floorJointStyle = z
  .object({
    actor: id,
    width: z.number().min(0.15).max(0.8).default(0.38),
    height: z.number().min(0.03).max(0.18).default(0.08),
    segmentLength: z.number().min(2).max(8).default(4),
  })
  .strict();
const wall = z
  .object({ actor: id, sides: z.array(side).min(1).max(4), faces: wallFaces.optional() })
  .strict();
export const perimeterStyle = z
  .object({
    actor: id,
    spacing: z.number().min(2).max(10),
    height: z.number().min(0.5).max(6),
    depth: z.number().min(0.5).max(5),
    faces: wallFaces.default("double"),
    corner: z
      .object({
        actor: id,
        scale: z.number().min(0.25).max(3).default(1),
        rotation: z.number().min(0).max(360).default(45),
      })
      .strict()
      .optional(),
  })
  .strict();
export const partition = z
  .object({
    from: point,
    to: point,
    actor: id,
    faces: wallFaces.optional(),
    opening: z
      .object({ at: z.number().int(), width: z.number().min(3).max(12) })
      .strict()
      .optional(),
  })
  .strict();
export const face = z
  .object({ space: id, side, offset: z.number().int().min(-30).max(30).default(0) })
  .strict();
export const facilityRole = z.enum([
  "entry",
  "courtyard",
  "command",
  "production",
  "storage",
  "lab",
  "landing",
  "organic",
]);

export const worldFacility = z
  .object({
    wallFaces: wallFaces.default("single"),
    terraces: z
      .array(
        z
          .object({
            id,
            min: point,
            max: point,
            kind: z.enum(["accessible", "scenic"]).default("accessible"),
            floor: id.optional(),
            faceActor: id.optional(),
            faceStyle: z.literal("square").optional(),
            cornerCut: z.number().int().min(2).max(16).multipleOf(2).optional(),
            cliff: id.optional(),
            level: z.union([z.literal(2), z.literal(3)]).optional(),
            sharedBaseSites: z.array(id).min(1).max(8).optional(),
            outline: z.array(point).min(4).max(24).optional(),
            accessProfiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3).optional(),
            stairs: z
              .array(
                z
                  .object({
                    side,
                    at: z.number().int().min(5).max(251),
                    faceAt: z.number().int().min(4).max(252).multipleOf(2).optional(),
                    treadActor: id.optional(),
                    flanks: z.object({
                      wallActor: id,
                      lightActor: id,
                      span: z.number().min(2).max(6).default(4),
                      depth: z.number().min(0.75).max(2.5).default(1.4),
                      height: z.number().min(0.5).max(3).default(1.55),
                      gap: z.number().min(0.4).max(2).default(0.75),
                    }).strict().optional(),
                  })
                  .strict(),
              )
              .max(6)
              .default([]),
          })
          .strict(),
      )
      .max(8)
      .default([]),
    grounds: z
      .object({
        min: point,
        max: point,
        floor: id,
        trim: id.optional(),
        exterior: id,
        exteriorReach: z.number().min(1).max(16).optional(),
        surfaceOutline: z.array(point).min(3).max(32).optional(),
        perimeter: perimeterStyle.optional(),
        floorJoints: floorJointStyle.optional(),
      })
      .strict()
      .optional(),
    spaces: z
      .array(
        z
          .object({
            id,
            title: z.string().trim().min(1).max(56).optional(),
            purpose: z.string().trim().min(1).max(170).optional(),
            role: facilityRole,
            center: point,
            width: z.number().int().multipleOf(2).min(8).max(64),
            height: z.number().int().multipleOf(2).min(8).max(64),
            shape: z.enum(["rectangle", "ellipse"]).default("rectangle"),
            floor: id,
            trim: id.optional(),
            blend: z.number().min(0).max(4).default(0),
            inlays: z
              .array(
                z
                  .object({
                    min: point,
                    max: point,
                    floor: id,
                  })
                  .strict(),
              )
              .max(12)
              .default([]),
            walls: wall.optional(),
            partitions: z.array(partition).max(12).default([]),
            cargoBays: z.array(cargoBay).max(4).optional(),
            workstations: z.array(workstation).max(8).optional(),
            roomComposition: roomComposition.optional(),
            aisles: z
              .array(
                z
                  .object({
                    from: point,
                    to: point,
                    width: z.number().min(2).max(12),
                  })
                  .strict(),
              )
              .max(16)
              .optional(),
            fixtures: z
              .array(
                z
                  .object({
                    actor: id,
                    side,
                    count: z.number().int().min(1).max(12),
                    inset: z.number().min(1).max(14).default(2),
                    spacing: z.number().min(1).max(14),
                    offset: z.number().min(-24).max(24).default(0),
                    rotation: z.number().min(-360).max(360).optional(),
                    adaptive: z.literal(true).optional(),
                    scale: z.number().min(0.5).max(2).optional(),
                  })
                  .strict(),
              )
              .max(24)
              .default([]),
          })
          .strict(),
      )
      .min(1)
      .max(16),
    passages: z
      .array(
        z
          .object({
            id,
            from: face,
            to: face.optional(),
            waypoints: z.array(point).max(8).default([]),
            width: z.number().min(3).max(14),
            floor: id,
            trim: id.optional(),
            threshold: id.optional(),
            jamb: id.optional(),
          })
          .strict(),
      )
      .max(32)
      .default([]),
  })
  .strict();
