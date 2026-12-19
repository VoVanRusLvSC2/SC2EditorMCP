import {
  checkEffectRetention,
  resolveMaterialMode,
  type ExpectedEffects,
} from "../../core/formats/cutsceneRetention.js";
import type { XmlNode } from "../../core/types.js";
import type { CutsceneDocument } from "./document.js";

const on = (a: Record<string, string>) =>
  !["0", "false"].includes(a.visible) && !["0", "false"].includes(a.enabled);
export function createFxInspection(doc: CutsceneDocument, time: number, quality?: number) {
  const counts = new Map<string, number>();
  const ids = new Map<string, XmlNode>();
  for (const node of doc.nodes) {
    const id = node.attrs.guid;
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    ids.set(id, node);
  }
  function inWindow(node: XmlNode) {
    const a = node.attrs;
    const start = Number(a.start ?? 0);
    return (
      on(a) &&
      time >= start &&
      (a.duration === undefined ||
        ["1", "true"].includes(a.lockedToEnd) ||
        time < start + Number(a.duration))
    );
  }
  const cache = new Map<number, boolean>();
  function visible(node: XmlNode) {
    const seen = cache.get(node.id);
    if (seen !== undefined) return seen;
    const a = node.attrs;
    let active = inWindow(node);
    if (
      quality !== undefined &&
      (quality < Number(a.minimumLightLevel ?? 0) || quality > Number(a.maximumLightLevel ?? 4))
    )
      active = false;
    const windows = node.childIds
      .map((id) => doc.nodes[id])
      .filter(
        (x) => x.tag === "CCutsceneElementObject" || x.tag === "CCutsceneElementModelMaterial",
      );
    if (windows.length && !windows.some(inWindow)) active = false;
    if (node.tag === "CCutsceneNodeModelMaterial" && !windows.length) active = false;
    cache.set(node.id, active);
    return active;
  }
  // Count across sibling tracks, including tracks beyond a paged result.
  const replacements = new Map<number, number>();
  for (const n of doc.nodes) {
    if (
      n.tag === "CCutsceneNodeModelMaterial" &&
      n.attrs.modelMaterialType === "Replacement" &&
      n.parentId !== null &&
      visible(n)
    ) {
      replacements.set(n.parentId, (replacements.get(n.parentId) ?? 0) + 1);
    }
  }
  function inScope(node: XmlNode) {
    let n: XmlNode | undefined = node;
    while (n) {
      if (!visible(n)) return false;
      n = n.parentId === null ? undefined : doc.nodes[n.parentId];
    }
    return true;
  }
  const controllers = doc.nodes.filter((n) => n.tag === "CCutsceneNodeHaloController");
  const haloTargets = doc.nodes.filter(
    (n) => n.tag === "CCutsceneNodeActor" && ["1", "true"].includes(n.attrs.halo),
  );
  const currentTargets = haloTargets.filter(inScope);
  const currentControllers = controllers.filter(inScope);
  function status(node: XmlNode, issues: string[]) {
    const a = node.attrs;
    const active = inScope(node);
    if ((counts.get(a.guid) ?? 0) > 1) issues.push("DUPLICATE_GUID");
    for (const [keys, issue] of [
      [["lightGUID", "lightGuid"], "LIGHT_GUID_UNRESOLVED"],
      [["attachGuid", "attachGUID"], "ATTACHMENT_TARGET_UNRESOLVED"],
      [["lookAtGUID", "lookAtGuid"], "LOOK_AT_TARGET_UNRESOLVED"],
      [["objectGUID", "objectGuid"], "OBJECT_TARGET_UNRESOLVED"],
      [["startLinkGuid", "endLinkGuid"], "TIME_LINK_UNRESOLVED"],
    ] as const) {
      for (const key of keys) {
        const ref = a[key];
        if (!ref || ref === "0") continue;
        if (!ids.has(ref)) issues.push(issue);
        else if ((counts.get(ref) ?? 0) > 1) issues.push("AMBIGUOUS_REFERENCE");
        else if (ref === a.guid) issues.push("SELF_REFERENCE");
      }
    }
    if (a.startLinkGuid || a.endLinkGuid) issues.push("CHECK_LINKED_TIME_IN_PREVIEW");
    if (node.tag === "CCutsceneNodeHaloController") {
      issues.push("HALO_CHECK_FILE_REFERENCE_98745");
      if (!haloTargets.length) issues.push("HALO_NO_TARGET");
      else if (active && !currentTargets.length) issues.push("HALO_TARGETS_OUTSIDE_WINDOW");
      if (active && currentControllers.length > 1) issues.push("HALO_CONTROLLER_OVERLAP");
    }
    if (node.tag.endsWith("ActorMsg"))
      issues.push("ACTOR_MESSAGE_REQUIRES_ENGINE", "ACTOR_MESSAGE_SAVE_RISK_98745");
    if (node.tag === "CCutsceneElementConversation" && !a.soundLink && !a.conversationLink)
      issues.push("CONVERSATION_AUDIO_LINK_MISSING");
    if (node.tag === "CCutsceneNodeModelMaterial") {
      const blocks = node.childIds
        .map((id) => doc.nodes[id])
        .filter((c) => c.tag === "CCutsceneElementModelMaterial");
      if (/\.m3$/i.test(a.modelMaterialModel ?? ""))
        issues.push("MATERIAL_DIRECT_PATH_CHECK_CATALOG_98745");
      if (!blocks.length) issues.push("MATERIAL_NO_BLOCKS");
      if (blocks.filter(inWindow).length > 1) issues.push("MATERIAL_OVERLAP");
      if (
        active &&
        a.modelMaterialType === "Replacement" &&
        node.parentId !== null &&
        (replacements.get(node.parentId) ?? 0) > 1
      )
        issues.push("REPLACEMENT_TRACK_CONFLICT");
      if (a.modelMaterialActor && !a.modelMaterialModel)
        issues.push("ACTOR_MATERIAL_REQUIRES_ENGINE");
    }
    return active;
  }
  const refs = (nodes: XmlNode[]) =>
    nodes.slice(0, 50).map((n) => ({ guid: n.attrs.guid, name: n.attrs.name }));
  const halo =
    controllers.length || haloTargets.length
      ? {
          targetScope: "scene",
          registeredActors: haloTargets.length,
          actorsInWindow: currentTargets.length,
          controllersInWindow: currentControllers.length,
          actors: refs(currentTargets),
          controllers: refs(currentControllers),
          truncated: currentTargets.length > 50 || currentControllers.length > 50,
          editor: {
            build: "5.0.17.98745",
            missingIconLabel: "CutsceneNodeHaloController",
            nativeContour: "unverified",
          },
          scope:
            "Authored windows before filters, shot selection and time links. WebGL uses the last eligible controller.",
        }
      : undefined;
  return Object.assign(status, { halo });
}

// LightLab on Editor 98745 displayed the endpoint at the authored range.
// Its XML keeps position and rotation, discarding the six eye/target attributes.
// This is the base local transform, before curves, constraints and parent motion.
export function authoredSpot(a: Record<string, string>) {
  if (Number(a.type) !== 2) return;
  const eye = (a.position ?? "0,0,0").split(",").map(Number);
  const angles = (a.rotation ?? "0,0,-90").split(",").map(Number);
  const range = Number(a.range);
  if (
    eye.length !== 3 ||
    angles.length !== 3 ||
    !(range > 0) ||
    ![...eye, ...angles, range].every(Number.isFinite)
  )
    return;
  const [x, y] = angles.map((v) => (v * Math.PI) / 180);
  const direction = [-Math.sin(y), Math.sin(x) * Math.cos(y), -Math.cos(x) * Math.cos(y)];
  return {
    space: "local-base",
    eye,
    direction,
    target: eye.map((v, i) => v + direction[i] * range),
  };
}

const tags = {
  materials: /^CCutscene(?:Node|Element)ModelMaterial$/,
  lighting: /^CCutscene(?:Node|Element)(?:ActiveLight|Light|EnvironmentLight)$/,
  effects:
    /^CCutscene(?:Node|Element)(?:HaloController|RTTChannel|ModelMaterial|ActorMsg|Fog|Fade|Light|Attachment|LookAt|Conversation|Sound|SoundGroup|MasterSound|ActiveLight|EnvironmentLight)$/,
};
export function inspectFx(
  doc: CutsceneDocument,
  domain: keyof typeof tags,
  time: number,
  offset = 0,
  limit = 100,
  quality?: number,
  expected?: ExpectedEffects,
) {
  const selected = doc.nodes.filter((n) => tags[domain].test(n.tag));
  const status = createFxInspection(doc, time, quality);
  const items = selected.slice(offset, offset + limit).map((n) => {
    const a = n.attrs,
      issues: string[] = [];
    const children = n.childIds.map((id) => doc.nodes[id]);
    const active = status(n, issues);
    const childTracks = children.filter((x) => x.tag === "CCutsceneNodePropertyValue");
    if (n.tag === "CCutsceneNodeSound") {
      const length = Number(a.assetDuration);
      if (!(length > 0) || !Number.isSafeInteger(length))
        issues.push("SOUND_ASSET_DURATION_UNSET_98745");
      else if (
        Number(a.startOffset ?? 0) === 0 &&
        Number(a.pitch ?? 1) === 1 &&
        children.some(
          (c) =>
            c.tag === "CCutsceneElementObject" &&
            !["true", "1"].includes(c.attrs.lockedToEnd) &&
            Number(c.attrs.duration) === length * 2,
        )
      )
        issues.push("SOUND_BLOCK_DOUBLE_ASSET_98745");
    }
    if (n.tag === "CCutsceneNodeLight") {
      if (
        Number(a.type ?? 1) !== 0 &&
        !(Number(a.range ?? a.attenuationFar) > Number(a.attenuationStart ?? 0))
      )
        issues.push("CHECK_ATTENUATION");
      if (["1", "true"].includes(a.shadowCasting)) issues.push("SHADOW_PREVIEW_APPROXIMATE");
    }
    const material =
      n.tag === "CCutsceneNodeModelMaterial"
        ? resolveMaterialMode(
            doc.nodes[0],
            a,
            children.some((c) => c.tag === "CCutsceneElementModelMaterial"),
          )
        : undefined;
    if (material) {
      if (!a.modelMaterialModel && !a.modelMaterialActor) issues.push("MATERIAL_LINK_MISSING");
      if (!material.mode) issues.push("MATERIAL_MODE_UNRESOLVED");
    }
    return {
      id: a.guid,
      name: a.name,
      kind: n.tag,
      parent: n.parentId === null ? undefined : doc.nodes[n.parentId].attrs.guid,
      active,
      properties: a,
      ...(material ? { material } : {}),
      ...(n.tag === "CCutsceneNodeLight" ? { authoredSpot: authoredSpot(a) } : {}),
      curves: childTracks.map((t) => ({ name: t.attrs.propertyName, count: t.childIds.length })),
      issues,
    };
  });
  return {
    domain,
    time,
    quality,
    scope:
      "Authored values and visibility windows. Evaluate filters, links and animation in preview.",
    ...(expected ? checkEffectRetention(doc.nodes, expected) : {}),
    sourceSha256: doc.sha256,
    total: selected.length,
    offset,
    items,
    ...(domain === "effects" && status.halo ? { halo: status.halo } : {}),
    engineValidated: false,
  };
}
