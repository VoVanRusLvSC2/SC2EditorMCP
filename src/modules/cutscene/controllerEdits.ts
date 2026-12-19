import type { CutsceneDocument } from "./document.js";
import type { CutsceneNodeSelector, NativeNodeSpec } from "./types.js";
import type { EffectOperation } from "./effectSpecs.js";

type Selection = CutsceneNodeSelector | string;
type FxEdit = Extract<
  EffectOperation,
  { op: "halo.add" | "halo.update" | "halo.target" | "rtt.retarget" }
>;
function channels(prefix: string, values?: number[]) {
  return Object.fromEntries((values ?? []).map((v, i) => [prefix + "RGB"[i], v]));
}
export function editController(
  doc: CutsceneDocument,
  op: FxEdit,
  selector: (ref: Selection) => Selection,
  make: (spec: NativeNodeSpec) => NativeNodeSpec,
) {
  const get = (ref: Selection, tag: string) => {
    const node = doc.resolve(selector(ref));
    if (node.tag !== tag || !node.attrs.guid) throw Error("CUTSCENE_EXPECTED_" + tag);
    return node;
  };
  if (op.op === "rtt.retarget") {
    const block = get(op.block, "CCutsceneElementRTTChannel");
    const actor = get(op.actor, "CCutsceneNodeActor");
    if (block.parentId === null || doc.nodes[block.parentId].tag !== "CCutsceneNodeRTTChannel")
      throw Error("CUTSCENE_RTT_PARENT");
    const matches = ["objectGUID", "objectGuid"].filter((key) => Object.hasOwn(block.attrs, key));
    if (matches.length !== 1) throw Error("CUTSCENE_RTT_LINK_FORMAT");
    const ref = { guid: block.attrs.guid };
    for (const key of ["cameraIndex", "aspectRatio"] as const) {
      const value = op[key];
      if (value === undefined) continue;
      if (!Object.hasOwn(block.attrs, key)) throw Error("CUTSCENE_RTT_FIELD_UNVERIFIED");
    }
    for (const key of ["cameraIndex", "aspectRatio"] as const)
      if (op[key] !== undefined) doc.setAttribute(ref, key, op[key]!);
    doc.setAttribute(ref, matches[0], actor.attrs.guid);
    return {};
  }
  if (op.op === "halo.target") {
    const actor = get(op.actor, "CCutsceneNodeActor");
    doc.setAttribute({ guid: actor.attrs.guid }, "halo", op.enabled);
    return {};
  }
  const attrs = {
    ...channels("highlightColor", op.color),
    ...channels("peakMultiplierColor", op.peak),
    ...channels("startMultiplier", op.baseline),
    ...(op.strobeHalfHeight === undefined ? {} : { strobeHalfHeight: op.strobeHalfHeight }),
    ...(op.strobeFalloff === undefined ? {} : { strobeFalloff: op.strobeFalloff }),
    ...(op.emission === undefined ? {} : { haloEmission: op.emission }),
    ...(op.width === undefined ? {} : { haloWidth: op.width }),
    ...(op.cycle === undefined ? {} : { cycleLength: op.cycle }),
  };
  if (op.op === "halo.update") {
    const track = get(op.controller, "CCutsceneNodeHaloController");
    if (!Object.keys(attrs).length) throw Error("CUTSCENE_HALO_EMPTY");
    for (const [key, value] of Object.entries(attrs))
      doc.setAttribute({ guid: track.attrs.guid }, key, value);
    return {};
  }
  const start = op.start ?? 0;
  if (!Number.isSafeInteger(start + op.duration)) throw Error("CUTSCENE_HALO_TIME");
  const parent = op.parent ? { guid: get(op.parent, "CCutsceneNodeFolder").attrs.guid } : undefined;
  const target = doc.addNode(
    parent,
    make({
      nativeType: "CCutsceneNodeHaloController",
      attrs: { name: op.name, ...attrs },
      children: [{ nativeType: "CCutsceneElementObject", attrs: { start, duration: op.duration } }],
    }),
  );
  for (const actor of op.actors) {
    const ref = get(actor, "CCutsceneNodeActor");
    doc.setAttribute({ guid: ref.attrs.guid }, "halo", true);
  }
  return { target };
}

// Native focalDepth uses scene units. Author one curve in absolute scene
// ticks, with the first value also available before the first sample.
export function planFocus(
  doc: CutsceneDocument,
  camera: Selection,
  op: Extract<EffectOperation, { op: "camera.focus" }>,
) {
  if (!op.keys.length || op.keys.length > 256) throw Error("CUTSCENE_FOCUS_KEYS");
  if (!(
    op.fstop > 0 &&
    op.fstop <= 128 &&
    op.strength >= 0 &&
    op.strength <= 1 &&
    op.maxcoc >= 0 &&
    op.maxcoc <= 64
  ))
    throw Error("CUTSCENE_FOCUS_OPTICS");
  const node = doc.resolve(camera);
  if (node.tag !== "CCutsceneNodeTargetCamera" || !node.attrs.guid)
    throw Error("CUTSCENE_FOCUS_TARGET_CAMERA");
  const children = node.childIds.map((id) => doc.nodes[id]);
  const windows = children.filter((n) => n.tag === "CCutsceneElementObject");
  const near = Number(node.attrs.nearClip ?? 0);
  const far = Number(node.attrs.farClip ?? Infinity);
  if (!(near >= 0 && near < far)) throw Error("CUTSCENE_FOCUS_CLIP_RANGE");
  const properties = {
    focalDepth: op.keys[0].distance,
    doftype: 2,
    depthOfField: op.strength,
    fstop: op.fstop,
    maxcoc: op.maxcoc,
  };
  for (const track of children) {
    if (track.tag !== "CCutsceneNodePropertyValue") continue;
    const name = track.attrs.propertyName;
    if (Object.hasOwn(properties, name) || ["nearClip", "farClip"].includes(name))
      throw Error("CUTSCENE_FOCUS_TRACK_CONFLICT: " + name);
  }
  let previous = -1;
  for (const { time, distance } of op.keys) {
    if (!Number.isSafeInteger(time) || time <= previous) throw Error("CUTSCENE_FOCUS_TIME_ORDER");
    if (!(distance > near && distance < far && Number.isFinite(distance)))
      throw Error("CUTSCENE_FOCUS_CLIPPED");
    if (
      windows.length &&
      !windows.some(({ attrs }) => {
        const t = Number(attrs.start ?? 0);
        return (
          time >= t &&
          (["1", "true"].includes(attrs.lockedToEnd) ||
            attrs.duration === undefined ||
            time <= t + Number(attrs.duration))
        );
      })
    )
      throw Error("CUTSCENE_FOCUS_OUTSIDE_SHOT");
    previous = time;
  }
  return properties;
}
