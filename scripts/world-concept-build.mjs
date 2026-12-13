// Geometric vetoes can be specific to the selected plan. Integrity,
// dependency, process and evidence failures must still stop the session.
export const spatialVeto =
  /^WORLD_ARCHITECTURE_(COURT_FAILED|SITE_BLOCKED|ACTION_SPACE|JOURNEY_BLOCKED|ACTOR_CAP):/;

export async function buildConcept(plan, scope, call, attempts) {
  if (
    plan.stage &&
    (plan.stage.level !== 3 ||
      !plan.stage.buildable ||
      plan.stage.scope !== scope ||
      plan.stage.planId !== plan.planId)
  )
    throw Error("WORLD_INVALID_FROZEN_PLAN");
  // Staged planning already tested spatial alternatives. The other IDs are review-only concepts.
  const ids = plan.stage
    ? [plan.planId]
    : [...new Set([plan.planId, ...(plan.composition?.concepts ?? []).map((c) => c.planId)])];
  if (ids.length > 3 || ids.some((id) => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)))
    throw Error("WORLD_INVALID_CONCEPT_SET");
  for (const planId of ids) {
    try {
      const built = await call("world.build", { planId, scope }, ["revision", "archive", "planId"]);
      if (built.planId !== planId || !built.archive || !/^[a-f0-9]{64}$/.test(built.revision))
        throw Error("WORLD_BUILD_CONCEPT_MISMATCH");
      attempts.push({ planId, status: "built", revision: built.revision });
      return built;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const rejected = spatialVeto.test(reason);
      attempts.push({ planId, status: rejected ? "rejected" : "failed", reason });
      if (!rejected || planId === ids.at(-1)) throw error;
    }
  }
}

// Reopen the chosen archive independently. Never infer runtime events from a plan.
export async function inspectFrozenArchive({ planId, archive, revision }, call, plannedSurvey) {
  const planned =
    plannedSurvey ??
    (await call("world.skeleton", { planId, planning: { throughLevel: 3 } }, ["survey"])).survey;
  if (!planned) throw Error("WORLD_MISSING_PLANNED_SURVEY");
  const actual = await call("world.survey_archive", { archive }, ["archiveSha256", "survey"]);
  if (actual.archiveSha256 !== revision || !actual.survey)
    throw Error("WORLD_SURVEY_REVISION_MISMATCH");
  const survey = actual.survey;
  const drawn = await call("world.tactical_scheme", { survey, style: "architecture" }, [
    "conceptPreview",
    "gridPreview",
    "atlas",
  ]);
  const triggers = await call("world.trigger_scheme", { archive, survey }, [
    "archiveSha256",
    "anchors",
    "preview",
  ]);
  if (triggers.archiveSha256 !== revision) throw Error("WORLD_TRIGGER_REVISION_MISMATCH");
  const { report } = await call(
    "world.compare_plans",
    { reference: { archive, survey }, candidate: { planId, survey: planned } },
    ["report"],
  );
  if (!drawn.gridPreview || !report) throw Error("WORLD_MISSING_ARCHIVE_COMPARISON");
  return { planId, revision, planned, survey, drawn, triggers, report, runtimeEvents: "unknown" };
}
