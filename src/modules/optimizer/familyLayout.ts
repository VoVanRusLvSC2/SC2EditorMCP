import { optimizerRuntime } from "./runtime.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { promisify } from "node:util";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";

export const familyLayoutSchema = z
  .object({
    dryRun: z.boolean().default(true),
  })
  .strict();

const run = promisify(execFile);

// Analyze only local catalogs. Prior exports and unrelated XML in the workspace
// must not contribute new owners to Data Helper's reference graph.
async function snapshotCatalogs(workspace: Workspace, root: string) {
  const copy = async (relative: string) => {
    const source = workspace.resolveUserPath(relative);
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  };
  const manifest = "Base.SC2Data/GameData.xml";
  const info = await fs.stat(workspace.resolveUserPath(manifest)).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (info) await copy(manifest);
  const visit = async (relative: string) => {
    for (const entry of await fs.readdir(workspace.resolveUserPath(relative), {
      withFileTypes: true,
    })) {
      const file = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Unsupported GameData symlink: " + file);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && /\.xml$/i.test(entry.name)) await copy(file);
    }
  };
  await visit("Base.SC2Data/GameData");
}

export async function dataHelperProbe() {
  return (await optimizerRuntime()).probe;
}

export async function exportFamilyLayout(
  workspace: Workspace,
  { dryRun }: z.output<typeof familyLayoutSchema>,
) {
  const probe = await dataHelperProbe();
  if (workspace.draftFiles().length)
    throw new Error("Save or discard pending workspace drafts before exporting saved catalogs.");
  const snapshot = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-family-layout-"));
  let directory: string | undefined;
  try {
    await snapshotCatalogs(workspace, snapshot);
    const args = ["--family-layout", snapshot];
    let output: string | undefined;
    if (!dryRun) {
      const parent = workspace.resolveUserPath(".sc2mcp-output");
      await fs.mkdir(parent, { recursive: true });
      directory = await fs.mkdtemp(path.join(parent, "family-layout-"));
      output = path.join(directory, "Base.SC2Data");
      args.push("--output", output);
    }
    const { stdout } = await run(probe, args, {
      cwd: path.dirname(probe),
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 16 * 1024 * 1024,
    });
    const report = JSON.parse(stdout);
    if (
      report.dryRun !== dryRun ||
      !Array.isArray(report.catalogs) ||
      report.manifest !== "GameData.xml"
    )
      throw new Error("Invalid Data Helper family report.");
    if (output) await fs.access(path.join(output, "GameData.xml"));
    return {
      ...report,
      output: output && path.relative(workspace.root, output).replaceAll("\\", "/"),
    };
  } catch (error) {
    if (directory) await fs.rmdir(directory).catch(() => undefined);
    throw error;
  } finally {
    await fs.rm(snapshot, { recursive: true, force: true });
  }
}
