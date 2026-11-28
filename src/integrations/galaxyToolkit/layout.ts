import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Workspace } from "../../core/workspace.js";
import { GalaxyToolkitRuntime, toolkitRevision, toolkitSeverity } from "./runtime.js";

interface Report {
  start: number;
  end: number;
  category: number;
  message: string;
}
interface LayoutDocument {
  parseDiagnostics: Report[];
}
interface LayoutStore {
  index: unknown;
  updateDocument(uri: string, source: string): LayoutDocument;
  clear(): Promise<void>;
}

export async function compareToolkitLayouts(
  runtime: GalaxyToolkitRuntime,
  workspace: Workspace,
  selected?: string,
  limit = 40,
) {
  try {
    const config = await runtime.config();
    if (!config) return undefined;
    const files = await workspace.listLayoutFiles();
    const requested = selected
      ? path.relative(workspace.root, workspace.resolveUserPath(selected)).replaceAll("\\", "/")
      : undefined;
    const folded = requested
      ? files.filter((file) => file.toLowerCase() === requested.toLowerCase())
      : [];
    const target =
      requested && !files.includes(requested) && folded.length === 1 ? folded[0] : requested;
    if (!files.length && !target) return undefined;
    const candidates = target ? [target, ...files.filter((file) => file !== target)] : files;
    const [stores, checkers, registries, schema] = await Promise.all([
      runtime.load<{ Store: new (schema: unknown) => LayoutStore }>("layoutStore", ["Store"]),
      runtime.load<{
        LayoutChecker: new (
          store: LayoutStore,
          index: unknown,
        ) => {
          checkFile(file: LayoutDocument): Report[];
        };
      }>("layoutChecker", ["LayoutChecker"]),
      runtime.load<{ createRegistry(schema: unknown): unknown }>("layoutRegistry", [
        "createRegistry",
      ]),
      runtime.layoutSchema(),
    ]);
    if (!stores || !checkers || !registries || !schema) return undefined;
    const store = new stores.Store(registries.createRegistry(schema));
    const indexed = new Map<string, LayoutDocument>();
    let bytes = 0;
    try {
      for (const file of candidates.slice(0, 32)) {
        const source = await workspace.readRaw(file);
        if (!source.exists && !source.staged) continue;
        const size = Buffer.byteLength(source.text);
        if (bytes + size > 4 * 1024 * 1024) break;
        bytes += size;
        indexed.set(file, store.updateDocument(pathToFileURL(source.absolute).href, source.text));
      }
      if (target && !indexed.has(target)) {
        return {
          status: "incomplete" as const,
          reason: "Requested layout was absent or exceeded the comparison budget",
        };
      }
      const checker = new checkers.LayoutChecker(store, store.index);
      const diagnostics = [...indexed].flatMap(([file, doc]) =>
        target && target !== file
          ? []
          : [...doc.parseDiagnostics, ...checker.checkFile(doc)].map((report) => ({
              file,
              severity: toolkitSeverity(report.category),
              code: "TOOLKIT_LAYOUT",
              offset: report.start,
              end: report.end,
              message: report.message,
            })),
      );
      return {
        status: "compared" as const,
        revision: toolkitRevision,
        scope: "local layouts including staged drafts",
        indexedFiles: indexed.size,
        availableFiles: candidates.length,
        completeLocalIndex: indexed.size === candidates.length,
        errors: diagnostics.filter((row) => row.severity === "error").length,
        warnings: diagnostics.filter((row) => row.severity === "warning").length,
        diagnostics: diagnostics.slice(0, limit),
        diagnosticsTruncated: diagnostics.length > limit,
      };
    } finally {
      await store.clear();
    }
  } catch (error) {
    return {
      status: "unavailable" as const,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
