import assert from "node:assert/strict";
import test from "node:test";
import { resolveWorldSpec, planWorld, routeEdgeDistance } from "../modules/world/plan.js";
import { interceptionAccess } from "../modules/world/interceptionAccess.js";
import { railClearWidth, railDistance } from "../modules/world/railways.js";
import { structureLayout, waterOperations } from "../modules/world/structures.js";

import { tarsonisRailTerminals } from "../modules/world/tarsonisDressing.js";

import {
  readVertexColor,
  vertexColorScalarGrid,
  writeTerrainShade,
} from "../modules/terrain/surface/format/formats/vertex-color.js";

test("freight shade patches agree at every shared vertex", () => {
  const values = Uint8Array.from({ length: 13 * 9 }, (_, i) => (i * 31) % 256);
  const patches = readVertexColor(writeTerrainShade(12, 8, values));
  assert.equal(patches.entries.length, 6);
  assert.deepEqual(vertexColorScalarGrid(patches, 13, 9), values);
  for (const entry of patches.entries) {
    const { minX, minY } = entry.header;
    for (let j = 0; j <= 4; j++)
      for (let i = 0; i <= 4; i++)
        assert.equal(entry.data[5 * j + i], values[(minY + j) * 13 + minX + i]);
  }
});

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
    for (const terminal of tarsonisRailTerminals(layout)) {
      const signGroups = terminal.props.filter((group) =>
        group.some((p) => p.actor === "TarsonisArrow"),
      );
      assert.equal(signGroups.length, terminal.end === "Entry" ? 1 : 0);
      const rail = layout.railways!.find((r) => r.id === terminal.route)!;
      for (const sign of signGroups.flat())
        assert.ok(
          rail.knots
            .slice(5, 20)
            .some(
              (k) =>
                Math.hypot(k.x - sign.x, k.y - sign.y) <= 9.01 &&
                Math.cos(sign.rotation) * k.tangent.x + Math.sin(sign.rotation) * k.tangent.y >
                  0.999,
            ),
        );
    }
    const sites = interceptionAccess(layout, spec.starts[0]);
    assert.equal(sites.length, 3);
    const station = structures.railScenes.filter((s) => s.neutralStation);
    assert.equal(station.length, 1);
    assert.equal(station[0].atCrossing, false);
    const yards = structures.railScenes.filter((s) => s.street && !s.architecture);
    assert.ok(yards.length > 0);
    assert.equal(new Set(yards.map((s) => s.street)).size, yards.length);
    const architecture = layout.freightArchitecture!;
    assert.deepEqual(architecture.yards.map(yard => yard.role), ["repair", "transfer"]);
    assert.ok(architecture.bases.every(base => base.gates.length === 2 && base.gates.every(gate => gate.street)));
    for (const yard of architecture.yards) {
      assert.equal(yard.props.length, 4);
      assert.ok(structures.railScenes.some(scene => scene.architecture === yard));
      assert.ok(layout.routes.some(road => yard.street === road.from + "/" + road.to &&
        routeEdgeDistance(yard.approach.points[0], road) < -1));
      assert.ok(yard.floor.points.every(point =>
        layout.routes.every(route => routeEdgeDistance(point, route) >= 1.09) &&
        layout.railways!.every(rail => railDistance(point, rail.segments) >= railClearWidth + 2.24)
      ));
    }
    assert.ok(
      layout.defense?.bases
        .find((b) => b.id === spec.starts[0])
        ?.support.some((s) => s.id === "Factory"),
    );

    const landmarks = structures.railScenes.filter((scene) => scene.atCrossing);
    assert.deepEqual(
      new Set(landmarks.map((scene) => scene.kind)),
      new Set(["cut", "freight", "workshop"]),
    );
    for (const site of sites) {
      const landmark = landmarks.find((scene) => scene.route === site.route);
      assert.ok(
        landmark &&
          Math.hypot(landmark.center.x - site.position.x, landmark.center.y - site.position.y) <=
            24.01,
      );
    }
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

test("dry cuts leave room for all three rail lines and both courts without changing the seed", () => {
  for (const seed of [812949, 812963]) {
    const spec = resolveWorldSpec({ ...brief, seed });
    const layout = planWorld(spec);
    assert.equal(spec.seed, seed);
    assert.equal(layout.railways?.length, 3);
    assert.equal(layout.freightArchitecture?.yards.length, 2);
    assert.equal(structureLayout(spec, layout).dryCuts?.length, 3);
  }
});

test("the two Ashswitch layouts fit a central ruin and two blocks tied to the yards' streets", () => {
  for (const seed of [812941, 812947]) {
    const spec = resolveWorldSpec({ ...brief, seed });
    const layout = planWorld(spec);
    const { blocks, yards } = layout.freightArchitecture!;
    assert.deepEqual(blocks.map(block => block.role), ["exchange", "repair", "transfer"]);
    assert.ok(Math.hypot(blocks[0].center.x - spec.width / 2, blocks[0].center.y - spec.height / 2) < 33);
    for (const block of blocks) {
      assert.equal(block.props[0].actor, "KorhalBuildingWrecked");
      assert.ok(block.ledge.points.every(point =>
        layout.routes.every(street => routeEdgeDistance(point, street) >= 2.19) &&
        layout.railways!.every(rail => railDistance(point, rail.segments) >= railClearWidth + 2.64)
      ));
      const yard = yards.find(site => site.role === block.role);
      if (yard) assert.ok(block.street.split("/").some(node => yard.street.split("/").includes(node)));
    }
  }
});
