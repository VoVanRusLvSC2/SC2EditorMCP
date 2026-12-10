// Reconcile open Data XML with the archive after native Save. A clean title alone cannot prove
// that the typed XML reached disk.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import { inspectArchive, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { documentDirty, type EditorWindow } from "./desktop.js";
import { dataXmlSignature, isEmptyDataCatalog, liveDataAnchorDomain, matchesSavedCatalogFieldRewrites } from "./dataXml.js";
import { liveFileDigest } from "./identity.js";
import type { MemoryDesktop } from "./memoryDesktop.js";
import { transferDirectory } from "./transferDirectory.js";

/** Clear a committed XML buffer's dirty flag after full saved-catalog readback. */
export async function acknowledgeSavedDataBuffers(
  desktop: MemoryDesktop,
  terrain: EditorWindow,
  archive: string,
  expectedSha256: string,
) {
  const results: Array<{ unit: string; status: string }> = [];
  for (const window of await desktop.windows()) {
    if (
      window.processId !== terrain.processId || window.processStart !== terrain.processStart ||
      !window.enabled || !window.title.startsWith("Data - [") ||
      !(await currentDocumentMatches(desktop, window, archive))
    ) continue;
    const { unit, domain, grouped, catalog } = z.object({
      unit: z.string(), domain: liveDataAnchorDomain.default("Unit"), grouped: z.boolean().default(false),
      catalog: z.boolean().default(false),
    }).parse(
      await desktop.command(window, 40, { field: "persisted_status" }),
    );
    if (!(catalog ? unit === path.basename(archive) : /^[A-Za-z_][A-Za-z0-9_]{0,126}$/.test(unit)) ||
        (documentDirty(window) && !grouped)) continue;

    const token = randomUUID();
    const snapshot = z.object({
      snapshotExported: z.literal(true), fingerprint: z.string(), bytes: z.number().int().positive().max(1024 ** 2),
    }).parse(await desktop.command(window, 40, {
      unit, value: domain, token, ...(grouped ? { field: "persisted_export" } : {}),
    }));
    const file = path.join(await transferDirectory(desktop, window, "data"), token + ".xml");
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== snapshot.bytes)
        throw Error("LIVE_DATA_SAVED_SNAPSHOT_INVALID");
      const source = await fs.readFile(file, "utf8");
      if ((await liveFileDigest(archive)) !== expectedSha256) throw Error("LIVE_DATA_SAVED_ARCHIVE_CHANGED");
      const component = `Base.SC2Data/GameData/${domain}Data.xml`;
      const absent = catalog && isEmptyDataCatalog(source) && !(await inspectArchive(archive)).entries.some(entry =>
        !entry.internal && entry.locale === 0 && entry.name.replaceAll("\\", "/").toLowerCase() === component.toLowerCase());
      const saved = absent ? "<Catalog/>" : (await readArchiveEntry(archive, component)).toString("utf8");
      const options = { implicitCommandCardIndex: grouped && domain === "Unit" };
      if (dataXmlSignature(source, options) !== dataXmlSignature(saved, options) &&
          !(grouped && matchesSavedCatalogFieldRewrites(source, saved))) {
        results.push({ unit, status: "preserved_unmatched_saved_catalog" });
        continue;
      }
      if ((await liveFileDigest(archive)) !== expectedSha256 ||
          !(await currentDocumentMatches(desktop, window, archive)))
        throw Error("LIVE_DATA_SAVED_DOCUMENT_CHANGED");
      z.object({ persistedBufferAcknowledged: z.literal(true) }).parse(await desktop.command(window, 40, {
        field: "mark_persisted", unit, value: domain, expected: snapshot.fingerprint,
      }));
      results.push({ unit, status: "saved_buffer_acknowledged" });
    } finally {
      await fs.unlink(file).catch(() => undefined);
    }
  }
  return results;
}
