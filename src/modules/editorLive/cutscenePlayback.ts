import * as z from "zod/v4";
import {documentTargetSchema} from "./documentIdentity.js";

export const timeMs = z.number().int().min(0).max(86_400_000);
export const speedPresets = { slower: 60, slow: 80, normal: 100, fast: 120, faster: 140 } as const;
export const previewSpeed = z.number().min(0).max(100).multipleOf(0.01);
export const speedRead = z.object({
  speedHundredths: z.number().int().min(0).max(10000),
  speedPreset: z.enum(["slower", "slow", "normal", "fast", "faster"]),
});
export const cutscenePreviewSchema = z.union([
  documentTargetSchema.extend({ action: z.enum(["inspect", "open"]) }),
  documentTargetSchema.extend({ action: z.literal("activate"), scene: z.string().min(1).max(127) }),
  documentTargetSchema.extend({
    action: z.enum(["play", "pause"]),
    expectedScene: z.string().min(1).max(127),
  }),
  documentTargetSchema.extend({
    action: z.enum(["next_frame", "previous_frame", "restart"]),
    expectedScene: z.string().min(1).max(127),
    expectedTimeMs: timeMs,
  }),
  documentTargetSchema.extend({
    action: z.literal("seek"),
    expectedScene: z.string().min(1).max(127),
    expectedTimeMs: timeMs,
    targetTimeMs: timeMs,
  }),
  documentTargetSchema.extend({
    action: z.literal("speed"),
    expectedScene: z.string().min(1).max(127),
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
    expectedSpeed: previewSpeed,
    speedCommand: z.enum(["increase", "decrease", "slower", "slow", "normal", "fast", "faster"]),
  }),
]);
