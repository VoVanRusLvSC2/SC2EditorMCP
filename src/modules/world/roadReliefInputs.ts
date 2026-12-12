import { z } from "zod/v4";
import { worldId } from "./planInputs.js";
import { edgePattern } from "./edgeDressing.js";
export const roadFlank = z
  .object({
    id: worldId,
    purpose: z.string().trim().min(1).max(170),
    form: z.enum(["cut", "ridge"]),
    side: z.enum(["left", "right"]),
    span: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
    setback: z.number().min(5).max(32),
    depth: z.number().min(5).max(36),
    material: worldId,
    cliff: worldId.optional(),
    dressing: edgePattern.optional(),
  })
  .strict()
  .refine((f) => f.span[0] < f.span[1], "Road relief requires an increasing span");
