import { z } from "zod";
import { nativeComparisonInput } from "./nativeComparison.js";
import { keyZoneFindings } from "./campaignKeyZones.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.string().min(1).max(512);
const atlasAxis = z.enum([
  "mission-route",
  "terrain",
  "encounters",
  "materials",
  "functional-props",
  "lighting",
  "storytelling",
  "map-edge",
]);
const text = z.string().trim().min(12).max(1200);
const observations = z
  .array(
    z
      .object({
        axis: atlasAxis,
        title: z.string().trim().min(4).max(100),
        verdict: z.enum(["pass", "rework"]),
        frames: z
          .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/))
          .min(1)
          .max(12),
        observed: text,
        repair: text.optional(),
      })
      .strict()
      .refine(
        (row) => row.verdict === "pass" || row.repair,
        "Rework requires a repair instruction",
      ),
  )
  .max(40);
export const campaignCriticInput = z
  .object({
    planId: hash,
    revision: hash,
    reference: z.object({ archive: file, revision: hash }).strict().optional(),
    gameReport: file.optional(),
    repeatGameReport: file.optional(),
    sightlines: z.boolean().optional(),
    playthrough: file.optional(),
    frames: nativeComparisonInput.optional(),
    terrainOverviewId: z.string().min(1).max(32).optional(),
    reframed: z
      .array(
        z
          .object({ id: z.string().regex(/^View[1-9][0-9]*$/), photo: file, receipt: file })
          .strict(),
      )
      .max(256)
      .optional(),
    views: z
      .array(
        z
          .object({ id: z.string().regex(/^View[1-9][0-9]*$/), photo: file, receipt: file })
          .strict(),
      )
      .max(256)
      .optional(),
    observations: observations.default([]),
    keyZones: keyZoneFindings.default([]),
    release: z.boolean().default(false),
  })
  .strict()
  .refine(
    (input) =>
      !input.terrainOverviewId || input.frames?.some((f) => f.id === input.terrainOverviewId),
    "Terrain overview requires a pinned pair",
  )
  .refine(
    (input) => !input.repeatGameReport || !!input.gameReport,
    "A repeated game requires the first game report",
  )
  .refine(
    (input) => !input.frames || input.reference,
    "Frame pairs require a pinned reference archive",
  );
const pastTrial = z
  .object({ planId: hash, revision: hash, gameReport: file, repeatGameReport: file })
  .strict();
export const campaignRefinementInput = z
  .object({
    review: campaignCriticInput,
    candidatePlanId: hash.optional(),
    autoLighting: z.literal(true).optional(),
    autoComposition: z.literal(true).optional(),
    preferDressing: z.literal(true).optional(),
    previousSurface: pastTrial.optional(),
    previousDressing: z.array(pastTrial).min(1).max(3).optional(),
  })
  .strict()
  .refine(
    (a) =>
      !a.previousSurface ||
      (a.autoComposition &&
        !a.preferDressing &&
        a.review.repeatGameReport &&
        a.previousSurface.revision !== a.review.revision &&
        a.previousSurface.gameReport !== a.previousSurface.repeatGameReport),
    "A surface comparison requires distinct repeated reviews and automatic composition",
  )
  .refine(
    (a) =>
      !a.previousDressing ||
      (a.autoComposition &&
        a.review.repeatGameReport &&
        new Set(a.previousDressing.map((x) => x.planId)).size === a.previousDressing.length &&
        a.previousDressing.every(
          (x) => x.revision !== a.review.revision && x.gameReport !== x.repeatGameReport,
        )),
    "Dressing history needs distinct plans and repeated game reports",
  )
  .refine(
    (a) => !a.preferDressing || !!a.autoComposition,
    "Dressing requires automatic composition",
  )
  .refine(
    (a) => [a.candidatePlanId, a.autoLighting, a.autoComposition].filter(Boolean).length === 1,
    "Choose one refinement method",
  );
export { file, atlasAxis, observations };
