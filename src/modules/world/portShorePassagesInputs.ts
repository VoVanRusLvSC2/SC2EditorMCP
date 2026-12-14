import * as z from "zod/v4";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portShorePassagesSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  basin: z.string(),
  terrace: z.string(),
  yard: z.string(),
  route: z.tuple([z.string(), z.string()]),
  at: point,
  opening: point,
  minWidth: z.number().min(3).max(7),
}).strict()).min(1).max(8);
