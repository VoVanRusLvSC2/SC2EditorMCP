import path from "node:path";
import { z } from "zod";

const key = z.templateLiteral([
  z.enum(["point", "region", "camera", "unit"]),
  ":",
  z.number().int().nonnegative(),
]);
const event = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9]{1,3}$/),
    role: z.enum(["start", "reward", "spawn", "attack", "nuke", "camera", "vision", "objective"]),
    title: z.string().min(1).max(64),
    condition: z.string().min(1).max(260),
    effect: z.string().min(1).max(260),
    refs: z.array(key).max(40).default([]),
    source: z.array(z.string().regex(/^\w+$/)).max(32).default([]),
    status: z.literal("design-only").optional(),
    presentation: z.enum(["once", "cinematic", "gameplay"]).optional(),
    at: z.tuple([z.number().min(0).max(256), z.number().min(0).max(256)]).optional(),
    links: z
      .array(z.object({ from: key, to: key, note: z.string().max(120).optional() }).strict())
      .max(24)
      .optional(),
  })
  .strict();
const actorPath = z
  .object({
    title: z.string().trim().min(1).max(64),
    kind: z.enum(["surveyed", "interpretation", "design"]),
    stops: z
      .array(
        z
          .object({
            event: z.string().regex(/^[A-Za-z0-9]{1,3}$/),
            via: z
              .array(z.tuple([z.number(), z.number()]))
              .max(24)
              .default([]),
          })
          .strict(),
      )
      .min(2)
      .max(12),
  })
  .strict();
export const triggerSchemeInput = z
  .object({
    archive: z.string().min(1).max(512),
    survey: z.string().min(1).max(512).optional(),
    movementAudit: z.string().min(1).max(512).optional(),
    events: z.array(event).min(1).max(12).optional(),
    actorPath: actorPath.optional(),
  })
  .strict();
export const plannedTriggerSchemeInput = z
  .object({
    planId: z.string().regex(/^[a-f0-9]{64}$/),
    actorPath: actorPath.refine((path) => path.kind === "design").optional(),
    survey: z.string().min(1).max(512),
    events: z
      .array(
        event.extend({
          at: event.shape.at.unwrap(),
          refs: z.tuple([]).default([]),
          source: z.tuple([]).default([]),
          links: z.tuple([]).optional(),
        }),
      )
      .min(1)
      .max(12)
      .optional(),
  })
  .strict();
export { key, event, actorPath };
