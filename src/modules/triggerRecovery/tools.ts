import type { McpServer } from "@modelcontextprotocol/server";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import * as z from "zod/v4";
import { extractArchive, packArchive } from "../../archive/archiveAdapter.js";
import { Workspace } from "../../core/workspace.js";
import { assignmentSchema, resolveFolderAssignments, roots } from "./folders.js";
import { GalaxyDocument } from "../../core/formats/galaxyDocument.js";
import { StringTableDocument } from "../../core/formats/stringTable.js";
import { scanXml } from "../../core/xmlScanner.js";
import { RecoveryRuntime } from "./runtime.js";
import { bindAuthoredEntry, projectAuthoredEntry, startupCallback } from "./authoredEntry.js";

const execute = promisify(execFile);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const inputPath = z.string().min(1).max(1024);
const buildSchema = z.object({
  map: inputPath,
  galaxy: inputPath.optional(),
  libraries: z.array(inputPath).max(8).default([]),
  folders: z.array(assignmentSchema).max(1000).default([]),
  benchmark: z.boolean().optional(),
  expectedRevision: z.string().regex(/^[a-f0-9]{40}$/).optional(),
}).strict();
type Build = z.infer<typeof buildSchema>;

const result = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

async function arrange(componentDir: string, folders: Build["folders"]) {
  const workspace = new Workspace(componentDir);
  const xml = (await workspace.readRaw("Triggers")).text;
  const parsed = scanXml(xml);
  const labels = new StringTableDocument((await workspace.readRaw(
    "enUS.SC2Data/LocalizedData/TriggerStrings.txt")).text);
  const assignments = resolveFolderAssignments(xml, parsed, labels, folders);
  if (!assignments.size) return { moved: 0, issues: [] };
  const { TriggerWorkspace } = await import("../trigger/workspace.js");
  const trigger = new TriggerWorkspace(workspace);
  const applied = [];
  for (const [library, members] of assignments) {
    applied.push(await trigger.organize({
      library, folders: library ? [] : roots, rootOrder: roots, assignments: members,
      dryRun: false, stage: false,
    }));
  }
  return { moved: applied.reduce((count, row) => count + row.moved.length, 0),
    issues: applied.flatMap(row => row.issues).slice(0, 20) };
}

async function build(workspace: Workspace, runtime: RecoveryRuntime, args: Build) {
  const started = performance.now();
  const map = workspace.resolveUserPath(args.map);
  const libraries = args.libraries.map(library => workspace.resolveUserPath(library));
  const libraryArgs = libraries.flatMap(library => ["--library", library]);
  if (!/\.sc2map$/i.test(map)) throw Error("RECOVERY_SAVED_SC2MAP_REQUIRED");
  const source = args.galaxy ? workspace.resolveUserPath(args.galaxy) : undefined;
  let galaxy: Buffer | undefined;
  let projected: string | undefined;
  if (source) {
    if (!/\.galaxy$/i.test(source) || (await fs.stat(source)).size > 4 * 1024 * 1024)
      throw Error("RECOVERY_GALAXY_FILE_OR_SIZE_INVALID");
    galaxy = await fs.readFile(source);
    if (galaxy.length > 4 * 1024 * 1024) throw Error("RECOVERY_GALAXY_FILE_OR_SIZE_INVALID");
    const text = galaxy.toString("utf8");
    const doc = new GalaxyDocument(text);
    const errors = doc.diagnostics
      .filter(row => row.severity === "error").slice(0, 10);
    if (errors.length) return { status: "galaxy_syntax_errors", errors };
    if (!args.benchmark && !libraries.length) projected = projectAuthoredEntry(doc, text);
  }

  const revision = await runtime.status();
  if (!revision.available) throw Error("RECOVERY_RUNTIME_UNAVAILABLE: " + revision.reason);
  if (args.expectedRevision && args.expectedRevision !== revision.revision)
    throw Error("RECOVERY_REVISION_MISMATCH: expected " + args.expectedRevision + ", got " + revision.revision);
  {
    const elapsed: Record<string, number> = { runtimeMs: Math.round(performance.now() - started) };
    const parent = workspace.resolveUserPath(".sc2mcp-output");
    await fs.mkdir(parent, { recursive: true });
    const output = await fs.mkdtemp(path.join(parent, "recovery-"));
    const relative = (file: string) => path.relative(workspace.root, file).replaceAll("\\", "/");
    const sourceSha256 = digest(await fs.readFile(map));
    const galaxySha256 = galaxy && digest(galaxy);
    const libraryHashes = await Promise.all(libraries.map(async file => digest(await fs.readFile(file))));
    let input = map;
    if (galaxy) {
      const prep = performance.now();
      const components = path.join(output, "input");
      await extractArchive(map, components);
      // The supplied Galaxy supersedes the template's executable GUI graph.
      await fs.rm(path.join(components, "Triggers"), { force: true });
      await fs.writeFile(path.join(components, "MapScript.galaxy"), projected ?? galaxy);
      input = path.join(output, "Authored.SC2Map");
      await packArchive(components, input);
      elapsed.prepareMs = Math.round(performance.now() - prep);
    }
    const job = path.join(output, "job");
    const detail = path.join(job, "candidates", "recovered", "RESULT.json");
    const launched = performance.now();
    const cliArgs = [runtime.entry, "recover", input, "--sc2", runtime.gameRoot,
      "--out", job, "--full-gui", "--no-attribute-recovery", ...libraryArgs];
    const benchmark = process.env.SC2_TRIGGER_BENCHMARK_ROOT ??
      path.join(revision.root, ".runtime", "pinned-benchmark");
    const benchmarkInstalled = await fs.access(path.join(benchmark, "benchmark", "MANIFEST.json"))
      .then(() => true, () => false);
    if (args.benchmark ?? benchmarkInstalled) cliArgs.push("--benchmark", benchmark);
    let failure: string | undefined;
    try {
      const { stdout, stderr } = await execute(process.execPath, cliArgs, {
        cwd: revision.root, timeout: 240000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      });
      await fs.writeFile(path.join(output, "recovery.log"), stdout + "\n" + stderr);
    } catch (error) {
      const e = error as Error & { stdout?: string; stderr?: string };
      failure = (e.stderr || e.message).slice(-1800);
      await fs.writeFile(path.join(output, "recovery.log"), (e.stdout ?? "") + "\n" + (e.stderr ?? e.message));
    }
    elapsed.recoverMs = Math.round(performance.now() - launched);
    const receipt = { runtime: { version: revision.version, revision: revision.revision }, sourceSha256, galaxySha256, output: relative(output), timing: elapsed,
      nativeCompiler: "NOT_EXECUTED", gameLaunched: false };
    async function unchanged() {
      const current = await runtime.status();
      if (!current.available || current.revision !== receipt.runtime.revision) return false;
      const inputs = [map, ...libraries, ...(source ? [source] : [])];
      const hashes = [sourceSha256, ...libraryHashes, ...(source ? [galaxySha256] : [])];
      for (const [index, file] of inputs.entries()) {
        const bytes = await fs.readFile(file).catch(() => undefined);
        if (!bytes || digest(bytes) !== hashes[index]) return false;
      }
      return true;
    }
    if (!await unchanged()) return { ...receipt, status: "stale_input" };
    if (failure) {
      const report = await fs.readFile(detail, "utf8").then(text => JSON.parse(text), () => null);
      const variant = report?.variants?.find((row: { error?: unknown }) => typeof row.error === "string");
      return { ...receipt, status: "recovery_failed",
        reason: (variant?.error ?? (typeof report?.error === "string" ? report.error : failure)).slice(0, 1800),
        ...(typeof report?.failedStage === "string" ? { failedStage: report.failedStage } : {}),
        ...(report ? { report: relative(detail) } : {}) };
    }

    const report = z.object({
      status: z.string(),
      variants: z.array(z.object({ candidate: z.string().optional(), candidateSha256: z.string().optional(),
        status: z.string(), staticEquivalent: z.boolean().optional(),
        typedComplete: z.boolean().optional(),
        comparison: z.object({ equivalent: z.boolean().optional(), strictExact: z.boolean().optional() }).optional(),
        needsCatalogApiQualification: z.boolean().optional() })),
    }).parse(JSON.parse(await fs.readFile(detail, "utf8")));
    const candidate = report.variants.find(row => row.candidate && row.staticEquivalent) ??
      report.variants.find(row => row.candidate);
    if (report.status !== "GENERATED" || !candidate?.candidate || !candidate.candidateSha256)
      return { ...receipt, status: "review", recoveryStatus: report.status, report: relative(detail) };
    const candidateFile = await fs.realpath(workspace.resolveUserPath(candidate.candidate));
    const withinOutput = path.relative(await fs.realpath(output), candidateFile);
    if (!withinOutput || withinOutput.startsWith("..") || path.isAbsolute(withinOutput) ||
        digest(await fs.readFile(candidateFile)) !== candidate.candidateSha256)
      throw Error("RECOVERY_CANDIDATE_IDENTITY_INVALID");
    let archive = candidateFile, folderReport;
    if (args.galaxy || args.folders.length) {
      const organize = performance.now();
      const components = path.join(output, "organized");
      const before = await extractArchive(candidateFile, components);
      folderReport = await arrange(components, args.folders);
      if (projected && galaxy) {
        const script = path.join(components, "MapScript.galaxy");
        if (!(await fs.readFile(script)).equals(Buffer.from(projected)))
          throw Error("RECOVERY_STARTUP_SOURCE_CHANGED");
        const triggers = path.join(components, "Triggers");
        await fs.writeFile(triggers, bindAuthoredEntry(await fs.readFile(triggers, "utf8")));
        await fs.writeFile(script, galaxy);
      }
      archive = path.join(output, "Organized.SC2Map");
      const after = await packArchive(components, archive);
      const { componentHashes } = await import("../../archive/componentHashes.js");
      const originalScript = componentHashes(before.verification.contentSha256).get("MapScript.galaxy");
      if (!originalScript || (projected ? galaxySha256 : originalScript) !== componentHashes(after.verification.contentSha256).get("MapScript.galaxy"))
        throw Error("RECOVERY_ORGANIZATION_CHANGED_GALAXY");
      elapsed.organizeMs = Math.round(performance.now() - organize);
    }
    if (folderReport && !await unchanged()) return { ...receipt, status: "stale_input" };
    return { ...receipt, status: !projected && candidate.staticEquivalent ? "static_match" : "review",
      recoveryStatus: candidate.status, offlineProgramMatch: projected ? undefined : candidate.comparison?.equivalent,
      ...(projected ? { startupCallback, entryPoint: "InitMap", nativeReadbackRequired: true } : {}),
      recoveredCandidateSha256: candidate.candidateSha256, strictExact: projected ? false : candidate.comparison?.strictExact,
      typedComplete: candidate.typedComplete,
      needsCatalogApiQualification: candidate.needsCatalogApiQualification,
      strictBenchmarkRequested: cliArgs.includes("--benchmark"), candidate: relative(archive),
      candidateSha256: digest(await fs.readFile(archive)), folders: folderReport,
      report: relative(detail), elapsedMs: Math.round(performance.now() - started) };
  }
}

export function registerRecoveryTools(server: McpServer, workspace: Workspace) {
  const runtime = new RecoveryRuntime();
  server.registerTool("recovery.status", {
    description: "Report the configured clean Trigger Recovery checkout and exact revision without changing it.",
    inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true },
  }, async () => result(await runtime.status()));
  server.registerTool("recovery.build", {
    description: "Recover editable GUI into a separate saved candidate from an existing map or a saved Galaxy file and map template. Optionally place named GUI elements in mission folders. Reports recovery evidence and digests. Never opens the Editor or game.",
    inputSchema: buildSchema,
  }, async args => result(await build(workspace, runtime, args)));
}
