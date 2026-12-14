import type { XmlNode } from "../../core/types.js";
import { resolveNativeTimeline } from "../../core/nativeTimeline.js";
import type { CutsceneDocument } from "./document.js";
import type { CutsceneSchemaRegistry } from "./schemaRegistry.js";
import type { CutsceneValidationDiagnostic } from "./types.js";

export function timeline(doc: CutsceneDocument, schema: CutsceneSchemaRegistry) {
  const issues: CutsceneValidationDiagnostic[] = [];
  const times = new Map<number, { start: number; end: number }>();
  const uncertain = new Set<number>();
  const missingAnchors = new Map<number, string[]>();
  const nodes = doc.nodes.filter(
    (n) => /^CCutscene(Element|Node)/.test(n.tag) && schema.getNode(n.tag),
  );
  const guids = new Map(
    nodes.filter((n) => n.attrs.guid && n.attrs.guid !== "0").map((n) => [n.attrs.guid, n]),
  );
  const adjacent = new Map<number, XmlNode[]>();
  function note(
    node: XmlNode,
    code: string,
    message: string,
    severity: "warning" | "error" = "warning",
  ) {
    issues.push({ level: "L4_SEMANTIC", severity, code, message, nodeId: node.id });
  }
  for (const n of nodes) {
    const a = n.attrs;
    if (!a.guid || a.guid === "0")
      note(n, "TIMELINE_GUID_MISSING", n.tag + " lacks a usable local GUID");
    const parents = schema.getNode(n.tag)!.parentTypes;
    const actual = n.parentId === null ? "" : doc.nodes[n.parentId].tag;
    if (parents.length && !parents.includes(actual))
      note(
        n,
        "TIMELINE_PARENT_UNOBSERVED",
        n.tag + " under " + actual + " is outside the observed parent set",
      );
    for (const prefix of ["start", "end"]) {
      const target = guids.get(a[prefix + "LinkGuid"]);
      if (target) {
        for (const [from, to] of [
          [n, target],
          [target, n],
        ]) {
          const links = adjacent.get(from.id) ?? [];
          links.push(to);
          adjacent.set(from.id, links);
        }
      }
    }
  }
  // Resolve each connected group on private attribute copies. One damaged group cannot mask another.
  const visited = new Set<number>();
  for (const seed of nodes) {
    if (visited.has(seed.id)) continue;
    const group = [seed];
    visited.add(seed.id);
    for (const n of group)
      for (const peer of adjacent.get(n.id) ?? [])
        if (!visited.has(peer.id)) {
          visited.add(peer.id);
          group.push(peer);
        }
    let blocked = false;
    for (const n of group) {
      for (const key of [
        "start",
        "duration",
        "end",
        "startLinkDistance",
        "endLinkDistance",
        "startLinkAttachToPoint",
        "endLinkAttachToPoint",
      ]) {
        const value = n.attrs[key];
        if (value === undefined) continue;
        if (
          !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()) ||
          !Number.isFinite(Number(value))
        ) {
          note(
            n,
            "TIMELINE_LINK_NUMBER",
            n.tag + "." + key + " invalid native number " + JSON.stringify(value),
            "error",
          );
          blocked = true;
        } else if (Math.abs(Number(value)) > 1e9) {
          note(n, "TIMELINE_RANGE_UNSUPPORTED", key + " exceeds preview bounds");
          blocked = true;
        }
      }
    }
    try {
      if (!blocked) {
        const result = resolveNativeTimeline(group.map((n) => ({ ...n, attrs: { ...n.attrs } })));
        for (const issue of result.issues) {
          blocked = true;
          note(guids.get(issue.object ?? "") ?? seed, issue.code, issue.detail);
        }
        if (!blocked) for (const [id, t] of result.times) times.set(id, t);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const [code, guid] = message.split(": ");
      const proven = ["TIMELINE_LINK_CYCLE", "TIMELINE_LINK_NEGATIVE_DURATION"].includes(code);
      note(
        guids.get(guid) ?? seed,
        proven ? code : "TIMELINE_UNSUPPORTED",
        message,
        proven ? "error" : "warning",
      );
      blocked = true;
    }
    if (blocked) {
      // Unresolved links affect their whole timing group, including indirect consumers.
      const missing = [
        ...new Set(
          group.flatMap(({ attrs }) =>
            [attrs.startLinkGuid, attrs.endLinkGuid].filter(
              (guid) => guid && guid !== "0" && !guids.has(guid),
            ),
          ),
        ),
      ];
      for (const n of group) {
        uncertain.add(n.id);
        if (missing.length) missingAnchors.set(n.id, missing);
      }
    }
  }
  return { times, issues, uncertain, missingAnchors };
}

export interface TimelineFilter {
  track?: string;
  offset?: number;
  limit?: number;
}
export function timelineView(
  doc: CutsceneDocument,
  schema: CutsceneSchemaRegistry,
  mode: "inspect" | "conflicts" | "curves",
  { track, offset = 0, limit = 100 }: TimelineFilter = {},
) {
  const { times, issues, missingAnchors } = timeline(doc, schema);
  const events = doc.nodes
    .filter((n) => n.tag.startsWith("CCutsceneElement") && n.parentId !== null)
    .flatMap((n) => {
      const parent = doc.nodes[n.parentId!],
        a = n.attrs,
        t = times.get(n.id),
        channel = parent.attrs.propertyName ?? parent.attrs.name;
      if (track && parent.attrs.guid !== track && channel !== track) return [];
      if (mode === "curves" && !/PropertyCurve|PropertyValue/.test(n.tag)) return [];
      return [
        {
          nodeId: n.id,
          guid: a.guid,
          trackId: parent.id,
          track: parent.attrs.guid,
          trackType: parent.tag,
          channel,
          type: n.tag,
          start: t?.start ?? null,
          end: t?.end ?? null,
          duration: t ? t.end - t.start : null,
          ...(missingAnchors.has(n.id)
            ? {
                unresolvedAnchorCount: missingAnchors.get(n.id)!.length,
                unresolvedAnchors: missingAnchors.get(n.id)!.slice(0, 8),
              }
            : {}),
          links: Object.fromEntries(Object.entries(a).filter(([k]) => /^(start|end)Link/.test(k))),
          key:
            mode === "curves"
              ? {
                  time: a.time,
                  value: a.value,
                  curveInValue: a.curveInValue,
                  curveOutValue: a.curveOutValue,
                  curveInType: a.curveInType,
                  curveOutType: a.curveOutType,
                }
              : undefined,
        },
      ];
    })
    .sort(
      (a, b) =>
        a.trackId - b.trackId ||
        (a.start ?? Infinity) - (b.start ?? Infinity) ||
        a.nodeId - b.nodeId,
    );
  const conflicts = [];
  let active: (typeof events)[number] | undefined;
  for (const event of events) {
    if (event.start === null || event.end === null) continue;
    if (
      active?.trackId === event.trackId &&
      active.end !== null &&
      (active.end > event.start || active.start === event.start)
    )
      conflicts.push({
        code: active.start === event.start ? "COINCIDENT_START" : "OVERLAP",
        track: event.track,
        first: active.nodeId,
        second: event.nodeId,
        severity: "warning",
      });
    if (!active || active.trackId !== event.trackId || active.end! <= event.end) active = event;
  }
  const list = mode === "conflicts" ? conflicts : events;
  return {
    unit: "native",
    issues,
    unresolvedTiming: {
      events: events.filter((event) => event.start === null).length,
      affectedByMissingAnchors: events.filter((event) => missingAnchors.has(event.nodeId)).length,
    },
    total: list.length,
    items: list.slice(offset, offset + limit),
    nextOffset: offset + limit < list.length ? offset + limit : null,
    scope:
      "Same-track intersections are advisory. Each overlap cites a witness. Unknown timing is null.",
  };
}
