import { z } from "zod";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const gridPoint = z.object({ x: z.number().int().min(4).max(252).multipleOf(2),
  y: z.number().int().min(4).max(252).multipleOf(2) }).strict();
const side = z.enum(["south", "east", "north", "west"]);
const reason = z.string().trim().min(12).max(200);
export const baseCliffPolicy = z.object({
  cliff: id.optional(),
  sites: z.record(id, z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("flat"), reason }).strict(),
    z.object({ mode: z.literal("raised"), cliff: id.optional(), floor: id.optional(),
      min: gridPoint, max: gridPoint, outline: z.array(gridPoint).min(4).max(24).optional(),
      ramps: z.array(z.object({ side, at: z.number().int().min(5).max(251) }).strict()).min(1).max(3).optional(),
      reason: reason.optional() }).strict(),
  ])).default({}),
}).strict();
