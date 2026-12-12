import test from "node:test";
import assert from "node:assert/strict";
import { buildConcept } from "./world-concept-build.mjs";
const [a, b, c, revision] = ["a", "b", "c", "d"].map((k) => k.repeat(64));
const plan = { planId: a, composition: { concepts: [a, b, c].map((planId) => ({ planId })) } };
test("try another preflight concept on a spatial veto, preserve scope and build identity", async () => {
  const log = [];
  const chosen = await buildConcept(
    plan,
    "full",
    async (tool, { planId, scope }) => {
      assert.equal(tool, "world.build");
      assert.equal(scope, "full");
      if (planId === a) throw Error("WORLD_ARCHITECTURE_COURT_FAILED: Gate2");
      return { planId, revision, archive: "alternative.SC2Map" };
    },
    log,
  );
  assert.equal(chosen.planId, b);
  assert.deepEqual(
    log.map((r) => [r.planId, r.status]),
    [
      [a, "rejected"],
      [b, "built"],
    ],
  );
});
test("no fallback after stale input, wrong revision binding, incomplete evidence or cancellation", async () => {
  for (const failure of [
    "WORLD_STALE_PLAN",
    "WORLD_ARCHITECTURE_COVERAGE_INCOMPLETE: masks",
    "MCP_SESSION_ENDED",
    "cancelled",
    "wrong plan",
  ]) {
    const log = [];
    await assert.rejects(
      buildConcept(
        plan,
        "layout",
        async () => {
          if (failure === "wrong plan") return { planId: c, revision, archive: "wrong.SC2Map" };
          throw Error(failure);
        },
        log,
      ),
    );
    assert.equal(log.length, 1);
    assert.equal(log[0].status, "failed");
  }
});
test("exhausted plans never count as a successful build, even with dressing alternatives", async () => {
  for (const choice of [
    plan,
    { planId: a, composition: { decorationVariants: [{ planId: b }] } },
  ]) {
    const log = [];
    await assert.rejects(
      buildConcept(
        choice,
        "full",
        async () => {
          throw Error("WORLD_ARCHITECTURE_JOURNEY_BLOCKED: Operation");
        },
        log,
      ),
      /JOURNEY_BLOCKED/,
    );
    assert.equal(log.length, choice === plan ? 3 : 1);
  }
});
