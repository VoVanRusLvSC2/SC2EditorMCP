import assert from "node:assert/strict";
import test from "node:test";
import { fitResourceLine } from "../modules/world/resourceLines.js";
import { eastPerimeter, planEastPerimeter } from "../modules/world/eastPerimeter.js";
import { resolveWorldSpec } from "../modules/world/plan.js";

test("ore planning keeps regular frontage and places gas at the ends on one tier", () => {
  const minerals = { catalogId: "MineralField", count: 7, radius: .85 };
  const gas = { catalogId: "VespeneGeyser", count: 2, radius: 1.55 };
  const center = { x: 30, y: 29 }, hall = { x: 30, y: 39 };
  const fit = () => fitResourceLine(center, hall, [minerals, gas], (slot, front) => front.y >= slot.y,
    point => point.y > 28 ? 2 : 1);
  const result = fit()!;
  assert.deepEqual(result, fit());
  assert.equal(result.length, 9);
  const ore = result.filter(p => p.catalogId === minerals.catalogId);
  assert.ok(ore.every((p, i) => i === 0 || Math.hypot(p.x - ore[i - 1].x, p.y - ore[i - 1].y) >= 2));
  assert.ok(result.filter(p => p.catalogId === gas.catalogId).every(p =>
    p.x < Math.min(...ore.map(o => o.x)) || p.x > Math.max(...ore.map(o => o.x))));
  assert.equal(fitResourceLine(center, hall, [minerals, gas], () => false, () => 1), undefined);
});

test("industrial sections stay beyond the playable boundary and build their footprint before placing props", () => {
  const design = eastPerimeter.parse({ cliff: "ValhallaCliff1", rockCliff: "ValhallaCliff0",
    rock: "Valhalla6", floor: "Valhalla5", seam: "Valhalla8",
    sections: [{ zone: "Start", from: 8, to: 30, use: "power", equipment: ["SupplyTanks", "ValhallaGenerator"], service: "ExhaustPipes" }] });
  const spec = resolveWorldSpec({ version: 1, name: "Plant", width: 72, height: 64, seed: 1, mode: "mission",
    zones: [{ id: "Start", tileSet: "Valhalla", biome: "engineered", anchor: { x: .3, y: .5 } }], connections: [], starts: ["Start"], objective: "Start",
    playableBounds: { left: 8, right: 56, bottom: 8, top: 56 },
    architecture: { goal: "Hold the depot", phases: [{ id: "Hold", front: "Start", goal: "Hold", changes: [] }],
      sites: {}, variation: { fixed: ["Same industrial site"], variable: [] }, eastPerimeter: design } });
  const planned = planEastPerimeter(spec);
  assert.equal(planned.contours.filter(row => row.cliffLevel).length, 2);
  assert.ok(planned.contours.every(row => row.points.every(point => point.x > 56 && point.x <= 68)));
  assert.ok(planned.equipment.every(prop => prop.x > 56 && prop.x <= 68));
  spec.playableBounds!.right = 60;
  assert.throws(() => planEastPerimeter(spec), /NEEDS_EXTERIOR_MARGIN/);
});
