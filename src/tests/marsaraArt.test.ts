import assert from "node:assert/strict";
import test from "node:test";
import {
  marsaraArtInput, marsaraRoadPatina, marsaraRouteClearance, planMarsaraArt,
} from "../modules/world/marsaraArt.js";
import { compileWorldIntent, worldIntent } from "../modules/world/intent.js";
import { resolveWorldSpec } from "../modules/world/plan.js";

test("Mar Sara groups are repeatable, keep the route clear, and carry distinct faction palettes", () => {
  const input = marsaraArtInput.parse({ width: 96, height: 96, seed: 278,
    routes: [{ points: [{ x: 12, y: 49 }, { x: 50, y: 54 }, { x: 78, y: 43 }], width: 5 }],
    sites: [
      { role: "terran", center: { x: 25, y: 56 }, radius: 8 },
      { role: "zerg", center: { x: 75, y: 25 }, radius: 10 },
      { role: "grove", center: { x: 28, y: 24 }, radius: 10 },
    ],
    relief: [{ center: { x: 29, y: 70 }, rx: 10, ry: 8, level: 2 }],
  });
  const plan = planMarsaraArt(input);
  assert.deepEqual(plan, planMarsaraArt(input));
  assert.ok(plan.props.every(p => marsaraRouteClearance(p, input.routes) >= 1.1));
  assert.ok(plan.props.filter(p => p.actor === "MarSaraTree").length >= 8);
  assert.ok(plan.props.some(p => p.role === "zerg" && p.actor.startsWith("Zerg")));
  assert.ok(plan.props.some(p => p.role === "terran" && p.actor === "NewFolsomSandbags"));
  assert.ok(plan.props.some(p => p.role === "roadside"));
  assert.ok(new Set(plan.cliffs.map(stroke => stroke.area.maxX - stroke.area.minX)).size >= 3);
  assert.ok(plan.cliffs.every(({ area }) => [area.minX, area.maxX, area.minY, area.maxY].every(n => n % 2 === 0)));
  assert.ok(Array.from({ length: 16 }, (_, x) => marsaraRoadPatina(x, 14, -1, input.seed))
    .every(w => w >= 0 && w <= 9));
});

test("a compact Mar Sara intent carries the defense and infestation art roles into its first plan", async () => {
  const intent = worldIntent.parse({ version: 1, mode: "mission", name: "Red quarry", width: 96, height: 96,
    zones: [
      { id: "Defense", biome: "natural", tileSet: "MarSara", sector: "north" },
      { id: "Nest", biome: "natural", tileSet: "MarSara", sector: "south", artRole: "zerg" },
    ],
    starts: ["Defense"], objective: "Nest", links: [{ from: "Defense", to: "Nest", kind: "route" }],
  });
  const generated = await compileWorldIntent(intent, 11, [{ id: "MarSara", sourcePaths: [],
    textures: ["MarSaraDirt", "MarSaraDirtCracked", "MarSaraDarkSand", "MarSaraBlackenedRock", "MarSaraSand"],
    cliffs: ["MarSaraOrganicCliff"] }]);
  assert.deepEqual(generated.layout.zones.slice(0, 2).map(z => z.artRole), ["terran", "zerg"]);
  const dense = resolveWorldSpec({ ...generated.spec, width: 112, height: 104 });
  assert.equal(dense.decorTarget, 1000);
  assert.equal(JSON.stringify(resolveWorldSpec(JSON.parse(JSON.stringify(dense)))), JSON.stringify(dense));
});
