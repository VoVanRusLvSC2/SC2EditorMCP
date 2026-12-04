import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { assertCampaignRefinement, campaignCriticDecision, campaignCriticInput } from "../modules/world/campaignCritic.js";
import { keyZoneFindings, validateKeyZoneFindings } from "../modules/world/campaignKeyZones.js";
import { resolveWorldSpec } from "../modules/world/plan.js";

const frames = [{ id: "map", kind: "full-map" as const }, { id: "lab", kind: "matched-viewport" as const }];
const request = {
  planId: "a".repeat(64), revision: "b".repeat(64), observations: [
    { axis: "mission-route", frames: ["map"] }, { axis: "terrain", frames: ["map"] },
    { axis: "encounters", frames: ["lab"] }, { axis: "materials", frames: ["lab"] },
    { axis: "functional-props", frames: ["lab"] }, { axis: "lighting", frames: ["lab"] },
    { axis: "storytelling", frames: ["lab"] }, { axis: "map-edge", frames: ["map"] },
  ].map(row => ({ ...row, title: "A reviewed frame", verdict: "pass", observed: "A concrete finding from the matching view." })),
};

test("campaign critic separates evidence gaps, rework and accepted revisions", () => {
  const { observations } = campaignCriticInput.parse(request);
  assert.equal(campaignCriticDecision([], [], []).status, "needs_review");
  assert.equal(campaignCriticDecision([], frames, observations.slice(1)).status, "needs_review");
  assert.equal(campaignCriticDecision([], frames, observations).status, "accepted");
  assert.equal(campaignCriticDecision(["The required crossing is blocked."], frames, observations).status, "revise");
  const rework = campaignCriticInput.parse({ ...request, observations: request.observations.map(row =>
    row.axis === "materials" ? { ...row, verdict: "rework", repair: "Rebuild the landing material seam and keep the lane clear." } : row) });
  const decision = campaignCriticDecision([], frames, rework.observations);
  assert.equal(decision.status, "revise");
  assert.equal(decision.repairs[0].axis, "materials");
  const wrongFrame = observations.map(row => row.axis === "lighting" ? { ...row, frames: ["map"] } : row);
  assert.throws(() => campaignCriticDecision([], frames, wrongFrame), /WITHOUT_MATCHED_VIEW/);
});


test("key zone critique requires a matched viewport and records local rework", () => {
  const note = { frame: "lab", reference: "Warm work lights mark the assembly bay.",
    candidate: "The gate lights outweigh the assembly bay.", verdict: "rework",
    change: "Place a warmer light over the equipment." };
  assert.deepEqual(validateKeyZoneFindings(frames, []).missingZoneFindings, ["lab"]);
  const findings = validateKeyZoneFindings(frames, keyZoneFindings.parse([note]));
  assert.deepEqual(findings, { zoneRepairs: [note], missingZoneFindings: [] });
  assert.throws(() => validateKeyZoneFindings(frames, keyZoneFindings.parse([{ ...note, frame: "map" }])),
    /KEY_ZONE_NEEDS_VIEWPORT/);
  assert.equal(keyZoneFindings.safeParse([{ ...note, change: undefined }]).success, false);
});

test("refinement changes art while retaining the campaign and movement contract", async () => {
  const file = new URL("../../maps/aegis-foundry/WorldSpec.json", import.meta.url);
  const source = resolveWorldSpec(JSON.parse(await readFile(file, "utf8")));
  const edited = structuredClone(source);
  edited.siteContours![0].strength = .8;
  assert.doesNotThrow(() => assertCampaignRefinement(source, edited));
  edited.seed++;
  assert.throws(() => assertCampaignRefinement(source, edited), /CHANGED_MISSION_CONTRACT/);
  edited.seed = source.seed;
  edited.architecture!.journeys.find(journey => journey.id === "Archangel")!.profileRadii!.vehicle = .75;
  assert.throws(() => assertCampaignRefinement(source, edited), /CHANGED_MISSION_CONTRACT/);
});
