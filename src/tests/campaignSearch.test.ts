import { reliefDelta } from "../modules/world/editableRelief.js";
import { compareLayouts, layoutProfile } from "../modules/world/layoutSimilarity.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { campaignDesign } from "../modules/world/campaignDesign.js";
import { campaignCandidates } from "../modules/world/campaignSearch.js";
import { selectDecorCoverage } from "../modules/world/decorCoverage.js";
import {
  campaignIndex,
  studyRevision,
  selectSceneReference,
} from "../modules/world/sceneEvidence.js";
import { jointPlacement } from "../modules/world/jointPlacement.js";
import type { WorldLayout } from "../modules/world/plan.js";

const raw = JSON.parse(
  readFileSync(
    new URL("../../examples/mission-sdk/last-shift.campaign.json", import.meta.url),
    "utf8",
  ),
);
function choose(ratio: number, source = "Recorded", fixed = false, required = false) {
  const rule = { source, revision: "a".repeat(64), widthDepthRatio: ratio, required };
  const compositionSearch = {
    sites: { Intake: { role: "loading", vary: fixed ? [] : ["proportions"], rule } },
  };
  return campaignCandidates(campaignDesign.parse({ ...raw, compositionSearch }), 49073);
}
test("a reference changes the compiled court, renaming it preserves geometry and seed", async () => {
  const [wide, narrow, renamed, repeat] = await Promise.all([
    choose(1.45),
    choose(0.75),
    choose(1.45, "Alias"),
    choose(1.45),
  ]);
  const [a, b, c] = [wide, narrow, renamed].map((r) => r.variants[0]);
  assert.ok(a.decisions[1].observedRatio! > b.decisions[1].observedRatio!);
  assert.notDeepEqual(a.spec.siteContours, b.spec.siteContours);
  assert.deepEqual(a.spec.siteContours, c.spec.siteContours);
  assert.deepEqual(a.fingerprint, c.fingerprint);
  assert.deepEqual(wide, repeat);
  assert.ok(wide.variants.length >= 3);
});
test("manual geometry wins over soft advice and required conflicts identify the court", async () => {
  const a = await choose(0.5, "Study", true);
  const b = await choose(2, "Study", true);
  assert.deepEqual(a.variants[0].spec.siteContours, b.variants[0].spec.siteContours);
  assert.match(a.variants[0].decisions[1].reason, /Author/);
  assert.equal(a.variants.length, 1);
  const hard = await choose(0.5, "Study", true, true);
  assert.equal(hard.variants.length, 0);
  assert.match(hard.rejected[0].reason, /CONFLICT: Intake/);
});
test("main WoL excludes challenges and unknown tilesets retain uncertainty", async () => {
  const layout = { zones: [{ id: "A", tileSet: "MarSara", biome: "natural" }] } as WorldLayout;
  const coverage = await selectDecorCoverage(layout, "auto", "wol_main");
  assert.equal(coverage.zones[0].reference?.mapRole, "main");
  assert.deepEqual(coverage.zones[0].trainingSources, []);
  await assert.rejects(selectDecorCoverage(layout, "terrancombat", "wol_main"), /UNAVAILABLE/);
  const { rules, sources } = await campaignIndex();
  assert.equal(sources.filter((s) => s.status === "measured" && "revision" in s).length, 29);
  assert.equal(selectSceneReference(rules, "loading", "MarSara")?.id, "traynor02");
  assert.equal(selectSceneReference(rules, "loading", "Unknown"), undefined);
  const plan = await campaignCandidates(
    campaignDesign.parse({ ...raw, tileSet: "Unstudied", compositionSearch: { sites: {} } }),
    1,
  );
  assert.equal(plan.variants[0].decisions[0].evidence, "unknown");
});
test("joint placement distinguishes search limits from empty domains", () => {
  assert.equal(jointPlacement([[1], [1]], (a, b) => a !== b, 1).status, "budget_exhausted");
  assert.equal(jointPlacement([[1], [1]], (a, b) => a !== b).status, "infeasible");
});

test("redecorating an excluded structure cannot qualify as a new layout", async () => {
  const compositionSearch = { sites: {} };
  const first = await campaignCandidates(
    campaignDesign.parse({ ...raw, compositionSearch }),
    49073,
  );
  const excludeStructures = first.variants.map((v) => v.fingerprint.structure);
  assert.ok(excludeStructures.length);
  const repeat = await campaignCandidates(
    campaignDesign.parse({
      ...raw,
      compositionSearch: { ...compositionSearch, excludeStructures },
    }),
    49073,
  );
  assert.equal(repeat.variants.length, 0);
  assert.match(repeat.rejected[0].reason, /previously built/);
});

test("an explicitly authorised extra connection changes topology, retaining required links", async () => {
  const optionalLinks = [{ from: "Intake", to: "Busbar", why: "A second maintenance gallery" }];
  const result = await campaignCandidates(
    campaignDesign.parse({ ...raw, compositionSearch: { sites: {}, optionalLinks } }),
    49073,
  );
  assert.equal(
    new Set(result.variants.map((v) => v.fingerprint.topology)).size,
    2,
    JSON.stringify(result.rejected),
  );
  for (const v of result.variants)
    for (const link of raw.roads)
      assert.ok(v.spec.connections.some((c) => c.from === link.from && c.to === link.to));
});

async function comparable() {
  const d = structuredClone(raw);
  delete d.roads[0].bends;
  const design = campaignDesign.parse({
    ...d,
    compositionSearch: {
      concepts: 3,
      sites: {
        Intake: { role: "loading", vary: ["form", "approach"] },
        NightGate: { role: "loading", vary: ["clusters"] },
      },
      optionalLinks: [{ from: "Intake", to: "Busbar", why: "A second maintenance gallery" }],
    },
  });
  const result = await campaignCandidates(design, 49073);
  const spec = result.variants.find((v) => v.index === 0)!.spec;
  return {
    design,
    spec,
    result,
    measure: (b: typeof spec) =>
      compareLayouts(layoutProfile(spec, design), layoutProfile(b, design)),
  };
}

test("a single reflection of the entire drawing survives ID changes, reordering and scale", async () => {
  const { spec, measure } = await comparable();
  const b = JSON.parse(JSON.stringify(spec).replaceAll("Intake", "Renamed")) as typeof spec;
  b.zones.reverse();
  b.connections.reverse();
  for (const z of b.zones) {
    const a = z.anchor!;
    a.x = ((spec.width - (10 + a.x * (spec.width - 20))) * 2 - 10) / (2 * spec.width - 20);
    a.y = ((10 + a.y * (spec.height - 20)) * 2 - 10) / (2 * spec.height - 20);
  }
  for (const p of [
    ...(b.siteContours ?? []).flatMap((c) => c.points),
    ...b.connections.flatMap((c) => c.waypoints ?? []),
  ]) {
    p.x = 2 * (spec.width - p.x);
    p.y *= 2;
  }
  for (const e of b.connections) e.width = (e.width ?? 4) * 2;
  b.width *= 2;
  b.height *= 2;
  assert.ok(measure(b).difference < 0.02, JSON.stringify(measure(b)));
});

test("permissions exclude a fixed court sharing the same role and a different road", async () => {
  const { spec, measure } = await comparable();
  const b = structuredClone(spec);
  for (const p of b.siteContours!.find((c) => c.id === "NightGate")!.points) p.x += 15;
  b.connections.find((e) => e.to === "Lift")!.waypoints = [{ x: 10, y: 15 }];
  assert.equal(measure(b).difference, 0);
  for (const p of b.siteContours!.find((c) => c.id === "Intake")!.points) p.x += 10;
  assert.ok(measure(b).courts > 0.3);
});
test("turns, optional connections and disconnected components have independent evidence", async () => {
  const { spec, design, result, measure } = await comparable();
  const b = structuredClone(spec);
  b.connections.find((e) => e.to === "Intake")!.waypoints = [{ x: 43, y: 30 }];
  assert.ok(measure(b).routes > 0.3);
  assert.equal(measure(b).graph, 0);
  const extra = result.variants.find((v) => v.addedLinks.length)!.spec;
  assert.equal(measure(extra).graph, 1);
  assert.equal(layoutProfile(extra, design).summary.cycles, 1);
  b.connections.pop();
  const { components, cycles } = layoutProfile(b, design).summary;
  assert.equal(components, 2);
  assert.equal(cycles, 0);
});

test("an optional road detours around a cliff without moving a pinned bend or other roads", async () => {
  const orchard = JSON.parse(
    readFileSync(
      new URL("../../examples/mission-sdk/glass-orchard.campaign.json", import.meta.url),
      "utf8",
    ),
  );
  const link = { from: "FieldDepot", to: "Refuge", width: 4, why: "Access to shelter" };
  async function chooseLink(bends?: number[][]) {
    const search = {
      ...orchard.compositionSearch,
      concepts: 3,
      attempts: 2,
      optionalLinks: [{ ...link, bends }],
    };
    const r = await campaignCandidates(
      campaignDesign.parse({ ...orchard, compositionSearch: search }),
      49073,
    );
    return r.variants.find((v) => v.index === 1)!;
  }
  const [auto, pinned] = await Promise.all([chooseLink(), chooseLink([[25, 60]])]);
  assert.equal(auto.detours?.[0].obstacle.id, "WesternWall");
  assert.equal(pinned.detours, undefined);
  const road = (v: typeof auto) =>
    v.spec.connections.find((c) => c.from === link.from && c.to === link.to);
  assert.deepEqual(road(pinned)?.waypoints, [{ x: 25, y: 60 }]);
  assert.deepEqual(road(auto)?.waypoints, [auto.detours![0].bend]);
  assert.deepEqual(
    auto.spec.connections.filter((c) => c !== road(auto)),
    pinned.spec.connections.filter((c) => c !== road(pinned)),
  );
});

test("region event spacing is sourced and only ranks movable objectives with enough evidence", async () => {
  const { sources } = await campaignIndex();
  const events = sources.flatMap((s) =>
    "eventRegions" in s && s.eventRegions ? [s.eventRegions] : [],
  );
  assert.equal(events.length, 14);
  assert.equal(
    events.reduce((n, r) => n + r.singleCircles, 0),
    84,
  );
  assert.ok(
    events.every(
      (r) =>
        !r.missingRegions && Object.values(r.components).every((h) => /^[a-f0-9]{64}$/.test(h)),
    ),
  );
  const rank = (eventStudy?: string, move = true) => {
    const d = structuredClone(raw);
    if (move) d.sites[1].at = "west";
    return campaignCandidates(
      campaignDesign.parse({ ...d, compositionSearch: { eventStudy, sites: {} } }),
      49073,
    );
  };
  const [base, measured, sparse, pinned] = await Promise.all([
    rank(),
    rank("thanson01"),
    rank("ttosh02"),
    rank("thanson01", false),
  ]);
  assert.ok(measured.variants.length > 1);
  assert.ok(measured.variants.some((v) => v.spacing?.penalty));
  for (const v of measured.variants) {
    assert.deepEqual(v.spec, base.variants.find((b) => b.index === v.index)!.spec);
    assert.deepEqual(
      v.spacing?.observed.map((o) => o.id),
      ["Intake"],
    );
  }
  assert.equal(pinned.variants[0].spacing?.status, "fixed_or_isolated");
  assert.equal(sparse.variants[0].spacing?.status, "insufficient_samples");
  assert.deepEqual(
    base.variants.map((v) => v.cost),
    sparse.variants.map((v) => v.cost),
  );
  await assert.rejects(rank("nosuchstudy"), /WORLD_UNKNOWN_EVENT_STUDY/);
});

import { rampStudies } from "../modules/world/rampStudies.js";
import { flankPreference } from "../modules/world/sceneFrontage.js";
test("native ramp spacing is a soft, versioned reference only for eligible main campaign gates", async () => {
  const { rules } = await campaignIndex();
  assert.equal(new Set(rampStudies.map((r) => r.id)).size, 29);
  assert.equal(
    rampStudies.reduce((n, r) => n + r.axes, 0),
    245,
  );
  assert.equal(
    rampStudies.reduce((n, r) => n + r.sides, 0),
    473,
  );
  for (const r of rules) assert.equal(r.flank?.id, r.id);
  const p = rampStudies.find((r) => r.id === "thanson01")!;
  assert.equal(flankPreference(p.id, p.objectsSha, 5)?.target, 4);
  assert.equal(flankPreference(p.id, p.objectsSha, 2)?.target, p.lateral);
  assert.equal(flankPreference(p.id, undefined, 5), undefined);
  assert.throws(() => flankPreference("ttosh01", p.objectsSha, 5), /MISMATCH/);
  const sparse = rampStudies.find((r) => r.sides < 4)!;
  assert.throws(() => flankPreference(sparse.id, sparse.objectsSha, 5), /MISMATCH/);
  const rule = { source: "A", revision: "a".repeat(64), widthDepthRatio: 1 };
  const forced = await campaignCandidates(
    campaignDesign.parse({
      ...raw,
      compositionSearch: {
        sites: { Intake: { role: "loading", vary: ["frontage"], rule } },
      },
    }),
    49073,
  );
  assert.equal(forced.variants[0].decisions.find((d) => d.id === "Intake")?.rampStudy, undefined);
});

test("landforms outside Operation stay tied to their sites across reorder and rename", async () => {
  const { design, spec } = await comparable();
  const ids = ["Intake", "NightGate"];
  for (const id of ids) {
    design.sites.find((site) => site.id === id)!.biome = "natural";
    design.compositionSearch!.sites[id].vary.push("landform");
  }
  design.compositionSearch!.sites.Intake.role = "forest";
  spec.architecture!.sites.Intake.composition!.role = "forest";
  const operation = spec.architecture!.journeys!.find((j) => j.id === "Operation")!;
  operation.via = operation.via.filter((id) => !ids.includes(id));
  const [a, b] = ids.map((id) => spec.zones.find((z) => z.id === id)!);
  a.landform = "hill";
  b.landform = "plain";
  const first = layoutProfile(spec, design);
  const renamed = JSON.parse(JSON.stringify(spec).replaceAll("Intake", "Glade"));
  renamed.zones.reverse();
  assert.equal(compareLayouts(first, layoutProfile(renamed, design)).geography, 0);
  a.landform = "plain";
  b.landform = "hill";
  assert.equal(compareLayouts(first, layoutProfile(spec, design)).geography, 1);
});

test("adding a role label alone cannot change terrain or connectivity", async () => {
  const { design, spec } = await comparable();
  const changed = structuredClone(spec);
  const input = design.sites.find((s) => s.id === "Intake")!;
  input.biome = "natural";
  design.compositionSearch!.sites.Intake.vary.push("landform");
  const a = layoutProfile(spec, design);
  delete changed.architecture!.sites.Intake.composition;
  const b = layoutProfile(changed, design);
  assert.equal(compareLayouts(a, b).difference, 0);
  const zone = changed.zones.find((z) => z.id === "Intake")!;
  zone.landform = zone.landform === "hill" ? "plain" : "hill";
  assert.equal(compareLayouts(a, layoutProfile(changed, design)).geography, 1);
});

import { planningDeadline } from "../modules/world/campaignSearch.js";
test("P03 distinguishes timeout in filtering or a leaf from a complete search", async () => {
  let clock = 0;
  const deadline = planningDeadline(5, () => clock);
  const slow = jointPlacement(
    [[1], [2, 3, 4]],
    () => {
      clock += 5;
      return false;
    },
    100,
    undefined,
    deadline.expired,
  );
  assert.equal(slow.status, "budget_exhausted");
  assert.equal(slow.limit, "time");
  assert.equal(clock, 5);
  assert.equal(slow.selected.size, 0);
  clock = 0;
  const leaf = jointPlacement(
    [[1]],
    () => true,
    2,
    () => {
      clock = 6;
      return true;
    },
    deadline.expired,
  );
  assert.equal(leaf.status, "budget_exhausted");
  assert.equal(leaf.selected.size, 0);
  assert.equal(
    jointPlacement(
      [[1]],
      () => true,
      2,
      () => false,
    ).status,
    "infeasible",
  );
  assert.equal(jointPlacement([[1]], () => true, 2).status, "solved");
  assert.equal(jointPlacement([[1]], () => true, 1).limit, "nodes");
  const input = { ...raw, compositionSearch: { sites: {}, budgetMs: 5 } };
  const design = campaignDesign.parse(input);
  await assert.rejects(
    campaignCandidates(design, 49073, undefined, deadline),
    /WORLD_SEARCH_budget_exhausted.*time/,
  );
  assert.throws(() =>
    campaignDesign.parse({ ...raw, compositionSearch: { sites: {}, budgetMs: 0 } }),
  );
  const baseline = campaignDesign.parse({ ...raw, compositionSearch: { sites: {} } });
  assert.deepEqual(
    await campaignCandidates(
      design,
      49073,
      undefined,
      planningDeadline(5, () => 0),
    ),
    await campaignCandidates(baseline, 49073),
  );
});

import { verifyStudyFrame } from "../modules/world/campaignStudies.js";
import { createHash } from "node:crypto";
test("review attribution binds mission, archive, scene and the exact Editor frame", () => {
  const mission = "thanson01",
    revision = "a".repeat(64),
    scene = "Entry";
  const image = Buffer.from("fixture");
  const frameSha256 = createHash("sha256").update(image).digest("hex");
  const proof = { sourceSha256: revision, sourceUnchanged: true, visualQuality: { frameSha256 } };
  const note = {
    mission,
    revision,
    scene,
    frameSha256,
    reviewer: "Fixture",
    observation: "Two flanks",
  };
  assert.equal(verifyStudyFrame(mission, revision, scene, image, proof).review, "absent");
  assert.equal(verifyStudyFrame(mission, revision, scene, image, proof, note).review, "attributed");
  for (const field of ["mission", "revision", "scene", "frameSha256"]) {
    assert.throws(
      () =>
        verifyStudyFrame(mission, revision, scene, image, proof, {
          ...note,
          [field]: "c".repeat(64),
        }),
      /NOTE_MISMATCH/,
    );
  }
  assert.throws(() =>
    verifyStudyFrame(mission, revision, scene, image, { ...proof, sourceUnchanged: false }),
  );
  assert.throws(
    () => verifyStudyFrame(mission, revision, scene, Buffer.from("edited"), proof),
    /CAPTURE_MISMATCH/,
  );
  assert.throws(
    () => verifyStudyFrame(mission, "d".repeat(64), scene, image, proof),
    /CAPTURE_MISMATCH/,
  );
});
test("a pinned mission selects only its measured role, never a challenge or stale revision", async () => {
  const { rules } = await campaignIndex();
  const study = rules.find((r) => r.id === "traynor02" && r.role === "loading")!;
  const resolve = (mission: string, revision: string) =>
    campaignCandidates(
      campaignDesign.parse({
        ...raw,
        compositionSearch: {
          sites: {
            Intake: { role: "loading", vary: ["proportions"], reference: { mission, revision } },
          },
        },
      }),
      49073,
    );
  const revision = studyRevision(rules, study.id);
  assert.notEqual(
    studyRevision(
      rules.map((r) => (r === study ? { ...r, aspect: r.aspect + 0.1 } : r)),
      study.id,
    ),
    revision,
  );
  const result = await resolve(study.id, revision);
  assert.ok(result.variants.length);
  for (const variant of result.variants) {
    const scene = variant.decisions.find((x) => x.id === "Intake")!;
    assert.equal(scene.source, study.id);
    assert.equal(scene.revision, revision);
  }
  await assert.rejects(resolve("rushdefense", revision), /REFERENCE_MISMATCH/);
  await assert.rejects(resolve(study.id, "a".repeat(64)), /REFERENCE_MISMATCH/);
});

import { fitPocketMargins } from "../modules/world/campaignSearch.js";
test("authorized cluster search recovers the roadside without touching fixed pockets or route geometry", () => {
  const d = {
    sites: [
      { id: "A", at: [15, 30] },
      { id: "B", at: [50, 30] },
    ],
    compositionSearch: { sites: { A: { vary: ["clusters"] }, B: { vary: [] } } },
  } as unknown as Parameters<typeof fitPocketMargins>[0];
  const pockets = [
    { center: { x: 21, y: 33 }, radius: 6 },
    { center: { x: 15, y: 16 }, radius: 6 },
  ];
  const spec = {
    width: 64,
    height: 64,
    connections: [{ from: "A", to: "B", width: 6 }],
    zones: ["A", "B"].map((id) => ({ id, composition: { pockets: structuredClone(pockets) } })),
  } as unknown as Parameters<typeof fitPocketMargins>[1];
  const before = structuredClone(spec);
  const moves = fitPocketMargins(d, spec);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].site, "A");
  assert.ok(moves[0].after > moves[0].before);
  assert.ok(Math.hypot(moves[0].to.x - 21, moves[0].to.y - 33) <= 3);
  assert.deepEqual(spec.zones[1], before.zones[1]);
  assert.deepEqual(spec.zones[0].composition?.pockets?.[1], pockets[1]);
  assert.deepEqual(spec.connections, before.connections);
  assert.deepEqual(fitPocketMargins(d, before), moves);
});

import { spreadClusterOffsets } from "../modules/world/campaignSearch.js";
test("overflow clusters occupy separate shoulders instead of cycling through three anchors", () => {
  for (const side of [-1, 1]) {
    const initial: [number, number][] = [
      [side * 8, 6.4],
      [side * 8, -4.8],
      [-side * 8, 7.2],
    ];
    for (let count = 1; count <= 12; count++) {
      const result = spreadClusterOffsets(initial, count, 8, 20, side);
      assert.equal(result.length, count);
      assert.deepEqual(result.slice(0, 3), initial.slice(0, count));
      assert.deepEqual(result, spreadClusterOffsets(initial, count, 8, 20, side));
      for (let i = 0; i < result.length; i++) {
        const [x, y] = result[i];
        assert.equal(Math.abs(x), 8);
        assert.ok(Math.abs(y) <= 8);
        for (const [u, v] of result.slice(0, i)) assert.ok(Math.hypot(x - u, y - v) > Math.SQRT2);
      }
    }
  }
});

test("Monlyth keeps the local Smash and Grab archive distinct from its catalog revision", async () => {
  const { rules } = await campaignIndex();
  const forest = selectSceneReference(rules, "forest", "Monlyth");
  assert.equal(forest?.id, "ttychus01");
  assert.equal(forest?.local?.measuredTops, 7);
  assert.equal(forest?.local?.medianPlantSpacing, 2.07);
  assert.equal(forest?.local?.medianPropDistance, 3.43);
  const design = campaignDesign.parse({
    ...raw,
    tileSet: "Monlyth",
    compositionSearch: { sites: { Gallery: { vary: ["clusters"], role: "forest" } } },
  });
  const candidate = (await campaignCandidates(design, 49073)).variants[0].spec;
  const evidence = candidate.architecture?.sites.Gallery.composition;
  assert.equal(
    evidence?.surveyRevision,
    "ebd84119dd0d428fd1717bffe2d8e169947515cc7b33a1cab365d599878285a2",
  );
  assert.equal(evidence?.revision, forest?.revision);
  assert.notEqual(evidence?.surveyRevision, evidence?.revision);
});

test("compiled relief measures cell means, cliff levels and mesh, excluding the locked background", () => {
  const state = (z: number, level = 1, mesh = 0) =>
    ({
      heights: {
        width: 3,
        height: 2,
        z: (x: number, y: number) => 100 * x + y + (x === 0 ? z : x === 2 ? -z : 0),
        mask: (x: number) => (x === 0 ? level : 1),
      },
      visibility: { raw: (x: number) => (x === 1 ? mesh : 0) },
    }) as unknown as NonNullable<Parameters<typeof reliefDelta>[2]>["surface"];
  const baseline = state(0);
  assert.deepEqual(reliefDelta(2, 1, { baseline, surface: state(1.99) }).counts, {
    raised: 0,
    lowered: 0,
    cliff: 0,
  });
  assert.deepEqual([...reliefDelta(2, 1, { baseline, surface: state(2, 2, 1) }).bits], [11, 13]);
  assert.throws(() => reliefDelta(3, 1, { baseline, surface: baseline }), /RELIEF_GRID/);
  assert.throws(() => reliefDelta(2, 1, { baseline, surface: state(NaN) }), /RELIEF_HEIGHT/);
});

test("one alignment covers measured terrain and roads, even if labels and visible shapes disagree", async () => {
  const { design, spec } = await comparable();
  design.sites.find((s) => s.id === "Intake")!.biome = "natural";
  design.compositionSearch!.sites.Intake.vary.push("landform");
  const a = layoutProfile(spec, design);
  const changed = structuredClone(spec);
  changed.zones.find((s) => s.id === "Intake")!.landform = "hill";
  const b = layoutProfile(changed, design);
  a.relief = reliefDelta(4, 4);
  b.relief = reliefDelta(4, 4);
  assert.equal(compareLayouts(a, b).difference, 0);
  a.relief.bits[1] |= 2;
  b.relief.bits[7] |= 2;
  a.roads.fill(0);
  b.roads.fill(0);
  a.operation.fill(0);
  b.operation.fill(0);
  a.roads[1] = 1;
  b.roads[1] = 1;
  assert.equal(compareLayouts(a, b).difference, 1);
  b.roads[1] = 0;
  b.roads[191] = 1;
  // The unrotated editable courtyard still contradicts that alignment.
  assert.equal(compareLayouts(a, b).difference, 1);
  a.permission.courts = false;
  assert.equal(compareLayouts(a, b).difference, 0);
  assert.equal(compareLayouts(a, b).op, 1);
  b.relief.bits[6] |= 2;
  assert.equal(compareLayouts(a, b).geography, 0.5);
  assert.equal(compareLayouts(a, b).relief?.raised, 0.5);
  a.permission.geography = false;
  assert.equal(compareLayouts(a, b).difference, 0);
});

import { loadCampaignLandscape } from "../modules/world/missionLandscape.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
import { structureLayout } from "../modules/world/structures.js";
import { areaDistance } from "../modules/terrain/geometry.js";

test("relief search respects the authored spine, retries small pockets and retains the station-only control", async () => {
  const input = JSON.parse(
    readFileSync(
      new URL("../../examples/mission-sdk/glass-orchard.campaign.json", import.meta.url),
      "utf8",
    ),
  );
  const design = campaignDesign.parse(input);
  const search = design.compositionSearch!;
  search.attempts = 8;
  search.concepts = 3;
  for (const [id, rule] of Object.entries(search.sites))
    rule.vary =
      id === "Market"
        ? ["stations"]
        : ["OldGrove", "Refuge", "OrchardEdge"].includes(id)
          ? ["landform"]
          : [];
  const before = structuredClone(design);
  const { variants } = await campaignCandidates(design, 49073);
  assert.deepEqual(design, before);
  const control = variants.filter((v) =>
    v.spec.zones.every((z) => !z.landform || z.landform === "plain"),
  );
  assert.equal(control.length, 2);
  assert.notDeepEqual(
    control[0].spec.architecture!.forceGroups,
    control[1].spec.architecture!.forceGroups,
  );
  const palette = [{ id: "Agria", cliffs: ["Cliff"], textures: ["Ground"], sourcePaths: [] }];
  const seen = new Set<string>();
  for (const { spec: raw } of variants) {
    const changed = raw.zones.filter((z) => z.landform && z.landform !== "plain");
    assert.ok(changed.length <= 1);
    if (!changed.length) continue;
    const spec = resolveWorldSpec(raw);
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const plan = () => loadCampaignLandscape(spec, layout, palette, structures);
    if (changed[0].id === "OrchardEdge") {
      await assert.rejects(plan, /WORLD_LANDFORM_CLEARANCE/);
      continue;
    }
    if (changed[0].id !== "Refuge") continue;
    const terrain = await plan();
    const f = terrain!.features.find((t) => t.zone === "Refuge")!;
    assert.ok(f.fit?.compactFallback && f.fit.contourConflicts > 0);
    for (const c of structures.contours)
      if (c.cliffLevel !== undefined) assert.ok(areaDistance(c.area, f) < -Math.max(f.rx, f.ry));
    assert.deepEqual(await plan(), terrain);
    seen.add(f.form!);
  }
  assert.deepEqual(seen, new Set(["hill", "basin"]));
});

import { approachProposal, approachStudies } from "../modules/world/approachStudies.js";
test("local approach proposals require the same mission revision and meaningful chord", () => {
  for (const study of approachStudies) {
    assert.equal(approachProposal(study.id, "unknown", 7, 1, 44), undefined);
    assert.equal(approachProposal(study.id, study.revision, 7, 1, 19), undefined);
    assert.equal(approachProposal(study.id, study.revision, 7, 0, 44), undefined);
    const trials = Array.from({ length: 6 }, (_, i) =>
      approachProposal(study.id, study.revision, 7, i + 1, 44)!,
    );
    assert.equal(new Set(trials.map((t) => t.offset * t.sign)).size, 6);
    for (const trial of trials) {
      assert.ok(trial.progress >= 0.2 && trial.progress <= 0.8);
      assert.equal(trial.document, study.document);
    }
  }
});
test("local approach proposals keep authored bends and pinned reference contracts", async () => {
  const { design } = await comparable();
  const search = design.compositionSearch!;
  delete search.optionalLinks;
  const fixed = structuredClone(design.roads.find((r) => r.to === "Lift")!);
  search.sites.Lift = { role: "base", vary: ["approach"] };
  const first = await campaignCandidates(design, 49073);
  assert.equal(first.variants[0].spec.zones[0].tileSet, "Valhalla");
  assert.ok(
    first.variants.some((v) =>
      v.approachTrials?.some((t) => t.to === "Intake" && t.retained && t.source === "thorner03"),
    ),
  );
  for (const item of first.variants) {
    assert.ok(!item.approachTrials?.some((t) => t.to === "Lift"));
    const link = item.spec.connections.find((c) => c.to === "Lift")!;
    assert.deepEqual(
      link.waypoints?.map((p) => [p.x, p.y]),
      fixed.bends,
    );
  }
  const { rules } = await campaignIndex();
  search.sites.Intake.reference = {
    mission: "thorner03",
    revision: studyRevision(rules, "thorner03"),
  };
  const pinned = await campaignCandidates(design, 49073);
  assert.ok(pinned.variants.length > 0);
  assert.ok(pinned.variants.every((v) => !v.approachTrials?.length));
});
