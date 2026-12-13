import {gameSilhouette} from "./gameSilhouette.js";
import type { Geometry, Vec3 } from "../assets/measurement.js";
import { catalogScale, type DecorPalette, type DecorModel } from "../placement/decorPalette.js";
import type { PlacedObjectRecord } from "../../core/formats/placementDocument.js";
import type { ViewRequest } from "./sceneReview.js";
import type { WorldSpec } from "./plan.js";

type Mesh = Pick<Geometry, "positions" | "indices" | "bounds">;
export type Instance = { id: number; actor: string; at: Vec3; scale: Vec3; rotation: number; mesh: Mesh };
const minus = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const cross = (p: Vec3, q: Vec3): Vec3 => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
];
function local(m: Instance, p: Vec3): Vec3 {
  const [x, y, z] = minus(p, m.at),
    c = Math.cos(m.rotation),
    s = Math.sin(m.rotation);
  return [(x * c + y * s) / m.scale[0], (y * c - x * s) / m.scale[1], z / m.scale[2]];
}
// The parameter on the segment is invariant under inverse placement transforms.
// Reject by local bounds before testing the indexed, double-sided rest triangles.
export function firstContact(m: Instance, eye: Vec3, end: Vec3, limit = 1) {
  const a = local(m, eye),
    d = minus(local(m, end), a);
  const { bounds, positions, indices } = m.mesh;
  let lo = 0,
    hi = limit;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-10) {
      if (a[k] < bounds.min[k] || a[k] > bounds.max[k]) return;
      continue;
    }
    const t = (bounds.min[k] - a[k]) / d[k],
      u = (bounds.max[k] - a[k]) / d[k];
    lo = Math.max(lo, Math.min(t, u));
    hi = Math.min(hi, Math.max(t, u));
    if (lo > hi + 1e-9) return;
  }
  const vertex = (i: number): Vec3 => [
    positions[3 * i],
    positions[3 * i + 1],
    positions[3 * i + 2],
  ];
  let best = limit;
  for (let i = 0; i < indices.length; i += 3) {
    const v = vertex(indices[i]),
      b = minus(vertex(indices[i + 1]), v),
      c = minus(vertex(indices[i + 2]), v);
    const p = cross(d, c),
      det = dot(b, p);
    if (Math.abs(det) < 1e-10) continue;
    const s = minus(a, v),
      u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, b),
      w = dot(d, q) / det;
    if (w < 0 || u + w > 1) continue;
    const t = dot(c, q) / det;
    if (t > 1e-6 && t < best) best = t;
  }
  return best < limit ? best : undefined;
}

type CameraMode = "editor" | "game";
// Conservative world-space bounds of the transformed rest mesh. Keep order for
// identical-depth contacts, and never cull uncertain or degenerate transforms.
function projectedBounds(m: Instance) {
  const { min, max } = m.mesh.bounds;
  if (
    ![...min, ...max, ...m.at, ...m.scale, m.rotation].every(Number.isFinite) ||
    m.scale.some((v) => !v)
  )
    return;
  const xs: number[] = [],
    ys: number[] = [];
  const c = Math.cos(m.rotation),
    s = Math.sin(m.rotation);
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]]) {
      xs.push(m.at[0] + x * m.scale[0] * c - y * m.scale[1] * s);
      ys.push(m.at[1] + x * m.scale[0] * s + y * m.scale[1] * c);
    }
  return {
    left: Math.min(...xs) - 1e-5,
    right: Math.max(...xs) + 1e-5,
    bottom: Math.min(...ys) - 1e-5,
    top: Math.max(...ys) + 1e-5,
  };
}
export function sightProbe(
  view: ViewRequest,
  target: Instance | undefined,
  instances: Instance[],
  mode: CameraMode = "editor",
  bounds?: ReturnType<typeof projectedBounds>[],
) {
  const c = view.camera;
  const game = mode === "game";
  if (c.yaw !== (game ? 0 : 180) || c.roll !== 0 || !(c.pitch > 0 && c.pitch < 90))
    throw Error("WORLD_VIEW_ORIENTATION");
  const pitch = (c.pitch * Math.PI) / 180;
  const reach = c.distance * Math.cos(pitch);
  const eye: Vec3 = [
    c.x - (game ? reach : 0),
    c.y - (game ? 0 : reach),
    c.z + c.distance * Math.sin(pitch),
  ];
  const hits = new Map<number, { id: number; actor: string; rays: number }>();
  let tested = 0;
  const { x, y, z } = c;
  const rays: Vec3[] = [];
  if (target) {
    const { indices, positions } = target.mesh;
    const cs = Math.cos(target.rotation),
      sn = Math.sin(target.rotation);
    // Stratify samples over actual triangle centroids. A ray which passes through
    // a gap in a canopy's bounding box must not automatically count as blocked.
    for (let n = 0; n < Math.min(25, indices.length / 3); n++) {
      const j =
        3 * Math.floor(((n + 0.5) * (indices.length / 3)) / Math.min(25, indices.length / 3));
      const mean = (k: number) =>
        ((positions[indices[j] * 3 + k] +
          positions[indices[j + 1] * 3 + k] +
          positions[indices[j + 2] * 3 + k]) *
          target.scale[k]) /
        3;
      const u = mean(0),
        v = mean(1);
      rays.push([
        target.at[0] + u * cs - v * sn,
        target.at[1] + u * sn + v * cs,
        target.at[2] + mean(2),
      ]);
    }
  } else
    for (const offset of [-0.65, 0, 0.65])
      for (const lift of [0, 0.65, 1.3])
        rays.push([x + (game ? 0 : offset), y + (game ? offset : 0), z + lift]);
  let candidates = instances;
  if (bounds && bounds.length === instances.length) {
    let left = eye[0],
      right = eye[0],
      bottom = eye[1],
      top = eye[1];
    for (const [a, b] of rays) {
      // A centroid ray allows a tiny extension when finding the target triangle.
      const u = a + (target ? (a - eye[0]) * 1e-5 : 0),
        v = b + (target ? (b - eye[1]) * 1e-5 : 0);
      left = Math.min(left, u);
      right = Math.max(right, u);
      bottom = Math.min(bottom, v);
      top = Math.max(top, v);
    }
    candidates = instances.filter((_, i) => {
      const b = bounds[i];
      return !b || !(b.left > right || b.right < left || b.top < bottom || b.bottom > top);
    });
  }
  for (const end of rays) {
    const stop = target ? firstContact(target, eye, end, 1.00001) : 1;
    if (stop === undefined) continue;
    tested++;
    let nearest: Instance | undefined,
      limit = stop - 1e-6;
    for (const instance of candidates) {
      if (instance === target) continue;
      const hit = firstContact(instance, eye, end, limit);
      if (hit !== undefined) {
        nearest = instance;
        limit = hit;
      }
    }
    if (nearest) {
      const row = hits.get(nearest.id) ?? { id: nearest.id, actor: nearest.actor, rays: 0 };
      row.rays++;
      hits.set(row.id, row);
    }
  }
  const blockers = [...hits.values()].sort((a, b) => b.rays - a.rays || a.id - b.id);
  const blocked = blockers.reduce((sum, b) => sum + b.rays, 0);
  return {
    id: view.id,
    site: view.site,
    phase: view.phase,
    eye,
    targetObject: target?.id,
    requested: rays.length,
    tested,
    blocked,
    blockers,
    status: blocked ? "review" : tested !== rays.length ? "unknown" : "no_mesh_intersection",
  };
}

type Survey = Pick<
  ReturnType<typeof import("./architectureSurface.js").compiledArchitectureSurvey>,
  "heightRows" | "roads"
>;
function elevation(rows: number[][], x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j;
  const a = rows[j],
    b = rows[j + 1];
  if (!a || !b) return NaN;
  return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (b[i] * (1 - u) + b[i + 1] * u) * v;
}
// This is an analytical sweep, not a series of captured game frames. Include the
// last endpoint and each bend exactly once, with at most one tile per interval.
export function routeSightlines(
  survey: Survey,
  instances: Instance[],
  complete: boolean,
  mode: CameraMode = "editor",
  broadPhase = true,
) {
  const bounds = broadPhase ? instances.map(projectedBounds) : undefined;
  return Object.entries(survey.roads).map(([id, line]) => {
    const concerns = [];
    let tested = 0,
      unmeasured = 0;
    for (let leg = 1; leg < line.length; leg++) {
      const [a, b] = line[leg - 1],
        [u, v] = line[leg];
      const steps = Math.max(1, Math.ceil(Math.hypot(u - a, v - b)));
      for (let i = leg === 1 ? 0 : 1; i <= steps; i++) {
        const x = a + ((u - a) * i) / steps,
          y = b + ((v - b) * i) / steps;
        const h = elevation(survey.heightRows, x, y);
        if (!Number.isFinite(h)) {
          unmeasured++;
          continue;
        }
        const result = sightProbe(
          {
            id,
            site: id,
            phase: "travel",
            purpose: "path centre",
            camera: {
              x,
              y,
              z: h + 0.35,
              yaw: mode === "game" ? 0 : 180,
              pitch: mode === "game" ? 54.8438 : 55,
              roll: 0,
              distance: 28,
              fov: 33,
            },
          },
          undefined,
          instances,
          mode,
          bounds,
        );
        tested++;
        let terrain = false;
        const [ex, ey, ez] = result.eye;
        for (let k = 1; k < 80; k++) {
          const t = k / 80,
            level = elevation(survey.heightRows, x + (ex - x) * t, y + (ey - y) * t);
          if (!Number.isFinite(level)) {
            unmeasured++;
            break;
          }
          if (level > h + 0.35 + (ez - h - 0.35) * t) {
            terrain = true;
            break;
          }
        }
        if (result.blocked || terrain)
          concerns.push({ x, y, leg, terrain, blocked: result.blocked, blockers: result.blockers });
      }
    }
    return {
      id,
      tested,
      unmeasured,
      flagged: concerns.length,
      examples: concerns.slice(0, 20),
      status: concerns.length
        ? "review"
        : !tested || unmeasured || !complete
          ? "unknown"
          : "no_sampled_intersection",
    };
  });
}
// Only classify a native projected decal when its actual model has no
// rest vertices. Unknown versions and ordinary models keep the mesh path.
export function projectedOnly(b: Buffer) {
  if (b.length < 24 || b.toString("ascii", 0, 4) !== "43DM") return false;
  const index = b.readUInt32LE(4),
    count = b.readUInt32LE(8),
    ref = b.readUInt32LE(16);
  if (
    index < 24 ||
    count > 10000 ||
    index + 16 * count > b.length ||
    ref >= count ||
    b.readUInt32LE(12) !== 1
  )
    return false;
  const model = index + 16 * ref,
    at = b.readUInt32LE(model + 4);
  if (
    b.toString("ascii", model, model + 4) !== "LDOM" ||
    b.readUInt32LE(model + 8) !== 1 ||
    b.readUInt32LE(model + 12) !== 23 ||
    at < 24 ||
    at + 124 > index ||
    b.readUInt32LE(at + 100) !== 0
  )
    return false;
  for (let i = 0; i < count; i++) {
    const k = index + 16 * i,
      start = b.readUInt32LE(k + 4);
    if (
      b.toString("ascii", k, k + 4) === "JORP" &&
      start >= 24 &&
      start < index &&
      b.readUInt32LE(k + 8) > 0
    )
      return true;
  }
  return false;
}
// Only model identities and rest geometry are shared within a build.
// Object IDs, scale, transforms, motion and ray intersections always come
// from the reopened archive. A new asset in the archive takes the normal path.
export function sightAssets(
  palette: DecorPalette,
  measured?: (actor: string, variation: number) => Promise<DecorModel | undefined>,
) {
  async function read(actor: string, variation: number) {
    if (actor === "Decal") {
      const { selected } = await palette.resolveAsset(actor, variation);
      const asset = await palette.measurements.casc.read(selected);
      if (projectedOnly(asset.bytes))
        return { kind: "projection" as const, file: selected, sha256: asset.metadata.sha256 };
    }
    if (/^LightOmni/.test(actor)) {
      await palette.resolveOmniLight(actor);
      return { kind: "light" as const };
    }
    const model = measured
      ? await measured(actor, variation)
      : await palette.resolve({ id: actor, variation, preview: false });
    if (!model) throw Error("model geometry unavailable");
    return { kind: "mesh" as const, model };
  }
  const cache = new Map<string, ReturnType<typeof read>>();
  return (actor: string, variation: number) => {
    const key = actor + "/" + variation;
    let found = cache.get(key);
    if (!found) {
      found = read(actor, variation);
      cache.set(key, found);
    }
    return found;
  };
}

export async function warmSightAssets(
  objects: PlacedObjectRecord[],
  resolve: ReturnType<typeof sightAssets>,
  signal?: AbortSignal,
) {
  for (const o of objects) {
    if (o.kind !== "ObjectDoodad" || !o.catalogId) continue;
    signal?.throwIfAborted();
    // Rejected promises are observed again by the archive audit, where
    // each affected object is explicitly marked unknown.
    await resolve(o.catalogId, Number(o.variation ?? 0)).catch(() => signal?.throwIfAborted());
  }
}

export async function sceneVisibility(
  spec: WorldSpec,
  views: ViewRequest[],
  objects: PlacedObjectRecord[],
  palette: DecorPalette,
  survey: Survey,
  signal?: AbortSignal,
  resolve = sightAssets(palette),
) {
  const models = new Map<string, DecorModel>(),
    instances: Instance[] = [];
  const unknown: { id?: number; actor?: string; reason: string }[] = [];
  const nonMesh: number[] = [];
  const projections = new Map<string, { key: string; file: string; sha256: string }>();
  for (const o of objects) {
    if (o.kind !== "ObjectDoodad") continue;
    signal?.throwIfAborted();
    const actor = o.catalogId,
      id = o.id;
    try {
      if (!actor || id === undefined || !o.position) throw Error("missing placement identity");
      const variation = Number(o.variation ?? 0),
        key = actor + "/" + variation;
      if (!models.has(key)) {
        const asset = await resolve(actor, variation);
        if (asset.kind !== "mesh") {
          if (asset.kind === "projection")
            projections.set(key, { key, file: asset.file, sha256: asset.sha256 });
          nonMesh.push(id);
          continue;
        }
        models.set(key, asset.model);
      }
      const model = models.get(key)!;
      const at = o.position.split(",").map(Number) as Vec3,
        rotation = Number(o.rotation ?? 0);
      if (
        at.length !== 3 ||
        !at.every(Number.isFinite) ||
        !Number.isFinite(rotation) ||
        o.flags.HeightAbsolute !== "1"
      )
        throw Error("unverified transform");
      const scale = catalogScale(o.scale).map((v, i) => v * model.scales.combined[i]) as Vec3;
      instances.push({ id, actor, at, scale, rotation, mesh: model.measured.geometry });
    } catch (e) {
      unknown.push({ id, actor, reason: (e as Error).message.slice(0, 140) });
    }
  }
  const bounds = instances.map(projectedBounds);
  const checks = views.map((view) => {
    signal?.throwIfAborted();
    const landmark = spec.zones.find((s) => s.id === view.site)?.landmark?.actor;
    const focus = landmark && view.purpose.includes("focal");
    const targets = focus
      ? instances.filter(
          (m) =>
            m.actor === landmark &&
            Math.hypot(m.at[0] - view.camera.x, m.at[1] - view.camera.y) < 0.5,
        )
      : [];
    const result = sightProbe(
      view,
      targets.length === 1 ? targets[0] : undefined,
      instances,
      "editor",
      bounds,
    );
    if (focus && targets.length !== 1)
      return { ...result, status: "unknown", reason: "landmark identity unresolved" };
    if (unknown.length && !result.blocked)
      return { ...result, status: "unknown", reason: "incomplete model coverage" };
    return result;
  });
  return {
    scope:
      "Editor eye south of target. gameMotion estimates yaw zero from the west, pitch 54.8438, distance 28. gameFrames estimates a 320x180 centered view with calibrated half-height 6.93, opaque mesh pixels and no terrain occlusion. Padded standard 16:9 interface rectangles estimate potential overlap only. Rest triangles only. Alpha, animation, unit meshes, terrain and runtime visibility require independent evidence.",
    gameFrames:spec.zones.filter(z=>!z.terrainOnly).map(z=>{
      const x=Math.round(10+z.anchor.x*(spec.width-20)),y=Math.round(10+z.anchor.y*(spec.height-20));
      const m=z.landmark;
      const matches=m?instances.filter(o=>o.actor===m.actor&&Math.hypot(o.at[0]-x-m.offset.x,o.at[1]-y-m.offset.y)<.05):[];
      const target=matches.length===1?matches[0]:undefined;
      const center:Vec3=[x,y,elevation(survey.heightRows,x,y)];
      return {site:z.id,center,...gameSilhouette(center,instances,target,!unknown.length&&(!m||!!target),signal),
        ...(m&&!target&&{identity:"landmark identity unresolved"})};
    }),
    motion: routeSightlines(survey, instances, !unknown.length),
    gameMotion: routeSightlines(survey, instances, !unknown.length, "game"),
    measured: instances.length,
    nonMesh,
    ...(projections.size && { projections: [...projections.values()] }),
    unknown,
    models: [...models].map(([key, m]) => ({
      key,
      file: m.measured.file,
      sha256: m.measured.sha256,
      scale: m.scales.combined,
    })),
    checks,
  };
}
