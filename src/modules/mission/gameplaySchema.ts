import * as z from "zod/v4";

const unit = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,127}$/);
const title = z.string().trim().min(1).max(120);
export const gameplaySchema = z
  .object({
    scout: unit,
    scoutDependency: z.string().min(1).max(128).optional(),
    capture: z
      .object({ guard: unit, title, dependency: z.string().min(1).max(128).optional() })
      .strict(),
    bonus: z
      .object({ guard: unit, title, dependency: z.string().min(1).max(128).optional() })
      .strict()
      .optional(),
    wave: z
      .object({
        unit,
        count: z.number().int().min(1).max(12),
        delay: z.number().min(1).max(90),
        hold: z.number().min(4).max(180),
        route: z
          .string()
          .regex(/^[a-z][a-z0-9_]{0,31}$/)
          .optional(),
        title,
      })
      .strict(),
  })
  .strict();
