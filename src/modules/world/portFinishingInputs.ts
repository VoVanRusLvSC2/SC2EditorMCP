import * as z from "zod/v4";

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const styles = z.enum(["stripe", "bay", "pad", "fence", "utilities", "scrap", "shore"]);
const line = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  style: styles,
  trace: z.array(point).min(2).max(12),
  spacing: z.number().min(1.05).max(9).optional(),
}).strict();
export const portFinishingSchema = z.object({
  rampMarkings: z.literal(true).optional(),
  runs: z.array(line).min(1).max(56),
}).strict();

export type PortFinishRun = z.infer<typeof line>;
