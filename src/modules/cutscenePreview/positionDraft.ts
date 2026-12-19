import type { Curve, PreviewScene, SceneActor, SceneCamera } from "./types.js";
import type { createPreviewKernel } from "./kernel.js";

/** Only edits the local browser draft. Export uses native XML GUIDs and a source hash. */
export function createPositionDraft(
  scene: PreviewScene,
  kernel: ReturnType<typeof createPreviewKernel>,
) {
  const sources = new Map(scene.sourceObjects?.map((n) => [n.id, n]));
  const edits: {
    actor: SceneActor;
    property: string;
    track?: string;
    time: number;
    value: number;
  }[] = [];
  const original = new Map<SceneActor, Curve[]>();
  function unlocked(id: string) {
    const seen = new Set<string>();
    for (
      let node = sources.get(id);
      node;
      node = node.parent ? sources.get(node.parent) : undefined
    ) {
      if (seen.has(node.id) || /^(1|true)$/i.test(node.attrs.locked ?? "")) return false;
      seen.add(node.id);
    }
    return true;
  }
  function describe(actor: SceneActor, index: number, time: number) {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index > 2 ||
      !Number.isInteger(time) ||
      time < 0 ||
      time >= scene.duration
    )
      return;
    if (actor.attachments?.length || actor.followPaths?.length || actor.lookAts?.length) return;
    if (
      index === 2 &&
      ((actor.blendToTerrain ?? 0) > 0 || actor.curves.some((c) => c.property === "blendToTerrain"))
    )
      return;
    const owner = sources.get(actor.id);
    if (
      !owner?.attrs.guid ||
      owner.attrs.guid !== actor.id ||
      owner.tag !== "CCutsceneNodeActor" ||
      !unlocked(actor.id)
    )
      return;
    const property = "position" + "XYZ"[index];
    const tracks = owner.children
      .map((id) => sources.get(id))
      .filter((n) => n?.attrs.propertyName === property);
    const matches = actor.curves.filter((t) => t.property === property);
    if (tracks.length > 1 || matches.length > 1) return;
    const curve = matches[0],
      track = tracks[0];
    if (
      track &&
      (track.tag !== "CCutsceneNodePropertyValue" ||
        !track.attrs.guid ||
        !curve ||
        curve.sourceObjectId !== track.id ||
        !unlocked(track.id) ||
        track.children.length !==
          (original.get(actor)?.find((t) => t.property === property) ?? curve).keys.length ||
        track.children.some((id) => !unlocked(id)))
    )
      return;
    if (!track && curve && !edits.some((x) => x.actor === actor && x.property === property)) return;
    if (
      curve &&
      (curve.scopeEnabled === false ||
        curve.filters?.length ||
        curve.activeShots?.length ||
        curve.guide ||
        curve.keys.some(
          (k, i, all) =>
            k.mode !== "linear" || k.incoming || k.outgoing || (i > 0 && k.time <= all[i - 1].time),
        ))
    )
      return;
    const value = (curve && kernel.curve(curve, time)) ?? actor.position[index];
    if (!Number.isFinite(value)) return;
    return { actor, property, track: track?.attrs.guid, time, value };
  }
  function move(actor: SceneActor, index: number, time: number, value: number) {
    const info = describe(actor, index, time);
    if (!info || !Number.isFinite(value) || Math.abs(value) > 1e6) return false;
    const prior = edits.find(
      (e) => e.actor === actor && e.property === info.property && e.time === time,
    );
    if (!prior && edits.length >= 250) return false;
    if (!original.has(actor)) {
      original.set(actor, actor.curves);
      actor.curves = actor.curves.slice();
    }
    value = Number(value.toFixed(6));
    if (prior) prior.value = value;
    else edits.push({ ...info, value });
    const old = actor.curves.find((t) => t.property === info.property);
    const keys = (old?.keys ?? []).filter((k) => k.time !== time);
    keys.push({ time, value, mode: "linear" });
    keys.sort((a, b) => a.time - b.time);
    const next = { ...old, property: info.property, keys };
    if (old) actor.curves[actor.curves.indexOf(old)] = next;
    else actor.curves.push(next);
    return true;
  }
  function reset() {
    for (const [actor, curves] of original) actor.curves = curves;
    edits.length = 0;
    original.clear();
  }
  function request() {
    const operations: unknown[] = [];
    const emitted = new Set<string>();
    for (const { actor, property, time, value, track } of edits) {
      if (track) operations.push({ op: "curve.autokey", track: { guid: track }, time, value });
      else if (!emitted.has(actor.id + ":" + property)) {
        emitted.add(actor.id + ":" + property);
        const keyframes = edits
          .filter((e) => e.actor === actor && e.property === property)
          .map(({ time, value }) => ({ time, value }))
          .sort((a, b) => a.time - b.time);
        operations.push({
          op: "property.animate",
          object: { guid: actor.id },
          property,
          keyframes,
        });
      }
    }
    return { file: scene.file, expectedSourceSha256: scene.sha256, dryRun: true, operations };
  }
  // Invert the projected 3D line, including perspective for axes inclined to the screen.
  function projectAxis(origin: number[], camera: SceneCamera, w: number, h: number, index: number) {
    const p = kernel.project(origin, camera, w, h);
    if (!p || p[2] <= 0) return;
    const step = p[2] * 0.1;
    const q = kernel.project(
      origin.map((n, i) => (i === index ? n + step : n)),
      camera,
      w,
      h,
    );
    if (!q) return;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 2) return;
    const x = (q[0] - p[0]) / length,
      y = (q[1] - p[1]) / length;
    return {
      p,
      x,
      y,
      offset(dx: number, dy: number) {
        const t = (dx * x + dy * y) / length;
        const denominator = q[2] + t * (p[2] - q[2]);
        return denominator > p[2] * 0.01 ? (step * t * p[2]) / denominator : undefined;
      },
    };
  }
  return { describe, move, reset, request, projectAxis };
}
