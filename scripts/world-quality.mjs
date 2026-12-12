// Compact local companion to Review.json. Recheck the archive and audit
// before displaying measurements. No promotion to release or victory.
import process from "node:process";
import path from "node:path";
import { createHash } from "node:crypto";
import { readFile, writeFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const digest = (b) => createHash("sha256").update(b).digest("hex");
const clean = (v) =>
  String(v ?? "unknown")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[|<>[\]\\*_`]/g, (c) => "\\" + c);
export function qualitySummary(review, audit, live) {
  const item = review.history.find((r) => r.planId === review.best);
  if (!item || item.revision !== audit.archiveSha256 || !audit.archiveComponentsVerified)
    throw Error("WORLD_SUMMARY_STALE");
  const ca = audit.compositionAudit,
    coverage = audit.coverage,
    tex = audit.textureCoverage,
    ground = ca?.purpose;
  const game = item.critique?.gameplay;
  const lines = [
    "# Campaign quality report",
    "",
    "Plan `" + clean(item.planId) + "`",
    "",
    "Archive `" + clean(item.revision) + "`",
    "",
    "Art review remains open. This report does not authorize release.",
    "",
    "## Saved terrain",
    "",
    "| Check | Visited | Expected | State |",
    "|---|---:|---:|---|",
  ];
  function row(name, r) {
    lines.push([name, r?.visited, r?.expected, r?.status].map(clean).join(" | "));
  }
  for (const [name, r] of Object.entries(coverage?.rules ?? {})) row(name, r);
  row("Texture samples", tex);
  row("Cell purpose", ground);
  lines.push(
    "",
    "Unassigned cells — " + clean(ground ? (ground.counts.unresolved ?? 0) : undefined),
    "",
    "## Scenes",
    "",
    "| Site | Role | Evidence | Surroundings | Open area | Approach width | Projected subject |",
    "|---|---|---|---|---:|---:|---|",
  );
  for (const s of ca?.scenes ?? []) {
    const f = ca.sightlines?.gameFrames?.find((t) => t.site === s.id),
      p = f?.subject;
    const screen = p
      ? p.clipped
        ? "clipped"
        : !p.projected
          ? "no samples"
          : !p.visible
            ? "occluded"
            : p.visible + " / " + p.projected + " samples"
      : "unknown";
    const overlap = p?.interfaceFrame;
    const evidence =
      s.source?.evidence === "measured"
        ? s.source.source + " · " + s.source.revision
        : s.source?.evidence;
    lines.push(
      [
        s.id,
        s.source?.role,
        evidence,
        s.surroundings?.confirmed === false ? "unconfirmed" : s.source?.surroundings,
        s.observed?.clearArea,
        s.observed?.minimumWidth,
        overlap?.profile === "standard16x9" && Number.isSafeInteger(overlap.covered)
          ? screen +
            " · UI risk " +
            overlap.covered +
            " / " +
            p.visible +
            (overlap.covered ? " (" + Object.keys(overlap.panels).join(", ") + ")" : "")
          : screen,
      ]
        .map(clean)
        .join(" | "),
    );
  }
  lines.push(
    "",
    "## Minimum widths in the archive",
    "",
    "Static clearances in tiles require separate game tests.",
    "",
  );
  for (const r of audit.routes ?? [])
    lines.push("- " + clean(r.id) + " — " + clean(r.minimumWidth));
  lines.push("", "## Build decisions", "");
  for (const b of review.buildAttempts ?? [])
    lines.push(
      "- " +
        clean(b.planId) +
        " · " +
        clean(b.status) +
        (b.reason ? " · " + clean(b.reason.slice(0, 250)) : ""),
    );
  if (review.framing) {
    const f = review.framing;
    lines.push("- framing · " + (f.adopt ? "selected" : "kept original") + " · " + clean(f.reason));
    for (const v of f.narrowed ?? [])
      lines.push(
        "- narrower local court · " +
          clean(v.site) +
          " / " +
          clean(v.gate) +
          " · " +
          clean(v.profile) +
          " · " +
          clean(v.before) +
          " → " +
          clean(v.after) +
          " · check in game",
      );
  }
  for (const r of review.history) {
    const pick = r.planId === review.best ? "selected" : "trial";
    const changes = (r.changes ?? []).map((c) => c.id ?? c.purpose).join(", ");
    const reasons = r.comparison?.sites?.filter((s) => s.regressed).map((s) => s.site) ?? [];
    lines.push(
      "- " +
        pick +
        " · " +
        clean(r.revision) +
        " · " +
        clean(r.technical) +
        (changes ? " · " + clean(changes) : "") +
        (r.deficit !== undefined ? " · camera penalty " + clean(r.deficit) : "") +
        (reasons.length ? " · regression at " + clean(reasons.join(", ")) : ""),
    );
  }
  lines.push(
    "",
    "## Native evidence",
    "",
    "Stored camera views in the selected run — " +
      clean(game?.views?.length ?? 0) +
      ". Route checks — " +
      clean(game?.routeChecks) +
      ".",
    "",
    "A camera capture alone does not establish movement or mission completion.",
    "",
  );
  for (const v of game?.views ?? []) {
    const detail = v.hold
      ? " · hold arcs " + v.hold.distinctArcs + "/" + v.hold.sampled + " · " + v.hold.status
      : "";
    lines.push(
      "- " +
        clean(v.site) +
        " · median " +
        clean(v.median) +
        clean(detail) +
        " · " +
        clean(v.findings.join(", ") || "no flagged camera metrics"),
    );
  }
  if (live) {
    lines.push(
      "",
      "Recorded playthrough outcome — " +
        clean(live.playthrough?.outcome) +
        ". Diagnostics — " +
        clean(live.playthrough?.diagnostics) +
        ".",
      "",
    );
    for (const s of live.playthrough?.milestones ?? [])
      lines.push("- " + clean(s.id) + " · " + clean(s.observed));
    const measured = live.playthrough?.observations?.filter((s) => s.landmark);
    if (measured?.length) {
      lines.push(
        "",
        "### Landmark regions in live frames",
        "",
        "These samples measure light near an expected outline. Units, fog and effects may change the observed pixels.",
        "",
      );
      for (const s of measured) {
        const m = s.landmark;
        const text =
          m.status === "sampled"
            ? m.actor +
              " #" +
              m.objectId +
              " · " +
              m.samples +
              " samples · " +
              m.excluded +
              " excluded by UI estimate · median luma " +
              m.medianLuma +
              " · median edge difference " +
              m.boundaryDelta +
              " (" +
              m.comparisons +
              " pairs)" +
              (m.review ? " · " + m.review : "")
            : "unknown · " + m.reason;
        lines.push("- " + clean(s.site) + " · " + clean(s.label) + " · " + clean(text));
      }
    }
  }
  if (review.courtReview) lines.push("", "[Separate court movement checks](CourtChecks.md)", "");
  const pending = [
    ...new Set([
      ...(live?.pendingEvidence ?? []),
      ...(live?.technicalFailures ?? []),
      ...(item.critique?.technicalFailures ?? []),
    ]),
  ];
  if (pending.length)
    lines.push("", "## Outstanding evidence", "", ...pending.map((s) => "- " + clean(s)));
  lines.push("", "[Full decision record](Review.json)", "");
  return lines.join("\n");
}
export async function insideProject(root) {
  const directory = await realpath(root);
  const inside = async (file) => {
    const resolved = await realpath(path.resolve(root, file)),
      rel = path.relative(directory, resolved);
    if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))
      throw Error("WORLD_SUMMARY_PATH");
    return resolved;
  };
  return inside;
}
export async function readQualityInputs(root, row) {
  const inside = await insideProject(root);
  const archive = await inside(row.archive);
  if (digest(await readFile(archive)) !== row.revision)
    throw Error("WORLD_SUMMARY_ARCHIVE_CHANGED");
  const receipt = JSON.parse(
    await readFile(await inside(path.join(path.dirname(archive), "receipt.json")), "utf8"),
  );
  if (receipt.planId !== row.planId || receipt.revision !== row.revision)
    throw Error("WORLD_SUMMARY_RECEIPT");
  if (!receipt.architecture?.auditSha256) return { inside };
  const body = await readFile(await inside(receipt.architecture.audit));
  if (digest(body) !== receipt.architecture.auditSha256) throw Error("WORLD_SUMMARY_AUDIT_CHANGED");
  const audit = JSON.parse(body);
  if (audit.archiveSha256 !== row.revision || !audit.archiveComponentsVerified)
    throw Error("WORLD_SUMMARY_STALE");
  return { inside, audit };
}
export async function writeQuality(root, folder, review) {
  const row = review.history.find((t) => t.planId === review.best);
  if (!row) return;
  const { audit, inside } = await readQualityInputs(root, row);
  if (!audit) return;
  const game = row.critique?.gameplay;
  for (const [key, observation] of [
    ["gameReport", game],
    ["repeatGameReport", game?.repeat?.run],
  ]) {
    if (!observation) continue;
    const filename = row.review?.[key];
    if (!filename) throw Error("WORLD_SUMMARY_CAPTURE_MISSING");
    const payload = await readFile(await inside(filename));
    if (digest(payload) !== observation.reportSha256 || observation.revision !== row.revision)
      throw Error("WORLD_SUMMARY_CAPTURE_CHANGED");
    const report = JSON.parse(payload);
    if (
      report.jobId !== observation.jobId ||
      report.sourceSha256 !== observation.testedRevision ||
      report.outcome !== "passed" ||
      report.state !== "completed"
    )
      throw Error("WORLD_SUMMARY_CAPTURE_STALE");
    for (const frame of observation.views) {
      const check = report.checks.find((c) => c.id === frame.id);
      if (
        check?.status !== "passed" ||
        check.evidence?.sha256 !== frame.sha256 ||
        digest(await readFile(await inside(check.evidence.file))) !== frame.sha256
      )
        throw Error("WORLD_SUMMARY_FRAME_CHANGED");
    }
  }
  const live = await readFile(path.join(folder, "Playthrough.json"), "utf8")
    .then(JSON.parse)
    .catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  if (live?.playthrough) {
    let file = live.evidence;
    if (!file) {
      // Older drivers stored the verified playthrough path in the session.
      const log = await readFile(path.join(folder, "session.jsonl"), "utf8");
      const event = log
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line))
        .find(
          (e) =>
            e.tool === "world.critic" &&
            e.args?.revision === row.revision &&
            e.args?.playthrough &&
            e.reply?.ok &&
            e.reply.result?.playthrough?.reportSha256 === live.playthrough.reportSha256,
        );
      file = event?.args.playthrough;
    }
    if (!file) throw Error("WORLD_SUMMARY_MISSING_PLAYTHROUGH");
    const report = await readFile(await inside(file));
    if (
      digest(report) !== live.playthrough.reportSha256 ||
      JSON.parse(report).revision !== row.revision
    )
      throw Error("WORLD_SUMMARY_PLAYTHROUGH");
    const data = JSON.parse(report);
    const observations = live.playthrough.observations;
    if (
      data.planId !== row.planId ||
      !Array.isArray(data.frames) ||
      !data.frames.length ||
      data.frames.length !== observations?.length
    )
      throw Error("WORLD_SUMMARY_PLAYTHROUGH_SEQUENCE");
    for (const [i, frame] of data.frames.entries()) {
      const observation = observations[i];
      if (
        frame.name !== "Scene" + i ||
        !observation ||
        ["id", "site", "label", "sha256"].some((key) => frame[key] !== observation[key]) ||
        ["pitch", "yaw", "distance"].some(
          (key) => frame.camera?.[key] !== observation.camera?.[key],
        ) ||
        ["x", "y"].some((key) => frame.camera?.target?.[key] !== observation.camera?.target?.[key])
      )
        throw Error("WORLD_SUMMARY_PLAYTHROUGH_SEQUENCE");
      const png = await inside(path.join(path.dirname(file), frame.name + ".png"));
      if (digest(await readFile(png)) !== frame.sha256)
        throw Error("WORLD_SUMMARY_PLAYTHROUGH_FRAME");
    }
  }
  await writeFile(path.join(folder, "Quality.md"), qualitySummary(review, audit, live));
}
if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const [root, name] = process.argv.slice(2);
  if (!/^world-review-[A-Za-z0-9_-]{6}$/.test(name)) throw Error("WORLD_SUMMARY_FOLDER");
  const folder = await realpath(path.join(root, name));
  if (path.dirname(folder) !== (await realpath(root))) throw Error("WORLD_SUMMARY_PATH");
  await writeQuality(
    root,
    folder,
    JSON.parse(await readFile(path.join(folder, "Review.json"), "utf8")),
  );
}
