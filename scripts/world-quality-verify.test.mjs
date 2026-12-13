import test from "node:test";
import assert from "node:assert/strict";
import { checkSchedule, compareNative } from "./world-quality-verify.mjs";
import { schedule } from "./world-quality-score.mjs";

test("the archive controls reject substitutions across tasks or campaigns", () => {
  const rows = schedule().map((row, i) => ({
    ...row,
    signature: String(i),
    planId: String(i),
    sha256: String(i),
  }));
  checkSchedule([...rows].reverse());
  assert.throws(() => checkSchedule(rows.slice(1)), /WORLD_CONTROL_COUNT/);
  assert.throws(() => checkSchedule(rows.with(1, rows[0])));
  assert.throws(() => checkSchedule(rows.with(1, { ...rows[1], campaign: rows[0].campaign })));
  for (const key of ["signature", "planId", "sha256"])
    assert.throws(
      () => checkSchedule(rows.with(1, { ...rows[1], [key]: rows[0][key] })),
      /WORLD_CONTROL_DUPLICATE/,
    );
});

test("only the build-time minimap can extend the precomputed components", () => {
  const expected = { Objects: "a".repeat(64) };
  const actual = { ...expected, "Minimap.tga": "b".repeat(64) };
  compareNative(expected, actual);
  assert.throws(() => compareNative(expected, expected));
  for (const changed of [
    { ...actual, Objects: undefined },
    { ...actual, Objects: "c".repeat(64) },
    { ...actual, Unexpected: "d".repeat(64) },
  ])
    assert.throws(() => compareNative(expected, changed), /WORLD_ATLAS_COMPONENT_CHANGED/);
});
