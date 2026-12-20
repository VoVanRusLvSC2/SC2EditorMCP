// Resolve catalog IDs against the current native Data source. Restore the editor view after
// the lookup and retain the original error if both steps fail.

import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import { DATA_CATALOG_DOMAINS } from "../../core/formats/catalogDomains.js";
import {
  bindGuiCatalogContext,
  type GuiCatalogIdentity,
  type GuiCatalogReference,
} from "../trigger/catalogContext.js";
import type { MemoryDesktop } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { withEditorLease } from "./editorLease.js";
import { resolveEditorModuleContext } from "./triggerContext.js";

export const liveCatalogReferenceLimit = 32;
export const liveCatalogReferences = z
  .array(
    z
      .object({
        domain: z.enum(DATA_CATALOG_DOMAINS),
        id: z
          .string()
          .min(1)
          .max(127)
          .refine((v) => ![...v].some((c) => c.charCodeAt(0) < 32)),
      })
      .strict(),
  )
  .min(1)
  .max(liveCatalogReferenceLimit);
const row = z.object({
  ready: z.literal(true),
  domain: z.string(),
  id: z.string(),
  source: z.string().min(1),
  label: z.string(),
});
const waiting = z.object({ ready: z.literal(false), scannedRows: z.int().min(0).max(10000).optional() });
/** Inspect one exact identity while the caller owns the Data-frame lease. */
export async function findLiveCatalogEntry(
  desktop: MemoryDesktop,
  window: EditorWindow,
  ref: GuiCatalogReference,
  pause: (ms: number) => Promise<void>,
): Promise<GuiCatalogIdentity | undefined> {
  const found = await findLiveCatalogRow(desktop, window, ref, pause);
  return found && { domain: found.domain, id: found.id, source: found.source };
}

/** Read the prepared view without releasing the caller’s filter or lease. */
export async function readPreparedCatalogRow(
  desktop: MemoryDesktop,
  window: EditorWindow,
  ref: GuiCatalogReference,
  token: string,
  pause: (ms: number) => Promise<void>,
) {
  // The original catalog finishes refreshing asynchronously after changing its filters.
  let previousRows: number | undefined;
  let stableMs = 0;
  let delay = 100;
  for (let attempt = 0; attempt < 20; ++attempt) {
    const value = await desktop.command(window, 92, { token });
    const parsed = row.safeParse(value);
    if (parsed.success) {
      const { domain, id } = parsed.data;
      if (domain !== ref.domain || id !== ref.id) throw Error("LIVE_CATALOG_IDENTITY_MISMATCH");
      return parsed.data;
    }
    const observed = waiting.safeParse(value);
    if (!observed.success) throw Error("LIVE_CATALOG_LOOKUP_UNCONFIRMED");
    const count = observed.data.scannedRows;
    // Only a complete scan of the requested domain can establish absence.
    // A stale header, partially built list or changed count restarts the interval.
    stableMs = count !== undefined && count === previousRows ? stableMs + delay : 0;
    if (stableMs >= 2000) return undefined;
    delay = stableMs > 0 ? Math.min(delay * 2, 500) : 100;
    previousRows = count;
    if (attempt < 19) await pause(delay);
  }
  throw Error("LIVE_CATALOG_LOOKUP_UNCONFIRMED");
}

export async function findLiveCatalogRow(
  desktop: MemoryDesktop,
  window: EditorWindow,
  ref: GuiCatalogReference,
  pause: (ms: number) => Promise<void>,
) {
  const token = randomUUID();
  let restore = false;
  let lookupFailed = false;
  try {
    // The original view may already be acquired even if the first response
    // timed out. Restore only this token, including on an uncertain acquire.
    const prepared = await desktop.command(window, 91, { token, unit: ref.id, value: ref.domain });
    restore = true;
    z.object({ prepared: z.literal(true) }).parse(prepared);
    return await readPreparedCatalogRow(desktop, window, ref, token, pause);
  } catch (error) {
    lookupFailed = true;
    if (error instanceof Error && error.message === "LIVE_MEMORY_NATIVE_TIMEOUT") restore = true;
    throw error;
  } finally {
    if (restore) {
      try {
        z.object({ viewRestored: z.literal(true) }).parse(await desktop.command(window, 93, { token }));
      } catch (error) {
        // A restore failure takes precedence only if the lookup itself succeeded.
        // eslint-disable-next-line no-unsafe-finally -- preserve the original lookup failure
        if (!lookupFailed) throw error;
      }
    }
  }
}

/** No archive catalog mirrors: ask the original live Data list for exact raw IDs. */
export async function captureTriggerCatalog(
  desktop: MemoryDesktop,
  target: { archive: string; windowId: string },
  values: readonly GuiCatalogReference[],
  pause: (ms: number) => Promise<void>,
  includeMissing = false,
) {
  // Rechecks may receive identities with a source field. Only domain/ID belong
  // to the strict native request; source must be read again from the Editor.
  const refs = liveCatalogReferences.parse(values.map(({ domain, id }) => ({ domain, id })));
  const data = await resolveEditorModuleContext(desktop, target, pause, "Data");
  return withEditorLease(data, async () => {
    const identities: GuiCatalogIdentity[] = [];
    const missing: GuiCatalogReference[] = [];
    for (const ref of refs) {
      const current = desktop.window
        ? await desktop.window(data.windowId)
        : (await desktop.windows()).find((w) => w.windowId === data.windowId);
      if (
        !current?.enabled ||
        current.processId !== data.processId ||
        current.processStart !== data.processStart ||
        !(await currentDocumentMatches(desktop, current, target.archive))
      )
        throw Error("LIVE_CATALOG_DOCUMENT_CHANGED");
      const identity = await findLiveCatalogEntry(desktop, current, ref, pause);
      if (identity) identities.push(identity);
      else if (includeMissing) missing.push(ref);
      else throw Error("LIVE_CATALOG_REFERENCE_UNRESOLVED: " + ref.domain + ":" + ref.id);
    }
    const context = bindGuiCatalogContext(identities);
    return {
      identities,
      missing,
      context,
      revision: context.revision,
      windowId: data.windowId,
      scope:
        "Exact raw IDs and source identity in current original Data lists; includes committed unsaved objects; not pending XML, complete XML or gameplay validation",
    };
  });
}
