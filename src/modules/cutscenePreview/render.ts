import { createFacialKernel } from "./facialRuntime.js";
import { createEnvironmentKernel } from "./environment.js";
import { createMaterialPreviewAdapter } from "./materialPreview.js";
import { rasterMaterials } from "./materialRaster.js";
import sharp from "sharp";
import { createPreviewKernel } from "./kernel.js";
import type { PreviewScene, SceneCamera } from "./types.js";
export function orbitCamera(scene: PreviewScene, yaw = 0.6, pitch = 0.45, zoom = 1): SceneCamera {
  const points = scene.actors.flatMap((a) => {
    const b = a.model ? scene.models[a.model]?.bounds : undefined,
      r = b
        ? Math.max(...b.max.map((v, i) => Math.abs(v - b.min[i]) * Math.abs(a.scale[i]))) / 2
        : 1;
    return [a.position.map((v) => v - r), a.position.map((v) => v + r)];
  });
  const min = [0, 1, 2].map((i) => (points.length ? Math.min(...points.map((p) => p[i])) : -3)),
    max = [0, 1, 2].map((i) => (points.length ? Math.max(...points.map((p) => p[i])) : 3)),
    target = min.map((v, i) => (v + max[i]) / 2),
    radius = (Math.max(3, ...max.map((v, i) => v - min[i])) * 1.5) / zoom;
  return {
    id: "orbit",
    name: "Orbit",
    target,
    eye: [
      target[0] + Math.cos(yaw) * Math.cos(pitch) * radius,
      target[1] + Math.sin(yaw) * Math.cos(pitch) * radius,
      target[2] + Math.sin(pitch) * radius,
    ],
    fov: 45,
    vertical: true,
    near: Math.max(0.01, radius / 10000),
    far: radius * 20,
    roll: 0,
    curves: [],
  };
}
export async function renderCutscene(
  scene: PreviewScene,
  time: number,
  width: number,
  height: number,
  cameraId = "director",
  mode: "solid" | "wireframe" | "skeleton" = "solid",
) {
  const materials = await rasterMaterials({
      ...scene,
      lighting: createEnvironmentKernel(createPreviewKernel()).lighting(scene, time),
    }),
    k = createPreviewKernel(createFacialKernel()),
    state = k.sample(scene, time, cameraId, orbitCamera(scene)),
    environment = createEnvironmentKernel(k),
    camera = state.camera?.rigObject
      ? (environment.camera(scene, state, state.camera.rigObject, state.camera.rigCamera ?? 0) ??
        state.camera)
      : state.camera!;
  const fog = environment.fog(scene, time);
  const halo = scene.halos?.length
    ? createMaterialPreviewAdapter().halo(scene, k, state)
    : undefined;
  if (width * height > 2073600) throw new Error("CUTSCENE_PREVIEW_PIXEL_BUDGET");
  const rgba = Buffer.alloc(width * height * 4),
    depth = new Float32Array(width * height).fill(Infinity);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 18;
    rgba[i + 1] = 28;
    rgba[i + 2] = 41;
    rgba[i + 3] = 255;
  }
  let work = 0,
    triangles = 0,
    visibleActors = 0;
  const line = (a: number[] | undefined, b: number[] | undefined, color: number[]) => {
    if (!a || !b) return;
    const length = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])));
    if (length > width * height || length < 1) return;
    for (let i = 0; i <= length; i++) {
      if (++work > 80000000) throw new Error("CUTSCENE_PREVIEW_RENDER_BUDGET");
      const t = i / length,
        x = Math.round(a[0] + (b[0] - a[0]) * t),
        y = Math.round(a[1] + (b[1] - a[1]) * t);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) rgba[p + c] = Math.round(color[c] * 255);
    }
  };
  for (const entry of state.actors) {
    if (!entry.visible || entry.opacity <= 0) continue;
    visibleActors++;
    const rim = halo?.(entry.actor);
    const mesh = entry.mesh;
    if (!mesh || !entry.pose) {
      const center = k.project(entry.actor.position, camera, width, height);
      if (center) {
        line(
          [center[0] - 8, center[1] - 8, center[2]],
          [center[0] + 8, center[1] + 8, center[2]],
          [1, 0.5, 0.2],
        );
        line(
          [center[0] - 8, center[1] + 8, center[2]],
          [center[0] + 8, center[1] - 8, center[2]],
          [1, 0.5, 0.2],
        );
      }
      continue;
    }
    const world: Array<number[]> = [],
      screen: Array<number[] | undefined> = [];
    for (let i = 0; i < entry.pose.positions.length; i += 3) {
      const p = k.transform(entry.matrix, Array.from(entry.pose.positions.subarray(i, i + 3)));
      world.push(p);
      screen.push(k.project(p, camera, width, height));
    }
    if (mode === "skeleton") {
      for (let i = 0; i < mesh.bones.length; i++) {
        const parent = mesh.bones[i].parent;
        if (parent >= 0)
          line(
            k.project(k.transform(entry.matrix, entry.pose.bones[i]), camera, width, height),
            k.project(k.transform(entry.matrix, entry.pose.bones[parent]), camera, width, height),
            [1, 0.7, 0.25],
          );
      }
      continue;
    }
    const clip = k.findClip(mesh, entry.clip?.name, entry.clip),
      mapping = scene.ticksPerSecond
        ? 1 / scene.ticksPerSecond
        : clip && entry.clip?.originalDuration
          ? (clip.end - clip.start) / entry.clip.originalDuration / 1000
          : 0,
      elapsed = Math.max(
        0,
        ((time - (entry.clip?.start ?? 0)) * (entry.clip?.speed ?? 1) + (entry.clip?.offset ?? 0)) *
          mapping,
      ),
      duration = clip ? (clip.end - clip.start) / 1000 : 0,
      seconds = entry.clip?.loop && duration ? elapsed % duration : elapsed,
      prepared = new Map<number, ReturnType<typeof materials.prepare>>();
    for (const batch of mesh.batches ?? []) {
      const m = mesh.materials?.[batch.material]?.standard;
      if (m && !prepared.has(batch.material)) {
        const propertyValues: Record<string, number | number[]> = {};
        for (const binding of mesh.materialBindings ?? []) {
          if (
            binding.material !== batch.material ||
            binding.pass !== undefined ||
            binding.target === "passAlpha"
          )
            continue;
          const value = k.sampleProperty(mesh, binding.ref, entry.layers);
          propertyValues[binding.path.join(".")] = value.length === 1 ? value[0] : value;
        }
        prepared.set(
          batch.material,
          materials.prepare(
            m,
            seconds,
            clip?.sequenceIndex ?? mesh.clips.indexOf(clip!),
            entry.teamColorDiffuse ?? entry.actor.color,
            { propertyValues },
            entry.teamColorEmissive ?? entry.actor.color,
            mesh.materials?.[batch.material]?.name,
          ),
        );
      }
    }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const batchIndex = mesh.batches?.findIndex((b) => i >= b.start && i < b.start + b.count);
      if (batchIndex !== undefined && entry.pose.batchVisibility[batchIndex] === false) continue;
      if (++triangles > 250000) throw new Error("CUTSCENE_PREVIEW_TRIANGLE_BUDGET");
      const ids = mesh.indices.slice(i, i + 3),
        a = screen[ids[0]],
        b = screen[ids[1]],
        c = screen[ids[2]];
      if (!a || !b || !c) continue;
      if (mode === "wireframe") {
        line(a, b, entry.actor.color);
        line(b, c, entry.actor.color);
        line(c, a, entry.actor.color);
        continue;
      }
      const u = world[ids[1]].map((v, j) => v - world[ids[0]][j]),
        v = world[ids[2]].map((v, j) => v - world[ids[0]][j]),
        normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
        n = Math.hypot(...normal) || 1,
        shade = 0.3 + 0.7 * Math.abs((normal[0] * 0.3 - normal[1] * 0.4 + normal[2] * 0.866) / n),
        color = entry.actor.color.slice(0, 3).map((v) => Math.round(Math.min(1, v * shade) * 255));
      const batch = mesh.batches?.find((b) => i >= b.start && i < b.start + b.count),
        material = batch ? prepared.get(batch.material) : undefined;
      const area = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(area) < 1e-8) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
        x1 = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0]))),
        y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
        y1 = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          if (++work > 80000000) throw new Error("CUTSCENE_PREVIEW_RENDER_BUDGET");
          const wa = ((b[1] - c[1]) * (x + 0.5 - c[0]) + (c[0] - b[0]) * (y + 0.5 - c[1])) / area,
            wb = ((c[1] - a[1]) * (x + 0.5 - c[0]) + (a[0] - c[0]) * (y + 0.5 - c[1])) / area,
            wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          const z = 1 / (wa / a[2] + wb / b[2] + wc / c[2]),
            at = y * width + x;
          if (z >= depth[at]) continue;
          let pixel = color.map((v) => v / 255).concat(1);
          let surfacePosition: number[] | undefined;
          if (material) {
            const f = [(wa / a[2]) * z, (wb / b[2]) * z, (wc / c[2]) * z],
              uvSets = (mesh.uvSets ?? []).map((uv) =>
                [0, 1].map((c) => ids.reduce((n, id, j) => n + (uv[id * 2 + c] ?? 0) * f[j], 0)),
              ),
              p = [0, 1, 2].map((c) => ids.reduce((n, id, j) => n + world[id][c] * f[j], 0)),
              vc = [0, 1, 2, 3].map((c) =>
                ids.reduce((n, id, j) => n + (mesh.colors?.[id * 4 + c] ?? 1) * f[j], 0),
              );
            surfacePosition = p;
            pixel = material.shade(uvSets, normal, p, vc, camera.eye);
            if (pixel[3] <= 0.003) continue;
            if (!material.blend) pixel[3] = 1;
          }
          for (let j = 0; j < 3; j++) pixel[j] *= entry.tint[j];
          if (rim && rim[3] > 0) {
            const point =
              surfacePosition ??
              [0, 1, 2].map(
                (axis) =>
                  ((world[ids[0]][axis] * wa) / a[2] +
                    (world[ids[1]][axis] * wb) / b[2] +
                    (world[ids[2]][axis] * wc) / c[2]) *
                  z,
              );
            applyPreviewRim(pixel, normal, point, camera.eye, rim);
          }
          if (!mesh.materials?.[batch?.material ?? -1]?.standard?.unfogged && fog.density) {
            const point = [0, 1, 2].map((c) =>
                ids.reduce((n, id, j) => n + world[id][c] * [wa, wb, wc][j], 0),
              ),
              amount = environment.fogAmount(fog, point, camera.eye);
            for (let j = 0; j < 3; j++) pixel[j] = pixel[j] * (1 - amount) + fog.color[j] * amount;
          }
          const alpha = Math.max(0, Math.min(1, pixel[3] * entry.opacity));
          if (alpha >= 0.99) depth[at] = z;
          for (let j = 0; j < 3; j++)
            rgba[at * 4 + j] = Math.round(
              Math.max(0, Math.min(1, pixel[j])) * 255 * alpha + rgba[at * 4 + j] * (1 - alpha),
            );
        }
    }
  }
  await compositeSceneText(scene, time, k, state, camera, width, height, rgba, depth);
  const fade = k.fade(scene, time);
  if (fade.alpha)
    for (let i = 0; i < rgba.length; i += 4)
      for (let c = 0; c < 3; c++)
        rgba[i + c] = Math.round(rgba[i + c] * (1 - fade.alpha) + fade.color[c] * 255 * fade.alpha);
  return {
    png: await encodeFrame(rgba, width, height, time, mode, visibleActors, triangles),
    visibleActors,
    triangles,
    camera: camera.id,
    work,
    constraintIssues: state.constraintIssues,
  };
}

async function encodeFrame(
  rgba: Buffer,
  width: number,
  height: number,
  time: number,
  mode: string,
  visibleActors: number,
  triangles: number,
) {
  const label = Buffer.from(
    `<svg width="${width}" height="42"><rect width="100%" height="42" fill="#101923" fill-opacity=".9"/><text x="15" y="27" font-family="Arial" font-size="16" fill="#d9ecff">${Math.round(time)} native ticks · ${mode} · ${visibleActors} actors · ${triangles} triangles</text></svg>`,
  );
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .composite([{ input: label, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

async function compositeSceneText(
  scene: PreviewScene,
  time: number,
  k: ReturnType<typeof createPreviewKernel>,
  state: ReturnType<typeof k.sample>,
  camera: SceneCamera,
  width: number,
  height: number,
  rgba: Buffer,
  depth: Float32Array,
) {
  const escaped = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  for (const source of scene.texts ?? []) {
    const text = k.textAt(scene, source, time, state),
      point = k.project(text.position, camera, width, height);
    if (!text.visible || !text.text || !point) continue;
    const lines = text.text.slice(0, 2048).split("\n").slice(0, 32),
      w = Math.max(
        1,
        Math.min(1024, Math.ceil(Math.max(...lines.map((l) => l.length)) * text.size * 0.8 + 8)),
      ),
      h = Math.max(1, Math.min(1024, Math.ceil(lines.length * text.size * 1.3 + 8))),
      color = text.color.slice(0, 3).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)),
      svg = Buffer.from(
        `<svg width="${w}" height="${h}">${lines.map((line, i) => `<text x="${w / 2}" y="${text.size + i * text.size * 1.3}" text-anchor="middle" font-family="Arial" font-size="${text.size}" fill="rgb(${color.join(",")})" fill-opacity="${Math.max(0, Math.min(1, (text.color[3] ?? 1) * text.opacity))}">${escaped(line)}</text>`).join("")}</svg>`,
      ),
      pixels = await sharp(svg).ensureAlpha().raw().toBuffer(),
      left = Math.round(point[0] - w / 2),
      top = Math.round(point[1] - h / 2);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const sx = left + x,
          sy = top + y;
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const at = sy * width + sx;
        if (point[2] >= depth[at]) continue;
        const from = (y * w + x) * 4,
          alpha = pixels[from + 3] / 255;
        if (!alpha) continue;
        for (let c = 0; c < 3; c++)
          rgba[at * 4 + c] = Math.round(pixels[from + c] * alpha + rgba[at * 4 + c] * (1 - alpha));
      }
  }
}

/** Match the WebGL angular response using the software rasterizer's face normals. */
export function applyPreviewRim(
  pixel: number[],
  normal: number[],
  point: number[],
  eye: number[],
  rim: number[],
) {
  if (!(rim[3] > 0)) return;
  const x = eye[0] - point[0],
    y = eye[1] - point[1],
    z = eye[2] - point[2];
  const length = Math.hypot(x, y, z) * Math.hypot(...normal);
  if (!(length > 0)) return;
  const facing = Math.abs(normal[0] * x + normal[1] * y + normal[2] * z) / length;
  const weight = Math.max(0, 1 - facing) ** Math.min(32, Math.max(0.25, 4 / rim[3]));
  for (let i = 0; i < 3; i++) pixel[i] += rim[i] * weight;
}
