import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { buildConcept, spatialVeto } from "./world-concept-build.mjs";
import { readQualityInputs, insideProject } from "./world-quality.mjs";

// Try one counterfactual on a fixed graph. Only straighten a generated bend into a
// clipped, movable subject. Pin every unaffected generated bend to the first build.
export function framingDraft(input, spec, audit) {
  const d = globalThis.structuredClone(input);
  const search = d.compositionSearch;
  if (
    !search ||
    search.previousPlanIds?.length ||
    search.excludeStructures?.length ||
    search.optionalLinks?.length ||
    !d.sites.every((s) => Array.isArray(s.at)) ||
    !d.roads?.length ||
    Object.values(search.sites).some((s) =>
      s.vary?.some((x) => !["landmark", "approach", "landmarkSide"].includes(x)),
    )
  )
    return;
  const frames = audit?.compositionAudit?.sightlines?.gameFrames ?? [];
  const changed = [];
  if (d.roads.length !== spec.connections.length) return;
  for (const road of d.roads) {
    const freedom = search.sites[road.to]?.vary ?? [];
    if (!freedom.includes("approach") || road.bends?.length) continue;
    const matches = spec.connections.filter((r) => r.from === road.from && r.to === road.to);
    if (matches.length !== 1 || matches[0].kind !== "road" || matches[0].width !== road.width)
      return;
    const points = matches[0].waypoints;
    if (!points?.length) continue;
    const frame = frames.find((f) => f.site === road.to);
    if (
      freedom.includes("landmark") &&
      frame?.status === "estimated" &&
      (frame.subject?.clipped ||
        (freedom.includes("landmarkSide") && frame.subject?.interfaceFrame?.covered))
    )
      changed.push({ from: road.from, to: road.to });
    else road.bends = points.map((p) => [p.x, p.y]);
  }
  if (!changed.length) return;
  for (const entry of Object.values(search.sites))
    if (entry.vary) entry.vary = entry.vary.filter((x) => x !== "approach");
  search.attempts = 1;
  search.concepts = 1;
  return { design: d, changed };
}

function validOverlap(s) {
  const ui = s.interfaceFrame;
  return (
    ui?.profile === "standard16x9" &&
    Number.isSafeInteger(ui.covered) &&
    ui.covered >= 0 &&
    Number.isSafeInteger(ui.clear) &&
    ui.clear >= 0 &&
    ui.covered + ui.clear === s.visible
  );
}

export function weighFraming(a, b, changed, interfaceSites = new Set()) {
  const reject = (reason) => ({ adopt: false, reason });
  if (!changed.length) return reject("no attempted repair");
  for (const audit of [a, b])
    if (
      audit?.coverage?.status !== "passed" ||
      !audit.compositionAudit?.sightlines?.gameFrames?.length ||
      audit.textureCoverage?.status !== "passed" ||
      audit.compositionAudit?.purpose?.status !== "passed"
    )
      return reject("coverage unresolved");
  if (!a.routes?.length || a.routes.length !== b.routes?.length) return reject("route set changed");
  for (const r of a.routes) {
    const found = b.routes.filter((x) => x.id === r.id);
    if (
      found.length !== 1 ||
      !Number.isFinite(r.minimumWidth) ||
      !Number.isFinite(found[0].minimumWidth) ||
      found[0].minimumWidth < r.minimumWidth
    )
      return reject("route width lost or unknown at " + r.id);
  }
  const fixes = [];
  for (const f of a.compositionAudit.sightlines.gameFrames) {
    if (!f.subject) continue;
    const other = b.compositionAudit.sightlines?.gameFrames?.find((x) => x.site === f.site);
    const before = f.subject,
      after = other?.subject;
    if (
      !after ||
      after.actor !== before.actor ||
      f.status !== "estimated" ||
      other.status !== "estimated" ||
      other.width !== f.width ||
      other.height !== f.height ||
      other.center[0] !== f.center[0] ||
      other.center[1] !== f.center[1]
    )
      return reject("subject or view changed at " + f.site);
    if (
      (!before.clipped && after.clipped) ||
      (before.visibleFraction ?? 0) > (after.visibleFraction ?? 0) ||
      (before.visible > 0 && !after.visible)
    )
      return reject("projection regressed at " + f.site);
    const checkUI = interfaceSites.has(f.site);
    if (
      checkUI &&
      (!validOverlap(before) ||
        !validOverlap(after) ||
        after.interfaceFrame.covered > before.interfaceFrame.covered)
    )
      return reject("interface overlap increased or missing at " + f.site);
    if (
      (before.clipped || (checkUI && before.interfaceFrame.covered)) &&
      !after.clipped &&
      (!checkUI || after.interfaceFrame.covered === 0) &&
      after.visible > 0 &&
      after.visible === after.projected
    )
      fixes.push(f.site);
  }
  if (!changed.every((r) => fixes.includes(r.to))) return reject("incomplete framing repair");
  const narrowed = [];
  for (const c of a.operationalCourts ?? []) {
    const trial = b.operationalCourts?.find((v) => v.id === c.id);
    if (!trial?.areaPassed) return reject("missing or blocked court " + c.id);
    for (const gate of c.approaches)
      for (const p of gate.profiles) {
        const q = trial.approaches
          .find((t) => t.id === gate.id)
          ?.profiles.find((t) => t.profile === p.profile);
        if (
          !p.passed ||
          !q?.passed ||
          !Number.isFinite(q.minimumWidth) ||
          !Number.isFinite(p.minimumWidth)
        )
          return reject("unverified court " + c.id + "/" + gate.id);
        if (q.minimumWidth < p.minimumWidth)
          narrowed.push({
            site: c.site,
            gate: gate.id,
            profile: p.profile,
            before: p.minimumWidth,
            after: q.minimumWidth,
          });
      }
  }
  return {
    adopt: true,
    reason: "fully projected " + fixes.join(", ") + ", route minima preserved",
    narrowed,
  };
}

export async function repairFraming(root, source, seed, first, call, attempts) {
  const { audit, inside } = await readQualityInputs(root, first);
  if (!audit) throw Error("WORLD_FRAMING_MISSING_AUDIT");
  const bytes = await readFile(
    await inside(path.join(path.dirname(first.archive), "..", "plan.json")),
  );
  if (createHash("sha256").update(bytes).digest("hex") !== first.planId)
    throw Error("WORLD_FRAMING_PLAN_CHANGED");
  const trial = framingDraft(source, JSON.parse(bytes).spec, audit);
  if (!trial) return { adopt: false, reason: "no eligible editable approach", first };
  const trace = { first, changed: trial.changed };
  let built;
  try {
    const plan = await call("world.plan_campaign", { design: trial.design, seed, views: false }, [
      "planId",
      "composition",
    ]);
    if (plan.planId === first.planId) return { ...trace, adopt: false, reason: "unchanged plan" };
    built = await buildConcept({ planId: plan.planId }, "full", call, attempts);
  } catch (e) {
    if (spatialVeto.test(e.message)) return { ...trace, adopt: false, reason: e.message };
    throw e;
  }
  const next = await readQualityInputs(root, built);
  if (!next.audit) throw Error("WORLD_FRAMING_MISSING_AUDIT");
  const interfaceSites = new Set(
    Object.entries(trial.design.compositionSearch.sites)
      .filter(([, s]) => s.vary?.includes("landmarkSide"))
      .map(([site]) => site),
  );
  return { ...trace, built, ...weighFraming(audit, next.audit, trial.changed, interfaceSites) };
}

export async function framingInput(root, file) {
  const resolve = await insideProject(root);
  const candidate = await resolve(file);
  const info = await stat(candidate);
  if (!info.isFile() || info.size > 512 * 1024) throw Error("WORLD_INVALID_CAMPAIGN_DESIGN_FILE");
  const body = await readFile(candidate);
  if (body.length > 512 * 1024 || path.extname(file).toLowerCase() !== ".json")
    throw Error("WORLD_INVALID_CAMPAIGN_DESIGN_FILE");
  return JSON.parse(body.toString("utf8").replace(/^\uFEFF/, ""));
}
