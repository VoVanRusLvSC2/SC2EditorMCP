import type { SceneCamera } from "./types.js";
/** Preview camera navigation starts at the last resolved rendered camera, including M3 CAM_. */
export function createCameraNavigation(initial: SceneCamera) {
  let base = initial,
    azimuth = 0,
    elevation = 0,
    distance = 1;
  function seed(camera: SceneCamera) {
    base = {
      ...camera,
      eye: [...camera.eye],
      target: [...camera.target],
      curves: [],
      rigObject: undefined,
    };
    const d = camera.eye.map((v, i) => v - camera.target[i]);
    distance = Math.max(1e-6, Math.hypot(...d));
    azimuth = Math.atan2(d[1], d[0]);
    elevation = Math.atan2(d[2], Math.hypot(d[0], d[1]));
  }
  function camera() {
    return {
      ...base,
      id: "orbit",
      name: "Свободный обзор",
      eye: [
        base.target[0] + Math.cos(azimuth) * Math.cos(elevation) * distance,
        base.target[1] + Math.sin(azimuth) * Math.cos(elevation) * distance,
        base.target[2] + Math.sin(elevation) * distance,
      ],
      far: Math.max(base.far, distance * 4),
      clipRangeApproximate: base.clipRangeApproximate,
    };
  }
  function rotate(dx: number, dy: number) {
    azimuth -= dx * 0.008;
    elevation = Math.max(
      -Math.PI / 2 + 0.001,
      Math.min(Math.PI / 2 - 0.001, elevation + dy * 0.008),
    );
  }
  function dolly(delta: number) {
    distance = Math.max(
      1e-5,
      Math.min(1e7, distance * Math.exp(Math.max(-4, Math.min(4, delta * 0.001)))),
    );
  }
  function pan(dx: number, dy: number, width: number, height: number) {
    if (!(width > 0 && height > 0)) return;
    const span =
      (2 * distance * Math.tan((base.fov * Math.PI) / 360)) / (base.vertical ? height : width);
    const a = azimuth,
      b = elevation,
      roll = (base.roll * Math.PI) / 180;
    const right =
      Math.abs(Math.sin(b)) > 0.999
        ? [Math.sin(b), 0, -Math.cos(a) * Math.cos(b)]
        : [-Math.sin(a), Math.cos(a), 0];
    const norm = Math.hypot(...right);
    for (let i = 0; i < 3; i++) right[i] /= norm;
    const f = [-Math.cos(a) * Math.cos(b), -Math.sin(a) * Math.cos(b), -Math.sin(b)];
    const up = [
      right[1] * f[2] - right[2] * f[1],
      right[2] * f[0] - right[0] * f[2],
      right[0] * f[1] - right[1] * f[0],
    ];
    const u = (-dx * Math.cos(roll) - dy * Math.sin(roll)) * span;
    const v = (-dx * Math.sin(roll) + dy * Math.cos(roll)) * span;
    base.target = base.target.map((n, i) => n + right[i] * u + up[i] * v);
  }
  function look(dx: number, dy: number) {
    const from = camera().eye;
    rotate(dx, dy);
    const to = camera().eye;
    base.target = base.target.map((n, i) => n + from[i] - to[i]);
  }
  function bank(degrees: number) {
    base.roll = ((((base.roll + degrees + 180) % 360) + 360) % 360) - 180;
  }
  function zoom(delta: number) {
    const f =
      Math.tan((base.fov * Math.PI) / 360) * Math.exp(Math.max(-4, Math.min(4, delta * 0.001)));
    base.fov = Math.min(175, Math.max(1, (Math.atan(f) * 360) / Math.PI));
  }
  function snapshot(file: string, sha256: string, tick: number, duration: number) {
    const c = camera(),
      start = Math.min(duration - 1, Math.max(0, Math.round(tick)));
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(duration))
      throw Error("Invalid camera window");
    const properties: Record<string, number> = {
      eyePositionX: c.eye[0],
      eyePositionY: c.eye[1],
      eyePositionZ: c.eye[2],
      targetPositionX: c.target[0],
      targetPositionY: c.target[1],
      targetPositionZ: c.target[2],
      nearClip: c.near,
      farClip: c.far,
      fov: c.fov,
      roll: c.roll,
      verticalFOV: c.vertical ? 1 : 0,
    };
    if (!Object.values(properties).every(Number.isFinite) || !(c.far > c.near && c.near > 0))
      throw Error("Invalid camera projection");
    const operations = [
      {
        op: "camera.create" as const,
        id: "Viewport " + start,
        nativeType: "CCutsceneNodeTargetCamera",
        start,
        duration: duration - start,
        properties,
      },
    ];
    return { file, expectedSourceSha256: sha256, dryRun: true, operations };
  }
  seed(initial);
  return { seed, camera, rotate, dolly, look, pan, bank, zoom, snapshot };
}
