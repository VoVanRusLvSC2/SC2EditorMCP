import type { Geometry, Vec3 } from "../assets/measurement.js";
type Mesh = Pick<Geometry, "positions" | "indices" | "bounds">;
export type Instance = { id: number; actor: string; at: Vec3; scale: Vec3; rotation: number; mesh: Mesh };


const width = 320,
  height = 180,
  pitch = (54.8438 * Math.PI) / 180;
const sn = Math.sin(pitch),
  cs = Math.cos(pitch);
// Derived from paired native captures with scripts/world-camera-calibration.py.
// The planner's 5.8 half-height deliberately leaves an inset for composition.
const focal = (28 * height) / (2 * 6.93);
type Vertex = [number, number, number];
const round = (v: number) => Math.round(v * 10000) / 10000;

// A 320 x 180 projection of the default 16:9 interface. Padded rectangles
// follow the outer edges of the panels in the 1794 x 1009 squad captures.
// This is a risk estimate. Custom UI, zoom and cinematic views need live review.
const panels = [
  ["minimap", 0, 119, 70, 180],
  ["commands", 248, 124, 320, 180],
  ["selection", 70, 137, 248, 180],
  ["objectives", 0, 13, 73, 28],
  ["resources", 239, 0, 320, 11],
] as const;
export type InterfacePanel = (typeof panels)[number][0];

export function interfacePanel(x: number, y: number) {
  return panels.find(
    ([, left, top, right, bottom]) => x >= left && y >= top && x < right && y < bottom,
  )?.[0];
}

// Reserve the whole projected envelope for preflight. The archived pass below
// measures individual mesh samples that survive depth testing instead.
export function interfaceEnvelope(
  dx: number,
  dy: number,
  radius: number,
  roof: number,
  delta: number,
) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const x of [dx - radius, dx + radius])
    for (const z of [delta, delta + Math.max(0, roof)]) {
      const depth = 28 + x * cs - z * sn;
      if (depth <= 0.01) return { risk: 0, outside: 1, inside: false };
      const scale = focal / depth;
      const v = height / 2 - (x * sn + z * cs) * scale;
      left = Math.min(left, width / 2 - (dy + radius) * scale);
      right = Math.max(right, width / 2 - (dy - radius) * scale);
      top = Math.min(top, v);
      bottom = Math.max(bottom, v);
    }
  const area = (right - left) * (bottom - top);
  const overlap = panels.reduce(
    (s, [, x0, y0, x1, y1]) =>
      s +
      Math.max(0, Math.min(right, x1) - Math.max(left, x0)) *
        Math.max(0, Math.min(bottom, y1) - Math.max(top, y0)),
    0,
  );
  const onScreen =
    Math.max(0, Math.min(right, width) - Math.max(left, 0)) *
    Math.max(0, Math.min(bottom, height) - Math.max(top, 0));
  return {
    risk: area > 0 ? overlap / area : 0,
    outside: area > 0 ? Math.max(0, 1 - onScreen / area) : 1,
    inside: left >= 2 && right <= width - 2 && top >= 2 && bottom <= height - 2,
  };
}

type Pose = Pick<Instance, "at" | "scale" | "rotation">;
function projection(center: Vec3, m: Pose) {
  const cos = Math.cos(m.rotation),
    sin = Math.sin(m.rotation);
  const transform = (x: number, y: number, z: number): Vertex => {
    const dx = m.at[0] - center[0] + x * m.scale[0] * cos - y * m.scale[1] * sin;
    const dy = m.at[1] - center[1] + x * m.scale[0] * sin + y * m.scale[1] * cos;
    const dz = m.at[2] - center[2] + z * m.scale[2];
    return [-dy * focal, -(dx * sn + dz * cs) * focal, 28 + dx * cs - dz * sn];
  };
  return transform;
}

// A conservative box test for automatic decor. A shared separating plane
// guarantees the whole prop is outside. A corner behind the eye can't certify fit.
function framing(
  transform: ReturnType<typeof projection>,
  min: readonly number[],
  max: readonly number[],
) {
  const box = [min[0], max[0]].flatMap((x) =>
    [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z) => transform(x, y, z))),
  );
  if (
    box.every((v) => v[2] <= 0) ||
    [-1, 1].some(
      (side) =>
        box.every((v) => side * v[0] > (v[2] * width) / 2) ||
        box.every((v) => side * v[1] > (v[2] * height) / 2),
    )
  )
    return "outside";
  return box.every(
    ([x, y, d]) =>
      d > 0.01 && Math.abs(x) < d * (width / 2 - 2) && Math.abs(y) < d * (height / 2 - 2),
  )
    ? "inside"
    : "rim";
}

export function propFrame(
  center: Vec3,
  pose: Pose,
  bounds: { min: readonly number[]; max: readonly number[] },
) {
  return framing(projection(center, pose), bounds.min, bounds.max);
}

// Rasterize double-sided rest triangles. Reciprocal depth is affine in screen
// coordinates. Store one owner per sample even on shared edges and duplicate faces.
export function gameSilhouette(
  center: Vec3,
  models: Instance[],
  subject: Instance | undefined,
  complete: boolean,
  signal?: AbortSignal,
) {
  if (!center.every(Number.isFinite))
    return { status: "unknown", reason: "missing ground elevation" } as const;
  const count = width * height,
    depth = new Float64Array(count),
    owner = new Int32Array(count).fill(-1);
  const isolated = new Uint8Array(count);
  let clipped = false,
    uncertain = !complete;
  const paint = (i: number, a: Vertex, b: Vertex, c: Vertex) => {
    const left = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)),
      right = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const top = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)),
      bottom = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    const bx = b[0] - a[0],
      by = b[1] - a[1],
      cx = c[0] - a[0],
      cy = c[1] - a[1],
      det = bx * cy - cx * by;
    if (Math.abs(det) < 1e-8) return;
    if (
      models[i] === subject &&
      [a, b, c].some(([x, y]) => x < 0 || y < 0 || x > width || y > height)
    )
      clipped = true;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const dx = x + 0.5 - a[0],
          dy = y + 0.5 - a[1],
          u = (dx * cy - dy * cx) / det,
          v = (dy * bx - dx * by) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const k = y * width + x,
          z = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
        if (models[i] === subject) isolated[k] = 1;
        if (z > depth[k]) {
          depth[k] = z;
          owner[k] = i;
        }
      }
  };
  for (const [i, m] of models.entries()) {
    signal?.throwIfAborted();
    const { min, max } = m.mesh.bounds;
    const { positions: p, indices: idx } = m.mesh;
    if (
      ![...min, ...max, ...m.at, ...m.scale, m.rotation].every(Number.isFinite) ||
      m.scale.some((v) => !v)
    ) {
      uncertain = true;
      continue;
    }
    const transform = projection(center, m);
    if (m !== subject && framing(transform, min, max) === "outside") continue;
    const vertices: Vertex[] = [];
    for (let j = 0; j < p.length; j += 3) {
      const [x, y, z] = transform(p[j], p[j + 1], p[j + 2]);
      if (z <= 0.01 || ![x, y, z].every(Number.isFinite)) {
        uncertain = true;
        break;
      }
      vertices.push([width / 2 + x / z, height / 2 + y / z, 1 / z]);
    }
    if (vertices.length * 3 !== p.length) continue;
    for (let j = 0; j < idx.length; j += 3) {
      const a = vertices[idx[j]],
        b = vertices[idx[j + 1]],
        c = vertices[idx[j + 2]];
      if (!a || !b || !c) {
        uncertain = true;
        continue;
      }
      paint(i, a, b, c);
    }
  }
  const grid = Array<number>(9).fill(0);
  let projected = 0,
    visible = 0,
    occupied = 0,
    adjacent = 0;
  // Half-open row spans let the playthrough critic inspect the corresponding
  // image region without saving a full depth buffer or reconstructing the scene.
  const visibleRuns: [number, number][] = [];
  const interfaceHits: Partial<Record<InterfacePanel, number>> = {};
  let covered = 0;
  const edges = new Map<number, number>();
  const blockers = new Map<number, number>();
  for (let k = 0; k < count; k++) {
    const i = owner[k];
    if (i < 0) continue;
    occupied++;
    const x = k % width,
      y = Math.floor(k / width);
    grid[Math.floor((y * 3) / height) * 3 + Math.floor((x * 3) / width)]++;
    if (!x || !y || x === width - 1 || y === height - 1) edges.set(i, (edges.get(i) ?? 0) + 1);
    if (!isolated[k]) continue;
    projected++;
    if (models[i] !== subject) {
      blockers.set(i, (blockers.get(i) ?? 0) + 1);
      continue;
    }
    visible++;
    const last = visibleRuns.at(-1);
    if (x && last?.[1] === k) last[1]++;
    else if (visibleRuns.length <= 512) visibleRuns.push([k, k + 1]);
    const panel = interfacePanel(x, y);
    if (panel) {
      covered++;
      interfaceHits[panel] = (interfaceHits[panel] ?? 0) + 1;
    }
    if (
      (x > 0 && owner[k - 1] >= 0 && owner[k - 1] !== i) ||
      (x + 1 < width && owner[k + 1] >= 0 && owner[k + 1] !== i) ||
      (y > 0 && owner[k - width] >= 0 && owner[k - width] !== i) ||
      (y + 1 < height && owner[k + width] >= 0 && owner[k + width] !== i)
    )
      adjacent++;
  }
  return {
    status: uncertain ? "unknown" : "estimated",
    width,
    height,
    occupied,
    border: [...edges.entries()]
      .map(([i, pixels]) => ({ id: models[i].id, actor: models[i].actor, pixels }))
      .sort((a, b) => b.pixels - a.pixels || a.id - b.id),
    grid,
    ...(subject && {
      subject: {
        actor: subject.actor,
        id: subject.id,
        projected,
        visible,
        adjacent,
        ...(visibleRuns.length <= 512 && { visibleRuns }),
        interfaceFrame: {
          profile: "standard16x9",
          covered,
          clear: visible - covered,
          panels: interfaceHits,
        },
        clipped,
        visibleFraction: projected ? round(visible / projected) : null,
        frameShare: round(visible / count),
        blockers: [...blockers.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([i, pixels]) => ({ id: models[i].id, actor: models[i].actor, pixels })),
      },
    }),
  };
}

// These are review prompts, never a technical failure or an artistic verdict.
// Screen size is a heuristic. Report raw counts alongside the flags.
export function silhouetteReview(frame: ReturnType<typeof gameSilhouette>) {
  if (frame.status === "unknown" || !("occupied" in frame)) return ["incomplete_projection"];
  const s = frame.subject;
  if (!s) return [];
  const issues: string[] = [];
  if (s.clipped) issues.push("subject_clipped");
  if (!s.projected) issues.push("no_projected_samples");
  else if (!s.visible) issues.push("subject_occluded");
  else {
    if (s.interfaceFrame?.covered) issues.push("subject_interface_risk");
    if (s.visible * 1000 < frame.width * frame.height) issues.push("small_subject");
    if (s.visible * 2 < s.projected) issues.push("mostly_occluded");
    if (s.adjacent * s.adjacent > s.visible) issues.push("silhouette_contact");
  }
  return issues;
}

// Only the saved IDs discriminate between repeated instances of one actor.
// Contact with the raster border is a review prompt, never a pathing failure.
export function frontageReview(
  runs: {
    site: string;
    id: string;
    status: string;
    objectIds: number[];
    framing?: { policy: string; outside?: number };
  }[],
  frames: { site: string; status: string; border?: { id: number; pixels: number }[] }[],
) {
  return runs.flatMap((run) => {
    if (run.status !== "placed" || run.framing?.policy !== "east28") return [];
    const key = run.site + "/" + run.id;
    const frame = frames.find((f) => f.site === run.site);
    if (frame?.status !== "estimated" || !frame.border || !run.objectIds.length)
      return ["frontage projection unavailable " + key];
    const edges = frame.border.filter((b) => run.objectIds.includes(b.id) && b.pixels > 0);
    const issues = edges.map(
      (b) => "frontage edge " + key + " object " + b.id + " pixels " + b.pixels,
    );
    if (run.framing.outside)
      issues.push("frontage outside " + key + " count " + run.framing.outside);
    return issues;
  });
}
