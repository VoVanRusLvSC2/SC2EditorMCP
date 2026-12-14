import { z } from "zod/v4";
import { materialRoles } from "../terrain/materialSemantics.js";

const phrase = z.string().trim().min(1).max(170);
const role = z.enum(materialRoles);
export const landscapeScene = z
  .object({
    purpose: phrase,
    trace: phrase,
    clueGroups: z
      .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/))
      .max(16)
      .optional(),
    surfaces: z
      .object({ ground: role.optional(), road: role.optional(), trim: role.optional() })
      .strict()
      .optional(),
  })
  .strict();
