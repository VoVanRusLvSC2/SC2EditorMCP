import * as z from "zod/v4";

export const step = 5;
const use = z.enum(["water", "bank", "ramp", "route", "yard", "equipment", "rim", "ground", "apron"]);
const finish = z.enum(["Dirt", "DirtCracked", "Tiles", "Rock", "Grating", "Junk", "ConveyorBelt", "Mesh"]);
export const cell = z.object({
  use,
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  finish,
  relief: z.enum(["fixed", "even", "rise", "dip"]),
  dressing: z.enum(["clear", "sparse", "grouped", "industrial"]),
  subject: z.string().max(85).optional(),
  frontage: z.string().max(48).optional(),
  scenery: z.literal(true).optional(),
  approach: z.string().max(85).optional(),
  district: z.string().max(48).optional(),
  waterfront: z.string().max(48).optional(),
  access: z.string().max(48).optional(),
  passage: z.string().max(53).optional(),
  finishRuns: z.array(z.string().max(48)).max(64).optional(),
}).strict();
export const portCellPlanSchema = z.object({
  step: z.literal(step),
  columns: z.number().int().min(13).max(52),
  rows: z.number().int().min(13).max(52),
  cells: z.array(cell).max(2704),
}).strict();

export type PortCells = z.infer<typeof portCellPlanSchema>;
