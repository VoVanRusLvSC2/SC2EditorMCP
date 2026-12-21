import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  archiveBackendAvailable,
  inspectArchive,
  extractArchive,
  type ArchiveEntry,
} from "../../archive/archiveAdapter.js";

type Component = { digest?: string; emptyIndex: boolean; layouts?: string[] };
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

export async function savedInventory(
  archive: string,
  removal?: { path: string; phase: "before" | "after" },
) {
  if (!archiveBackendAvailable()) return;
  const manifest = await inspectArchive(archive, { timeoutMs: 8000 }).catch(() => undefined);
  if (!manifest) return;
  const risk = localeRisk(manifest.entries);
  const rows = inventory(manifest.entries);
  if (removal) {
    const target = removal.path.toLowerCase();
    const matches = manifest.entries.filter(
      (e) => e.name.replaceAll("\\", "/").toLowerCase() === target,
    );
    if (removal.phase === "before") {
      if (matches.length !== 1 || matches[0].locale !== 0 || !rows.has("0:" + target))
        throw Error("LIVE_IMPORT_REMOVAL_SOURCE_UNCONFIRMED");
    } else if (matches.length) throw Error("LIVE_IMPORT_REMOVAL_RETAINED");
  }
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
      if (id === layoutIndex && entry.size <= 1024 * 1024)
        row.layouts = layoutIncludes(await fs.readFile(path.join(dir, file), "utf8"));
      if (entry.locale === 0 && id === "0:base.sc2data/gamedata.xml" && entry.size <= 256)
        row.emptyIndex = emptyIncludes(await fs.readFile(path.join(dir, file)));
    }
    return { rows, risk };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 4 });
  }
}
type LayoutChange =
  { op: "rename"; layout: string; name: string } | { op: "remove"; layout: string };
const layoutKey = (name: string) => "0:base.sc2data/ui/layout/" + name.toLowerCase() + ".sc2layout";
const layoutIndex = layoutKey("DescIndex");

// Recognize only the native flat index. Preserve unsupported XML without authorizing loss.
export function layoutIncludes(source: string) {
  const body = /^\uFEFF?\s*(?:<\?xml[^?]*\?>\s*)?<Desc>([\s\S]*)<\/Desc>\s*$/.exec(source)?.[1];
  if (body === undefined) return;
  const names: string[] = [];
  const rest = body.replace(
    /<Include\s+path="UI\/Layout\/([A-Za-z_][A-Za-z0-9_]{0,79})\.SC2Layout"\s*\/>/g,
    (_, name: string) => {
      names.push(name.toLowerCase());
      return "";
    },
  );
  if (!rest.trim() && new Set(names).size === names.length) return names.sort();
}

export function checkLayoutSource(before: Inventory | undefined, change: LayoutChange) {
  const valid = (n: string) =>
    /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(n) && layoutKey(n) !== layoutIndex;
  const layouts = before?.get(layoutIndex)?.layouts;
  if (
    (change.op !== "remove" && change.op !== "rename") ||
    !valid(change.layout) ||
    !before?.get(layoutKey(change.layout))?.digest ||
    !layouts?.includes(change.layout.toLowerCase()) ||
    (change.op === "rename" &&
      (!valid(change.name) ||
        before.has(layoutKey(change.name)) ||
        layouts.includes(change.name.toLowerCase())))
  )
    throw Error("LIVE_LAYOUT_CHANGE_SOURCE_UNCONFIRMED");
  return layouts;
}

function checkLayoutResult(before: Inventory, after: Inventory, change: LayoutChange) {
  const old = layoutKey(change.layout);
  const expected = checkLayoutSource(before, change).filter(
    (name) => name !== change.layout.toLowerCase(),
  );
  if (after.has(old)) throw Error("LIVE_LAYOUT_CHANGE_SOURCE_RETAINED");
  if (change.op === "rename") {
    if (after.get(layoutKey(change.name))?.digest !== before.get(old)?.digest)
      throw Error("LIVE_LAYOUT_CHANGE_CONTENT_MISMATCH");
    expected.push(change.name.toLowerCase());
  }
  if (JSON.stringify(expected.sort()) !== JSON.stringify(after.get(layoutIndex)?.layouts))
    throw Error("LIVE_LAYOUT_CHANGE_INDEX_MISMATCH");
  return old;
}

export function compareInventory(
  before: Inventory | undefined,
  after: Inventory | undefined,
  change?: LayoutChange,
  removedAsset?: string,
) {
  const removedKey = removedAsset && "0:" + removedAsset.toLowerCase();
  if (
    removedAsset !== undefined &&
    (change ||
      !removedKey?.startsWith("0:assets/") ||
      !before?.get(removedKey)?.digest ||
      after?.has(removedKey))
  )
    throw Error("LIVE_IMPORT_REMOVAL_UNCONFIRMED");
  if (change && !before) throw Error("LIVE_LAYOUT_CHANGE_SOURCE_UNCONFIRMED");
  if (!before) return { status: "unavailable" as const, normalized: undefined };
  if (!after) throw Error("LIVE_SAVED_INVENTORY_UNREADABLE");
  const verifiedLayout = change ? checkLayoutResult(before, after, change) : undefined;
  const missing: string[] = [],
    normalized: string[] = [],
    changed: string[] = [];
  for (const [id, entry] of before) {
    if (id === verifiedLayout || id === removedKey) continue;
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
    ...(removedAsset ? { verifiedImportRemoval: removedAsset } : {}),
    ...(change ? { verifiedLayoutChange: change } : {}),
    normalized,
    changed: changed.slice(0, 20),
    changedCount: changed.length,
    addedCount: [...after.keys()].filter((k) => !before.has(k)).length,
    scope:
      "Nonempty archive components by name and locale. SHA-256 changes can include native reserialization.",
  };
}
