import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createCameraNavigation } from "../modules/cutscenePreview/navigation.js";
const camera = {
  id: "m3:portrait:0",
  name: "Portrait",
  eye: [3, -2, -29],
  target: [3, -1, -29],
  fov: 43.6,
  vertical: false,
  near: 0.01,
  far: 10,
  roll: 15,
  curves: [],
  rigObject: "portrait",
};
test("switching from an embedded camera to orbit preserves its eye, target, FOV and roll", () => {
  const nav = createCameraNavigation(camera),
    s = nav.camera();
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(s.eye[i] - camera.eye[i]) < 1e-10);
  assert.deepEqual(s.target, camera.target);
  assert.equal(s.fov, camera.fov);
  assert.equal(s.roll, 15);
  assert.equal(s.rigObject, undefined);
});
test("wheel dolly moves backward along the current view axis without jumping to scene bounds", () => {
  const nav = createCameraNavigation(camera);
  nav.dolly(120);
  const s = nav.camera();
  assert.equal(s.eye[0], 3);
  assert.equal(s.eye[2], -29);
  assert.ok(Math.abs(s.eye[1] - (-1 - Math.exp(0.12))) < 1e-10);
  assert.deepEqual(s.target, camera.target);
});
test("browser navigation factory has no imported closure dependencies", () => {
  const browser = vm.runInNewContext("(" + createCameraNavigation.toString() + ")")(camera),
    node = createCameraNavigation(camera);
  browser.rotate(10, 4);
  node.rotate(10, 4);
  assert.deepEqual([...browser.camera().eye], node.camera().eye);
});

test("pan follows screen pixels with roll for horizontal, vertical and polar cameras", () => {
  for (const eye of [
    [-5, 3, 2],
    [0.001, 0, -12],
    [0, 0, 10],
  ])
    for (const vertical of [true, false]) {
      const target = [0, 0, 0],
        nav = createCameraNavigation({ ...camera, vertical, target, eye });
      nav.pan(33, -17, 900, 450);
      const q = createPreviewKernel().project(target, nav.camera(), 900, 450)!;
      assert.ok(Math.abs(q[0] - 483) < 1e-6 && Math.abs(q[1] - 208) < 1e-6, q.join(","));
    }
});
test("mouse look pivots around the eye, zoom stays optical and snapshots never retime Director", () => {
  const nav = createCameraNavigation(camera);
  nav.look(26, 39);
  nav.zoom(120);
  nav.bank(-5);
  const c = nav.camera();
  c.eye.forEach((v, i) => assert.ok(Math.abs(v - camera.eye[i]) < 1e-8));
  assert.ok(c.fov > camera.fov);
  assert.equal(c.roll, 10);
  const r = nav.snapshot("scene", "hash", 2200, 2000);
  assert.equal(r.operations[0].start, 1999);
  assert.equal(r.operations[0].duration, 1);
  assert.equal(r.operations[0].properties.roll, 10);
  assert.equal(r.operations.length, 1);
  assert.equal(r.dryRun, true);
});
import { createPreviewKernel } from "../modules/cutscenePreview/kernel.js";
