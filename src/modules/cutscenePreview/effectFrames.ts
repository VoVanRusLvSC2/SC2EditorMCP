import type { PreviewScene, EffectEmitter, StandardMaterial } from "./types.js";
import type {
  EffectLibrary,
  EffectSimulation,
  EffectAnchor,
  EffectFrame,
} from "./effectRuntime.js";
import { createPreviewKernel } from "./kernel.js";
/** Pooled, seeded native emission simulation; geometry is bounded by live effects, not model polygons. */
function createEffectClock(
  scene: PreviewScene,
  k: ReturnType<typeof createPreviewKernel>,
  lib: EffectLibrary,
) {
  type Sample = ReturnType<typeof k.sample>;
  type Entry = Sample["actors"][number];
  const origin = new Float32Array(3);
  const identity = k.identity();
  const anchor: EffectAnchor = {
    position: new Float32Array(3),
    xAxis: new Float32Array(3),
    yAxis: new Float32Array(3),
    zAxis: new Float32Array(3),
  };
  const sims = new Map<
    string,
    { key: string; sim: EffectSimulation; clamped: boolean; matrix: number[] }
  >();
  function writeAnchor(entry: Entry, bone: number, out: EffectAnchor, local = false) {
    const m = local ? identity : k.multiply(entry.matrix, entry.pose?.globals[bone] ?? identity);
    out.position.set(m.slice(12, 15));
    out.xAxis.set(m.slice(0, 3));
    out.yAxis.set(m.slice(4, 7));
    out.zAxis.set(m.slice(8, 11));
  }
  // The simulator stores world emissions at their birth pose. Local particles instead
  // store offsets from an identity frame and receive the live anchor once at draw time.
  function advance(
    state: Sample,
    entry: Entry,
    sequence: number,
    mapping: number,
    loopSeconds: number,
    history: { remaining: number },
  ) {
    const { actor, clip } = entry,
      effects = entry.mesh!.effects!;
    const start =
      clip?.start ??
      actor.windows.find((w) => state.time >= w.start && state.time < w.end)?.start ??
      0;
    const speed = clip?.speed ?? 1,
      offset = clip?.offset ?? 0;
    const elapsed = Math.max(0, ((state.time - start) * speed + offset) * mapping);
    const target = Math.floor(elapsed * 60 + 1e-8);
    const key = JSON.stringify([
      start,
      sequence,
      speed,
      offset,
      mapping,
      loopSeconds,
      state.settings,
    ]);
    let cache = sims.get(actor.id);
    if (!cache || cache.key !== key) {
      const sim = new lib.ModelEffectSimulation(effects, {
        maxParticles: 4096,
        maxRibbons: 1024,
        maxParticlesPerEmitter: 1024,
        maxRibbonsPerEmitter: 256,
        maxSeekSteps: 240,
        seed: Number(actor.id.slice(-8)) || 1831565813,
      });
      cache = { sim, key, clamped: false, matrix: entry.matrix };
      sims.set(actor.id, cache);
    }
    const { sim } = cache;
    const world =
      effects.particles.some((e) => !e.modelSpace) || effects.ribbons.some((e) => !e.modelSpace);
    // Only coupled objects require the other actors for parent/target transforms.
    const source =
      actor.attachments?.length || actor.lookAts?.length ? scene : { ...scene, actors: [actor] };
    let clipped = false;
    function frame(t: number): EffectFrame {
      const tick = speed ? start + (t / mapping - offset) / speed : state.time;
      let past = entry;
      if (world && Math.abs(tick - state.time) > 1e-6) {
        if (history.remaining >= source.actors.length) {
          history.remaining -= source.actors.length;
          past =
            k
              .sample(source, Math.max(0, tick), "director", undefined, false, state.settings)
              .actors.find((a) => a.actor.id === actor.id) ?? entry;
        } else clipped = true;
      }
      return {
        sequenceId: sequence,
        sequenceTimeSeconds: t,
        animationTime: loopSeconds ? t % loopSeconds : t,
        allowSpawn: past.alive,
        anchorProvider: (kind, index, bone, _time, out) => {
          const local =
            kind === "particle"
              ? effects.particles[index]?.modelSpace
              : kind === "ribbon"
                ? effects.ribbons[index]?.modelSpace
                : false;
          writeAnchor(past, bone, out, !!local);
        },
      };
    }
    const previous = Math.round(sim.timeSeconds * 60);
    const changed =
      target === previous &&
      cache.matrix.some((v, i) => entry.matrix[i] !== v) &&
      Math.abs(elapsed - sim.timeSeconds) < 1e-9;
    const rebuild =
      sequence !== sim.sequenceId || target < previous || target - previous > 240 || changed;
    if (rebuild) {
      cache.clamped = target > 240;
      sim.seek(0, () => {}, sequence);
    }
    let lost = 0;
    if (rebuild && target > 240) {
      sim.seek(target / 60, (time, f) => Object.assign(f, frame(time)), sequence);
      lost = sim.stats.droppedParticles + sim.stats.droppedRibbons;
    } else
      for (let i = (rebuild ? 0 : previous) + 1; i <= target; i++) {
        sim.update(1 / 60, frame(i / 60));
        lost += sim.stats.droppedParticles + sim.stats.droppedRibbons;
      }
    cache.matrix = entry.matrix;
    cache.clamped ||= clipped;
    return { sim, elapsed, clamped: cache.clamped, lost };
  }
  const norm = (v: number[]) => {
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    },
    cross = (a: number[], b: number[]) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  const lifecycle = (values: number[], age: number, middle = 0.5) => {
    const m = Math.max(0.001, Math.min(0.999, middle)),
      i = age < m ? 0 : 1,
      t = i ? (age - m) / (1 - m) : age / m;
    return values[i] + (values[i + 1] - values[i]) * t;
  };
  return { anchor, origin, writeAnchor, sims, advance, norm, cross, lifecycle };
}
type Batch = {
  positions: number[];
  uvs: number[];
  colors: number[];
  texture: string | null;
  blend: number;
  standard?: StandardMaterial;
  sequence: number;
  time: number;
  team: number[];
};
function emitGeometry(
  clock: ReturnType<typeof createEffectClock>,
  lib: EffectLibrary,
  entry: ReturnType<ReturnType<typeof createPreviewKernel>["sample"]>["actors"][number],
  sim: EffectSimulation,
  group: (emitter: EffectEmitter) => Batch,
  particles: number,
  ribbons: number,
  right: number[],
  up: number[],
  direction: number[],
) {
  const { anchor, origin, writeAnchor, norm, cross, lifecycle } = clock;
  const effects = entry.mesh!.effects!;
  let dropped = 0,
    clamped = false;
  const color = (e: EffectEmitter, age: number) =>
    [0, 1, 2]
      .map((c) =>
        lifecycle(
          (
            e.segmentColors ?? [
              [1, 1, 1],
              [1, 1, 1],
              [1, 1, 1],
            ]
          ).map((v) => v[c]),
          age,
          Number(e.colorTimeMiddle ?? e.timeMiddle ?? 0.5),
        ),
      )
      .concat(
        lifecycle(
          e.segmentAlphas ?? [1, 1, 0],
          age,
          Number(e.colorTimeMiddle ?? e.timeMiddle ?? 0.5),
        ),
      );
  const emit = (b: Batch, p: number[], uv: number[], c: number[]) => {
    b.positions.push(...p);
    b.uvs.push(...uv);
    b.colors.push(...c);
  };
  const sizeScale = Math.max(
    ...[0, 1, 2].map((i) =>
      Math.hypot(entry.matrix[i * 4], entry.matrix[i * 4 + 1], entry.matrix[i * 4 + 2]),
    ),
  );
  for (let i = 0; i < sim.particles.activeCount; i++) {
    if (particles >= 4096) {
      dropped += sim.particles.activeCount - i;
      break;
    }
    const s = sim.particles,
      slot = s.activeSlots[i],
      e = effects.particles[s.emitterIndices[slot]],
      age = Math.max(0, Math.min(1, s.ages[slot] / s.lifeSpans[slot])),
      b = group(e);
    writeAnchor(entry, e.boneIndex, anchor);
    lib.writeEffectParticleRenderPosition(origin, 0, s, slot, anchor);
    const center = Array.from(origin),
      half =
        Math.abs(lifecycle(e.particleScaling ?? [1, 1, 0], age, Number(e.sizeTimeMiddle ?? 0.5))) *
        sizeScale *
        0.5,
      angle = s.facings[slot] || 0,
      r = right.map((v, j) => (v * Math.cos(angle) + up[j] * Math.sin(angle)) * half),
      u = up.map((v, j) => (v * Math.cos(angle) - right[j] * Math.sin(angle)) * half),
      vertices = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([a, b]) => center.map((v, j) => v + r[j] * a + u[j] * b)),
      rgba = color(e, age),
      cols = Math.max(1, e.columns ?? 1),
      rows = Math.max(1, e.rows ?? 1),
      tile = Math.min(cols * rows - 1, Math.floor(age * cols * rows)),
      tx = tile % cols,
      ty = Math.floor(tile / cols);
    if (s.types[slot] === 1) {
      const local = s.spaces[slot] !== 0;
      const velocity = Array.from(s.velocities.subarray(slot * 3, slot * 3 + 3));
      const motion = local
        ? [0, 1, 2].map(
            (j) =>
              anchor.xAxis[j] * velocity[0] +
              anchor.yAxis[j] * velocity[1] +
              anchor.zAxis[j] * velocity[2],
          )
        : velocity;
      const amount = Math.max(0, Number(e.tailLength ?? 0.12));
      const tail = motion.map(
        (v) => v * Math.min(s.ages[slot], Number.isFinite(amount) ? amount : 0),
      );
      const side = norm(cross(direction, tail));
      if (Math.hypot(...side) > 0)
        for (let v = 0; v < 4; v++)
          vertices[v] = center.map(
            (c, j) => c + side[j] * half * (v === 0 || v === 3 ? -1 : 1) - (v < 2 ? tail[j] : 0),
          );
    }
    rgba[3] *= entry.opacity;
    for (const v of [0, 1, 2, 0, 2, 3])
      emit(
        b,
        vertices[v],
        [(tx + (v === 1 || v === 2 ? 1 : 0)) / cols, (ty + (v >= 2 ? 1 : 0)) / rows],
        rgba,
      );
    particles++;
  }
  for (let i = 0; i < sim.ribbons.activeCount; i++) {
    if (ribbons >= 512) {
      dropped += sim.ribbons.activeCount - i;
      break;
    }
    const s = sim.ribbons,
      slot = s.activeSlots[i],
      next = s.nextSlots[slot];
    if (next < 0) continue;
    const e = effects.ribbons[s.emitterIndices[slot]],
      b = group(e),
      width = (index: number) =>
        Math.abs(
          lifecycle(
            e.widths ?? [1, 1, 0],
            Math.max(0, Math.min(1, s.ages[index] / s.lifeSpans[index])),
            Number(e.widthTimeMiddle ?? 0.5),
          ),
        ) *
        sizeScale *
        0.5,
      positions = [slot, next].map((n) => {
        const p = Array.from(s.positions.subarray(n * 3, n * 3 + 3));
        if (s.spaces[n]) {
          writeAnchor(entry, e.boneIndex, anchor);
          return [0, 1, 2].map(
            (j) =>
              anchor.position[j] +
              anchor.xAxis[j] * p[0] +
              anchor.yAxis[j] * p[1] +
              anchor.zAxis[j] * p[2],
          );
        }
        return p;
      }),
      tangent = norm(positions[1].map((v, j) => v - positions[0][j])),
      type = String(e.ribbonType ?? "billboard"),
      sides = Number(e.sides ?? 4),
      n = lib.effectRibbonRingVertexCount(type, sides),
      rings = [new Float32Array(n * 3), new Float32Array(n * 3)];
    if (b.positions.length / 3 + (n - 1) * 6 > 4096 * 6 * 8) {
      dropped++;
      clamped = true;
      continue;
    }
    for (let r = 0; r < 2; r++)
      lib.writeEffectRibbonRingPositions(
        rings[r],
        0,
        3,
        positions[r],
        tangent,
        [0, 0, 1],
        direction,
        width(r === 0 ? slot : next),
        type,
        sides,
        Number(e.starRatio ?? 0.5),
      );
    const colors = [slot, next].map((index) => {
      const rgba = color(e, Math.max(0, Math.min(1, s.ages[index] / s.lifeSpans[index])));
      rgba[3] *= s.alphas[index] * entry.opacity;
      return rgba;
    });
    for (let j = 0; j < n - 1; j++)
      for (const [r, v] of [
        [0, j],
        [1, j],
        [1, j + 1],
        [0, j],
        [1, j + 1],
        [0, j + 1],
      ])
        emit(b, Array.from(rings[r].subarray(v * 3, v * 3 + 3)), [v / (n - 1), r], colors[r]);
    ribbons++;
  }
  return { particles, ribbons, dropped, clamped };
}
export function createEffectFrames(
  scene: PreviewScene,
  k: ReturnType<typeof createPreviewKernel>,
  lib: EffectLibrary,
) {
  const clock = createEffectClock(scene, k, lib);
  const { sims, advance, norm, cross } = clock;
  function sample(state: ReturnType<typeof k.sample>, solo?: string) {
    const batches: Batch[] = [];
    let particles = 0,
      ribbons = 0,
      clamped = false,
      dropped = 0;
    const history = { remaining: 2048 };
    const active = new Set<string>();
    const camera = state.camera!,
      direction = norm(camera.target.map((x, i) => x - camera.eye[i])),
      right = norm(cross(direction, Math.abs(direction[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1])),
      up = cross(right, direction);
    for (const entry of state.actors) {
      if (
        !entry.visible ||
        (solo && entry.actor.id !== solo) ||
        !entry.mesh?.effects ||
        !entry.pose
      )
        continue;
      const mesh = entry.mesh,
        effects = mesh.effects!;
      if (!effects.particles.length && !effects.ribbons.length) continue;
      const clip = k.findClip(mesh, entry.clip?.name),
        sequence = mesh.clips.indexOf(clip!),
        mapping = scene.ticksPerSecond
          ? 1 / scene.ticksPerSecond
          : clip && entry.clip?.originalDuration
            ? (clip.end - clip.start) / entry.clip.originalDuration / 1000
            : 0;
      if (!mapping) continue;
      if (active.size >= 32) {
        clamped = true;
        continue;
      }
      active.add(entry.actor.id);
      const loopSeconds =
        entry.clip?.loop && clip && clip.end > clip.start ? (clip.end - clip.start) / 1000 : 0;
      const result = advance(state, entry, sequence, mapping, loopSeconds, history);
      const { elapsed, sim } = result;
      clamped ||= result.clamped;
      dropped += result.lost;
      const groups = new Map<string, (typeof batches)[number]>();
      const group = (e: EffectEmitter) => {
        const m = mesh.materials?.[e.materialIndex ?? -1]?.standard,
          texture =
            e.texturePath ??
            m?.layers.diffuse?.texturePath ??
            m?.layers.emissive1?.texturePath ??
            null,
          blend = m?.blendMode ?? 1,
          key = texture + "|" + blend + "|" + (e.materialIndex ?? -1);
        let b = groups.get(key);
        if (!b) {
          b = {
            positions: [],
            uvs: [],
            colors: [],
            texture,
            blend,
            standard: m,
            sequence,
            time:
              entry.clip?.loop && clip && clip.end > clip.start
                ? elapsed % ((clip.end - clip.start) / 1000)
                : elapsed,
            team: entry.actor.color,
          };
          groups.set(key, b);
          batches.push(b);
        }
        return b;
      };
      const drawn = emitGeometry(
        clock,
        lib,
        entry,
        sim,
        group,
        particles,
        ribbons,
        right,
        up,
        direction,
      );
      particles = drawn.particles;
      ribbons = drawn.ribbons;
      dropped += drawn.dropped;
      clamped ||= drawn.clamped;
    }
    for (const id of sims.keys()) if (!active.has(id)) sims.delete(id);
    return { batches, particles, ribbons, clamped, dropped };
  }
  return { sample };
}

export function effectFramesSource() {
  return (
    "(()=>{" +
    createEffectClock.toString() +
    "\n" +
    emitGeometry.toString() +
    "\nreturn " +
    createEffectFrames.toString() +
    ";})()"
  );
}
