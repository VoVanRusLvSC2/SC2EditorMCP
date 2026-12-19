import test from "node:test";
import assert from "node:assert/strict";
import { createEffectFrames } from "../modules/cutscenePreview/effectFrames.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import type { PreviewMesh, EffectEmitter } from "../modules/cutscenePreview/types.js";
const k = createPreviewKernel();
const library = await import(
  new URL("../../vendor/blizzard-models/browser/effects-sim.js", import.meta.url).href
);
const source =
  '<CutsceneState><CCutsceneNodeActor guid="42" modelPath="Assets/Effects.m3" opacity="0.5" rotation="0,0,-90"><CCutsceneElementObject duration="8000"/><CCutsceneNodePropertyValue propertyName="positionX"><CCutsceneElementPropertyCurve time="0" value="10"/><CCutsceneElementPropertyCurve time="1000" value="20"/></CCutsceneNodePropertyValue></CCutsceneNodeActor><CCutsceneNodeTargetCamera guid="99" eyePositionX="0" eyePositionY="-10" eyePositionZ="0" targetPositionX="0" targetPositionY="0" targetPositionZ="0" fov="45"/></CutsceneState>';
const emitter = {
  name: "Exhaust",
  boneIndex: 0,
  emissionRate: 10,
  lifeSpan: 1,
  speed: 0,
  gravity: 0,
  maxParticles: 100,
  particleScaling: [0.2, 0.2, 0.2],
  segmentAlphas: [1, 1, 1],
  emitShape: "point",
};
function setup(particles: EffectEmitter[], ribbons: EffectEmitter[] = []) {
  const view = parsePreviewScene(source, "test.SC2Cutscene", { ticksPerSecond: 1000 });
  const ref = (id: number, value: number[]) => ({ id, value, interpolation: 1 });
  const mesh: PreviewMesh = {
    positions: [],
    indices: [],
    weights: [],
    joints: [],
    bones: [
      {
        name: "Engine",
        parent: -1,
        flags: 7,
        position: ref(1, [2, 0, 0]),
        rotation: ref(2, [0, 0, 0, 1]),
        scale: ref(3, [1, 1, 1]),
      },
    ],
    inverseBind: [k.identity()],
    clips: [],
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    issues: [],
    source: "test",
    sha256: "test",
    pose: "native-bind-geometry",
    effects: { particles, ribbons },
  };
  view.models[view.actors[0].model!] = mesh;
  const sim = createEffectFrames(view, k, library);
  return (time: number) => sim.sample(k.sample(view, time, "director", undefined, false));
}
function xCenters(positions: number[]) {
  return Array.from(
    { length: positions.length / 18 },
    (_, i) => (positions[i * 18] + positions[i * 18 + 6]) / 2,
  );
}
test("world particles stay behind a moving actor while local effects use the bone exactly once", () => {
  const world = setup([emitter])(500),
    local = setup([{ ...emitter, modelSpace: true }])(500);
  assert.equal(world.particles, 5);
  assert.deepEqual(xCenters(world.batches[0].positions), [13, 14, 15, 16, 17]);
  assert.deepEqual(xCenters(local.batches[0].positions), [17, 17, 17, 17, 17]);
  assert.equal(world.batches[0].colors[3], 0.5);
});
test("fixed emission clock agrees across stepped playback, seeking and rewinds", () => {
  const simulate = setup([emitter]);
  for (const tick of [0, 17, 60, 98, 173, 201, 323]) simulate(tick);
  const jump = setup([emitter])(500);
  assert.deepEqual(simulate(500), jump);
  assert.deepEqual(simulate(500), jump);
  assert.equal(simulate(6200).clamped, true);
  assert.deepEqual(simulate(500), jump);
});
test("ribbons inherit emitter alpha, remain in world space, and the tail primitive stretches with velocity", () => {
  const ribbon = setup([], [{ ...emitter, alpha: 0.4, widths: [0.1, 0.1, 0.1] }])(500);
  assert.ok(ribbon.ribbons > 0);
  const b = ribbon.batches[0];
  assert.ok(Math.abs(b.colors[3] - 0.2) < 1e-6);
  assert.ok(Math.min(...b.positions.filter((_, i) => i % 3 === 0)) < 14);
  const tail = setup([{ ...emitter, head: false, tail: true, tailLength: 0.3, speed: 5 }])(500);
  const z = tail.batches[0].positions.slice(0, 18).filter((_, i) => i % 3 === 2);
  assert.ok(Math.max(...z) - Math.min(...z) > 0.7);
});
