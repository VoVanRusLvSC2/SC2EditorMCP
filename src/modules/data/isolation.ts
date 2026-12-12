import type { DataWorkspace } from "./workspace.js";
import * as z from "zod/v4";

const name = z.string().min(1);
export const isolationSchema = z
  .object({
    domain: name,
    reviewIsolation: z.boolean().optional(),
    id: name,
    owner: z
      .object({
        object: name,
        path: z.string().min(1).max(512),
        file: z.string().max(512).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

// Review only. Matching one edge does not establish an exclusive owner across modules.
export function isolationReview(
  report: Awaited<ReturnType<DataWorkspace["referenceQuery"]>>,
  args: z.infer<typeof isolationSchema>,
) {
  const typed = report.items.filter((r) => r.targetDomain === args.domain);
  // GUI parameters, placed instances and scripts are usage sites, not extra catalog owners.
  const known = typed.filter((r) => !("rewrite" in r));
  const uncertain = report.items.length - typed.length;
  const consumers = new Set(known.map((r) => r.object));
  const matching = args.owner
    ? known.filter(
        (r) =>
          r.object === args.owner!.object &&
          r.path === args.owner!.path &&
          (!args.owner!.file || args.owner!.file === r.file),
      )
    : [];
  const exact = matching.length === 1 && !report.truncated ? matching[0] : undefined;
  const shared = consumers.size > 1;
  const decision = shared
    ? "shared"
    : report.truncated || uncertain || !exact
      ? "unknown"
      : "single_observed_owner";
  return {
    target: { domain: args.domain, id: args.id },
    decision,
    coverage: report.coverage,
    total: report.total,
    truncated: report.truncated,
    unknownDomain: uncertain,
    observedConsumers: consumers.size,
    externalUses: typed.length - known.length,
    ownerMatches: matching.length,
    selected: exact,
    otherEdges: known.filter((r) => r !== exact).slice(0, 20),
    safeToEditInPlace: false,
    recommendation: shared
      ? "Create an independent record and rebind only the verified owner field. Review inherited consumers."
      : "No exclusivity guarantee. Inspect the exact incoming field and inherited links or create a fresh ability with data.unit.with_spells.",
    scope: report.scope,
  };
}
