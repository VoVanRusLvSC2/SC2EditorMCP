import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultSiteRole,
  inferSurroundings,
  surroundingsEvidence,
} from "../modules/world/surroundings.js";
import { sceneAudit } from "../modules/world/sceneAudit.js";
import type { CampaignDesign } from "../modules/world/campaignDesign.js";
import type { ReferenceRule } from "../modules/world/sceneEvidence.js";

const district = () =>
  ({
    compositionSearch: { inferSurroundings: true },
    sites: [{ id: "Pass", biome: "natural" }],
    roads: [
      { from: "Depot", to: "Pass" },
      { from: "Pass", to: "Quay" },
    ],
    terrain: [{ zone: "Pass", cliffLevel: 0 }],
    tileSet: "Valhalla",
  }) as unknown as CampaignDesign;
test("staffed yards and rock passes require setting evidence, preserve author uses and keep legacy defaults", () => {
  const d = district(),
    s = d.sites[0],
    option = { role: "transition", vary: [] } as const;
  const source = { role: "transition", sample: 5, tileSet: "Valhalla" } as ReferenceRule;
  assert.equal(defaultSiteRole(d, s), "transition");
  const opts = { role: option.role, vary: [] };
  assert.deepEqual(inferSurroundings(d, s, opts, source), {
    surroundings: "buffer",
    surroundingsBasis: "rockPass",
  });
  assert.equal(inferSurroundings(d, s, { ...opts, surroundings: "pasture" }, source), undefined);
  assert.equal(inferSurroundings(d, s, opts, { ...source, tileSet: "Agria" }), undefined);
  assert.equal(inferSurroundings(d, s, opts, undefined), undefined);
  d.roads[1].to = "Depot";
  assert.equal(inferSurroundings(d, s, opts, source), undefined);
  const yard = { id: "Yard", biome: "engineered", yard: {}, groups: [{}] } as unknown as typeof s;
  assert.equal(
    inferSurroundings(d, yard, { role: "base", vary: [] }, { ...source, role: "base" })
      ?.surroundings,
    "service",
  );
  assert.equal(
    inferSurroundings(
      d,
      { ...yard, groups: [] },
      { role: "base", vary: [] },
      { ...source, role: "base" },
    ),
    undefined,
  );
  delete d.compositionSearch!.inferSurroundings;
  assert.equal(defaultSiteRole(district(), s), "transition");
  assert.equal(defaultSiteRole(d, s), "forest");
  assert.equal(
    inferSurroundings(d, yard, { role: "base", vary: [] }, { ...source, role: "base" }),
    undefined,
  );
});

test("a missing archived cliff or second open exit keeps the district unknown", () => {
  const plan = {
    sites: [
      {
        id: "Pass",
        composition: {
          role: "transition",
          evidence: "measured",
          surroundings: "buffer",
          surroundingsBasis: "rockPass",
        },
      },
    ],
    landforms: [],
    routes: [
      {
        id: "A",
        from: "Depot",
        to: "Pass",
        width: 2,
        points: [
          { x: 0, y: 4 },
          { x: 4, y: 4 },
        ],
      },
      {
        id: "B",
        from: "Pass",
        to: "Lift",
        width: 2,
        points: [
          { x: 4, y: 4 },
          { x: 8, y: 4 },
        ],
      },
    ],
  };
  function verify(cliffs: boolean, width: number | null) {
    const survey = {
      width: 8,
      height: 8,
      cliffTiles: cliffs ? [{ x: 0, y: 0 }] : [],
      ramps: [],
      placements: [],
    };
    const audit = {
      sites: [],
      routes: [
        { id: "A", minimumWidth: 2 },
        { id: "B", minimumWidth: width },
      ],
    };
    return sceneAudit(
      ...([plan, survey, audit, { zones: [{ id: "Pass" }], blocks: [0] }] as unknown as Parameters<
        typeof sceneAudit
      >),
    );
  }
  const valid = verify(true, 2);
  assert.equal(valid.purpose.status, "passed");
  assert.equal(valid.purpose.counts.buffer, 44);
  assert.equal(valid.purpose.counts.cliff, 4);
  assert.equal(valid.purpose.counts.route, 16);
  for (const failed of [verify(false, 2), verify(true, null)]) {
    assert.equal(failed.purpose.status, "unknown");
    assert.ok(failed.purpose.counts.unresolved > 0);
    assert.equal(failed.scenes[0].surroundings?.confirmed, false);
  }
});
test("archived staffing and gate presence take precedence over a proposed service fringe", () => {
  const site = {
    composition: {
      role: "loading",
      evidence: "measured",
      surroundings: "service",
      surroundingsBasis: "staffedCourt",
    },
  };
  const court = {
    areaPassed: true,
    approaches: [{ profiles: [{ passed: true }] }],
    stations: [{ passed: true, minimum: 1, placements: [{}] }],
  };
  function check(c: typeof court) {
    return surroundingsEvidence(
      ...([site, { court: c }] as unknown as Parameters<typeof surroundingsEvidence>),
    )?.confirmed;
  }
  assert.equal(check(court), true);
  assert.equal(check({ ...court, stations: [] }), false);
  assert.equal(check({ ...court, approaches: [] }), false);
  assert.equal(check({ ...court, areaPassed: false }), false);
  court.stations[0].placements = [];
  assert.equal(check(court), false);
});

import {
  rockAssociation,
  supportsRockFringe,
  fringeProposals,
} from "../modules/world/rockFringe.js";
import { measureRoute } from "../modules/world/worldGeometry.js";
import type { WorldLayout, WorldSpec } from "../modules/world/plan.js";
test("rock fringe evidence uses spatial relationships, rejects dense or unrelated growth", () => {
  const objects = Array.from({ length: 20 }, (_, i) => ({
    kind: "ObjectDoodad",
    Type: "Rock",
    Position: i * 10 + ",0,0",
  }));
  const cover = [1, 1, 2, 2, 2].map((y, i) => ({
    kind: "ObjectDoodad",
    Type: "Brambles",
    Position: i * 10 + "," + y + ",0",
  }));
  const stats = rockAssociation([...objects, ...cover])!;
  assert.deepEqual(stats, { rocks: 20, plants: 5, near: 1, median: 2, far: 2 });
  assert.ok(supportsRockFringe(stats));
  assert.equal(supportsRockFringe({ ...stats, plants: 6 }), false);
  assert.equal(supportsRockFringe({ ...stats, far: 4 }), false);
  assert.equal(
    rockAssociation([...objects, ...cover.map((c) => ({ ...c, kind: "ObjectUnit" }))]),
    undefined,
  );
});
test("rock fringe spends only the remaining allowance and never plants on an approach", () => {
  const spec = {
    seed: 46,
    width: 64,
    height: 64,
    architecture: {
      referenceMode: "wol_main",
      sites: {
        Pass: {
          composition: {
            evidence: "measured",
            surroundingsBasis: "rockPass",
            rockFringe: { rocks: 158, plants: 13, near: 1.09, median: 1.291, far: 2.376 },
          },
        },
      },
    },
  } as unknown as WorldSpec;
  const route = {
    width: 6,
    ...measureRoute([
      { x: 0, y: 20 },
      { x: 64, y: 20 },
    ]),
  };
  const layout = {
    zones: [{ id: "Pass", density: 0.7, actors: ["Brambles"] }],
    blocks: Array(64).fill(0),
    routes: [route],
  } as unknown as WorldLayout;
  const props = Array.from({ length: 25 }, (_, i) => ({
    catalogId: "RockSmall",
    position: { x: 4 + 2 * i, y: i % 2 ? 20 : 36 },
  }));
  const a = fringeProposals(spec, layout, props);
  assert.equal(a[0].limit, 2);
  assert.ok(a[0].props.length);
  for (const q of a[0].props) assert.ok(Math.abs(q.y - 20) >= 5);
  assert.deepEqual(fringeProposals(spec, layout, props), a);
  props.push({ catalogId: "Brambles", position: { x: 18, y: 50 } });
  assert.equal(fringeProposals(spec, layout, props)[0].limit, 1);
  props.push({ catalogId: "Brambles", position: { x: 12, y: 49 } });
  assert.deepEqual(fringeProposals(spec, layout, props), []);
});
