// Separate player movement from a control probe by the occupants of a guarded
// court. Both tests run on the final packed archive, never on a stripped map.
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { insideProject } from "./world-quality.mjs";

export function courtEvidence(report, contract) {
  const { revision, archive, gameBuild, jobId, court, owner } = contract;
  const game = report.manifest?.game;
  if (
    report.jobId !== jobId ||
    report.sourceSha256 !== revision ||
    report.state !== "completed" ||
    report.manifest?.map !== archive ||
    !Array.isArray(game?.routes) ||
    !Array.isArray(report.checks)
  )
    throw Error("WORLD_COURT_REPORT_MISMATCH");
  const checks = new Map(report.checks.map((c) => [c.id, c]));
  if (
    checks.size !== report.checks.length ||
    ["game.build", "game.cleanup", "artifact.unchanged", "source.unchanged"].some(
      (id) => checks.get(id)?.status !== "passed",
    ) ||
    (gameBuild && checks.get("game.build").evidence?.observed !== gameBuild)
  )
    throw Error("WORLD_COURT_EVIDENCE_INCOMPLETE");
  const directions = [];
  for (const [i, gate] of court.approaches.entries()) {
    for (let j = 0; j < gate.points.length - 1; j++) {
      for (const { profile } of gate.profiles) {
        if (!["infantry", "vehicle"].includes(profile))
          throw Error("WORLD_COURT_PROFILE_UNSUPPORTED");
        const id = "court" + i + "leg" + j + profile;
        const routes = game.routes.filter((r) => r.id === id);
        const r = routes[0];
        const same = (pt, key) => game.points?.[key]?.x === pt.x && game.points?.[key]?.y === pt.y;
        if (
          routes.length !== 1 ||
          r.owner !== owner ||
          !r.bidirectional ||
          r.expected !== "arrive" ||
          !r.required ||
          r.type !== (profile === "infantry" ? "Marine" : "SiegeTank") ||
          !same(gate.points[j], r.from) ||
          !same(gate.points[j + 1], r.to) ||
          r.maxDeviation !== gate.width / 2
        )
          throw Error("WORLD_COURT_ROUTE_MISMATCH");
        for (const dir of ["forward", "reverse"]) {
          const key = "route:" + id + ":" + dir;
          const c = checks.get(key);
          if (
            c?.status === "passed" &&
            (c.evidence?.owner !== owner ||
              !c.evidence?.arrived ||
              !c.evidence.orderSubmitted ||
              checks.get(key + ":cleanup")?.status !== "passed")
          )
            throw Error("WORLD_COURT_ROUTE_EVIDENCE");
          directions.push({
            gate: gate.id,
            leg: j,
            profile,
            dir,
            status: c?.status ?? "untested",
            reason: c?.reason,
          });
        }
      }
    }
  }
  if (!directions.length) throw Error("WORLD_COURT_NO_ROUTES");
  const passed = directions.filter((d) => d.status === "passed").length;
  const unresolved = report.checks.filter((c) => c.required && c.status !== "passed");
  if (report.outcome === "passed" && (passed !== directions.length || unresolved.length))
    throw Error("WORLD_COURT_FALSE_SUCCESS");
  const combat =
    report.outcome === "inconclusive" &&
    unresolved.some((c) => c.reason?.startsWith("ROUTE_COMBAT_INTERFERENCE:")) &&
    unresolved.every(
      (c) =>
        c.id.startsWith("route:") &&
        c.status === "inconclusive" &&
        (c.reason?.startsWith("ROUTE_COMBAT_INTERFERENCE:") || c.id.endsWith(":continuation")),
    );
  return {
    court: court.id,
    owner,
    jobId,
    outcome: report.outcome,
    diagnostics: checks.get("game.diagnostics")?.status ?? "unknown",
    combat,
    passed,
    expected: directions.length,
    directions,
  };
}

export async function inspectCourts(opts, call, wait) {
  const { root, folder, planId, revision, archive, gameBuild, audit, requested } = opts;
  if (audit.archiveSha256 !== revision || !audit.archiveComponentsVerified)
    throw Error("WORLD_COURT_STALE_AUDIT");
  const inside = await insideProject(root);
  const digest = (b) => createHash("sha256").update(b).digest("hex");
  const results = [];
  const courts = requested.map((id) => {
    const c = audit.operationalCourts?.find((c) => c.id === id);
    if (
      !c?.approaches.length ||
      c.approaches.some((a) => a.profiles.some((p) => !["infantry", "vehicle"].includes(p.profile)))
    )
      throw Error("WORLD_COURT_UNSUPPORTED " + id);
    return c;
  });
  async function check(court, owner) {
    const { job } = await call(
      "world.verify",
      { planId, revision, game: true, run: true, gameBuild, court: court.id, probeOwner: owner },
      ["job"],
    );
    if (!job?.jobId) throw Error("WORLD_COURT_TEST_NOT_READY");
    const result = await wait(job);
    if (result.state !== "completed" || !result.report) throw Error("WORLD_COURT_JOB_INCOMPLETE");
    const file = await inside(result.report);
    const bytes = await readFile(file);
    const parsed = courtEvidence(JSON.parse(bytes), {
      revision,
      archive,
      gameBuild,
      jobId: job.jobId,
      court,
      owner,
    });
    if (parsed.outcome !== result.outcome) throw Error("WORLD_COURT_OUTCOME_MISMATCH");
    const key = "Court" + results.length + ".json";
    await writeFile(path.join(folder, key), bytes);
    results.push({ ...parsed, file: key, sha256: digest(bytes) });
    await writeFile(
      path.join(folder, "CourtChecks.json"),
      JSON.stringify({ planId, revision, requested, results }, null, 2),
    );
    if (!["inconclusive", "passed"].includes(parsed.outcome))
      throw Error("WORLD_COURT_GAME_FAILED " + court.id);
    return parsed;
  }
  for (const court of courts) {
    const initial = await check(court, 1);
    if (!initial.combat) continue;
    const others = new Set(
      audit.compositionAudit.roster
        .filter((t) => t.site === court.site && !t.stationary && t.owner > 1 && t.owner <= 15)
        .map((t) => t.owner),
    );
    if (others.size === 1) await check(court, [...others][0]);
  }
  if (digest(await readFile(await inside(archive))) !== revision)
    throw Error("WORLD_COURT_ARCHIVE_CHANGED");
  const lines = [
    "# Court movement",
    "",
    "Archive `" + revision + "`",
    "",
    "Only player 1 results count toward player movement. A control under another owner measures travel with a different combat situation.",
    "",
    "| Court | Owner | Passed / expected | Outcome | Combat interrupted | Diagnostics | Report |",
    "|---|---:|---:|---|---|---|---|",
  ];
  for (const v of results)
    lines.push(
      [
        v.court,
        v.owner,
        v.passed + " / " + v.expected,
        v.outcome,
        v.combat ? "yes" : "no",
        v.diagnostics,
        "[job](" + v.file + ")",
      ].join(" | "),
    );
  await writeFile(path.join(folder, "CourtChecks.md"), lines.join("\n") + "\n");
  return {
    player: results.filter((r) => r.owner === 1).every((r) => r.outcome === "passed")
      ? "passed"
      : "inconclusive",
    results,
  };
}
