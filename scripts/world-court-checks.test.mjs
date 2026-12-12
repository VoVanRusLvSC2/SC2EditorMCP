import test from "node:test";
import assert from "node:assert/strict";
import { courtEvidence, inspectCourts } from "./world-court-checks.mjs";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const rev = createHash("sha256").update("map").digest("hex");
const gate = {
  id: "A",
  points: [
    { x: 1, y: 2 },
    { x: 12, y: 14 },
  ],
  width: 5,
  profiles: [{ profile: "infantry" }],
};
const court = { site: "Gate", id: "Gate", approaches: [gate] };
function make(owner = 1, combat = false) {
  const contract = {
    revision: rev,
    archive: "map",
    jobId: "job" + owner,
    court,
    owner,
    gameBuild: "5.0.17.98745",
  };
  const id = "court0leg0infantry";
  const game = {
    routes: [
      {
        id,
        from: "u",
        to: "v",
        bidirectional: true,
        expected: "arrive",
        required: true,
        type: "Marine",
        owner,
        maxDeviation: 2.5,
      },
    ],
    points: { u: { ...gate.points[0] }, v: { ...gate.points[1] } },
  };
  const checks = ["game.cleanup", "game.build", "artifact.unchanged", "source.unchanged"].map(
    (id) => ({ id, status: "passed", required: true, evidence: { observed: contract.gameBuild } }),
  );
  for (const dir of ["forward", "reverse"]) {
    const key = "route:" + id + ":" + dir;
    checks.push(
      {
        id: key,
        required: true,
        status: combat ? "inconclusive" : "passed",
        reason: combat ? "ROUTE_COMBAT_INTERFERENCE: fixture injured" : undefined,
        evidence: { owner, orderSubmitted: true, arrived: !combat },
      },
      { id: key + ":cleanup", required: true, status: "passed" },
    );
    if (combat) break;
  }
  return {
    report: {
      checks,
      outcome: combat ? "inconclusive" : "passed",
      state: "completed",
      jobId: contract.jobId,
      sourceSha256: rev,
      manifest: { map: "map", game },
    },
    contract,
  };
}
test("a native court result needs both directions and the correct route, owner, build, source and cleanup", () => {
  const a = make();
  assert.equal(courtEvidence(a.report, a.contract).passed, 2);
  for (const mutate of [
    (r) => r.checks.pop(),
    (r) => r.checks.splice(6, 2),
    (r) => r.checks.push(r.checks[0]),
    (r) => r.checks[4].evidence.owner++,
    (r) => (r.checks[4].evidence.arrived = false),
    (r) => (r.sourceSha256 = "bad"),
    (r) => (r.manifest.map = "other"),
    (r) => (r.jobId = "wrong"),
    (r) => r.manifest.game.points.v.x++,
    (r) => r.manifest.game.routes[0].maxDeviation++,
    (r) => (r.checks[1].evidence.observed = "old"),
  ]) {
    const b = make();
    mutate(b.report);
    assert.throws(() => courtEvidence(b.report, b.contract), /WORLD_COURT/);
  }
});
test("an interrupted player check never becomes a success by testing a different owner", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "sc2-courts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, "map"), "map");
  const run = async (owners, reason) => {
    const log = [];
    const out = await inspectCourts(
      {
        root,
        folder: root,
        requested: ["Gate"],
        planId: "test",
        archive: "map",
        revision: rev,
        gameBuild: "5.0.17.98745",
        audit: {
          archiveSha256: rev,
          archiveComponentsVerified: true,
          operationalCourts: [court],
          compositionAudit: {
            roster: owners.map((owner) => ({ owner, site: "Gate", stationary: false })),
          },
        },
      },
      async (tool, args) => {
        assert.equal(tool, "world.verify");
        assert.equal(args.revision, rev);
        log.push(args.probeOwner);
        const { report } = make(args.probeOwner, args.probeOwner === 1);
        if (reason) report.checks[4].reason = reason;
        const name = path.join(root, report.jobId + ".json");
        await writeFile(name, JSON.stringify(report));
        return { job: { ...report, report: name } };
      },
      async (j) => j,
    );
    assert.equal(out.player, "inconclusive");
    assert.equal(out.results[0].directions[1].status, "untested");
    return log;
  };
  assert.deepEqual(await run([1, 2, 2]), [1, 2]);
  assert.match(await readFile(path.join(root, "CourtChecks.md"), "utf8"), /2 \/ 2/);
  assert.deepEqual(await run([1, 2, 3]), [1]);
  assert.deepEqual(await run([1, 2], "unresolved path"), [1]);
});
