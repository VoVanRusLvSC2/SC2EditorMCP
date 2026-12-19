import test from "node:test";
import assert from "node:assert/strict";
import { createLightingKernel } from "../modules/cutscenePreview/lighting.js";
import { createLocalPass } from "../modules/cutscenePreview/localPass.js";
import { createEnvironmentKernel } from "../modules/cutscenePreview/environment.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { localProperties } from "../modules/cutscene/lightShapes.js";

test("local depth cube only selects active shadow lamps within the light budget", () => {
  const scene = parsePreviewScene(
    "<CutsceneState>" +
      [0, 1, 2]
        .map(
          (type, i) =>
            '<CCutsceneNodeLight name="light' +
            i +
            '" guid="' +
            (i + 1) +
            '" type="' +
            type +
            '" shadowCasting="1" position="0,0,4" range="8" hotspot=".2" falloff="1"><CCutsceneElementObject guid="' +
            (i + 5) +
            '" start="0" duration="1000"/></CCutsceneNodeLight>',
        )
        .join("") +
      "</CutsceneState>",
    "shadow.SC2Cutscene",
  );
  const k = createPreviewKernel();
  const lamps = createEnvironmentKernel(k).lights(scene, k.sample(scene, 50));
  const unexpected = (): never => {
    throw Error("unexpected WebGL call");
  };
  const pass = (limit: number) =>
    createLocalPass(
      {} as WebGL2RenderingContext,
      createLightingKernel(),
      limit,
      unexpected,
      unexpected,
      unexpected,
      unexpected,
      12,
      false,
    );
  assert.deepEqual(
    pass(3)
      .prepare(lamps)
      .casters.map((l) => l.type),
    [1, 2],
  );
  assert.deepEqual(
    pass(2)
      .prepare(lamps)
      .casters.map((l) => l.type),
    [1],
  );
  assert.equal(pass(1).prepare(lamps).casters.length, 0);
  assert.equal(
    pass(3).prepare(lamps.map((l) => ({ ...l, shadowCasting: false }))).casters.length,
    0,
  );
  assert.equal(pass(3).render(pass(3).prepare(lamps), []).bytes, 0);
  const point = {
    position: [0, 0, 4] as [number, number, number],
    color: [1, 1, 1] as [number, number, number],
    range: 6,
    shadow: true,
  };
  assert.equal(localProperties({ point })?.shadowCasting, true);
  assert.equal(
    localProperties({ spot: { ...point, hotspot: 0.2, falloff: 1, target: [0, 0, 0] } })
      ?.shadowCasting,
    true,
  );
});
