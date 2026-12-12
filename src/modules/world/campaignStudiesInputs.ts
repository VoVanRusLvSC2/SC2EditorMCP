import { z } from "zod";

const file = z.string().min(1).max(512);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const token = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const studiesInput = z
  .array(
    z
      .object({
        mission: token,
        archive: file,
        revision: hash,
        scenes: z
          .array(
            z.object({ id: token, image: file, receipt: file, review: file.optional() }).strict(),
          )
          .max(64)
          .default([]),
        gameReport: file.optional(),
      })
      .strict(),
  )
  .max(64);
export { file, hash, token };
