import test from "node:test";
import assert from "node:assert/strict";
import { framingDraft, weighFraming, framingInput, repairFraming } from "./world-framing.mjs";
import { qualitySummary } from "./world-quality.mjs";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const spec = {
  connections: [
    { from: "A", to: "B", kind: "road", waypoints: [{ x: 10, y: 15 }], width: 4 },
    { from: "B", to: "C", kind: "road", waypoints: [{ x: 20, y: 25 }], width: 5 },
  ],
};
const input = {
  compositionSearch: {
    concepts: 3,
    attempts: 6,
    sites: { B: { vary: ["landmark", "approach"] }, C: { vary: ["approach"] } },
  },
  sites: [{ at: [12, 12] }, { at: [30, 30] }, { at: [50, 50] }],
  roads: spec.connections.map(({ from, to, kind, width }) => ({ from, to, kind, width })),
};
const changed = [{ from: "A", to: "B" }];
function audit(clipped) {
  const gameFrames = ["B", "C"].map((site) => ({
    site,
    center: [10, 20, 1],
    status: "estimated",
    subject: {
      actor: "Crate",
      projected: 26,
      visible: 26,
      visibleFraction: 1,
      clipped: site === "B" && clipped,
    },
  }));
  return {
    archiveComponentsVerified: true,
    coverage: { status: "passed" },
    textureCoverage: { status: "passed" },
    routes: [
      { id: "A/B", minimumWidth: 3 },
      { id: "B/C", minimumWidth: 4 },
    ],
    operationalCourts: [
      {
        id: "B",
        site: "B",
        areaPassed: true,
        approaches: [
          { id: "Entry", profiles: [{ profile: "infantry", passed: true, minimumWidth: 4 }] },
        ],
      },
    ],
    compositionAudit: { purpose: { status: "passed", counts: {} }, sightlines: { gameFrames } },
  };
}
test("straighten only the authorized bend to an estimated clipped subject and preserve neighbours", () => {
  const before = globalThis.structuredClone(input);
  const p = framingDraft(input, spec, audit(true));
  assert.deepEqual(p.changed, changed);
  assert.deepEqual(p.design.roads[1].bends, [[20, 25]]);
  assert.equal(p.design.roads[0].bends, undefined);
  assert.deepEqual(p.design.compositionSearch.sites.B.vary, ["landmark"]);
  assert.equal(p.design.compositionSearch.attempts, 1);
  assert.deepEqual(input, before);
  assert.equal(framingDraft(input, spec, audit(false)), undefined);
});
test("no framing rewrite on author bends, topology freedom, history, floating anchors or missing permissions", () => {
  for (const mutate of [
    (d) => (d.roads[0].bends = [[10, 15]]),
    (d) => d.compositionSearch.sites.B.vary.pop(),
    (d) => d.compositionSearch.sites.B.vary.shift(),
    (d) => d.compositionSearch.sites.C.vary.push("form"),
    (d) => (d.sites[0].at = "auto"),
    (d) => (d.compositionSearch.previousPlanIds = ["p"]),
    (d) => (d.compositionSearch.excludeStructures = ["p"]),
    (d) => (d.compositionSearch.optionalLinks = [{}]),
    (d) => delete d.roads[0].width,
  ]) {
    const d = globalThis.structuredClone(input);
    mutate(d);
    assert.equal(framingDraft(d, spec, audit(true)), undefined);
  }
});
test("no projection win from a narrowed road, stale view, hidden subject, failed gate or coverage gap", () => {
  for (const mutate of [
    (b) => b.routes[1].minimumWidth--,
    (b) => b.routes.pop(),
    (b) => (b.compositionAudit.sightlines.gameFrames[0].width = 640),
    (b) => (b.routes[0].minimumWidth = null),
    (b) => (b.compositionAudit.purpose.status = "unknown"),
    (b) => (b.compositionAudit.sightlines.gameFrames[1].subject.clipped = true),
    (b) => (b.compositionAudit.sightlines.gameFrames[0].subject.visible = 0),
    (b) => b.compositionAudit.sightlines.gameFrames[0].center[1]++,
    (b) => (b.compositionAudit.sightlines.gameFrames[1].status = "unknown"),
    (b) => (b.operationalCourts[0].approaches[0].profiles[0].passed = false),
    (b) => (b.operationalCourts = []),
  ]) {
    const b = audit(false);
    mutate(b);
    assert.equal(weighFraming(audit(true), b, changed).adopt, false);
  }
});
test("record a local narrowing even on a passed court, separate it from road width", () => {
  const b = audit(false);
  b.operationalCourts[0].approaches[0].profiles[0].minimumWidth = 2.1;
  const f = weighFraming(audit(true), b, changed);
  assert.equal(f.adopt, true);
  assert.equal(f.narrowed[0].after, 2.1);
  const md = qualitySummary(
    { history: [{ planId: "a", revision: "r" }], best: "a", framing: f },
    { ...b, archiveSha256: "r" },
  );
  assert.match(md, /narrower local court · B \/ Entry · infantry · 4 → 2.1/);
});
test("bind both archives and the parent plan, preserve a candidate on a spatial veto, propagate integrity failures", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "sc2-frame-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const hash = (body) => createHash("sha256").update(body).digest("hex");
  const file = async (name, s) => writeFile(path.join(root, name), s);
  async function build(name, clipped) {
    const plan = JSON.stringify({ name, spec }),
      planId = hash(plan),
      revision = hash(name);
    await mkdir(path.join(root, name, "build"), { recursive: true });
    await file(name + "/plan.json", plan);
    const a = JSON.stringify({ ...audit(clipped), archiveSha256: revision });
    await file(name + "/audit.json", a);
    await file(
      name + "/build/receipt.json",
      JSON.stringify({
        revision,
        planId,
        architecture: { audit: name + "/audit.json", auditSha256: hash(a) },
      }),
    );
    const archive = name + "/build/world.SC2Map";
    await file(archive, name);
    return { archive, planId, revision };
  }
  const first = await build("one", true),
    next = await build("two", false);
  await file("source.json", JSON.stringify(input));
  assert.deepEqual(await framingInput(root, "source.json"), input);
  await assert.rejects(framingInput(root, ".."), /SUMMARY_PATH/);
  const run = (reason) =>
    repairFraming(
      root,
      input,
      11,
      first,
      async (tool, args) => {
        if (tool === "world.plan_campaign") {
          assert.equal(args.seed, 11);
          return { planId: next.planId };
        }
        assert.equal(tool, "world.build");
        if (reason) throw Error(reason);
        return next;
      },
      [],
    );
  assert.equal((await run()).adopt, true);
  assert.equal((await run("WORLD_ARCHITECTURE_COURT_FAILED: Entry")).adopt, false);
  await assert.rejects(run("WORLD_STALE_PLAN"), /STALE_PLAN/);
  await file(next.archive, "tampered");
  await assert.rejects(run(), /ARCHIVE_CHANGED/);
  await file("one/plan.json", "stale");
  await assert.rejects(run(), /PLAN_CHANGED/);
});

function withPanels(clipped, covered) {
  const a = audit(clipped);
  a.compositionAudit.sightlines.gameFrames[0].subject.interfaceFrame = {
    profile: "standard16x9",
    covered,
    clear: 26 - covered,
    panels: covered ? { selection: covered } : {},
  };
  return a;
}
test("a panel alone triggers a trial only with an editable side, marker and generated approach", () => {
  const a = withPanels(false, 11);
  const design = globalThis.structuredClone(input);
  assert.equal(framingDraft(design, spec, a), undefined);
  design.compositionSearch.sites.B.vary.push("landmarkSide");
  const trial = framingDraft(design, spec, a);
  assert.deepEqual(trial.changed, changed);
  assert.deepEqual(trial.design.compositionSearch.sites.B.vary, ["landmark", "landmarkSide"]);
  assert.equal(framingDraft(design, spec, withPanels(false, 0)), undefined);
  design.roads[0].bends = [[10, 15]];
  assert.equal(framingDraft(design, spec, a), undefined);
});
test("preserve original clipping policy unless side choice was explicitly enabled", () => {
  const a = withPanels(true, 0),
    b = withPanels(false, 14),
    sites = new Set(["B"]);
  assert.equal(weighFraming(a, b, changed).adopt, true);
  assert.equal(weighFraming(a, b, changed, new Set(["C"])).adopt, false);
  assert.equal(weighFraming(a, b, changed, sites).adopt, false);
  assert.equal(weighFraming(b, withPanels(false, 2), changed, sites).adopt, false);
  assert.equal(weighFraming(b, withPanels(false, 0), changed, sites).adopt, true);
});
test("unknown, inconsistent or absent panel measurements cannot clear a protected site", () => {
  const sites = new Set(["B"]);
  const a = withPanels(true, 5);
  for (const bad of [
    undefined,
    {},
    { covered: 0 },
    { covered: 0, clear: 25 },
    { covered: -1, clear: 27 },
    { covered: 0, clear: 26, profile: "wide" },
  ]) {
    const b = withPanels(false, 0);
    b.compositionAudit.sightlines.gameFrames[0].subject.interfaceFrame = bad && {
      profile: "standard16x9",
      ...bad,
    };
    assert.equal(weighFraming(a, b, changed, sites).adopt, false);
    assert.equal(weighFraming(b, withPanels(false, 0), changed, sites).adopt, false);
  }
  assert.equal(weighFraming(a, withPanels(false, 0), changed, sites).adopt, true);
});
