import type { CutsceneDocument } from "./document.js";
import type { CutsceneNodeSelector, NativeNodeSpec } from "./types.js";
import type { EffectOperation } from "./effectSpecs.js";
import type { XmlNode } from "../../core/types.js";

type Selection = CutsceneNodeSelector | string;
type Maker = (spec: NativeNodeSpec) => NativeNodeSpec;
type TimelineEdit = Extract<
  EffectOperation,
  { op: "timeline.split" | "timeline.place" | "curve.autokey" | "timeline.splice" }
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
  if (op.op === "timeline.place") return placeAnimation(doc, op, doc.resolve(resolve(op.block)));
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

// Move within one native animation layer. All collision checks run on the
// immutable source snapshot, then writes use GUIDs because edits reparse XML.
function placeAnimation(
  doc: CutsceneDocument,
  op: Extract<TimelineEdit, { op: "timeline.place" }>,
  selected: XmlNode,
) {
  const layer = selected.parentId === null ? undefined : doc.nodes[selected.parentId];
  if (!layer || layer.tag !== "CCutsceneNodeAnimLayer" || selected.tag !== "CCutsceneElementAnim")
    throw Error("CUTSCENE_ANIMATION_LAYER_REQUIRED");
  for (
    let p: XmlNode | undefined = layer;
    p;
    p = p.parentId === null ? undefined : doc.nodes[p.parentId]
  ) {
    if (["1", "true"].includes(p.attrs.locked)) throw Error("CUTSCENE_LOCKED_ANIMATION_LAYER");
  }
  const { length, guid } = movable(selected);
  const others = layer.childIds
    .filter((id) => id !== selected.id)
    .map((id) => doc.nodes[id])
    .filter((n) => n.tag === selected.tag)
    .map((n) => ({ ...movable(n), n }))
    .sort((a, b) => a.start - b.start);
  let at = op.start,
    best = (op.snap ?? 0) + 1;
  for (const other of others) {
    for (const candidate of [other.start - length, other.start + other.length]) {
      const distance = Math.abs(candidate - op.start);
      if (candidate >= 0 && distance < best) {
        at = candidate;
        best = distance;
      }
    }
  }
  const end = at + length;
  if (!Number.isSafeInteger(end)) throw Error("CUTSCENE_UNSUPPORTED_BLOCK_TIME");
  const conflicts = others.filter((b) => at < b.start + b.length && b.start < end);
  if (conflicts.length && op.mode !== "overwrite") throw Error("CUTSCENE_PLACE_OCCUPIED");
  const refs = new Set<string>();
  const counts = new Map<string, number>();
  for (const n of doc.nodes) {
    if (n.attrs.guid) counts.set(n.attrs.guid, (counts.get(n.attrs.guid) ?? 0) + 1);
    for (const [k, v] of Object.entries(n.attrs)) if (k !== "guid") refs.add(v);
  }
  for (const id of [guid, ...conflicts.map((c) => c.guid)]) {
    if (refs.has(id) || counts.get(id) !== 1) throw Error("CUTSCENE_PLACE_REFERENCED");
  }
  const allowed = new Set(
    "guid anim start duration originalDuration timeScale startOffset looping weight blendTime blendOutTime enabled lockedToEnd".split(
      " ",
    ),
  );
  const cuts = conflicts.map(({ n, guid, start, length }) => {
    const a = n.attrs;
    if (
      !n.selfClosing ||
      Object.keys(a).some((k) => !allowed.has(k)) ||
      Number(a.blendTime ?? 0) !== 0 ||
      Number(a.blendOutTime ?? 0) !== 0
    )
      throw Error("CUTSCENE_PLACE_UNSAFE_OVERWRITE");
    const left = Math.max(0, at - start),
      right = Math.max(0, start + length - end);
    const speed = Number(a.timeScale ?? 1);
    const offset = Number(a.startOffset ?? 0) + (end - start) * speed;
    if (right && (!(speed > 0) || offset < 0 || !Number.isSafeInteger(offset)))
      throw Error("CUTSCENE_SPLIT_OFFSET");
    return { guid, left, right, offset };
  });
  for (const c of cuts) {
    const ref = { guid: c.guid };
    if (!c.left && !c.right) {
      doc.removeNode(ref);
      continue;
    }
    if (c.right) {
      const tail = c.left ? doc.cloneNode(ref) : ref;
      doc.setAttribute(tail, "start", end);
      doc.setAttribute(tail, "duration", c.right);
      doc.setAttribute(tail, "startOffset", c.offset);
    }
    if (c.left) doc.setAttribute(ref, "duration", c.left);
  }
  doc.setAttribute({ guid }, "start", at);
  return { target: "guid:" + guid };
}
