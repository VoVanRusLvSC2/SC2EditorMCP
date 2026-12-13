import test from "node:test";
import assert from "node:assert/strict";
import { inlay } from "./world-yard-inlay.mjs";

test("the paving follows the actual incoming axis and requires complete support", () => {
  const target = { x: 36, y: 36, radius: 4 };
  const gate = { points: [{ x: 36, y: 52 }, target], width: 6 };
  const spec = {
    zones: [{ id: "A", biome: "engineered" }],
    architecture: {
      sites: { A: { actionArea: target } },
      courts: [{ site: "A", footprint: "F", approaches: [gate] }],
    },
    siteContours: [
      {
        zone: "A",
        id: "F",
        material: "Floor",
        points: [
          { x: 20, y: 20 },
          { x: 52, y: 20 },
          { x: 52, y: 52 },
          { x: 20, y: 52 },
        ],
      },
    ],
  };
  const paint = () => inlay(spec, "A", "Deck", "Lane", "Trim");
  assert.equal(paint().length, 12);
  assert.deepEqual(paint()[1].area.points.at(-1), { x: 36, y: 47 });
  gate.points[0] = { x: 20, y: 36 };
  assert.deepEqual(paint()[1].area.points.at(-1), { x: 25, y: 36 });
  assert.throws(() => inlay(spec, "A", "Floor", "Road", "Trim"), /INLAY_MATERIALS/);
  gate.width = 5;
  assert.throws(paint, /INLAY_APPROACH/);
  gate.width = 6;
  spec.siteContours[0].points[0].x = 35;
  spec.siteContours[0].points[3].x = 35;
  assert.throws(paint, /INLAY_OUTSIDE_YARD/);
  spec.zones[0].biome = "natural";
  assert.throws(paint, /INLAY_YARD/);
});
