import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { dataHelperProbe } from "./familyLayout.js";

const run = promisify(execFile);
const entries = z.array(z.string().regex(/^[^,\r\n]+,[^,\r\n]+$/)).max(512);
const lifecycle = { dryRun: z.boolean().default(true), stage: z.boolean().default(true) };
export const unusedSchema = z.object({ ...lifecycle, objects: entries.default([]) }).strict();
export const collectionAddSchema = z
  .object({ ...lifecycle, objects: entries.min(1), collection: z.string().min(1) })
  .strict();

type Request = z.output<typeof unusedSchema> & {
  action: "unused" | "collectionAdd";
  collection?: string;
};

async function snapshotRoot(workspace: Workspace, target: string, relative = "") {
  const source = workspace.resolveUserPath(relative);
  const include = (entry: import("node:fs").Dirent) =>
    entry.name !== ".git" &&
    !entry.name.startsWith(".sc2mcp-") &&
    !entry.name.startsWith("backup_") &&
    !/\.sc2uimcp\.(?:bak|[a-f0-9-]+\.tmp)$/i.test(entry.name);
  await fs.mkdir(path.join(target, relative), { recursive: true });
  for (const entry of await workspace.readDirectory(source, "data-helper", include)) {
    if (!include(entry)) continue;
    const file = path.join(relative, entry.name);
    const absolute = workspace.resolveUserPath(file);
    if (entry.isDirectory()) await snapshotRoot(workspace, target, file);
    else if (entry.isFile()) {
      if (workspace.hasDraft(file))
        throw new Error("Save or discard pending drafts before Data Helper analysis.");
      await fs.writeFile(path.join(target, file), await workspace.readBinaryDependency(absolute));
    } else throw new Error("Unsupported map component: " + file);
  }
}

export async function helperAction(workspace: Workspace, request: Request) {
  if (request.action === "unused" && !request.dryRun && !request.objects.length)
    throw new Error("Select at least one exact Catalog,ID pair to remove.");
  const probe = await dataHelperProbe();
  const data = workspace.resolveUserPath("Base.SC2Data/GameData");
  if (!(await fs.stat(data).catch(() => undefined))?.isDirectory())
    throw new Error("Open an extracted map or mod with Base.SC2Data/GameData.");
  const tempRelative = path.relative(workspace.root, os.tmpdir());
  if (
    !path.isAbsolute(tempRelative) &&
    tempRelative !== ".." &&
    !tempRelative.startsWith(".." + path.sep)
  )
    throw new Error("Data Helper requires a temporary directory outside the map.");
  if (workspace.draftFiles().length)
    throw new Error("Save or discard pending drafts before Data Helper analysis.");
  // The native helper edits a disposable copy. The workspace commits or stages
  // only its changed catalogs, using the full map read set and grouped rollback.
  return workspace.withReadSet(async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-helper-"));
    const root = path.join(temp, path.basename(workspace.root));
    try {
      await snapshotRoot(workspace, root);
      const input = path.join(temp, "request.json");
      await fs.writeFile(input, JSON.stringify(request));
      const { stdout } = await run(probe, ["--catalog-action", root, input], {
        cwd: path.dirname(probe),
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const { changed, backup: _temporaryBackup, ...result } = JSON.parse(stdout);
      if (result.dryRun !== request.dryRun)
        throw new Error("Data Helper returned a different operation mode.");
      const files = z
        .array(z.string().regex(/^Base\.SC2Data\/GameData\/(?:[^/\\:]+\/)*[^/\\:]+\.xml$/i))
        .parse(changed);
      if (
        files.some((file) => file.split("/").some((part) => part === "." || part === "..")) ||
        new Set(files.map((file) => file.toLowerCase())).size !== files.length
      )
        throw new Error("Unexpected Data Helper catalog paths.");
      if (request.dryRun || !files.length)
        return { ...result, changed: [], staged: false, saved: false };
      if (request.action === "unused" && result.allowed !== true)
        throw new Error("Data Helper could not confirm the requested removal.");
      const next = new Map<string, string>();
      for (const file of files) {
        workspace.resolveUserPath(file);
        next.set(file, await fs.readFile(path.join(root, file), "utf8"));
      }
      const transaction = await workspace.applyRawTransaction(
        files,
        () => {
          if (workspace.draftFiles().length)
            throw new Error("Workspace drafts changed during Data Helper analysis.");
          return next;
        },
        {
          dryRun: false,
          stage: request.stage,
          backup: true,
          requireExisting: true,
          summary: "Data Helper " + request.action,
        },
      );
      return {
        ...result,
        changed: files,
        staged: request.stage,
        saved: !request.stage,
        transaction,
      };
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  });
}
