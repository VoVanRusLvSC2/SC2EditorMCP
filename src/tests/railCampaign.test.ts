import assert from "node:assert/strict";
import test from "node:test";
import { resolveWorldSpec, planWorld } from "../modules/world/plan.js";
import { interceptionAccess } from "../modules/world/interceptionAccess.js";
import { structureLayout, waterOperations } from "../modules/world/structures.js";

const brief = { generator: "rail-interception", name: "Dispatch test", seed: 812941 };
test("the dry freight district has two Terran sides, dry cuts and distinct accessible signals", () => {
  const layouts = new Set<string>();
  for (const seed of [812941, 812942, 812943, 812944]) {
    const spec = resolveWorldSpec({ ...brief, seed });
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    assert.deepEqual(waterOperations(spec, structures), []);
    assert.equal(structures.dryCuts?.length, 3);
    assert.equal(spec.zones.filter((z) => z.commander === "player").length, 1);
    assert.equal(spec.zones.filter((z) => z.commander === "opponent").length, 2);
    assert.ok(layout.defense?.bases.every((b) => b.faction === "terran"));
    assert.deepEqual(
      layout.defense?.bases.map((b) => b.townHall),
      ["CommandCenter", "CommandCenter", "CommandCenter"],
    );
    const sites = interceptionAccess(layout, spec.starts[0]);
    assert.equal(sites.length, 3);
    assert.ok(sites.every((site) => site.approaches.length >= 2));
    assert.equal(new Set(sites.map((s) => s.approach)).size, 3);
    layouts.add(JSON.stringify(layout.railways?.map((rail) => rail.knots)));
  }
  assert.equal(layouts.size, 4);
});
test("flooded cuts require an explicit choice and remain deterministic", () => {
  const spec = resolveWorldSpec({ ...brief, drainage: "flooded" });
  assert.deepEqual(spec, resolveWorldSpec(spec));
  assert.deepEqual(spec, resolveWorldSpec({ ...brief, drainage: "flooded" }));
  const structures = structureLayout(spec, planWorld(spec));
  assert.equal(structures.pools.length, 3);
  assert.ok(waterOperations(spec, structures).some((op) => op.op === "water.create"));
});

test("a wide freight district fits all snapped mineral fans on the requested seed", () => {
  const spec = resolveWorldSpec({ ...brief, width: 256, height: 152, seed: 974 });
  assert.equal(spec.seed, 974);
  const bases = planWorld(spec).defense?.bases;
  assert.ok(bases?.every((base) => base.minerals.length === 8));
});
