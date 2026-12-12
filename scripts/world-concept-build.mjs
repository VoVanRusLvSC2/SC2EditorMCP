// Geometric vetoes can be specific to the selected plan. Integrity,
// dependency, process and evidence failures must still stop the session.
export const spatialVeto =
  /^WORLD_ARCHITECTURE_(COURT_FAILED|SITE_BLOCKED|ACTION_SPACE|JOURNEY_BLOCKED|ACTOR_CAP):/;

export async function buildConcept(plan, scope, call, attempts) {
  const ids = [
    ...new Set([plan.planId, ...(plan.composition?.concepts ?? []).map((c) => c.planId)]),
  ];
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
