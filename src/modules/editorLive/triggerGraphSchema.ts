import * as z from "zod/v4";
const graphRow = z.object({
  parent: z.number().int().min(-1).max(8191),
  depth: z.number().int().min(0).max(16),
  text: z.string().max(512),
  stateImage: z.number().int().min(0).max(15),
  enabled: z.boolean().optional(),
});
export const graphSchema = z.object({
  root: z.array(graphRow).max(8192),
  bodies: z.array(z.object({ path: z.string(), items: z.array(graphRow).max(8192) })).max(16),
  missing: z.array(z.string()).max(16),
});
export type Graph = z.infer<typeof graphSchema>;
