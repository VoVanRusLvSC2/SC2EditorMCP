import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { compactToolResult } from "../app/batchReview.js";
import { parseState } from "../modules/terrain/operations.js";
import {
  assertRouteOpen,
  routeSection,
  compileCellIndex,
  inspectCell,
  cellViewerData,
} from "../modules/world/cellIndex.js";
import {
  lightAdditions,
  repairSteps,
  publishPlan,
  readPlan,
  verifyComponents,
  conceptDecisions,
  zoneDecisions,
} from "../modules/world/planningStages.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
import { compileWorldSurface } from "../modules/world/surface.js";
import { campaignIndex, campaignRevision } from "../modules/world/sceneEvidence.js";
import { openScene } from "../modules/world/frozenScene.js";

const terrain = {
  id: "Set",
  cliffs: [],
  sourcePaths: [],
  textures: Array.from({ length: 8 }, (_, i) => "Texture" + i),
};
function inputs(size: number) {
  const spec = resolveWorldSpec({
    version: 1,
    name: "Shifts",
    width: size,
    height: size,
    mode: "mission",
    seed: 15,
    zones: ["West", "East"].map((id, i) => ({
      id,
      biome: "engineered",
      tileSet: "Set",
      anchor: { x: i, y: 0.5 },
    })),
    connections: [{ from: "West", to: "East", kind: "road" }],
    starts: ["West"],
    objective: "East",
  });
  const layout = planWorld(spec);
  return { spec, layout };
}
test("a disconnected mission cannot progress to zone planning", () => {
  const { spec, layout } = inputs(64);
  assert.equal(conceptDecisions({ spec, layout }).objective, "East");
  assert.deepEqual(
    zoneDecisions({ spec, layout }).zones.map((z) => z.entrances),
    [[0], [0]],
  );
  assert.throws(
    () => conceptDecisions({ spec, layout: { ...layout, routes: [] } }),
    /DISCONNECTED/,
  );
});
for (const size of [112, 256])
  test("native atlas covers cells and partial blocks at " + size, () => {
    const { spec, layout } = inputs(size);
    const state = parseState(compileWorldSurface(spec, layout, [terrain]).files);
    const index = compileCellIndex(spec, layout, state, [], [{ x: 1, y: 1, radius: 0.8 }]);
    assert.deepEqual(index.coverage, {
      cells: size * size,
      vertices: (size + 1) ** 2,
      internalEdges: 2 * size * (size - 1),
      maskSamples: size * size * 64,
    });
    const read = (x: number, y: number) => inspectCell({ x, y }, spec, layout, state, [], index);
    const c = read(size - 1, size - 1);
    assert.equal(c.zone, "East");
    assert.ok(!index.uses.includes("landscape"));
    assert.deepEqual(c.lights, []);
    assert.equal(c.vertices[2].x, size);
    assert.deepEqual(read(size - 2, size - 1).vertices[1], c.vertices[0]);
    assert.equal(read(1, 1).footprints.length, 1);
    assert.throws(() => read(size, 0), /OUTSIDE/);
    const browser = cellViewerData(spec, layout, state, [], index);
    const tile = Buffer.from(browser.patterns[browser.masks.at(-1)!], "base64");
    assert.deepEqual([...tile], c.weights.flat(2));
    assert.equal(c.weights.length, 8);
    assert.equal(tile.length, 512);
  });
test("immutable files and per-component readback reject edits, omissions and unexpected files", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "world-stages-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const payload = JSON.stringify({
    ...inputs(64),
    stage: { version: 1, scope: "full", level: 1, decisions: conceptDecisions(inputs(64)) },
  });
  const [a, b] = await Promise.all([publishPlan(root, payload), publishPlan(root, payload)]);
  assert.equal(a, b);
  assert.equal((await readPlan(root, a)).stage?.level, 1);
  await fs.appendFile(path.join(root, a, "plan.json"), " ");
  await assert.rejects(readPlan(root, a), /STALE_PLAN/);
  await assert.rejects(readPlan(root, "../map"), /INVALID_PLAN_ID/);
  await fs.writeFile(path.join(root, "atlas.gz"), "broken");
  await assert.rejects(
    openScene(root, {
      sha256: "f".repeat(64),
      components: {},
      coverage: { cells: 0, vertices: 0, internalEdges: 0, maskSamples: 0 },
    }),
    /STALE_ATLAS/,
  );
  for (const actual of [{}, { Objects: "other" }, { Objects: "same", Extra: "x" }] as Record<
    string,
    string
  >[])
    assert.throws(() => verifyComponents({ Objects: "same" }, actual), /COMPONENT_CHANGED/);
});
test("batch preserves the active level and cell", () => {
  const repairPlan = [{ axis: "lighting", levels: [3] }];
  assert.deepEqual(compactToolResult("world.critic", { repairPlan }), { repairPlan });
  const stage = { level: 3 },
    cell = { x: 11, y: 7, weights: [[17, 5]] };
  assert.deepEqual(compactToolResult("world.skeleton", { stage, cell, planId: "test" }), {
    stage,
    cell,
    planId: "test",
  });
});
test("campaign sources are isolated by campaign and measured role", async () => {
  for (const campaign of ["wol", "hots", "lotv", "nova"] as const) {
    const { sources, rules } = await campaignIndex(`${campaign}_main`);
    assert.ok(rules.length);
    assert.match(await campaignRevision(`${campaign}_main`), /^[a-f0-9]{64}$/);
    for (const rule of rules) {
      const source = sources.find((s) => s.id === rule.id);
      assert.ok(source?.paths?.every((p) => p.includes("/" + campaign + "/")));
      assert.equal(source?.revision, rule.revision);
    }
  }
});

test("both planning gates stop before document creation and bind their parent", async (t) => {
  const { WorldWorkspace } = await import("../modules/world/workspace.js");
  const { Workspace } = await import("../core/workspace.js");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "world-stages-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const home = path.join(root, ".sc2mcp-output/world");
  const world = new WorldWorkspace(new Workspace(root), () => {
    throw Error("unexpected document request");
  });
  const base = inputs(64);
  const parent = await publishPlan(
    home,
    JSON.stringify({
      ...base,
      stage: { version: 1, scope: "full", level: 1, decisions: conceptDecisions(base) },
    }),
  );
  const child = await publishPlan(
    home,
    JSON.stringify({
      ...base,
      stage: { version: 1, scope: "full", level: 2, parent, decisions: zoneDecisions(base) },
    }),
  );
  await assert.rejects(world.build(parent), /ATLAS_REQUIRED/);
  await assert.rejects(world.build(child), /ATLAS_REQUIRED/);
  await assert.rejects(world.cell(child, { x: 1, y: 1 }), /ATLAS_REQUIRED/);
  await assert.rejects(world.advance(child, { throughLevel: 1 }), /INVALID_STAGE_TRANSITION/);
  await assert.rejects(world.advance(parent, { scope: "layout" }), /INVALID_STAGE_TRANSITION/);
  assert.deepEqual(await fs.readdir(path.join(home, child)), ["plan.json"]);
  await fs.appendFile(path.join(home, parent, "plan.json"), " ");
  await assert.rejects(readPlan(home, child), /STALE_PLAN/);
});
test("a full obstruction reports the exit, object and repair level, while edge contact is allowed", () => {
  const { layout } = inputs(112);
  const r = layout.routes[0];
  const route = {
    ...r,
    from: "Busbar",
    to: "Lift",
    width: 6,
    points: [
      { x: 82, y: 78 },
      { x: 82, y: 28 },
    ],
    segments: [{ from: { x: 82, y: 78 }, dx: 0, dy: -50, length: 50, offset: 0 }],
    length: 50,
  };
  const segment = { ...layout, routes: [route] };
  const at = { x: 82, y: 70 },
    marker = {
      nodeId: 1,
      id: 77,
      kind: "Unit",
      position: "82,70,0",
      catalogId: "DemoBlock",
      attributes: {},
      flags: {},
    };
  const margin = { x: 85, y: 70, radius: 1, halfWidth: 1 };
  assertRouteOpen(segment, [marker], [margin]);
  assert.equal(routeSection(route, at, [margin]).freeOfFootprints, 5);
  assert.equal(routeSection(route, at, [{ ...at, radius: 1 }]).freeOfFootprints, 2);
  assert.throws(
    () => assertRouteOpen(segment, [marker], [{ ...at, radius: 3.5 }]),
    /WORLD_ATLAS_PASSAGE_BLOCKED: .*Busbar.*Lift.*DemoBlock.*"repairLevel":3/,
  );
  assert.equal(routeSection(route, at, []).freeOfFootprints, 6);
});

test("review routes by level and only isolated light additions may reuse the atlas", () => {
  assert.deepEqual(repairSteps("mission-route"), [1, 2, 3]);
  assert.deepEqual(repairSteps("encounters"), [2, 3]);
  assert.deepEqual(repairSteps("lighting"), [3]);
  assert.throws(() => repairSteps("unknown"), /UNKNOWN_REVIEW_AXIS/);
  const { spec } = inputs(64);
  const one = { actor: "Omni", at: { x: 1, y: 1 }, heightAboveGround: 2, purpose: "Entry point" };
  const before = { ...spec, architecture: { localLights: [one] } } as typeof spec;
  const two = { ...one, at: { x: 9, y: 2 } };
  const after = structuredClone(before);
  after.architecture!.localLights!.push(two);
  assert.deepEqual(lightAdditions(before, after), [two]);
  assert.equal(lightAdditions(after, before), undefined);
  after.architecture!.exposureRepair = 1.5;
  assert.equal(lightAdditions(before, after), undefined);
});
