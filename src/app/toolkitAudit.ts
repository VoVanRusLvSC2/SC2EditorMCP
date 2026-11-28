import * as z from "zod/v4";
import { compareToolkitLayouts } from "../integrations/galaxyToolkit/layout.js";
import { auditToolkitMetadata } from "../integrations/galaxyToolkit/metadata.js";
import { toolkitRevision } from "../integrations/galaxyToolkit/runtime.js";
import type { Project } from "./project.js";

const name = z.string().min(1).max(256);
export const toolkitAuditSchema = z
  .object({
    entryFile: z.string().min(1).max(1024).optional(),
    layoutFile: z
      .string()
      .min(1)
      .max(1024)
      .regex(/\.(SC2Layout|StormLayout)$/i)
      .optional(),
    locale: z
      .string()
      .regex(/^[a-z]{2}[A-Z]{2}$/)
      .default("enUS"),
    data: z.object({ domain: name, id: name }).strict().optional(),
    textKey: name.optional(),
    trigger: name.optional(),
    limit: z.number().int().min(1).max(100).default(20),
  })
  .strict();
type AuditRequest = z.infer<typeof toolkitAuditSchema>;
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function projectToolkitAudit(
  project: Project,
  request: AuditRequest,
  includeComparisons = true,
) {
  const runtime = project.galaxyToolkit;
  try {
    if (!(await runtime.config()))
      return { status: "disabled" as const, revision: toolkitRevision };
  } catch (error) {
    return { status: "unavailable" as const, revision: toolkitRevision, reason: reason(error) };
  }
  const [script, layouts, metadata] = await Promise.allSettled([
    includeComparisons ? project.script.validate(request.entryFile) : undefined,
    includeComparisons
      ? compareToolkitLayouts(runtime, project.workspace, request.layoutFile, request.limit)
      : undefined,
    (async () => {
      const { references, ...referenceCounts } = await project.script.resourceReferences(
        request.limit,
      );
      const indexed = await auditToolkitMetadata(runtime, project.workspace, request, references);
      return indexed && { ...indexed, referenceCounts };
    })(),
  ]);
  return {
    status: "available" as const,
    revision: toolkitRevision,
    compiler: "NOT_EXECUTED",
    script:
      script.status === "fulfilled"
        ? script.value?.toolkit
        : { status: "unavailable", reason: reason(script.reason) },
    layouts:
      layouts.status === "fulfilled"
        ? layouts.value
        : { status: "unavailable", reason: reason(layouts.reason) },
    metadata:
      metadata.status === "fulfilled"
        ? metadata.value
        : { status: "unavailable", reason: reason(metadata.reason) },
  };
}
