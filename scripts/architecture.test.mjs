import { strict as assert } from "node:assert";
import test from "node:test";
import { emittedDependencies, moduleRelationships } from "./check-architecture.mjs";

test("two domains cannot depend on each other through unrelated file pairs", () => {
  const graph = new Map();
  const add = (file, source) => graph.set(file, emittedDependencies(file, source));
  add(
    "src/modules/a/read.ts",
    'export { run } from "../b/run.js"; export { list } from "../b/run.js";',
  );
  add(
    "src/modules/b/types.ts",
    'import type { Spec } from "../a/spec.js"; export type Derived = Spec;',
  );
  add("src/modules/b/optional.ts", 'export const load = () => import("../a/loader.js");');
  assert.deepEqual(moduleRelationships(graph), { edges: 1, mutual: [] });
  add("src/modules/b/edit.ts", 'import "../a/write.js";');
  const { edges, mutual } = moduleRelationships(graph);
  assert.equal(edges, 2);
  assert.equal(mutual.length, 1);
  assert.equal(mutual[0].reverse.target, "src/modules/a/write.ts");
});
