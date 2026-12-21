import * as z from "zod/v4";
import { documentTargetSchema } from "./documentIdentity.js";
import { liveDataAnchorId } from "./dataGroupJournal.js";
import {
  liveCameraPosePatch,
  liveCircleGeometry,
  liveCreateDamageEffect,
  liveCreateTypedData,
  liveCreateUnitData,
  liveDiamondGeometry,
  liveLightingPatch,
  liveMapOptionPatch,
  livePlayerPatch,
  liveRectangleBounds,
  liveRegionCreateShape,
  liveRegionShapePatch,
} from "./componentTransfer.js";
const revisionTarget = documentTargetSchema
  .extend({
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const layoutId = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/)
  .refine((name) => name.toLowerCase() !== "descindex");
export const documentSaveSchema = revisionTarget
  .extend({
    pendingImportRemovalId: z.uuid().optional(),
    expectedLayoutChange: z
      .discriminatedUnion("op", [
        z.object({ op: z.literal("rename"), layout: layoutId, name: layoutId }).strict(),
        z.object({ op: z.literal("remove"), layout: layoutId }).strict(),
      ])
      .optional(),
  })
  .strict();
export const documentHistoryActionSchema = documentTargetSchema
  .extend({ historyId: z.uuid() })
  .strict();
export const documentSaveRecoverySchema = revisionTarget.extend({ revisionId: z.uuid() }).strict();
export const documentMapOptionsSchema = documentTargetSchema
  .extend({
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: liveMapOptionPatch.optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing options requires the current archive SHA-256",
  );
export const documentMapPlayerSchema = documentTargetSchema
  .extend({
    playerId: z.number().int().min(1).max(14),
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: livePlayerPatch.optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing a player requires the current archive SHA-256",
  );
export const documentMapVariantsSchema = documentTargetSchema
  .extend({
    archive: documentTargetSchema.shape.archive.refine(
      (value) => /\.SC2Map$/i.test(value),
      "Game variants require the current map archive",
    ),
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: z
      .object({ addCustom: z.literal(true) })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Adding a variant requires the current archive SHA-256",
  );
export const documentRegionRectangleSchema = documentTargetSchema
  .extend({
    archive: documentTargetSchema.shape.archive.refine(
      (value) => /\.SC2Map$/i.test(value),
      "Regions require the current map archive",
    ),
    name: z
      .string()
      .min(1)
      .max(80)
      // eslint-disable-next-line no-control-regex -- reject control characters in user input
      .refine((name) => name.trim().length > 0 && !/[\x00-\x1f]/.test(name)),
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: z.object({ bounds: liveRectangleBounds }).strict().optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing a region requires the current archive SHA-256",
  );
export const documentRegionCircleSchema = documentTargetSchema
  .extend({
    archive: documentRegionRectangleSchema.shape.archive,
    name: documentRegionRectangleSchema.shape.name,
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: z.object({ geometry: liveCircleGeometry }).strict().optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing a region requires the current archive SHA-256",
  );
export const documentRegionDiamondSchema = documentTargetSchema
  .extend({
    archive: documentRegionRectangleSchema.shape.archive,
    name: documentRegionRectangleSchema.shape.name,
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: z.object({ geometry: liveDiamondGeometry }).strict().optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing a region requires the current archive SHA-256",
  );
export const documentRegionListSchema = documentTargetSchema
  .extend({ archive: documentRegionRectangleSchema.shape.archive })
  .strict();
export const documentRegionCreateSchema = documentRegionListSchema
  .extend({
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    expectedFingerprint: z.string().regex(/^\d+$/),
    shape: liveRegionCreateShape,
  })
  .strict();
export const documentRegionShapesSchema = documentRegionListSchema
  .extend({
    name: documentRegionRectangleSchema.shape.name,
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    patch: liveRegionShapePatch.optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing region shapes requires the current archive SHA-256",
  );
export const documentRegionRenameSchema = documentRegionListSchema
  .extend({
    name: documentRegionRectangleSchema.shape.name,
    newName: documentRegionRectangleSchema.shape.name,
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    expectedFingerprint: documentRegionCreateSchema.shape.expectedFingerprint,
  })
  .strict();
export const documentCreateDataUnitSchema = documentRegionListSchema
  .extend({
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    unit: liveCreateUnitData,
  })
  .strict();
export const documentRemoveDataUnitSchema = documentTargetSchema
  .extend({
    archive: documentTargetSchema.shape.archive.refine(
      (value) => /\.SC2Map$/i.test(value),
      "Unit removal requires the current map archive",
    ),
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    id: liveDataAnchorId,
  })
  .strict();
export const documentAttachUnitAbilitySchema = documentTargetSchema
  .extend({
    archive: documentTargetSchema.shape.archive.refine(
      (value) => /\.SC2Map$/i.test(value),
      "Unit ability links require the current map archive",
    ),
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    unit: liveDataAnchorId,
    ability: liveDataAnchorId,
  })
  .strict();
export const documentCreateDamageEffectSchema = documentRegionListSchema
  .extend({
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    effect: liveCreateDamageEffect,
  })
  .strict();
export const documentCreateTypedDataSchema = documentRegionListSchema
  .extend({
    expectedSha256: documentSaveSchema.shape.expectedSha256,
    entry: liveCreateTypedData,
  })
  .strict();
const cameraDocumentTarget = documentTargetSchema.extend({
  archive: documentTargetSchema.shape.archive.refine(
    (value) => /\.SC2Map$/i.test(value),
    "Cameras require the current map archive",
  ),
  expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
});
export const documentMapCamerasSchema = cameraDocumentTarget
  .extend({
    patch: z
      .object({ captureView: z.literal(true), expectedFingerprint: z.string().regex(/^\d+$/) })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Capturing a camera requires the current archive SHA-256",
  );
export const documentMapCameraSchema = cameraDocumentTarget
  .extend({
    name: documentRegionRectangleSchema.shape.name,
    includeOptics: z.boolean().optional(),
    patch: liveCameraPosePatch.optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing a camera requires the current archive SHA-256",
  );
export const documentLightingPresetsSchema = documentTargetSchema
  .extend({
    offset: z.number().int().min(0).max(1024).default(0),
  })
  .strict();
export const documentLightingAmbientSchema = documentTargetSchema
  .extend({
    archive: documentTargetSchema.shape.archive.refine(
      (value) => /\.SC2Map$/i.test(value),
      "Lighting requires the current map archive",
    ),
    preset: z.string().regex(/^[A-Za-z0-9_]{1,63}$/),
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
      .default("00:00:00"),
    expectedSha256: documentSaveSchema.shape.expectedSha256.optional(),
    includeMultipliers: z.boolean().default(false),
    patch: liveLightingPatch.optional(),
  })
  .strict()
  .refine(
    (value) => !value.patch || !!value.expectedSha256,
    "Changing lighting requires the current archive SHA-256",
  );
