import { z } from "zod";
import { surveyAnnotations } from "./tacticalSchemeInputs.js";
export const archiveSurveyInput = z
  .object({
    archive: z.string().min(1).max(512),
    title: z.string().trim().min(1).max(64).optional(),
    annotations: surveyAnnotations.optional(),
  })
  .strict();
