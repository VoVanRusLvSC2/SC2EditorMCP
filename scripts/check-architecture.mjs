/* global process */
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

export function emittedDependencies(file, source) {
  const emitted = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const ast = ts.createSourceFile(file, emitted, ts.ScriptTarget.Latest, true);
  const imports = [];
  for (const node of ast.statements) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text;
      if (specifier.startsWith("."))
        imports.push(
          path.posix.normalize(
            path.posix.join(path.posix.dirname(file), specifier.replace(/\.js$/, ".ts")),
          ),
        );
    }
  }
  return imports;
}

export function dependencyCycles(graph) {
  const indices = new Map(),
    lows = new Map(),
    stack = [],
    active = new Set(),
    cycles = [];
  let sequence = 0;
  function visit(node) {
    indices.set(node, sequence);
    lows.set(node, sequence++);
    stack.push(node);
    active.add(node);
    for (const target of graph.get(node) ?? []) {
      if (!graph.has(target)) continue;
      if (!indices.has(target)) {
        visit(target);
        lows.set(node, Math.min(lows.get(node), lows.get(target)));
      } else if (active.has(target)) lows.set(node, Math.min(lows.get(node), indices.get(target)));
    }
    if (lows.get(node) !== indices.get(node)) return;
    const component = [];
    let entry;
    do {
      entry = stack.pop();
      active.delete(entry);
      component.push(entry);
    } while (entry !== node);
    if (component.length > 1 || graph.get(node)?.includes(node)) cycles.push(component.sort());
  }
  for (const node of graph.keys()) if (!indices.has(node)) visit(node);
  return cycles;
}

// Count file pairs once, even when a file imports multiple symbols from its peer.
export function moduleRelationships(graph) {
  const links = new Map();
  const domain = (file) => /^src\/modules\/([^/]+)\//.exec(file)?.[1];
  let edges = 0;
  for (const [file, targets] of graph) {
    const from = domain(file);
    if (!from) continue;
    for (const target of new Set(targets)) {
      const to = domain(target);
      if (!to || from === to) continue;
      edges++;
      links.set(from + "/" + to, { file, target });
    }
  }
  const mutual = [];
  for (const [pair, forward] of links) {
    const [a, b] = pair.split("/");
    const reverse = links.get(b + "/" + a);
    if (a < b && reverse) mutual.push({ ...forward, reverse });
  }
  return { edges, mutual };
}

export async function checkArchitecture(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(path.join(root, directory), { withFileTypes: true })) {
      const file = directory + "/" + entry.name;
      if (entry.isDirectory()) {
        if (file !== "src/tests") await walk(file);
      } else if (entry.isFile() && file.endsWith(".ts")) files.push(file);
    }
  }
  await walk("src");
  const graph = new Map();
  for (const file of files.sort())
    graph.set(file, emittedDependencies(file, await fs.readFile(path.join(root, file), "utf8")));
  const { edges, mutual } = moduleRelationships(graph);
  const violations = [...mutual];
  if (edges > 160) violations.push({ moduleEdges: edges, limit: 160 });
  for (const [file, targets] of graph) {
    if (!file.startsWith("src/core/formats/")) continue;
    for (const target of targets)
      if (!target.startsWith("src/core/")) violations.push({ file, target });
  }
  const entryFiles = {};
  const limits = {
    "src/index.ts": 55,
    "src/app/minimal.ts": 55,
    "src/app/focusedData.ts": 90,
    // Full composition is loaded on demand. The indexed entry has a separate startup budget.
    "src/app/indexedSession.ts": 111,
    "src/app/editorLiveSession.ts": 180,
    "src/app/server.ts": 546,
  };
  const boundaries = {
    "src/modules/world/terrainAccess.ts": [
      "src/modules/terrain/operations.ts",
      "src/modules/terrain/nativeGeometry.ts",
    ],
    "src/core/mapInfo.ts": [],
    "src/core/geometry.ts": [],
    "src/core/landscapeSchemas.ts": ["src/core/cliffLimits.ts"],
    "src/core/documentMetadata.ts": ["src/core/xmlEscape.ts", "src/core/xmlParseCache.ts"],
    "src/core/seededRandom.ts": [],
    "src/core/planStore.ts": [],
    "src/app/batchReview.ts": ["src/app/toolResults.ts"],
    "src/app/projectCore.ts": ["src/app/moduleSelection.ts"],
    "src/modules/data/catalogSession.ts": ["src/core/planStore.ts"],
    "src/modules/data/catalogRevision.ts": [],
    "src/modules/data/encounterWorker.ts": [
      "src/integrations/encounter.ts",
      "src/core/formats/stringTable.ts",
    ],
    "src/modules/data/referenceEdits.ts": [
      "src/modules/data/crossReferences.ts",
      "src/modules/data/document.ts",
      "src/core/formats/catalogDomains.ts",
    ],
    "src/modules/data/animationRecipe.ts": [
      "src/modules/data/effectiveData.ts",
      "src/modules/data/unitAnimations.ts",
    ],
    "src/modules/data/mutationPreflight.ts": [
      "src/modules/data/catalogSupport.ts",
      "src/core/formats/catalogDomains.ts",
      "src/modules/data/document.ts",
    ],
    "src/modules/trigger/planInputs.ts": [
      "src/core/formats/stringTable.ts",
      "src/modules/placement/regions.ts",
      "src/core/formats/placementDocument.ts",
      "src/modules/trigger/authoring.ts",
    ],
    "src/app/batchTypes.ts": [],
    "src/app/batchReferences.ts": [],
    "src/app/batchMedia.ts": [],
    "src/app/telemetry.ts": [],
    "src/modules/assets/transform.ts": [],
    "src/modules/data/effectiveData.ts": ["src/modules/data/parentClasses.ts"],
    "src/modules/trigger/xmlFragments.ts": [
      "src/core/xmlScanner.ts",
      "src/modules/trigger/typeSystem.ts",
    ],
  };
  for (const [file, allowed] of Object.entries(boundaries))
    for (const target of graph.get(file) ?? [])
      if (!allowed.includes(target)) violations.push({ file, target });
  for (const [file, targets] of graph) {
    if (!/^src\/modules\/(placement|terrain|map)\//.test(file)) continue;
    for (const target of targets)
      if (target.startsWith("src/modules/world/")) violations.push({ file, target });
  }
  // A barrel re-export can make a lazy entry point load an entire project.
  const lightweight = [
    "src/app/project.ts",
    "src/app/server.ts",
    "src/modules/world/workspace.ts",
    "src/modules/terrain/workspace.ts",
    "src/modules/placement/workspace.ts",
  ];
  for (const [file, blocked] of Object.entries({
    "src/index.ts": [...lightweight, "src/app/focusedData.ts"],
    "src/app/minimal.ts": [...lightweight, "src/modules/data/workspace.ts"],
    "src/app/focusedData.ts": lightweight,
    "src/app/indexedSession.ts": ["src/app/server.ts", "src/app/project.ts"],
    "src/app/editorLiveSession.ts": ["src/app/server.ts", "src/app/project.ts"],
    "src/app/server.ts": [
      "src/modules/world/workspace.ts",
      "src/modules/world/plan.ts",
      "src/modules/world/surface.ts",
      "src/modules/terrain/surface/core/registry.ts",
      "src/modules/cutscenePreview/previewEngine.ts",
    ],
  })) {
    const reachable = new Set([file]);
    for (const source of reachable)
      for (const target of graph.get(source) ?? []) reachable.add(target);
    entryFiles[file] = reachable.size;
    if (!graph.has(file) || reachable.size > limits[file])
      violations.push({ file, reachable: reachable.size, limit: limits[file] });
    for (const target of blocked) if (reachable.has(target)) violations.push({ file, target });
  }
  const cycles = dependencyCycles(graph);
  return {
    ok: !cycles.length && !violations.length,
    files: files.length,
    moduleEdges: edges,
    entryFiles,
    cycles,
    violations,
    scope:
      "Static relative value imports/re-exports after TypeScript type erasure; excludes dynamic imports and external runtimes.",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await checkArchitecture(process.cwd());
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (!result.ok) process.exitCode = 1;
}
