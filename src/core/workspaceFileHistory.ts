import { createHash } from "node:crypto";
import { commitFiles, readSnapshot, type FileSnapshot, type TransactionQueue } from "./fileTransactions.js";
import { listFileRevisionIds, readFileRevision, readRevisionBytes } from "./recoveryJournal.js";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const historySnapshot = (ids: string[]) => digest(Buffer.from([...ids].sort().join("\n")));
type Entry = Awaited<ReturnType<typeof readFileRevision>>["manifest"]["entries"][number];

function identity(entry: Entry, side: "before" | "after") {
  return side === "before" ? { exists: entry.originalExists, sha256: entry.originalSha256, member: entry.before }
    : { exists: entry.afterExists, sha256: entry.afterSha256, member: entry.after! };
}

/** Durable before/after groups for committed component transactions. */
export class WorkspaceFileHistory {
  constructor(private readonly root: string, private readonly resolve: (file: string) => string,
              private readonly queue: TransactionQueue, private readonly guard: (files: string[]) => void) {}

  private archivePaths(files: string[]) {
    return files.some(file => /\.sc2(?:map|mod)$/i.test(file));
  }

  async list(offset: number, limit: number) {
    return this.queue.run(async () => {
      const ids = await listFileRevisionIds(this.root);
      const records: { revisionId: string; committedAt: number; files: string[]; archivePaths: boolean }[] = [];
      for (let first = 0; first < ids.length; first += 12) {
        const batch = await Promise.all(ids.slice(first, first + 12).map(id => readFileRevision(this.root, id)));
        for (const { manifest } of batch) {
          const files = manifest.entries.map(entry => entry.file);
          records.push({ revisionId: manifest.revisionId!, committedAt: manifest.committedAt!, files,
            archivePaths: this.archivePaths(files) });
        }
      }
      records.sort((a, b) => b.committedAt - a.committedAt || a.revisionId.localeCompare(b.revisionId));
      const revisions = records.slice(offset, offset + limit);
      return { revisions, total: records.length, nextOffset: offset + limit < records.length ? offset + limit : null,
        snapshot: historySnapshot(ids), mutation: false };
    });
  }

  async step(direction: "undo" | "redo", revisionId: string, expectedSnapshot?: string) {
    return this.queue.run(async () => {
      if (expectedSnapshot && historySnapshot(await listFileRevisionIds(this.root)) !== expectedSnapshot)
        throw Error("WORKSPACE_HISTORY_CHANGED: Refresh project history before trying again");
      const { directory, manifest } = await readFileRevision(this.root, revisionId);
      const keys = manifest.entries.map(entry => entry.file);
      if (this.archivePaths(keys)) throw Error("WORKSPACE_HISTORY_ARCHIVE_REQUIRES_DOCUMENT_WORKFLOW");
      const validateDrafts = () => this.guard(keys);
      validateDrafts();
      const originals = new Map<string, FileSnapshot>(), next = new Map<string, Buffer>(), removeFiles = new Set<string>();
      const from = direction === "undo" ? "after" : "before";
      const to = direction === "undo" ? "before" : "after";
      for (const entry of manifest.entries) {
        const expected = identity(entry, from), replacement = identity(entry, to);
        const disk = await readSnapshot(this.resolve(entry.file));
        if (disk.exists !== expected.exists || (disk.exists && digest(disk.bytes) !== expected.sha256))
          throw Error("WORKSPACE_HISTORY_STALE: " + entry.file);
        originals.set(entry.file, disk);
        next.set(entry.file, await readRevisionBytes(directory, replacement.member, replacement.sha256));
        if (!replacement.exists) removeFiles.add(entry.file);
      }
      const files = await commitFiles(this.resolve, originals, next, { backup: false, removeFiles, guard: validateDrafts, journalRoot: this.root });
      return { revisionId, direction, status: direction === "undo" ? "undone" : "redone", files };
    });
  }
}
