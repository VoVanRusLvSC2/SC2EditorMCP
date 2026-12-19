import test from "node:test";
import assert from "node:assert/strict";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
import { createPostprocess } from "../modules/cutscenePreview/postprocess.js";
import { resolveGlobalLighting } from "../modules/lighting/catalog.js";

test("focus distances, DOF types and curves survive camera sampling and reach the depth shader", () => {
  const scene = parsePreviewScene(
    '<CutsceneState><CCutsceneNodeTargetCamera guid="1" eyePositionY="-8" depthOfField="1" falloffStartNear="5" falloffEndNear="2" falloffStart="12" falloffEnd="25" doftype="2" maxcoc="33"><CCutsceneNodePropertyValue propertyName="falloffStart"><CCutsceneElementPropertyCurve time="0" value="10"/><CCutsceneElementPropertyCurve time="1000" value="14"/></CCutsceneNodePropertyValue></CCutsceneNodeTargetCamera></CutsceneState>',
    "scene",
  );
  const camera = createPreviewKernel().cameraAt(scene.cameras[0], 250);
  assert.equal(camera.optics?.doftype, 2);
  assert.equal(camera.optics?.falloffStart, 11);
  assert.equal(camera.optics?.falloffEndNear, 2);
  const uniforms = new Map<string, number[]>(),
    draws: number[][] = [];
  const gl = new Proxy(
    {
      getUniformLocation: (_p: unknown, key: string) => key,
      uniform4fv: (k: string, v: Float32Array) => uniforms.set(k, [...v]),
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      checkFramebufferStatus: () => 42,
      FRAMEBUFFER_COMPLETE: 42,
      drawBuffers: (v: number[]) => draws.push(v),
      COLOR_ATTACHMENT0: 0,
      COLOR_ATTACHMENT1: 1,
      createTexture: () => ({}),
    },
    {
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {});
      },
    },
  ) as unknown as WebGL2RenderingContext;
  const post = createPostprocess(gl);
  const light = resolveGlobalLighting([]);
  post.begin(820, 460, 0.8);
  post.surface(true);
  post.surface(true);
  post.surface(false);
  post.finish(light, camera);
  assert.deepEqual(draws, [[0, 1], [0], [0, 1], [0]]);
  assert.deepEqual(uniforms.get("focusEdges"), [2, 5, 11, 25]);
  assert.equal(uniforms.get("optics")?.[2], 24);
  post.begin(400, 200);
  post.finish(light, { ...camera, optics: { depthOfField: 0, maxcoc: 13, falloffEnd: 13 } });
  assert.deepEqual(uniforms.get("focusEdges"), [0, 0, 0, 0]);
  assert.equal(uniforms.get("optics")?.[3], 0);
  post.dispose();
});
