import type { CutsceneDocument } from "./document.js";
import type { CutsceneNodeSelector } from "./types.js";
import type { EffectOperation } from "./effectSpecs.js";
import type { XmlNode } from "../../core/types.js";
type Selection = CutsceneNodeSelector | string;

type BindingEdit = Extract<
  EffectOperation,
  { op: "lookAt.update" | "attachment.update" | "speech.update" | "sound.update" }
>;
const bindingTags = {
  "lookAt.update": "CCutsceneElementLookAt",
  "attachment.update": "CCutsceneElementAttachment",
  "sound.update": "CCutsceneNodeSound",
  "speech.update": "CCutsceneElementConversation",
};
type Field = string | number | boolean | undefined;
function speechValues(
  doc: CutsceneDocument,
  block: XmlNode,
  op: Extract<BindingEdit, { op: "speech.update" }>,
) {
  const values: Record<string, Field> = {
    soundLink: op.soundLink,
    facialGroup: op.facialGroup,
    facialAnim: op.facialAnim,
    conversationLink: op.conversation?.link,
    conversationLine: op.conversation?.line,
  };
  if (op.start === undefined && op.duration === undefined) return values;
  const a = block.attrs;
  if (
    Object.keys(a).some((k) => /^(?:durationOffset|startLink|endLink)/.test(k)) ||
    block.parentId === null
  )
    throw Error("CUTSCENE_LINKED_SPEECH_TIME");
  const start = op.start ?? Number(a.start ?? 0),
    duration = op.duration ?? Number(a.duration);
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(duration) ||
    duration <= 0 ||
    !Number.isSafeInteger(start + duration)
  )
    throw Error("CUTSCENE_SPEECH_TIME");
  if (["true", "1"].includes(a.lockedToEnd)) {
    if (!op.duration) throw Error("CUTSCENE_SPEECH_DURATION_REQUIRED");
    values.lockedToEnd = false;
  }
  for (const id of doc.nodes[block.parentId].childIds) {
    const n = doc.nodes[id];
    if (n.tag !== block.tag || id === block.id) continue;
    const from = Number(n.attrs.start ?? 0);
    const until = ["1", "true"].includes(n.attrs.lockedToEnd)
      ? Infinity
      : from + Number(n.attrs.duration);
    if (
      !Number.isSafeInteger(from) ||
      from < 0 ||
      !(until > from) ||
      Object.keys(n.attrs).some((k) => /^(?:durationOffset|startLink|endLink)/.test(k))
    )
      throw Error("CUTSCENE_LINKED_SPEECH_TIME");
    if (from < start + duration && until > start) throw Error("CUTSCENE_SPEECH_OVERLAP");
  }
  return { ...values, start: op.start, duration: op.duration };
}
// Validate only the chain of the new target. Existing unrelated constraints and
// unknown attributes stay untouched. Each edge represents one attachment window.
function retarget(doc: CutsceneDocument, block: XmlNode, to: XmlNode) {
  const parent = (n: XmlNode) => (n.parentId === null ? undefined : doc.nodes[n.parentId]);
  const track = parent(block),
    owner = track && parent(track);
  if (!owner?.attrs.guid || !to.attrs.guid || to.tag !== "CCutsceneNodeActor")
    throw Error("CUTSCENE_CONSTRAINT_TARGET");
  if (owner.attrs.guid === to.attrs.guid) throw Error("CUTSCENE_SELF_TARGET");
  if (block.tag === "CCutsceneElementLookAt") return to.attrs.guid;
  const start = Number(block.attrs.start ?? 0),
    end = ["1", "true"].includes(block.attrs.lockedToEnd)
      ? Infinity
      : start + Number(block.attrs.duration);
  if (!Number.isFinite(start) || !(end > start)) throw Error("CUTSCENE_ATTACHMENT_TIME");
  const graph = new Map<string, XmlNode[]>();
  for (const n of doc.nodes) {
    if (n.tag !== block.tag || n.id === block.id) continue;
    const p = parent(n),
      id = p && parent(p)?.attrs.guid;
    if (id) {
      const list = graph.get(id) ?? [];
      list.push(n);
      graph.set(id, list);
    }
  }
  const queue = [{ id: to.attrs.guid, start, end }];
  let visited = 0;
  while (queue.length) {
    const current = queue.pop()!;
    if (++visited > 4096) throw Error("CUTSCENE_ATTACHMENT_DEPTH");
    if (current.id === owner.attrs.guid) throw Error("CUTSCENE_ATTACHMENT_CYCLE");
    for (const node of graph.get(current.id) ?? []) {
      const a = node.attrs;
      const low = Number(a.start ?? 0),
        high = ["1", "true"].includes(a.lockedToEnd) ? Infinity : low + Number(a.duration);
      if (!a.attachGuid || !Number.isFinite(low) || !(high > low))
        throw Error("CUTSCENE_ATTACHMENT_TIME");
      const l = Math.max(current.start, low),
        h = Math.min(current.end, high);
      if (l < h) queue.push({ id: a.attachGuid, start: l, end: h });
    }
  }
  return to.attrs.guid;
}
export function editBinding(
  doc: CutsceneDocument,
  op: BindingEdit,
  resolve: (ref: Selection) => Selection,
) {
  const node = doc.resolve(resolve(op.op === "sound.update" ? op.sound : op.block));
  if (node.tag !== bindingTags[op.op] || !node.attrs.guid)
    throw Error("CUTSCENE_EXPECTED_" + bindingTags[op.op]);
  let values: Record<string, Field>;
  if (op.op === "sound.update") {
    values = {
      soundLink: op.soundLink,
      assetDuration: op.assetDuration,
      volumeScale: op.volume,
      pitch: op.pitch,
      soundIndex: op.variation,
      startOffset: op.offset,
      position: op.position?.map((v) => v.toFixed(6)).join(","),
    };
  } else if (op.op === "speech.update") {
    values = speechValues(doc, node, op);
  } else {
    const target = op.target ? retarget(doc, node, doc.resolve(resolve(op.target))) : undefined;
    if (op.op === "lookAt.update") {
      values = {
        lookAtGUID: target,
        lookAtAttachId: op.point,
        lookAtType: op.type,
        ignoreEyes: op.ignoreEyes,
      };
    } else {
      values = {
        attachGuid: target,
        attachName: op.point,
        inheritScale: op.inheritScale,
        inheritVisibility: op.inheritVisibility,
      };
      for (const [i, axis] of [..."XYZ"].entries()) {
        values["offset" + axis] = op.offset?.[i];
        values["rotation" + axis] = op.rotation?.[i];
      }
    }
  }
  const edits = Object.entries(values).filter(
    (kv): kv is [string, Exclude<Field, undefined>] => kv[1] !== undefined,
  );
  if (!edits.length) throw Error("CUTSCENE_EMPTY_BINDING_UPDATE");
  for (const [key, val] of edits) doc.setAttribute({ guid: node.attrs.guid }, key, val);
  return { target: undefined };
}
