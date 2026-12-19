import * as z from "zod/v4";

const vec = z.tuple([z.number(), z.number(), z.number()]);
const id = z.string().trim().min(1).max(512);
const ref = z.union([
  id,
  z.strictObject({
    id: id.optional(),
    nodeId: z.int().nonnegative().optional(),
    guid: id.optional(),
    name: id.optional(),
    nativeType: id.optional(),
    occurrence: z.int().nonnegative().optional(),
  }),
]);
const tick = z.int().nonnegative();
const unit = z.number().min(0).max(1);
const rgb = z.tuple([unit, unit, unit]);
export const pointSchema = z.strictObject({
  position: vec,
  color: rgb,
  range: z.number().positive(),
  near: z.number().nonnegative().optional(),
  intensity: z.number().nonnegative().optional(),
  specular: z.number().nonnegative().optional(),
  specularColor: rgb.optional(),
  opaque: z.boolean().optional(),
  transparent: z.boolean().optional(),
  shadow: z.boolean().optional(),
});
export const spotSchema = pointSchema.extend({
  target: vec,
  hotspot: z.number().nonnegative(),
  falloff: z.number().positive().max(Math.PI),
  shadow: z.boolean().optional(),
});
const material = z.strictObject({ name: id, model: id, mode: z.enum(["Glaze", "Replacement"]) });
const as = id.optional();
export const effectSchemas = [
  z.strictObject({ op: z.literal("curve.autokey"), track: ref, time: tick, value: z.number() }),
  z.strictObject({ op: z.literal("timeline.split"), block: ref, time: tick, as }),
  z.strictObject({
    op: z.literal("timeline.splice"),
    elements: z.array(ref).min(1).max(250),
    time: tick,
    delta: z.int().refine((n) => n !== 0),
  }),
  material.extend({ op: z.literal("material.add"), actor: ref, as }),
  material.partial().extend({ op: z.literal("material.update"), track: ref }),
  z.strictObject({
    op: z.literal("material.animate"),
    track: ref,
    as,
    anim: id,
    start: tick,
    duration: tick.positive(),
  }),
  z.strictObject({ op: z.literal("material.remove"), track: ref }),
  z.strictObject({ op: z.literal("light.aim"), light: ref, target: vec }),
  z.strictObject({
    op: z.literal("light.attach"),
    light: ref,
    actor: ref,
    modelPath: id.optional(),
    bone: id.optional(),
    offset: vec,
    duration: tick.positive().max(600000),
    interval: tick.min(8).max(1000).optional(),
    tolerance: z.number().nonnegative().optional(),
  }),
  z.strictObject({
    op: z.literal("light.pulse"),
    light: ref,
    start: tick,
    rise: tick.positive(),
    hold: tick.optional(),
    fall: tick.positive(),
    peak: z.number().nonnegative(),
    base: z.number().nonnegative().optional(),
  }),
  z.strictObject({
    op: z.literal("lighting.rig"),
    name: id,
    as,
    duration: tick.positive(),
    sources: z
      .array(
        z.strictObject({
          name: id,
          as,
          point: pointSchema.optional(),
          spot: spotSchema.optional(),
        }),
      )
      .min(1)
      .max(32),
  }),
] as const;
export type EffectOperation = z.infer<(typeof effectSchemas)[number]>;
export type SpotSource = z.infer<typeof spotSchema>;
