import { strict as assert } from "node:assert";
import test from "node:test";
import { componentPlanBytes, PlanStore } from "../core/planStore.js";

test("component sizing counts shared payloads once and distinct buffers separately", () => {
  const block = Buffer.alloc(1024);
  const a = new Map([["a", block]]);
  const b = new Map([["b", block]]);
  const shared = componentPlanBytes({}, a, b);
  assert.equal(shared, componentPlanBytes({}, a) + 1);
  b.set("b", Buffer.from(block));
  assert.equal(componentPlanBytes({}, a, b), shared + 1024);
});

test("byte and count limits retain valid entries on invalid or oversized replacements", () => {
  const store = new PlanStore<number>(8, 24, "LIMIT", undefined, (value) => value);
  for (let n = 0; n < 1001; n++) store.set(String(n), 4);
  assert.equal(store.size, 6);
  assert.equal(store.get("994"), undefined);
  for (const size of [25, -1, NaN, Infinity]) assert.throws(() => store.set("995", size), /LIMIT/);
  assert.equal(store.get("995"), 4);
  store.set("995", 1);
  assert.equal(store.bytes, 21);
  store.clear();
  assert.equal(store.bytes, 0);
  assert.equal(store.size, 0);
});
