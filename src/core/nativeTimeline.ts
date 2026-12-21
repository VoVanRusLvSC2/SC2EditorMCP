import type { XmlNode } from "./types.js";
interface PreviewIssue {
  code: string;
  object?: string;
  detail: string;
}
export function nativeStartAttribute(node: XmlNode): "start" | "time" {
  return node.tag === "CCutsceneElementPropertyCurve" && node.attrs.start === undefined && node.attrs.time !== undefined
    ? "time"
    : "start";
}

/** Native 1=Start and 2=End, verified against installed Nova/Swarm serialized links.
 * Resolves a graph before sampling; does not edit the source document. */
export function resolveNativeTimeline(
  nodes: readonly XmlNode[],
  durationOverrides: Map<string, number> = new Map(),
) {
  const byGuid = new Map(
      nodes.filter((n) => n.attrs.guid && n.attrs.guid !== "0").map((n) => [n.attrs.guid, n]),
    ),
    done = new Map<number, { start: number; end: number }>(),
    visiting = new Set<number>(),
    issues: PreviewIssue[] = [];
  let linked = 0,
    changed = 0;
  const numeric = (raw: string | undefined, fallback = 0) => {
    const v = raw === undefined ? fallback : Number(raw);
    if (!Number.isFinite(v) || Math.abs(v) > 1e9) throw new Error("TIMELINE_LINK_NUMBER");
    return v;
  };
  function resolve(node: XmlNode): { start: number; end: number } {
    const cached = done.get(node.id);
    if (cached) return cached;
    if (visiting.has(node.id)) throw new Error("TIMELINE_LINK_CYCLE: " + node.attrs.guid);
    visiting.add(node.id);
    const a = node.attrs,
      originalStart = numeric(a[nativeStartAttribute(node)]),
      duration = durationOverrides.get(a.guid) ?? numeric(a.duration),
      at = (prefix: "start" | "end") => {
        const guid = a[prefix + "LinkGuid"];
        if (!guid || guid === "0") return undefined;
        const target = byGuid.get(guid);
        if (!target) {
          issues.push({ code: "TIMELINE_LINK_TARGET_MISSING", object: a.guid, detail: guid });
          return undefined;
        }
        const point = numeric(a[prefix + "LinkAttachToPoint"], 1);
        if (point !== 1 && point !== 2) {
          issues.push({
            code: "TIMELINE_LINK_POINT_UNSUPPORTED",
            object: a.guid,
            detail: String(point),
          });
          return undefined;
        }
        linked++;
        const value = resolve(target);
        return (point === 1 ? value.start : value.end) + numeric(a[prefix + "LinkDistance"]);
      };
    const start = at("start") ?? originalStart,
      end = at("end") ?? start + duration;
    if (end < start) throw new Error("TIMELINE_LINK_NEGATIVE_DURATION: " + a.guid);
    if (start !== originalStart || end - start !== numeric(a.duration)) {
      changed++;
      if (nativeStartAttribute(node) === "start") a.start = String(Math.round(start));
      if (a.duration !== undefined || a.endLinkGuid || durationOverrides.has(a.guid))
        a.duration = String(Math.round(end - start));
      if (a.time !== undefined) a.time = String(numeric(a.time) + (start - originalStart));
      for (const key of ["curveInValue", "curveOutValue"])
        if (a[key]) {
          const parts = a[key].split(",");
          if (parts.length === 2)
            a[key] = String(numeric(parts[0]) + (start - originalStart)) + "," + parts[1];
        }
    }
    visiting.delete(node.id);
    const value = { start, end };
    done.set(node.id, value);
    return value;
  }
  for (const n of nodes) resolve(n);
  return { linked, changed, issues, times: done };
}
