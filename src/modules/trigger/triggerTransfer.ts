import { key, graph, trigger } from "./guiGraph.js";
import { randomBytes } from "node:crypto";
import { decodeXmlValue } from "../../core/xmlScanner.js";
import { readTriggerXml as scanXml } from "./preparedXml.js";
import { normalizeCustomScriptLayout } from "./scriptLayout.js";
export type Kind = "Event" | "Action";
export function list(xml: string) {
  const g = graph(xml);
  return g.elements
    .filter((e) => e.type === "Trigger")
    .map((e) => ({
      id: e.id,
      library: e.library,
      identifier:
        e.node.childIds
          .map((id) => g.parsed.nodes[id])
          .filter((n) => n.tag === "Identifier")
          .map((n) => decodeXmlValue(xml.slice(n.startTagEnd, n.endTagStart)))[0] ?? e.id,
      events: g
        .refs(e)
        .filter((r) => r.node.tag === "Event")
        .map((r) => r.id),
      actions: g
        .refs(e)
        .filter((r) => r.node.tag === "Action")
        .map((r) => r.id),
    }));
}
export function libraryId(xml: string) {
  return graph(xml).libraries[0]?.attrs.Id ?? "";
}
export function graft(
  target: string,
  source: string,
  sourceTrigger: string,
  targetTrigger: string,
  kind: Kind,
  index: number,
) {
  if (!Number.isInteger(index) || index < 0) throw new Error("TRIGGER_INDEX_INVALID");
  const sg = graph(source),
    tg = graph(target),
    sb = trigger(source, sourceTrigger),
    tb = trigger(target, targetTrigger);
  const selected = sg.refs(sb).filter((r) => r.node.tag === kind)[index];
  if (!selected) throw new Error(`TRIGGER_${kind.toUpperCase()}_INDEX_MISSING`);
  if (selected.library !== sb.library) throw new Error("TRIGGER_EXTERNAL_ROOT_UNSUPPORTED");
  const closure: typeof sg.elements = [],
    seen = new Set<string>();
  const visit = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    const element = sg.byKey.get(k);
    if (!element) throw new Error("TRIGGER_DANGLING_SOURCE_REF: " + k);
    closure.push(element);
    for (const ref of sg.refs(element)) {
      if (ref.library === sb.library) visit(ref.key);
      else if (sg.byKey.has(ref.key) && !tg.byKey.has(ref.key))
        throw new Error("TRIGGER_CROSS_LIBRARY_RESOURCE_REQUIRED: " + ref.key);
    }
  };
  visit(selected.key);
  const used = new Set(tg.byKey.keys()),
    remap = new Map<string, string>();
  for (const e of closure) {
    let id = e.id;
    while (used.has(key(tb.library, e.type, id))) id = randomBytes(4).toString("hex").toUpperCase();
    used.add(key(tb.library, e.type, id));
    remap.set(key(e.library, e.type, e.id), id);
  }
  const patch = (
    raw: string,
    offset: number,
    patches: Array<{ start: number; end: number; text: string }>,
  ) => {
    for (const p of patches.sort((a, b) => b.start - a.start))
      raw = raw.slice(0, p.start - offset) + p.text + raw.slice(p.end - offset);
    return raw;
  };
  const encode = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&apos;")
      .replaceAll("<", "&lt;");
  const rewrite = (e: (typeof closure)[number]) => {
    const patches: Array<{ start: number; end: number; text: string }> = [];
    const id = e.node.attrSpans.find((s) => s.name === "Id")!;
    patches.push({
      start: id.valueStart,
      end: id.valueEnd,
      text: remap.get(key(e.library, e.type, e.id))!,
    });
    for (const ref of sg.refs(e)) {
      if (ref.library !== sb.library) continue;
      const idSpan = ref.node.attrSpans.find((s) => s.name === "Id")!;
      patches.push({ start: idSpan.valueStart, end: idSpan.valueEnd, text: remap.get(ref.key)! });
      const libSpan = ref.node.attrSpans.find((s) => s.name === "Library");
      if (libSpan)
        patches.push({
          start: libSpan.valueStart,
          end: libSpan.valueEnd,
          text: encode(tb.library),
        });
    }
    return patch(e.xml, e.node.start, patches);
  };
  const nl = target.includes("\r\n") ? "\r\n" : "\n";
  const rootId = remap.get(selected.key)!;
  const eventRef = `${nl}            <${kind} Type="${encode(selected.type)}" Library="${encode(tb.library)}" Id="${rootId}" />`;
  let updated: string;
  if (tb.node.selfClosing) updated = tb.xml.replace(/\/\s*>$/, ">") + eventRef + `</Element>`;
  else {
    const siblings = tb.node.childIds.map((id) => tg.parsed.nodes[id]);
    const same = siblings.filter((n) => n.tag === kind);
    // Append to the existing kind group. New events precede Conditions/Actions.
    const insertion =
      same.at(-1)?.end ??
      (kind === "Event"
        ? siblings.find((n) => ["Condition", "Action"].includes(n.tag))?.start
        : undefined) ??
      tb.node.endTagStart;
    updated = patch(tb.xml, tb.offset, [{ start: insertion, end: insertion, text: eventRef }]);
  }
  for (const e of closure) {
    const nodes = scanXml(e.xml).nodes;
    const localized = nodes.find(
      (n) =>
        (n.tag === "ValueType" && n.attrs.Type === "text") ||
        (n.tag === "Type" && n.attrs.Value === "text"),
    );
    if (localized)
      throw new Error(
        "TRIGGER_LOCALIZATION_RESOURCE_REQUIRED: " +
          key(e.library, e.type, e.id) +
          "@" +
          localized.start,
      );
  }
  let copied = closure.map(rewrite).join(nl);
  const open = `<TriggerData><Library Id="${encode(tb.library)}">`,
    close = "</Library></TriggerData>";
  copied = normalizeCustomScriptLayout(open + copied + close).xml.slice(open.length, -close.length);
  const lib =
    tg.libraries.find((n) => n.attrs.Id === tb.library) ??
    (tb.library === "" ? tg.parsed.nodes[tg.parsed.rootIds[0]] : undefined);
  if (!lib) throw new Error("TRIGGER_IMPLICIT_LIBRARY_GRAFT_UNSUPPORTED");
  const xml = patch(target, 0, [
    { start: tb.offset, end: tb.node.end, text: updated },
    { start: lib.endTagStart, end: lib.endTagStart, text: copied + nl },
  ]);
  const result = graph(xml);
  for (const e of result.elements.filter((e) => e.library === tb.library))
    for (const r of result.refs(e))
      if (r.library === tb.library && !result.byKey.has(r.key))
        throw new Error("TRIGGER_DANGLING_RESULT_REF: " + r.key);
  return { xml, copied: closure.length, rootId };
}
