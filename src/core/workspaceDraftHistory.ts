import { randomUUID } from "node:crypto";
import type { TransactionQueue } from "./fileTransactions.js";

type Direction = "undo" | "redo";
type BinaryGroup = { transactionId: string; files: string[] };
type DraftRestoration = { removedBinaryGroups?: BinaryGroup[]; restoredBinaryGroups?: BinaryGroup[] };
type DraftChange = {
  revisionId: string;
  files: string[];
  kind: "text" | "binary";
  retainedBytes: number;
  verify: () => Promise<void>;
  restore: (direction: Direction) => DraftRestoration;
};

const maxRevisions = 24;
const maxBytes = 64 * 1024 * 1024;
const describe = (change: DraftChange | undefined) => change
  ? { revisionId: change.revisionId, files: [...change.files], kind: change.kind } : null;

/** History for draft groups in one Workspace instance. Disk is a guard only. */
export class WorkspaceDraftHistory {
  private readonly undo: DraftChange[] = [];
  private readonly redo: DraftChange[] = [];
  private version = 0;
  constructor(private readonly queue: TransactionQueue) {}

  record(change: Omit<DraftChange, "revisionId">) {
    this.version++;
    this.redo.length = 0;
    this.undo.push({ ...change, revisionId: randomUUID() });
    let bytes = this.undo.reduce((sum, item) => sum + item.retainedBytes, 0);
    // Keep the latest action undoable even if a large Terrain group uses
    // the whole budget for retaining older groups.
    while (this.undo.length > 1 && (this.undo.length > maxRevisions || bytes > maxBytes))
      bytes -= this.undo.shift()!.retainedBytes;
  }

  supersede(files: string[]) {
    const changed = new Set(files);
    const retained = this.undo.filter(item => !item.files.some(file => changed.has(file)));
    if (retained.length === this.undo.length && !this.redo.length) return;
    this.undo.splice(0, this.undo.length, ...retained);
    this.redo.length = 0;
    this.version++;
  }

  inspect() {
    return this.queue.run(async () => ({
      undo: describe(this.undo.at(-1)), redo: describe(this.redo.at(-1)),
      scope: "current_workspace_session" as const, mutation: false,
    }));
  }

  step(direction: Direction, revisionId: string) {
    return this.queue.run(async () => {
      const source = direction === "undo" ? this.undo : this.redo;
      const destination = direction === "undo" ? this.redo : this.undo;
      const change = source.at(-1);
      if (!change || change.revisionId !== revisionId) throw Error("WORKSPACE_DRAFT_HISTORY_CHANGED");
      const version = this.version;
      await change.verify();
      if (version !== this.version) throw Error("WORKSPACE_DRAFT_HISTORY_CHANGED");
      const restored = change.restore(direction);
      source.pop();
      destination.push(change);
      this.version++;
      return { revisionId, direction, mode: "draft" as const,
        status: direction === "undo" ? "undone" as const : "redone" as const,
        files: [...change.files], ...restored };
    });
  }
}
