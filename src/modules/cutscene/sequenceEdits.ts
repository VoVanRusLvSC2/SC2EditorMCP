import type { CutsceneDocument } from "./document.js";
import type { CutsceneNodeSelector, NativeNodeSpec } from "./types.js";
import type { EffectOperation } from "./effectSpecs.js";
import type { XmlNode } from "../../core/types.js";

type Selection = CutsceneNodeSelector | string;
type Maker = (spec: NativeNodeSpec) => NativeNodeSpec;
type TimelineEdit = Extract<
  EffectOperation,
  { op: "timeline.split" | "curve.autokey" | "timeline.splice" }
>;

function movable(n: XmlNode) {
  const a = n.attrs;
  if (
    !a.guid ||
    n.childIds.length ||
    ![
      "CCutsceneElementAnim",
      "CCutsceneElementPropertyCurve",
      "CCutsceneElementModelMaterial",
    ].includes(n.tag) ||
    Object.keys(a).some((k) => /^(?:endLink|startLink|curveIn|curveOut|curveData)/.test(k)) ||
    ["lockedToEnd", "rightAligned", "locked"].some((k) => a[k] === "1" || a[k] === "true")
  )
    throw Error("CUTSCENE_UNSAFE_TIMELINE_EDIT");
  const key = n.tag === "CCutsceneElementPropertyCurve" ? "time" : "start";
  const start = Number(a[key] ?? 0),
    length = key === "time" ? 0 : Number(a.duration);
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    (key === "start" && !length) ||
    (key === "time" && a.start !== undefined)
  )
    throw Error("CUTSCENE_UNSUPPORTED_BLOCK_TIME");
  return { key, start, length, guid: a.guid };
}

export function editSequence(
  doc: CutsceneDocument,
  op: TimelineEdit,
  resolve: (ref: Selection) => Selection,
  make: Maker,
) {
  if (op.op === "curve.autokey") {
    const track = doc.resolve(resolve(op.track));
    if (
      track.tag !== "CCutsceneNodePropertyValue" ||
      !track.attrs.guid ||
      !track.attrs.propertyName
    )
      throw Error("CUTSCENE_PROPERTY_TRACK_REQUIRED");
    const children = track.childIds.map((id) => doc.nodes[id]);
    if (
      children.some(
        (n) =>
          n.tag !== "CCutsceneElementPropertyCurve" ||
          !n.attrs.value?.trim() ||
          !Number.isFinite(Number(n.attrs.value)),
      )
    )
      throw Error("CUTSCENE_NUMERIC_KEYS_ONLY");
    const keys = children.filter((n) => Number(n.attrs.time ?? n.attrs.start ?? 0) === op.time);
    if (keys.length > 1) throw Error("CUTSCENE_AMBIGUOUS_KEY");
    if (keys.length === 1) {
      doc.setAttribute({ nodeId: keys[0].id }, "value", op.value);
      return { target: keys[0].attrs.guid ? "guid:" + keys[0].attrs.guid : undefined };
    }
    return {
      target: doc.addNode(
        { guid: track.attrs.guid },
        make({
          nativeType: "CCutsceneElementPropertyCurve",
          attrs: { time: op.time, value: op.value },
        }),
      ),
    };
  }
  if (op.op === "timeline.split") {
    const clip = doc.resolve(resolve(op.block)),
      { start, length, guid } = movable(clip);
    const elapsed = op.time - start;
    if (
      clip.tag !== "CCutsceneElementAnim" ||
      elapsed <= 0 ||
      elapsed >= length ||
      Number(clip.attrs.blendTime ?? 0) > elapsed ||
      Number(clip.attrs.blendOutTime ?? 0) > length - elapsed
    )
      throw Error("CUTSCENE_INVALID_SPLIT");
    const speed = Number(clip.attrs.timeScale ?? 1);
    const offset = Number(clip.attrs.startOffset ?? 0) + elapsed * speed;
    if (speed <= 0 || !Number.isSafeInteger(offset) || offset < 0)
      throw Error("CUTSCENE_SPLIT_OFFSET");
    const target = doc.cloneNode({ guid });
    doc.setAttribute({ guid }, "duration", elapsed);
    doc.setAttribute({ guid }, "blendOutTime", 0);
    doc.setAttribute(target, "start", op.time);
    doc.setAttribute(target, "startOffset", offset);
    doc.setAttribute(target, "duration", length - elapsed);
    doc.setAttribute(target, "blendTime", 0);
    return { target };
  }
  const changes = op.elements.map((ref) => doc.resolve(resolve(ref)));
  const selected = new Set(changes.map((n) => n.id));
  if (selected.size !== changes.length) throw Error("CUTSCENE_DUPLICATE_SELECTION");
  const moves = changes.map((n) => ({ n, ...movable(n) })).filter((item) => item.start >= op.time);
  const delta = op.delta;
  if (
    changes.some((n) => {
      const m = movable(n);
      return m.start < op.time && m.start + m.length > op.time;
    })
  )
    throw Error("CUTSCENE_SPLIT_BEFORE_SPLICE");
  for (const item of moves) {
    const t = item.start + delta;
    if (!Number.isSafeInteger(t) || t < op.time) throw Error("CUTSCENE_OCCUPIED_SPLICE");
    const parent = doc.nodes[item.n.parentId!];
    for (const id of parent.childIds) {
      const other = doc.nodes[id];
      if (
        other.tag !== item.n.tag ||
        (selected.has(id) && Number(other.attrs[item.key] ?? 0) >= op.time)
      )
        continue;
      const b = movable(other);
      if (t === b.start || (item.length && t < b.start + b.length && b.start < t + item.length))
        throw Error("CUTSCENE_SPLICE_COLLISION");
    }
  }
  for (const item of moves) doc.setAttribute({ guid: item.guid }, item.key, item.start + delta);
  return {};
}
