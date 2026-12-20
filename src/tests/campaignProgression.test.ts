import test from "node:test";
import assert from "node:assert/strict";
import { campaignInput } from "../modules/mission/spec.js";
import { campaignProgression } from "../modules/mission/progression.js";
import { validationFailed } from "../app/batchReview.js";

const campaign = {
  start: "base",
  missions: [
    {
      id: "base",
      exits: [
        { choice: "rescue", to: "gate", grant: ["pilot"] },
        { choice: "skip", to: "gate" },
      ],
    },
    {
      id: "gate",
      exits: [
        { choice: "fly", to: "end", requires: ["pilot"], clear: ["pilot"] },
        { choice: "retry", to: "base", excludes: ["pilot"] },
      ],
    },
    { id: "end", ending: true },
  ],
};
test("loss and replay preserve branch state and permit a winning route", () => {
  const r = campaignProgression(
    campaignInput.parse({ ...campaign, path: ["skip", "retry", "rescue", "fly"] }),
  );
  assert.ok(r.valid && r.ending);
  assert.deepEqual(r.current.flags, []);
  assert.deepEqual(r.endings[0].choices, ["rescue", "fly"]);
  assert.throws(
    () => campaignProgression(campaignInput.parse({ ...campaign, path: ["skip", "fly"] })),
    /INVALID_PATH/,
  );
});
test("a reachable ending does not conceal a trapped cycle on another path", () => {
  const input = campaignInput.parse(campaign);
  input.missions[1].exits[1].to = "gate";
  const r = campaignProgression(input);
  assert.equal(r.valid, false);
  assert.equal(r.trappedCount, 1);
  assert.deepEqual(r.firstTrap?.choices, ["skip"]);
  assert.equal(validationFailed("mission.campaign", { missionProject: r }), true);
});
test("unreachable missions and misspelled destinations are reported", () => {
  const input = campaignInput.parse(campaign);
  input.missions[0].exits[0].grant = [];
  assert.deepEqual(campaignProgression(input).unreachable, ["end"]);
  input.missions[0].exits[0].to = "missing";
  assert.throws(() => campaignProgression(input), /UNKNOWN_DESTINATION/);
});
