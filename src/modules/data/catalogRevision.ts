import { createHash } from "node:crypto";
import type { CatalogRecord } from "./catalogTypes.js";

// The ordered, effective XML includes staged changes. Do not rely on file times.
export function catalogRevision(records: readonly CatalogRecord[], context: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(context));
  for (const r of records)
    hash.update(
      JSON.stringify([
        r.file,
        r.absolute,
        r.layer,
        r.declarationOrder,
        r.engineActive,
        r.activationMode,
        r.activationWarnings,
        r.dependencyAvailability,
        r.document.sha256,
      ]),
    );
  return hash.digest("hex");
}
