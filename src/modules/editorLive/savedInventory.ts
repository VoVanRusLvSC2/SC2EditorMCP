import {
  archiveBackendAvailable,
  inspectArchive,
  type ArchiveEntry,
} from "../../archive/archiveAdapter.js";

/** Only identity and presence are observed. Native Editor may reserialize any component. */
export function inventory(entries: ArchiveEntry[]) {
  return new Set(
    entries
      .filter((e) => !e.internal && e.size > 0)
      .map((e) => e.locale + ":" + e.name.replaceAll("\\", "/").toLowerCase()),
  );
}

export async function savedInventory(archive: string) {
  if (!archiveBackendAvailable()) return undefined;
  try {
    return inventory((await inspectArchive(archive, { timeoutMs: 8000 })).entries);
  } catch {
    return undefined;
  }
}

export function compareInventory(before: Set<string> | undefined, after: Set<string> | undefined) {
  if (!before) return { status: "unavailable" as const };
  if (!after) throw Error("LIVE_SAVED_INVENTORY_UNREADABLE");
  const missing = [...before].filter((name) => !after.has(name));
  if (missing.length)
    throw Error("LIVE_SAVED_COMPONENTS_MISSING: " + JSON.stringify(missing.slice(0, 20)));
  return {
    status: "present" as const,
    checked: before.size,
    scope: "Nonempty component names and locale IDs only",
  };
}
