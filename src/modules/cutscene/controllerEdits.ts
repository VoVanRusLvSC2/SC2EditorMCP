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
