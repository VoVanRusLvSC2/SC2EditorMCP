import test from "node:test";
import assert from "node:assert/strict";
import { chooseTargets, spatialSummary } from "./world-quality-targets.mjs";

function grove(id, x, y, aspect = 1) {
  return {
    id,
    source_origin: [x, y],
    member_count: 4,
    hints: ["grove_fragment"],
    role_counts: {},
    source_bbox: { min: [x - 3 * aspect, y - 3], max: [x + 3 * aspect, y + 3] },
  };
}
test("scouting excludes the pinned group and backs out of a central target that overlaps both alternatives", () => {
  const groups = [
    grove("seed", 5, 15),
    grove("centre", 40, 15),
    grove("left", 28, 15, 2),
    grove("right", 52, 15, 2),
    grove("near", 10, 15),
    { ...grove("other", 80, 80), hints: ["storage_fragment"] },
  ];
  for (const input of [groups, [...groups].reverse()]) {
    const choices = chooseTargets(input, "forest", "seed", 3);
    assert.deepEqual(
      choices.map((c) => c.id),
      ["left", "right"],
    );
    assert.throws(() => chooseTargets(input, "forest", "other", 1), /PINNED_GROUP/);
  }
});
test("spatial summaries distinguish an empty centre from a repeated group and exclude distant scenery", () => {
  const center = { x: 11, y: 7 };
  assert.deepEqual(spatialSummary([], center), {
    origins: 0,
    types: 0,
    emptySectors: 8,
    medianNearest: null,
    largestShare: null,
  });
  const scene = [
    { x: 11, y: 8, actor: "Tree" },
    { x: 11, y: 11, actor: "Tree" },
    { x: 43, y: 7, actor: "Grass" },
  ];
  assert.deepEqual(spatialSummary(scene, center), {
    origins: 2,
    types: 1,
    emptySectors: 7,
    medianNearest: 3,
    largestShare: 1,
  });
});
