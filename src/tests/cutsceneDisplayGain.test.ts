import test from "node:test";
import assert from "node:assert/strict";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { preparePreviewEnvironment } from "../modules/cutscenePreview/previewEnvironment.js";

test("display correction is opt-in, bounded and separate from SC2 lighting", async () => {
  const scene = parsePreviewScene("<CutsceneState/>", "demo.SC2Cutscene");
  const apply = (displayGain?: number, postprocess = true) =>
    preparePreviewEnvironment(scene, { file: scene.file, displayGain, postprocess }, [], [], async () => undefined);
  await apply();
  assert.equal(scene.displayGain, undefined);
  const preset = structuredClone(scene.lighting);
  await apply(0.89);
  assert.equal(scene.displayGain, 0.89);
  assert.deepEqual(scene.lighting, preset);
  await apply();
  assert.equal(scene.displayGain, undefined);
  for (const x of [NaN, Infinity, -1, 0, 0.24, 4.01]) await assert.rejects(apply(x), /displayGain/);
  await assert.rejects(apply(1.05, false), /postprocessing/);
});
