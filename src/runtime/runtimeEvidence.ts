import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod/v4";

const corpus = z.object({
  protocol: z.literal("sc2-ui-runtime-corpus-v1"),
  frameTypes: z.number().int().positive(),
  entries: z.array(
    z.object({ file: z.string().regex(/^UI\/Layout\/RuntimeCorpus\/[\w.-]+\.SC2Layout$/i) }),
  ),
});
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(".." + path.sep)
  )
    throw Error("UI_RUNTIME_PATH_OUTSIDE_CORPUS");
}

export async function snapshotCorpus(workspace: string, manifest: string) {
  const root = await realpath(workspace);
  const target = await realpath(manifest);
  inside(root, target);
  const data = await readFile(target);
  const parsed = corpus.parse(JSON.parse(data.toString("utf8")));
  const names = new Set(parsed.entries.map((e) => e.file.toLowerCase()));
  if (names.size !== parsed.entries.length || parsed.frameTypes !== names.size)
    throw Error("UI_RUNTIME_CORPUS_COUNT_OR_DUPLICATE");
  const directory = path.dirname(target);
  const index = path.join(directory, "UI", "Layout", "RuntimeCorpusIndex.SC2Layout");
  const indexPath = await realpath(index).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  let indexSha256: string | undefined;
  if (indexPath) {
    inside(directory, indexPath);
    indexSha256 = digest(await readFile(indexPath));
  }
  const files = new Map<string, string>();
  for (const { file } of parsed.entries) {
    const source = await realpath(path.join(directory, file));
    inside(directory, source);
    files.set(file, digest(await readFile(source)));
  }
  return { manifestSha256: digest(data), indexSha256, files };
}

const receipt = z.object({
  protocol: z.literal("sc2-ui-runtime-evidence-v1"),
  runId: z.string().min(1),
  manifestSha256: z.string(),
  build: z.string().min(1),
  positiveLoaded: z.boolean(),
  negativeLoaded: z.boolean(),
  entries: z.array(
    z.object({
      file: z.string(),
      sha256: z.string(),
      loaded: z.boolean(),
      method: z.enum(["layout-log", "property-readback", "render-capture"]),
      errors: z.array(z.string()),
    }),
  ),
});

type Snapshot = Awaited<ReturnType<typeof snapshotCorpus>>;
type Execution = { timedOut: boolean; exitCode: number | null; stdout: string };

export function assessRuntime(run: Execution, runId: string, before: Snapshot, after?: Snapshot) {
  const total = before.files.size;
  const fail = (reason: string, confirmed = 0) => ({
    ok: false,
    engineValidated: false,
    reason,
    confirmed,
    total,
  });
  if (run.timedOut) return fail("UI_RUNTIME_TIMEOUT");
  if (run.exitCode !== 0) return fail("UI_RUNTIME_ADAPTER_FAILED");
  if (
    !after ||
    after.manifestSha256 !== before.manifestSha256 ||
    after.indexSha256 !== before.indexSha256 ||
    after.files.size !== total ||
    [...before.files].some(([file, sha]) => after.files.get(file) !== sha)
  )
    return fail("UI_RUNTIME_INPUT_CHANGED");
  let raw: unknown;
  try {
    raw = JSON.parse(run.stdout.trim());
  } catch {
    try {
      raw = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "");
    } catch {
      return fail("UI_RUNTIME_EVIDENCE_MISSING");
    }
  }
  const parsed = receipt.safeParse(raw);
  if (!parsed.success) return fail("UI_RUNTIME_EVIDENCE_MISSING");
  const result = parsed.data;
  if (result.runId !== runId || result.manifestSha256 !== before.manifestSha256)
    return fail("UI_RUNTIME_EVIDENCE_MISMATCH");
  if (!result.positiveLoaded || result.negativeLoaded) return fail("UI_RUNTIME_CONTROL_FAILED");
  const seen = new Set<string>();
  let confirmed = 0;
  for (const entry of result.entries) {
    if (before.files.get(entry.file) !== entry.sha256 || seen.has(entry.file))
      return fail("UI_RUNTIME_EVIDENCE_MISMATCH");
    seen.add(entry.file);
    if (entry.loaded && !entry.errors.length) confirmed++;
  }
  if (seen.size !== total) return fail("UI_RUNTIME_INCOMPLETE", confirmed);
  if (confirmed !== total) return fail("UI_RUNTIME_LAYOUT_FAILED", confirmed);
  return { ok: true, engineValidated: true, confirmed, total, build: result.build };
}
