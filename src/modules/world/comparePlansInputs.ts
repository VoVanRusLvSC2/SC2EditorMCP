import { z } from "zod";
import { triggerSchemeInput, plannedTriggerSchemeInput } from "./triggerSchemeWorkspaceInputs.js";
import { nativeComparisonInput } from "./nativeComparison.js";
const side = triggerSchemeInput;
export const comparePlansInput = z
  .object({
    reference: side,
    candidate: z.union([side, plannedTriggerSchemeInput]),
    nativeFrames: nativeComparisonInput.optional(),
  })
  .strict();
export { side };
