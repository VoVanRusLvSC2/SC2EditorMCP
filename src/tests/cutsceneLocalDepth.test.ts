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

// No browser dependencies in the unit suite. The companion ShadowRig run
// exercises the real shaders, hardware filtering and per-frame differences.
test("every shadow has independent faces, bounded memory and per-frame reassignment", () => {
  const unexpected = (): never => {
    throw Error("unexpected resource");
  };
  const faces: number[] = [],
    deleted: unknown[] = [];
  const gl = new Proxy(
    {
      FRAMEBUFFER_COMPLETE: 42,
      FRAMEBUFFER_BINDING: 11,
      VIEWPORT: 12,
      getParameter(n: number) {
        return n === 12 ? [1, 2, 520, 300] : null;
      },
      createTexture() {
        return {};
      },
      createFramebuffer() {
        return {};
      },
      framebufferTextureLayer(_t: number, _a: number, _b: unknown, _m: number, n: number) {
        faces.push(n);
      },
      checkFramebufferStatus() {
        return 42;
      },
      deleteTexture(tex: unknown) {
        deleted.push(tex);
      },
    },
    {
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {});
      },
    },
  ) as unknown as WebGL2RenderingContext;
  const pass = createLocalPass(
    gl,
    createLightingKernel(),
    16,
    () => ({}) as WebGLProgram,
    unexpected,
    unexpected,
    unexpected,
    14,
    true,
  );
  const lights = Array.from({ length: 10 }, (_, i) => ({
    type: i % 2 ? 2 : 1,
    position: [i, 0, 4],
    direction: [0, 0, -1],
    color: [1, 1, 1],
    specular: [1, 1, 1],
    hotspot: 0.2,
    falloff: 0.9,
    near: 0,
    range: 5,
    shadowCasting: i !== 1,
    opaque: true,
    transparent: false,
  }));
  const first = pass.prepare(lights.slice(0, 3)),
    stats = pass.render(first, []);
  assert.deepEqual(stats.indices, [0, 2]);
  assert.equal(stats.bytes, 2 * 6 * 512 * 512 * 4);
  assert.deepEqual(first.localSpecular.slice(0, 12), [1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 2]);
  assert.deepEqual(
    faces,
    Array.from({ length: 12 }, (_, i) => i),
  );
  faces.length = 0;
  const second = pass.prepare(lights),
    grown = pass.render(second, []);
  assert.equal(grown.indices.length, 8);
  assert.equal(grown.bytes, 8 * 6 * 512 * 512 * 4);
  assert.equal(second.localSpecular[39], 0);
  assert.deepEqual(
    faces,
    Array.from({ length: 48 }, (_, i) => i),
  );
  const later = pass.prepare(lights.map((l, i) => ({ ...l, shadowCasting: i === 9 })));
  assert.deepEqual(pass.render(later, []).indices, [9]);
  assert.equal(later.localSpecular[39], 1);
  assert.equal(deleted.length, 1);
  gl.checkFramebufferStatus = () => gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  assert.deepEqual(pass.render(later, []).indices, []);
  assert.equal(later.localSpecular[39], 0);
});
