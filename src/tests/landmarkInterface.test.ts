import test from "node:test";
import assert from "node:assert/strict";
import { campaignDesign } from "../modules/world/campaignDesign.js";
import { frameMarker } from "../modules/world/frameMarker.js";
import {
  interfaceEnvelope,
  interfacePanel,
  gameSilhouette,
  silhouetteReview,
} from "../modules/world/gameSilhouette.js";
import type { Instance } from "../modules/world/sceneVisibility.js";

test("interface risk uses half-open panels at the 16:9 review resolution", () => {
  assert.equal(interfacePanel(13, 120), "minimap");
  assert.equal(interfacePanel(69, 118), undefined);
  assert.equal(interfacePanel(70, 119), undefined);
  assert.equal(interfacePanel(290, 126), "commands");
  assert.equal(interfacePanel(80, 140), "selection");
  assert.equal(interfacePanel(60, 20), "objectives");
  assert.equal(interfacePanel(260, 5), "resources");
  assert.equal(interfacePanel(160, 90), undefined);
  assert.equal(interfaceEnvelope(-12, -2, 2.7, 0.78, 0).outside, 1);
  assert.ok(interfaceEnvelope(-2.5, 9, 2.7, 0.78, 0).risk > 0);
  assert.deepEqual(interfaceEnvelope(0, 0, 1, 1, 0), { risk: 0, outside: 0, inside: true });
});

test("depth-tested samples under the minimap are separated from mesh occlusion and clipping", () => {
  const subject: Instance = {
    id: 5,
    actor: "test",
    rotation: Math.PI / 2,
    at: [-3.5, 8, 0],
    scale: [1, 1, 1],
    mesh: {
      positions: [-1, 0, 0, 1, 0, 0, 1, 0, 2, -1, 0, 2],
      indices: [0, 1, 2, 2, 3, 0],
      bounds: { min: [-1, 0, 0], max: [1, 0, 2] },
    },
  };
  const r = gameSilhouette([0, 0, 0], [subject], subject, true);
  assert.ok("subject" in r && r.subject && !r.subject.clipped);
  const m = r.subject.interfaceFrame;
  assert.ok(m.covered > 0 && m.clear > 0 && m.panels.minimap === m.covered);
  assert.equal(m.covered + m.clear, r.subject.projected);
  assert.ok(silhouetteReview(r).includes("subject_interface_risk"));
  const blocked = gameSilhouette(
    [0, 0, 0],
    [subject, { ...subject, id: 6, scale: [3, 3, 4], at: [-5, 8, 0] }],
    subject,
    true,
  );
  assert.ok("subject" in blocked && blocked.subject && blocked.subject.visible < r.subject.visible);
  assert.equal(
    blocked.subject.interfaceFrame.clear + blocked.subject.interfaceFrame.covered,
    blocked.subject.visible,
  );
  assert.deepEqual(silhouetteReview(gameSilhouette([0, 0, 0], [subject], subject, false)), [
    "incomplete_projection",
  ]);
});

test("opposite shoulder is legal only with explicit permission and all physical predicates", () => {
  const origin = { x: 29, y: 56 },
    offset = { x: -12, y: -2 },
    size = { radius: 2.69, roof: 0.78 };
  const run = (allow: boolean, risk = false) =>
    frameMarker(
      origin,
      offset,
      size,
      () => 4,
      (p) => (p.x === 26.5 && p.y === 65) || (p.x === 33.5 && p.y === 49.5),
      (p) => risk && p.x > 30,
      allow,
    );
  assert.deepEqual(run(false).selected, { x: -2.5, y: 9 });
  const trial = run(true);
  assert.ok(trial.interfaceFrame?.crossed);
  assert.equal(trial.interfaceFrame.after.risk, 0);
  assert.deepEqual(trial.selected, { x: 4.5, y: -6.5 });
  assert.deepEqual(run(true, true).selected, { x: -2.5, y: 9 });
  assert.deepEqual(
    frameMarker(
      origin,
      offset,
      size,
      () => 4,
      () => false,
      undefined,
      true,
    ).selected,
    offset,
  );
  const safe = { x: 1, y: 6 };
  assert.deepEqual(
    frameMarker(
      origin,
      safe,
      size,
      () => 4,
      () => {
        throw Error("unnecessary change");
      },
      undefined,
      true,
    ).selected,
    safe,
  );
});
test("landmarkSide alone cannot override a fixed landmark", () => {
  const schema = campaignDesign.shape.compositionSearch.unwrap();
  const options = (vary: string[]) =>
    schema.safeParse({ sites: { Depot: { role: "loading", vary } } }).success;
  assert.equal(options(["landmarkSide"]), false);
  assert.equal(options(["landmark", "landmarkSide"]), true);
  assert.equal(options(["landmark"]), true);
});
