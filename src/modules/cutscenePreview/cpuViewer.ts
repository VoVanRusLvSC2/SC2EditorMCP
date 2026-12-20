import type { PreviewScene, SceneCamera } from "./types.js";
import type { createPreviewKernel } from "./kernel.js";
import type { createEnvironmentKernel } from "./environment.js";

// Serialized into each standalone HTML player. Keep dependencies explicit.
export function cpuViewer(
  canvas: HTMLCanvasElement,
  scene: PreviewScene,
  orbit: SceneCamera,
  start: string,
  k: ReturnType<typeof createPreviewKernel>,
  env: ReturnType<typeof createEnvironmentKernel>,
  loading: (n: number, s: string) => void,
) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    loading(-1, "Canvas 2D недоступен. Используйте PNG.");
    return;
  }
  const el = (id: string) => document.getElementById(id)!;
  const select = el("camera") as HTMLSelectElement,
    time = el("time") as HTMLInputElement,
    play = el("play") as HTMLButtonElement;
  for (const [id, name] of [
    ["director", "Director"],
    ["orbit", "Общий план"],
    ...scene.cameras.map((c) => [c.id, c.name]),
  ])
    select.add(new Option(name, id));
  select.value = start;
  if (!select.value) select.value = "director";
  for (const control of [time, select, play]) control.disabled = false;
  const rate = scene.ticksPerSecond || 1000;
  time.max = String(scene.duration);
  function draw() {
    const t = Number(time.value),
      state = k.sample(scene, t, select.value, orbit);
    const base = state.camera ?? orbit;
    const camera = base.rigObject
      ? (env.camera(scene, state, base.rigObject, base.rigCamera ?? 0) ?? base)
      : base;
    const width = 960,
      height = 540;
    canvas.width = width;
    canvas.height = height;
    canvas.style.objectFit = "contain";
    const pen = ctx!;
    pen.fillStyle = "#0a1623";
    pen.fillRect(0, 0, width, height);
    let count = 0;
    const total = state.actors.reduce(
      (n, a) => n + (a.visible && a.mesh ? a.mesh.indices.length / 3 : 0),
      0,
    );
    const stride = Math.max(1, Math.ceil(total / 20000));
    for (const entry of state.actors) {
      if (!entry.visible || entry.opacity <= 0) continue;
      const { mesh, pose } = entry;
      const project = (point: number[]) =>
        k.project(k.transform(entry.matrix, point), camera, width, height);
      pen.globalAlpha = entry.opacity;
      if (!mesh || !pose) {
        const p = project([0, 0, 0]);
        if (p) {
          pen.fillStyle = "#ffc578";
          pen.fillRect(p[0] - 3, p[1] - 3, 6, 6);
        }
        continue;
      }
      const vertex = (i: number) => project(Array.from(pose.positions.subarray(i * 3, i * 3 + 3)));
      pen.strokeStyle = "#72c6e8";
      pen.lineWidth = 0.6;
      pen.beginPath();
      for (let i = 0; i < mesh.indices.length; i += 3 * stride) {
        const batch = mesh.batches?.findIndex((b) => i >= b.start && i < b.start + b.count);
        if (batch !== undefined && pose.batchVisibility[batch] === false) continue;
        const a = vertex(mesh.indices[i]),
          b = vertex(mesh.indices[i + 1]),
          c = vertex(mesh.indices[i + 2]);
        if (!a || !b || !c) continue;
        pen.moveTo(a[0], a[1]);
        pen.lineTo(b[0], b[1]);
        pen.lineTo(c[0], c[1]);
        pen.closePath();
        count++;
      }
      pen.stroke();
    }
    const fade = k.fade(scene, t);
    if (fade.alpha) {
      pen.globalAlpha = fade.alpha;
      pen.fillStyle = "rgb(" + fade.color.map((v) => Math.round(255 * v)).join(",") + ")";
      pen.fillRect(0, 0, width, height);
    }
    pen.globalAlpha = 1;
    el("viewport-camera").textContent = camera.name;
    el("viewport-clock").textContent = el("stamp").textContent = (t / rate).toFixed(3) + " с";
    el("status").textContent =
      "CPU · Каркас 16:9 · " +
      count +
      " треуг. " +
      (stride > 1 ? "(выборка 1/" + stride + ") " : "") +
      "· Без материалов, света, звука и эффектов";
  }
  let playing = false,
    last = 0,
    handle = 0;
  function tick(now: number) {
    if (!playing) return;
    time.value = String(
      Math.min(scene.duration, Number(time.value) + Math.round(((now - last) * rate) / 1000)),
    );
    last = now;
    draw();
    if (Number(time.value) >= scene.duration) {
      playing = false;
      play.textContent = "▶ Воспроизвести";
    } else handle = requestAnimationFrame(tick);
  }

  play.onclick = () => {
    playing = !playing;
    cancelAnimationFrame(handle);
    play.textContent = playing ? "Ⅱ Пауза" : "▶ Воспроизвести";
    if (playing) {
      if (Number(time.value) >= scene.duration) time.value = "0";
      last = performance.now();
      handle = requestAnimationFrame(tick);
    }
  };
  time.oninput = select.onchange = draw;
  draw();
  loading(100, "Каркас CPU");
  el("loading-overlay").hidden = true;
}
