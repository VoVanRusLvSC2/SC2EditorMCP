import { nativeStartAttribute } from "../../core/nativeTimeline.js";
import { createHash } from "node:crypto";
import type { CutsceneOperation } from "./types.js";
import type { CutsceneWorkspace } from "./workspace.js";
import { timeline } from "./timeline.js";
import { CutsceneDocument } from "./document.js";
import { applyCutsceneOperations } from "./operations.js";

interface TimelineEdit {
  file: string;
  guids: string[];
  shiftTicks?: number;
  durationTicks?: number;
  dryRun?: boolean;
}
export async function planTimeline(workspace: CutsceneWorkspace, args: TimelineEdit) {
  const { file, guids, shiftTicks: delta = 0, durationTicks: duration } = args;
  if (
    args.dryRun === false ||
    (!delta && duration === undefined) ||
    !guids.length ||
    new Set(guids).size !== guids.length
  )
    throw new Error(
      "Specify a nonempty selection of unique GUIDs and a time edit. Plans are read-only.",
    );
  if (
    !Number.isSafeInteger(delta) ||
    (duration !== undefined && (!Number.isSafeInteger(duration) || duration < 0))
  )
    throw new Error("Use integer native ticks");
  const { source, document: doc } = await workspace.open(file);
  const expectedSourceSha256 = createHash("sha256").update(source).digest("hex");
  const before = timeline(doc, workspace.schema);
  const operations: CutsceneOperation[] = [];
  const selection = new Set(guids);
  for (const guid of guids) {
    const n = doc.resolve({ guid }),
      a = n.attrs,
      t = before.times.get(n.id);
    if (
      !t ||
      !n.tag.startsWith("CCutsceneElement") ||
      guid === "0" ||
      a.end !== undefined ||
      a.lockedToEnd === "1" ||
      a.lockedToEnd === "true" ||
      (a.endLinkGuid && a.endLinkGuid !== "0") ||
      !Number.isSafeInteger(t.start) ||
      !Number.isSafeInteger(t.end)
    )
      throw new Error("TIMELINE_EDIT_UNSUPPORTED: " + guid);
    const set = (name: string, value: string | number) => {
      operations.push({
        op: "property.set",
        object: { guid },
        path: "@" + name,
        value,
        allowUnknown: true,
      });
    };
    if (delta) {
      if (t.start + delta < 0) throw new Error("TIMELINE_NEGATIVE_START: " + guid);
      const linked = a.startLinkGuid && a.startLinkGuid !== "0";
      if (!linked) set(nativeStartAttribute(n), t.start + delta);
      else if (!selection.has(a.startLinkGuid))
        set("startLinkDistance", Number(a.startLinkDistance ?? 0) + delta);
    }
    if (duration !== undefined) {
      if (a.duration === undefined) throw new Error("TIMELINE_DURATION_UNOBSERVED: " + guid);
      set("duration", duration);
    }
  }
  if (!operations.length || operations.length > 250)
    throw new Error("TIMELINE_OPERATION_LIMIT: use 1..250 attribute edits");
  const candidate = new CutsceneDocument(source, file);
  applyCutsceneOperations(candidate, workspace.schema, operations);
  const after = timeline(candidate, workspace.schema);
  const affected = [];
  for (const n of doc.nodes) {
    const old = before.times.get(n.id),
      next = after.times.get(n.id);
    if (!old) continue;
    if (!next || (next.start < 0 && old.start >= 0))
      throw new Error("TIMELINE_DEPENDENCY_INVALID: " + n.attrs.guid);
    const selected = selection.has(n.attrs.guid);
    if (
      selected &&
      (next.start !== old.start + delta ||
        next.end - next.start !== (duration ?? old.end - old.start))
    )
      throw new Error("TIMELINE_ANCHOR_CONFLICT: " + n.attrs.guid);
    if (next.start !== old.start) {
      const a = n.attrs,
        guid = a.guid;
      const startAttribute = nativeStartAttribute(n);
      const shift = next.start - Number(a[startAttribute] ?? 0);
      if (!guid || !Number.isSafeInteger(next.start))
        throw new Error("TIMELINE_DEPENDENCY_UNSUPPORTED");
      const set = (name: string, value: string | number) =>
        operations.push({
          op: "property.set",
          object: { guid },
          path: "@" + name,
          value,
          allowUnknown: true,
        });
      if (a.startLinkGuid && a.startLinkGuid !== "0" && startAttribute === "start") set("start", next.start);
      if (a.time !== undefined && !(selected && startAttribute === "time" && (!a.startLinkGuid || a.startLinkGuid === "0"))) {
        if (!a.time.trim() || !Number.isFinite(Number(a.time)))
          throw new Error("TIMELINE_KEY_TIME");
        set("time", Number(a.time) + shift);
      }
      for (const key of ["curveInValue", "curveOutValue"]) {
        if (a[key] === undefined) continue;
        const parts = a[key].split(",");
        if (parts.length !== 2 || !parts[0].trim() || !Number.isFinite(Number(parts[0])))
          throw new Error("TIMELINE_CURVE_UNSUPPORTED");
        set(key, String(Number(parts[0]) + shift) + "," + parts[1]);
      }
    }
    if (
      next.end - next.start !== old.end - old.start &&
      n.attrs.endLinkGuid &&
      n.attrs.endLinkGuid !== "0" &&
      n.attrs.duration !== undefined
    ) {
      if (!n.attrs.guid) throw new Error("TIMELINE_DEPENDENCY_UNSUPPORTED");
      operations.push({
        op: "property.set",
        object: { guid: n.attrs.guid },
        path: "@duration",
        value: next.end - next.start,
        allowUnknown: true,
      });
    }
    if (next.start !== old.start || next.end !== old.end)
      affected.push({ guid: n.attrs.guid, selected, before: old, after: next });
  }
  const preview = await workspace.apply(file, operations, { expectedSourceSha256, dryRun: true });
  const apply = preview.accepted
    ? { file, operations, expectedSourceSha256, dryRun: false, stage: true }
    : undefined;
  return {
    dryRun: true,
    affected,
    accepted: preview.accepted,
    validation: preview.validation,
    apply,
  };
}
