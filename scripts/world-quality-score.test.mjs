import test from "node:test";
import assert from "node:assert/strict";
import { schedule, evaluate, weights } from "./world-quality-score.mjs";

function ballots() {
  return schedule().map(({ id, campaign }, i) => ({
    id,
    campaign,
    candidate: i.toString(16).padStart(64, "0"),
    reference: "e".repeat(64),
    revision: "f".repeat(64),
    camera: "gameplay",
    phase: "entry",
    technical: "passed",
    reviews: ["first", "second"].map((reviewer) => ({
      reviewer,
      score: Object.fromEntries(Object.keys(weights).map((k) => [k, 10])),
    })),
  }));
}
test("a full schedule balances four campaigns and enforces both score thresholds", () => {
  const rows = ballots();
  assert.equal(rows.length, 60);
  for (const c of ["wol", "hots", "lotv", "nova"])
    assert.equal(rows.filter((r) => r.campaign === c).length, 15);
  assert.equal(evaluate(rows).status, "passed");
  for (const r of rows.filter((r) => r.campaign === "nova"))
    for (const review of r.reviews) review.score.geography = 2;
  const result = evaluate(rows);
  assert.equal(result.average, 97);
  assert.equal(result.byCampaign.nova, 88);
  assert.equal(result.status, "failed");
});
test("incomplete or duplicated evidence cannot certify a map", () => {
  const rows = ballots();
  assert.equal(evaluate(rows.slice(1)).status, "unknown");
  rows[0].technical = "unknown";
  assert.equal(evaluate(rows).status, "unknown");
  rows[0].technical = "failed";
  assert.equal(evaluate(rows).status, "failed");
  rows[0].reviews.pop();
  rows[0].technical = "passed";
  assert.equal(evaluate(rows).status, "unknown");
  rows[1].candidate = rows[0].candidate;
  assert.throws(() => evaluate(rows), /REUSED_CAPTURE/);
});
