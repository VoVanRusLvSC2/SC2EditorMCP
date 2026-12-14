import { z } from "zod";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const grid = z.number().int().multipleOf(2).min(4).max(252);
export const eastPerimeter = z.object({
  cliff: id, rockCliff: id, rock: id, floor: id, seam: id,
  sections: z.array(z.object({
    zone: id, from: grid, to: grid,
    use: z.enum(["loading", "power", "maintenance"]),
    equipment: z.array(id).min(2).max(4),
    service: id,
  }).strict().refine(row => row.to - row.from >= 22)).min(1).max(6),
}).strict();
