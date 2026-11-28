import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import {
  GalaxyToolkitRuntime,
  toolkitRevision,
  toolkitSeverity,
  type ToolkitDiagnostic,
} from "./runtime.js";

interface Symbol {
  members?: Map<string, Symbol>;
  declarations?: Node[];
}
interface Node {
  kind: number;
  pos: number;
  end: number;
  name?: string | Node;
  path?: { value: string };
}
interface SourceFile extends Node {
  fileName: string;
  statements: Node[];
  symbol?: Symbol;
  parseDiagnostics?: ExternalDiagnostic[];
}
interface ExternalDiagnostic {
  file?: SourceFile;
  start?: number;
  length?: number;
  messageText: string;
  category: number;
  code: number;
}
interface Host {
  documents: Map<string, SourceFile>;
  qualifiedDocuments: Map<string, Map<string, SourceFile>>;
  resolveGlobalSymbol(name: string): Symbol | undefined;
  s2workspace?: { allArchives: { name: string; directory: string }[] };
}
interface Checker {
  checkSourceFileRecursively(source: SourceFile): {
    diagnostics: Map<string, ExternalDiagnostic[]>;
    sourceFiles: Map<string, SourceFile>;
  };
  getSymbolAtLocation(node: Node): Symbol | undefined;
}
interface GalaxyModule {
  Parser: new () => { parseFile(file: string, source: string): SourceFile };
  TypeChecker: new (host: Host) => Checker;
  bindSourceFile(source: SourceFile, host: Host): void;
  forEachChild(node: Node, visit: (node: Node) => void): void;
  getSourceFileOfNode(node: Node): SourceFile | undefined;
}

export interface GalaxySource {
  file: string;
  text: string;
  include?: string;
  layer?: string;
  build?: string;
}
export interface GalaxyFocus {
  name: string;
  file?: string;
  offset?: number;
}
type Span = { file: string; offset: number; end: number };

export const galaxyIncludeKey = (file: string) =>
  file
    .replaceAll("\\", "/")
    .replace(/\.galaxy$/i, "")
    .toLowerCase();
export const safeGalaxyInclude = (name: string) => !/^[/\\]|(^|[/\\])\.\.([/\\]|$)|:/.test(name);
export const stripBaseData = (file: string) => file.replace(/^base\.sc2data\//, "");
export function includeRelativeTo(file: string, name: string) {
  if (/^(base\.sc2data|triggerlibs)\//i.test(name)) return name;
  return path.posix.join(path.posix.dirname(file), name);
}
const virtualCore = path.join(path.parse(process.cwd()).root, ".sc2mcp-galaxy-virtual-core");
// Toolkit indexes the implicit Core prelude using vscode-uri's drive spelling.
export const galaxyNativeFile = pathToFileURL(
  path.join(virtualCore, "base.sc2data/TriggerLibs/natives.galaxy"),
).href.replace(
  /^file:\/\/\/([A-Z]):\//i,
  (_, drive: string) => `file:///${drive.toLowerCase()}%3A/`,
);

export async function analyzeGalaxyToolkit(
  runtime: GalaxyToolkitRuntime,
  sources: readonly GalaxySource[],
  entryFile: string,
  native?: GalaxySource,
  focus?: GalaxyFocus,
  limit = 50,
  dependencyIssues: readonly string[] = [],
) {
  const galaxy = await runtime.load<GalaxyModule>("galaxy", [
    "Parser",
    "TypeChecker",
    "bindSourceFile",
    "forEachChild",
    "getSourceFileOfNode",
  ]);
  if (!galaxy) return undefined;
  const parser = new galaxy.Parser();
  const identifier = parser.parseFile("probe", "void Probe() {}").statements[0]?.name as Node;
  if (!Number.isInteger(identifier?.kind)) throw Error("GALAXY_TOOLKIT_AST_CONTRACT_CHANGED");
  const byFile = new Map((native ? [native, ...sources] : sources).map((f) => [f.file, f]));
  const documents = new Map<string, SourceFile>();
  const qualifiedDocuments = new Map<string, Map<string, SourceFile>>();
  const local = new Map(
    sources.filter((file) => !file.layer).map((file) => [galaxyIncludeKey(file.file), file]),
  );
  const baseData = new Map(
    [...local]
      .filter(([key]) => key.startsWith("base.sc2data/"))
      .map(([key, file]) => [stripBaseData(key), file]),
  );
  const resolvedDependencies = new Map(
    sources
      .filter((file) => file.layer && file.include)
      .map((file) => [galaxyIncludeKey(file.include!), file]),
  );
  const includes: { file: string; include: string; target?: string; status: string }[] = [];
  const host: Host = {
    documents,
    qualifiedDocuments,
    resolveGlobalSymbol(name) {
      for (const document of documents.values()) {
        const symbol = document.symbol?.members?.get(name);
        if (symbol) return symbol;
      }
    },
  };
  for (const file of byFile.values())
    documents.set(file.file, parser.parseFile(file.file, file.text));
  if (native)
    host.s2workspace = { allArchives: [{ name: "mods/core.sc2mod", directory: virtualCore }] };
  // The checker supplies scope rules; MCP chooses the exact include target, preserving
  // its source spans by changing only the parsed include value.
  for (const [file, document] of documents) {
    const source = byFile.get(file)!;
    for (const statement of document.statements) {
      const token = statement.path;
      if (!token || typeof token.value !== "string") continue;
      const name = token.value;
      const key = galaxyIncludeKey(name);
      const relative = includeRelativeTo(source.include ?? source.file, key);
      const safe = safeGalaxyInclude(name);
      const target = safe
        ? ((source.layer
            ? resolvedDependencies.get(relative)
            : (local.get(relative) ?? local.get(key) ?? baseData.get(key))) ??
          (stripBaseData(key) === "triggerlibs/natives" ? native : undefined) ??
          resolvedDependencies.get(key))
        : undefined;
      includes.push({
        file,
        include: name,
        ...(target ? { target: target.file } : {}),
        status: target ? "resolved" : safe ? "unresolved" : "unsafe",
      });
      if (target) {
        const alias = `__mcp_include_${includes.length}`;
        qualifiedDocuments.set(alias, new Map([[target.file, documents.get(target.file)!]]));
        token.value = alias;
      }
    }
    galaxy.bindSourceFile(document, host);
  }
  const root = documents.get(entryFile);
  if (!root) throw Error("GALAXY_TOOLKIT_ENTRY_NOT_FOUND: " + entryFile);
  const checker = new galaxy.TypeChecker(host);
  const report = checker.checkSourceFileRecursively(root);
  const reachable = new Set(report.sourceFiles.keys());
  const loadIssues = includes.filter(
    (item) => reachable.has(item.file) && item.status !== "resolved",
  );
  const diagnostics: ToolkitDiagnostic[] = [...report.sourceFiles.values()].flatMap((document) =>
    [
      ...(document.parseDiagnostics ?? []).map((issue) => ({ issue, fallback: "PARSE" })),
      ...(report.diagnostics.get(document.fileName) ?? []).map((issue) => ({
        issue,
        fallback: "CHECK",
      })),
    ].map(({ issue, fallback }) => ({
      file: issue.file?.fileName ?? document.fileName,
      severity: toolkitSeverity(issue.category),
      code: `GALAXY_TOOLKIT_${issue.code ?? fallback}`,
      offset: issue.start ?? 0,
      end: (issue.start ?? 0) + (issue.length ?? 0),
      message: issue.messageText,
    })),
  );

  let symbols:
    | {
        name: string;
        resolution: "bound" | "ambiguous" | "unresolved";
        references: Span[];
        definitions: Span[];
        file?: string;
        offset?: number;
        truncated: boolean;
      }
    | undefined;
  if (focus) {
    const occurrences: { node: Node; file: string; symbol: Symbol }[] = [];
    for (const [file, document] of report.sourceFiles) {
      function visit(node: Node) {
        if (node.kind === identifier.kind && node.name === focus!.name) {
          const binding = checker.getSymbolAtLocation(node);
          if (binding) occurrences.push({ node, file, symbol: binding });
        }
        galaxy!.forEachChild(node, visit);
      }
      visit(document);
    }
    const candidates = occurrences.filter(
      (o) =>
        (!focus.file || o.file === focus.file) &&
        (focus.offset === undefined || (o.node.pos <= focus.offset && focus.offset < o.node.end)),
    );
    const unique = new Set(candidates.map((o) => o.symbol));
    const binding = unique.size === 1 ? candidates[0].symbol : undefined;
    const found = binding ? occurrences.filter((o) => o.symbol === binding) : [];
    symbols = {
      ...focus,
      resolution: binding ? "bound" : unique.size > 1 ? "ambiguous" : "unresolved",
      references: found
        .slice(0, limit)
        .map(({ file, node }) => ({ file, offset: node.pos, end: node.end })),
      definitions: (binding?.declarations ?? []).slice(0, limit).flatMap((node) => {
        const file = galaxy.getSourceFileOfNode(node)?.fileName;
        return file ? [{ file, offset: node.pos, end: node.end }] : [];
      }),
      truncated: found.length > limit || (binding?.declarations?.length ?? 0) > limit,
    };
  }
  const hash = createHash("sha256");
  for (const file of byFile.values())
    hash.update(JSON.stringify([file.file, file.layer, file.text]));
  const sha256 = hash.digest("hex");
  const entryDiagnostics = diagnostics.filter((diagnostic) => diagnostic.file === entryFile);
  const dependencyDiagnostics = diagnostics.filter((diagnostic) => diagnostic.file !== entryFile);
  return {
    status: loadIssues.length || dependencyIssues.length ? "incomplete" : "compared",
    revision: toolkitRevision,
    entryFile,
    sha256,
    compiler: "NOT_EXECUTED",
    files: [...reachable],
    nativeSource: native?.layer,
    nativeBuild: native?.build,
    dependencyIssues,
    includes: includes.filter((row) => reachable.has(row.file)),
    errors: diagnostics.filter((d) => d.severity === "error").length,
    entryErrors: entryDiagnostics.filter((diagnostic) => diagnostic.severity === "error").length,
    diagnostics: [...entryDiagnostics, ...dependencyDiagnostics].slice(0, 200),
    diagnosticsTruncated: diagnostics.length > 200,
    ...(symbols ? { symbols } : {}),
  };
}
