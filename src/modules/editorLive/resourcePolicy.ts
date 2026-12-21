import * as z from "zod/v4";
import { documentTargetSchema } from "./documentIdentity.js";
import { PendingComponent } from "./pendingComponent.js";
import type { EditorWindow } from "./desktop.js";

/** Resource imports must not accidentally distribute tooling or source code. */
export function forbiddenResourceName(name: string): boolean {
  return /\.(dll|exe|pdb|cpp|cc|cxx|c|h|hpp|hxx|cs|py|pyw|rs|go|java|ts|js|mjs|ps1|sh|bat|cmd|zip|sc2map|sc2mod)$/i.test(
    name,
  );
}

export const assetName = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
  .refine((n) => !n.includes("..") && !forbiddenResourceName(n), "Resource files only");
export const removalPath = z
  .string()
  .max(127)
  .regex(/^Assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9][A-Za-z0-9_.-]*$/)
  .refine((entry) => assetName.safeParse(entry.split("/").at(-1)).success, "Resource files only");
export const nativeImportFileBytes = 16 * 1024 * 1024;
const fileSchema = z
  .object({
    name: assetName,
    size: z.number().int().positive().max(nativeImportFileBytes),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const pendingIdentity = documentTargetSchema.omit({ windowId: true }).extend({
  id: z.string().uuid(),
  processId: z.number().int().positive(),
  processStart: z.string().regex(/^\d+$/),
  archiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const pendingSchema = z.union([
  pendingIdentity
    .extend({ prefix: z.string().max(96), files: z.array(fileSchema).min(1).max(16) })
    .strict(),
  pendingIdentity.extend({ removePath: removalPath }).strict(),
]);

export const pendingImports = new PendingComponent(
  "pending-imports",
  pendingSchema,
  "LIVE_IMPORT_PENDING",
);

export async function pendingRemovalPath(
  window: EditorWindow,
  archive: string,
  digest: string,
  id: string,
) {
  const record = await pendingImports.read(window, archive);
  if (!record || record.id !== id || record.archiveSha256 !== digest || !("removePath" in record))
    throw Error("LIVE_IMPORT_REMOVAL_RECEIPT_MISMATCH");
  return record.removePath;
}
