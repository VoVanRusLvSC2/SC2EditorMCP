import { TextEncoder } from "node:util";
import console from "node:console";
/* global process */
import ts from "typescript";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dependencyCycles } from "./check-architecture.mjs";
const policy = "scripts/maintenance-baseline.json";
const graph = new Map(),
  types = new Set(),
  dynamic = new Set(),
  sizes = {},
  large = {},
  issues = [];
const budget = { lines: 250, complexity: 80, bytes: 50000 };
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
function scan(file) {
  const code = read(file),
    source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const edges = new Set(),
    names = new Map();
  const bytes = new TextEncoder().encode(code).length;
  if (bytes > budget.bytes) sizes[file] = bytes;
  graph.set(file, edges);
  function link(expr, kind) {
    if (!expr || !ts.isStringLiteral(expr) || !expr.text.startsWith(".")) return;
    const target = path.posix.normalize(
      path.posix.join(path.posix.dirname(file), expr.text.replace(/\.js$/, ".ts")),
    );
    if (!target.endsWith(".ts")) return;
    edges.add(target);
    if (kind) kind.add(file + " -> " + target);
  }
  function visit(n, scope, owner) {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      const clause = n.importClause;
      const specifiers = clause?.namedBindings?.elements ?? n.exportClause?.elements;
      link(
        n.moduleSpecifier,
        n.isTypeOnly || clause?.isTypeOnly || specifiers?.some((t) => t.isTypeOnly) ? types : null,
      );
    }
    if (ts.isImportTypeNode(n)) link(n.argument.literal, types);
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)
      link(n.arguments[0], dynamic);
    if (ts.isFunctionLike(n) && n.body) {
      const key = owner + "." + (n.name ?? n.parent.name)?.getText(source)?.slice(0, 70);
      const count = 1 + (names.get(key) ?? 0);
      names.set(key, count);
      const at = (x) => source.getLineAndCharacterOfPosition(x).line;
      const data = { lines: 1 + at(n.getEnd()) - at(n.getStart(source)), complexity: 1 };
      ts.forEachChild(n, (c) => visit(c, data, key));
      if (data.lines > budget.lines || data.complexity > budget.complexity)
        large[file + ":" + key + "#" + count] = data;
      return;
    }
    if (
      scope &&
      (ts.isIfStatement(n) ||
        ts.isIterationStatement(n, false) ||
        ts.isConditionalExpression(n) ||
        ts.isCatchClause(n) ||
        ts.isCaseClause(n) ||
        (ts.isBinaryExpression(n) && ["&&", "||", "??"].includes(n.operatorToken.getText(source))))
    )
      scope.complexity++;
    ts.forEachChild(n, (c) => visit(c, scope, ts.isClassDeclaration(n) ? n.name?.text : owner));
  }
  visit(source, null, "");
  graph.set(file, [...edges]);
}
for (const relative of readdirSync("src", { recursive: true }).sort()) {
  const file = "src/" + relative.replaceAll("\\", "/");
  if (file.endsWith(".ts") && !file.startsWith("src/tests/")) scan(file);
}
const cycles = dependencyCycles(graph)
  .map((c) => c.join(" | "))
  .sort();
const inventory = { sizes, large, cycles };
if (process.argv.includes("--snapshot"))
  writeFileSync(policy, JSON.stringify(inventory, null, 2) + "\n", { flag: "wx" });
const allowed = JSON.parse(read(policy));
for (const [file, size] of Object.entries(sizes))
  if (size > (allowed.sizes[file] ?? budget.bytes)) issues.push({ file, size });
for (const [key, data] of Object.entries(large))
  for (const metric of ["lines", "complexity"])
    if (data[metric] > Math.max(budget[metric], allowed.large[key]?.[metric] ?? 0))
      issues.push({ key, metric, actual: data[metric] });
for (const group of cycles) if (!allowed.cycles.includes(group)) issues.push({ group });
console.log(
  JSON.stringify(
    {
      budget,
      files: graph.size,
      oversizeFiles: Object.keys(sizes).length,
      largeFunctions: Object.keys(large).length,
      typeReferences: types.size,
      dynamicImports: dynamic.size,
      combinedCycles: cycles.length,
      issues,
    },
    null,
    2,
  ),
);
if (issues.length) process.exitCode = 1;
