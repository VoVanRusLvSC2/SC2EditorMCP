import test from "node:test";
import assert from "node:assert/strict";
import { schedule } from "./world-quality-score.mjs";
import { planCase } from "./world-quality-plans.mjs";

test("the campaign controls use the scheduled seed, matched palette and physical approach", async () => {
  const cases = schedule();
  const unique = new Set();
  const catalogs = new Set();
  for (const sample of cases) {
    const { focus, design, concept, districts, profile, signature } = await planCase(sample);
    assert.equal(focus.toLowerCase(), sample.task);
    assert.equal(profile.catalog, sample.campaign + "_main");
    catalogs.add(profile.catalog);
    assert.equal(profile.complete, true);
    const target = profile.sites.find((s) => s.site === focus);
    assert.equal(target.role, sample.theme);
    assert.equal(target.sourceTileSet, design.tileSet);
    assert.ok(target.samples > 0);
    assert.deepEqual(design.decorBudget, { min: 38, max: 65 });
    if (sample.theme === "forest") {
      assert.equal(design.sites.find((s) => s.id === focus).biome, "natural");
      assert.equal(design.sites.filter((s) => s.biome === "engineered").length, 2);
    }
    if (design.tileSet === "DominionLab") {
      assert.ok(
        design.sites.every((s) =>
          s.dressing.clusters.some((c) => c.actors?.includes("UmojanLabFloodLights")),
        ),
      );
      assert.deepEqual(design.material.scatter, ["DominionLab4", "DominionLab5"]);
    }
    assert.equal(concept.objective, "Finale");
    assert.equal(concept.progression.length, 5);
    assert.ok(districts.approaches.some((a) => a.to === focus && a.width === 7));
    unique.add(signature);
  }
  assert.equal(unique.size, 60);
  assert.equal(catalogs.size, 4);
  assert.equal((await planCase(cases[0])).signature, [...unique][0]);
});
