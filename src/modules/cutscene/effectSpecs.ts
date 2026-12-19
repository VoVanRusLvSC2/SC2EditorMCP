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
  minimumLightLevel: z.int().min(0).max(4).optional(),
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
const multiplier = z.number().min(0).max(64);
const halo = z.strictObject({
  color: rgb,
  peak: z.tuple([multiplier, multiplier, multiplier]),
  baseline: z.tuple([multiplier, multiplier, multiplier]).optional(),
  strobeFalloff: z.number().positive().max(64).optional(),
  strobeHalfHeight: z.number().positive().max(0.5).optional(),
  cycle: tick.positive(),
  width: z.number().positive().max(128),
  emission: multiplier,
});
const as = id.optional();
const color = z.union([rgb, z.string().regex(/^#[0-9a-f]{6}$/i)]);
export const effectSchemas = [
  z.strictObject({
    op: z.literal("director.fades"),
    director: ref.optional(),
    as,
    duration: tick.positive(),
    fadeIn: tick.positive(),
    fadeOut: tick.positive(),
    color: color.optional(),
  }),
  z
    .strictObject({
      op: z.literal("actor.tint"),
      actor: ref,
      color: color.optional(),
      keys: z
        .array(z.strictObject({ time: tick, color }))
        .min(2)
        .max(256)
        .optional(),
    })
    .refine(
      (op) => (op.color === undefined) !== (op.keys === undefined),
      "Choose a color or timed keys",
    ),
  z.strictObject({
    op: z.literal("camera.focus"),
    camera: ref,
    keys: z
      .array(z.strictObject({ time: tick, distance: z.number().positive() }))
      .min(1)
      .max(256),
    fstop: z.number().positive().max(128),
    maxcoc: z.number().min(0).max(64),
    strength: unit,
  }),
  z.strictObject({
    op: z.literal("speech.update"),
    block: ref,
    soundLink: id.optional(),
    facialAnim: id.optional(),
    facialGroup: id.optional(),
    conversation: z.strictObject({ link: id, line: id }).optional(),
    start: tick.optional(),
    duration: tick.positive().optional(),
  }),
  z.strictObject({
    op: z.literal("sound.update"),
    sound: ref,
    soundLink: id.optional(),
    assetDuration: tick.positive().max(1_000_000_000).optional(),
    volume: z.number().nonnegative().optional(),
    pitch: z.number().positive().optional(),
    variation: tick.optional(),
    position: vec.optional(),
    offset: tick.optional(),
  }),
  z.strictObject({
    op: z.literal("attachment.update"),
    block: ref,
    target: ref.optional(),
    point: id.optional(),
    offset: vec.optional(),
    rotation: vec.optional(),
    inheritScale: z.boolean().optional(),
    inheritVisibility: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal("lookAt.update"),
    block: ref,
    target: ref.optional(),
    point: id.optional(),
    type: id.optional(),
    ignoreEyes: z.boolean().optional(),
  }),

  halo.extend({
    op: z.literal("halo.add"),
    name: id,
    actors: z.array(ref).min(1).max(256),
    lockedToEnd: z.boolean().optional(),
    as,
    parent: ref.optional(),
    start: tick.optional(),
    duration: tick.positive(),
  }),
  halo.partial().extend({ op: z.literal("halo.update"), controller: ref }),
  z.strictObject({ op: z.literal("halo.target"), actor: ref, enabled: z.boolean() }),
  z.strictObject({
    op: z.literal("rtt.retarget"),
    block: ref,
    actor: ref,
    cameraIndex: tick.max(1024).optional(),
    aspectRatio: z.number().min(0.1).max(8).optional(),
  }),

  z.strictObject({ op: z.literal("curve.autokey"), track: ref, time: tick, value: z.number() }),
  z.strictObject({
    op: z.literal("timeline.place"),
    block: ref,
    start: tick,
    snap: tick.max(60000).optional(),
    mode: z.enum(["reject", "overwrite"]).optional(),
  }),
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
