// Retain verified archive revisions for same-file Undo and Redo. This history is separate from
// the Editor's Edit menu history.

import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { documentTargetSchema } from "./documentIdentity.js";
import { ensureRefreshRollback } from "./refreshPackage.js";
import type { EditorWindow } from "./desktop.js";

const revisionIdSchema = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revisionSchema = z.object({
  id: revisionIdSchema,
  archive: z.string().min(1).max(4096),
  beforeSha256: digest,
  afterSha256: digest,
}).strict();
const nativeSaveSchema = documentTargetSchema.extend({
  id: revisionIdSchema,
  beforeSha256: digest,
  processId: z.number().int().positive(),
  processStart: z.string().min(1),
}).strict();
type SaveWindow = Pick<EditorWindow, "windowId" | "processId" | "processStart">;

export const refreshHistoryTargetSchema = documentTargetSchema.extend({ revisionId: revisionIdSchema.optional() }).strict();
export const refreshHistoryActionSchema = refreshHistoryTargetSchema.extend({
  revisionId: revisionIdSchema,
  mode: z.literal("same_file_refresh"),
}).strict();
export const refreshDirectory = (root: string) => path.join(root, ".sc2mcp-output/editor-live/refresh");

function files(directory: string) {
  return {
    before: path.join(directory, "OriginalArchive.rollback"),
    after: path.join(directory, "PublishedArchive.retained"),
    manifest: path.join(directory, "Revision.json"),
    confirmed: path.join(directory, "RevisionConfirmed.json"),
    started: path.join(directory, "NativeSaveStarted.json"),
  };
}

async function json<T>(file: string, schema: z.ZodType<T>) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) throw Error("LIVE_REFRESH_REVISION_INVALID");
  return schema.parse(JSON.parse(await fs.readFile(file, "utf8")));
}

async function record<T>(file: string, data: T, schema: z.ZodType<T>) {
  const contents = JSON.stringify(data);
  try {
    await fs.writeFile(file, contents + "\n", { flag: "wx", flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || JSON.stringify(await json(file, schema)) !== contents) throw error;
  }
}

export async function beginSavedRevision(root: string, archive: string, beforeSha256: string, window: SaveWindow) {
  const id: string = randomUUID();
  const directory = path.resolve(refreshDirectory(root), id);
  await fs.mkdir(path.dirname(directory), { recursive: true });
  await fs.mkdir(directory);
  const {before: rollback, started} = files(directory);
  await ensureRefreshRollback(archive, rollback, beforeSha256);
  const { windowId, processId, processStart } = window;
  await record(started, nativeSaveSchema.parse({ id, archive, beforeSha256, windowId, processId, processStart }), nativeSaveSchema);
  return { id, directory, archive, rollback, sourceSha256: beforeSha256 };
}

export async function finishSavedRevision(before: Awaited<ReturnType<typeof beginSavedRevision>>, afterSha256: string) {
  if (before.sourceSha256 === afterSha256) {
    await fs.unlink(before.rollback);
    await fs.unlink(files(before.directory).started);
    await fs.rmdir(before.directory);
    return undefined;
  }
  const id = await retainRefreshRevision({ ...before, candidate: before.archive, candidateSha256: afterSha256 });
  await confirmRefreshRevision(before.directory, before.archive, before.sourceSha256, afterSha256);
  return id;
}

export async function recoverSavedRevision(root: string, id: string, archive: string, sha256: string, window: SaveWindow) {
  const directory = await revisionDirectory(root, id);
  const retained = files(directory);
  const saved = await json(retained.started, nativeSaveSchema);
  if (saved.id !== id || saved.archive !== archive || saved.windowId !== window.windowId ||
      saved.processId !== window.processId || saved.processStart !== window.processStart)
    throw Error("LIVE_DOCUMENT_SAVE_REVISION_CONTEXT_CHANGED");
  if (saved.beforeSha256 === sha256) return undefined;
  return finishSavedRevision({ id, directory, archive, rollback: retained.before, sourceSha256: saved.beforeSha256 }, sha256);
}

async function* revisionDirectories(root: string) {
  const directory = refreshDirectory(root);
  const stream = await fs.opendir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stream) return;
  for await (const entry of stream) {
    if (!entry.isDirectory() || !revisionIdSchema.safeParse(entry.name).success) continue;
    const revisionPath = await revisionDirectory(root, entry.name).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (revisionPath) yield { id: entry.name, ...files(revisionPath) };
  }
}

export async function pendingSavedRevisions(root: string, archive: string, window: SaveWindow) {
  const pending: Array<{ revisionId: string; beforeSha256: string }> = [];
  for await (const retained of revisionDirectories(root)) {
    const started = await json(retained.started, nativeSaveSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!started || started.archive !== archive || started.windowId !== window.windowId ||
        started.processId !== window.processId || started.processStart !== window.processStart)
      continue;
    if (started.id !== retained.id) throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
    const confirmed = await json(retained.confirmed, revisionSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (confirmed && (confirmed.id !== started.id || confirmed.archive !== archive ||
        confirmed.beforeSha256 !== started.beforeSha256))
      throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
    if (!confirmed) pending.push({ revisionId: started.id, beforeSha256: started.beforeSha256 });
  }
  return pending.sort((left, right) => left.revisionId.localeCompare(right.revisionId));
}

/** Discover exact edges for the current archive, including multiple branches. */
export async function matchingRefreshRevisions(root: string, archive: string, sha256: string) {
  const matches: Array<z.infer<typeof revisionSchema>> = [];
  for await (const retained of revisionDirectories(root)) {
    const revision = await json(retained.confirmed, revisionSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!revision || revision.archive !== archive) continue;
    if (revision.id !== retained.id) throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
    if (revision.beforeSha256 === sha256 || revision.afterSha256 === sha256) matches.push(revision);
  }
  return matches.sort((left, right) => left.id.localeCompare(right.id));
}

/** A native Save may originate in a different module of the same editor process. */
export async function confirmedNativeSave(
  root: string, archive: string, beforeSha256: string, afterSha256: string,
  window: Pick<SaveWindow, "processId" | "processStart">,
) {
  for await (const retained of revisionDirectories(root)) {
    const started = await json(retained.started, nativeSaveSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!started || started.archive !== archive || started.beforeSha256 !== beforeSha256 ||
        started.processId !== window.processId || started.processStart !== window.processStart) continue;
    const confirmed = await json(retained.confirmed, revisionSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (started.id !== retained.id || (confirmed && (confirmed.id !== retained.id || confirmed.archive !== archive ||
        confirmed.beforeSha256 !== beforeSha256))) throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
    if (confirmed?.afterSha256 === afterSha256) return true;
  }
  return false;
}

export async function retainRefreshRevision(input: { directory: string; archive: string; sourceSha256: string;
  candidate: string; candidateSha256: string; rollback: string }) {
  const retained = files(input.directory);
  if (input.rollback !== retained.before) throw Error("LIVE_REFRESH_REVISION_ROLLBACK_PATH");
  const revision = revisionSchema.parse({ id: path.basename(input.directory), archive: input.archive,
    beforeSha256: input.sourceSha256, afterSha256: input.candidateSha256 });
  await ensureRefreshRollback(input.archive, retained.before, revision.beforeSha256);
  await ensureRefreshRollback(input.candidate, retained.after, revision.afterSha256);
  await record(retained.manifest, revision, revisionSchema);
  return revision.id;
}

export async function confirmRefreshRevision(directory: string, archive: string, beforeSha256: string, afterSha256: string) {
  const retained = files(directory);
  const revision = await json(retained.manifest, revisionSchema);
  if (revision.id !== path.basename(directory) || revision.archive !== archive || revision.beforeSha256 !== beforeSha256 ||
      revision.afterSha256 !== afterSha256) throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
  await record(retained.confirmed, revision, revisionSchema);
}

async function revisionDirectory(root: string, id: string) {
  const directory = path.resolve(refreshDirectory(root), revisionIdSchema.parse(id));
  if (path.resolve(await fs.realpath(directory)).toLowerCase() !== directory.toLowerCase())
    throw Error("LIVE_REFRESH_REVISION_PATH_INVALID");
  return directory;
}

export async function loadRefreshRevision(root: string, id: string, archive: string) {
  const directory = await revisionDirectory(root, id);
  const retained = files(directory);
  const revision = await json(retained.confirmed, revisionSchema);
  if (revision.id !== id || revision.archive !== archive) throw Error("LIVE_REFRESH_REVISION_CONTEXT_CHANGED");
  return { ...revision, before: retained.before, after: retained.after };
}
