import * as z from "zod/v4";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portFrontagesSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  source: z.string(),
  route: z.tuple([z.string(), z.string()]),
  trace: z.array(point).min(3).max(10),
  width: z.number().min(8).max(16),
  finish: z.enum(["Tiles", "Grating", "Mesh"]),
  outline: z.array(point).min(4).max(22).optional(),
  use: z.enum(["loading", "pumping", "sorting"]),
}).strict()).min(1).max(8);
