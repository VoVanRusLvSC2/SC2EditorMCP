import * as z from "zod/v4";

const id = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .max(96);
const scalar = z.number().nonnegative().lt(524288);
const sequence = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/)
  .max(128);

/** Opinionated native graphs, not a free-form XML or trigger escape hatch. */
export const spellRecipeSchema = z
  .object({
    id,
    kind: z.enum(["damage", "pulse", "line", "ring", "burn", "projectile"]),
    damage: scalar,
    model: id,
    face: id,
    sourceAbility: id.optional(),
    sourceEffect: id.optional(),
    sourceActor: id.optional(),
    unit: id.optional(),
    slot: z.number().int().min(0).max(14).optional(),
    page: z.number().int().min(0).max(7).default(0),
    energy: scalar.default(0),
    cooldown: scalar.default(5),
    range: scalar.default(10),
    radius: z.number().positive().max(30).optional(),
    count: z.number().int().min(1).max(64).optional(),
    spacing: z.number().positive().max(10).optional(),
    gap: z.number().min(0).max(270).optional(),
    delay: z.number().min(0).max(30).default(0),
    warningModel: id.optional(),
    duration: z.number().positive().max(3600).optional(),
    period: z.number().positive().max(60).optional(),
    sound: id.optional(),
    actor: id.optional(),
    cast: sequence.optional(),
    channel: sequence.optional(),
    finish: sequence.optional(),
    loopCast: z.boolean().optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if ((a.unit === undefined) !== (a.slot === undefined))
      issue("SPELL_UNIT_AND_SLOT_REQUIRED_TOGETHER");
    if (a.delay > 0 && !a.warningModel) issue("SPELL_DELAY_REQUIRES_WARNING_MODEL");
    if (a.warningModel && !a.delay) issue("SPELL_WARNING_REQUIRES_DELAY");
    if (["damage", "burn", "projectile"].includes(a.kind) && a.delay)
      issue("SPELL_UNIT_TARGET_DELAY_UNSUPPORTED");
    if (a.kind !== "burn" && (a.duration !== undefined || a.period !== undefined))
      issue("SPELL_BURN_TIMING_ONLY");
    if (!["line", "ring"].includes(a.kind) && a.count !== undefined)
      issue("SPELL_PATTERN_COUNT_ONLY");
    if (a.kind !== "line" && a.spacing !== undefined) issue("SPELL_LINE_SPACING_ONLY");
    if (a.kind !== "ring" && a.gap !== undefined) issue("SPELL_RING_GAP_ONLY");
    if (["damage", "burn", "projectile"].includes(a.kind) && a.radius !== undefined)
      issue("SPELL_AREA_RADIUS_ONLY");
    if (a.kind === "burn" && (a.period ?? 1) > (a.duration ?? 10))
      issue("SPELL_PERIOD_EXCEEDS_DURATION");
    const motion = a.cast !== undefined || a.channel !== undefined || a.finish !== undefined;
    if (motion && !a.unit) issue("SPELL_ANIMATION_REQUIRES_UNIT");
    if (a.actor && !motion) issue("SPELL_ACTOR_REQUIRES_ANIMATION");
    if (a.loopCast !== undefined && !a.cast) issue("SPELL_LOOP_REQUIRES_CAST");
    if (a.kind === "projectile" && (!a.sourceEffect || !a.sourceActor))
      issue("SPELL_PROJECTILE_TEMPLATES_REQUIRED");
    if (a.kind !== "projectile" && (a.sourceEffect || a.sourceActor))
      issue("SPELL_PROJECTILE_TEMPLATES_ONLY");
  });

export type SpellRecipe = z.infer<typeof spellRecipeSchema>;
