import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  archiveBackendAvailable,
  inspectArchive,
  extractArchive,
  type ArchiveEntry,
} from "../../archive/archiveAdapter.js";

type Component = { digest?: string; emptyIndex: boolean };
type Inventory = Map<string, Component>;
const key = (entry: ArchiveEntry) =>
  entry.locale + ":" + entry.name.replaceAll("\\", "/").toLowerCase();
export function inventory(entries: ArchiveEntry[]): Inventory {
  return new Map(
    entries.filter((e) => !e.internal && e.size > 0).map((e) => [key(e), { emptyIndex: false }]),
  );
}
export function emptyIncludes(data: Buffer) {
  return /^\uFEFF?\s*(?:<\?xml\s+version="1\.0"\s+encoding="utf-8"\s*\?>\s*)?<Includes\s*\/>\s*$/u.test(
    data.toString("utf8"),
  );
}
export function localeRisk(entries: ArchiveEntry[]) {
  const locales = new Set<string>();
  for (const e of entries) {
    if (e.internal || !e.size) continue;
    const name = e.name.replaceAll("\\", "/");
    const code = /^([a-z]{2}[a-z]{2})\.SC2Data\/LocalizedData\//i.exec(name)?.[1];
    if (code) locales.add(code.toLowerCase());
    if (e.locale !== 0 && !code) locales.add("mpq-" + e.locale);
  }
  return { locales: [...locales].sort(), multiple: locales.size > 1 };
}
export async function inspectLocales(archive: string) {
  if (!archiveBackendAvailable()) return;
  const manifest = await inspectArchive(archive, { timeoutMs: 8000 }).catch(() => undefined);
  return manifest && localeRisk(manifest.entries);
}
/** Cache only derived locale names. A fresh archive digest is required for every lookup.
 * Save always collects its own complete inventory, independently of this read-only hint. */
export class LocaleRevision {
  private entry?: { archive: string; sha256: string; locales: string[]; multiple: boolean };

  async read(
    archive: string,
    sha256: string,
    digest: (file: string) => Promise<string>,
    inspect = inspectLocales,
  ) {
    const cached = this.entry;
    if (cached?.archive === archive && cached.sha256 === sha256)
      return { locales: cached.locales.slice(), multiple: cached.multiple };

    const risk = await inspect(archive);
    if (!risk) return;
    if ((await digest(archive)) !== sha256) throw Error("LIVE_DOCUMENT_ARCHIVE_CHANGED");
    if (risk.locales.length <= 256)
      this.entry = { archive, sha256, locales: risk.locales.slice(), multiple: risk.multiple };
    return risk;
  }
}

export async function savedInventory(archive: string) {
  if (!archiveBackendAvailable()) return;
  const manifest = await inspectArchive(archive, { timeoutMs: 8000 }).catch(() => undefined);
  if (!manifest) return;
  const risk = localeRisk(manifest.entries);
  const rows = inventory(manifest.entries);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-save-"));
  try {
    const dir = path.join(tmp, "files");
    const { verification } = await extractArchive(archive, dir, { timeoutMs: 30000 });
    for (const entry of manifest.entries) {
      const id = key(entry),
        row = rows.get(id);
      if (!row) continue;
      const file = entry.localPath.replaceAll("\\", "/");
      row.digest = verification.contentSha256[file];
      if (!row.digest) throw Error("LIVE_SAVED_HASH_MISSING: " + file);
      if (entry.locale === 0 && id === "0:base.sc2data/gamedata.xml" && entry.size <= 256)
        row.emptyIndex = emptyIncludes(await fs.readFile(path.join(dir, file)));
    }
    return { rows, risk };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 4 });
  }
}
export function compareInventory(before: Inventory | undefined, after: Inventory | undefined) {
  if (!before) return { status: "unavailable" as const };
  if (!after) throw Error("LIVE_SAVED_INVENTORY_UNREADABLE");
  const missing: string[] = [],
    normalized: string[] = [],
    changed: string[] = [];
  for (const [id, entry] of before) {
    const next = after.get(id);
    const emptied = id === "0:base.sc2data/gamedata.xml" && !entry.emptyIndex && next?.emptyIndex;
    if (!next || emptied) {
      if (id === "0:base.sc2data/gamedata.xml" && entry.emptyIndex) normalized.push(id);
      else missing.push(id);
    } else if (entry.digest !== next.digest) changed.push(id);
  }
  if (missing.length)
    throw Error("LIVE_SAVED_COMPONENTS_MISSING: " + JSON.stringify(missing.slice(0, 20)));
  return {
    status: "present" as const,
    checked: before.size,
    normalized,
    changed: changed.slice(0, 20),
    changedCount: changed.length,
    addedCount: [...after.keys()].filter((k) => !before.has(k)).length,
    scope:
      "Nonempty archive components by name and locale. SHA-256 changes can include native reserialization.",
  };
}
