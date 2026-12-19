// Serialize native operations by process ID and start time. A logical edit may lend its lease
// to one existing provider at a time.

import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import type { EditorWindow } from "./desktop.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { withWorkspaceLock } from "../../core/workspaceLock.js";

type ProcessIdentity = Pick<EditorWindow, "processId" | "processStart">;
interface SequenceLease {
  coordinator: boolean;
  key: string;
  active: boolean;
  borrowed: boolean;
}
const sequences = new AsyncLocalStorage<SequenceLease>();
const processKey = (window: ProcessIdentity) => `${window.processId}-${window.processStart}`;

async function reclaimEditorLease(file: string, gate: string) {
  return withWorkspaceLock(gate, async () => {
    const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!stat) return true;
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) return false;
    const current = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (current === undefined) return true;
    // Legacy leases contain only a UUID and cannot establish that the owner exited.
    const ownerPid = Number(/^sc2-live-lease-v2 ([1-9]\d*) [a-f0-9-]{36}\n$/.exec(current)?.[1]);
    if (!Number.isSafeInteger(ownerPid) || ownerPid > 0x7fffffff) return false;
    try {
      process.kill(ownerPid, 0);
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") return false;
    }
    if ((await fs.readFile(file, "utf8")) !== current) return false;
    await fs.unlink(file);
    return true;
  });
}

/** All visible native authoring clients serialize by process creation identity. */
export async function withEditorLease<T>(window: ProcessIdentity, work: () => Promise<T>) {
  const sequence = sequences.getStore();
  if (sequence?.active) {
    if (sequence.key !== processKey(window)) throw Error("LIVE_EDITOR_SEQUENCE_PROCESS_CHANGED");
    if (sequence.borrowed) throw Error("LIVE_EDITOR_SEQUENCE_OVERLAP");
    sequence.borrowed = true;
    try {
      return await work();
    } finally {
      sequence.borrowed = false;
    }
  }
  const directory = path.join(os.tmpdir(), "SC2EditorToolkit-live-memory");
  await fs.mkdir(directory, { recursive: true });
  const key = processKey(window),
    file = path.join(directory, `${key}.lock`),
    nonce = randomUUID(),
    owner = `sc2-live-lease-v2 ${process.pid} ${nonce}\n`,
    initial = path.join(directory, `.lease-init-${nonce}.tmp`);
  const busy = () => Error("LIVE_MEMORY_EDITOR_LEASE_BUSY: " + file);
  const claim = () => fs.link(initial, file);
  try {
    await fs.writeFile(initial, owner, { flag: "wx" });
    try {
      await claim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!(await reclaimEditorLease(file, path.join(directory, "lease-recovery", key))))
        throw busy();
      try {
        await claim();
      } catch (retry) {
        if ((retry as NodeJS.ErrnoException).code === "EEXIST") throw busy();
        throw retry;
      }
    }
  } finally {
    await fs.unlink(initial).catch(() => {});
  }
  try {
    const building = await fs.lstat(path.join(directory, "build.lock")).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    if (building) throw Error("LIVE_RUNTIME_BUILD_BUSY");
    return await work();
  } finally {
    if ((await fs.readFile(file, "utf8").catch(() => "")) === owner)
      await fs.unlink(file).catch(() => {});
  }
}

/** Explicitly lend one process lease to serial existing providers in a logical edit. */
export async function withEditorSequenceLease<T>(window: ProcessIdentity, work: () => Promise<T>) {
  return runSequence(window, work, false);
}

/** Only the coordinator may lend a process lease to one non-nesting provider at a time. */
export function withEditorSeries<T>(window: ProcessIdentity, work: () => Promise<T>) {
  return runSequence(window, work, true);
}

async function runSequence<T>(window: ProcessIdentity, work: () => Promise<T>, coordinator: boolean) {
  const parent = sequences.getStore();
  if (parent?.active && (!parent.coordinator || coordinator)) throw Error("LIVE_EDITOR_SEQUENCE_NESTED");
  return withEditorLease(window, async () => {
    const sequence: SequenceLease = { coordinator, key: processKey(window), active: true, borrowed: false };
    try {
      return await sequences.run(sequence, work);
    } finally {
      sequence.active = false;
    }
  });
}
