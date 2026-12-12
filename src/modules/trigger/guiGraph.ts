import { decodeXmlValue } from "../../core/xmlScanner.js";
import { readTriggerXml as scanXml } from "./preparedXml.js";
import type { XmlNode } from "../../core/types.js";

const key = (library: string, type: string, id: string) => JSON.stringify([library, type, id]);
function buildGraph(xml: string, parsed: ReturnType<typeof scanXml>) {
  if (parsed.diagnostics.some((d) => d.severity === "error"))
    throw new Error("TRIGGER_XML_INVALID: " + JSON.stringify(parsed.diagnostics.slice(0, 5)));
  const libraries = parsed.nodes.filter((n) => n.tag === "Library");
  const scopes = new Map<number, string>();
  for (const node of parsed.nodes)
    scopes.set(
      node.id,
      node.tag === "Library"
        ? (node.attrs.Id ?? "")
        : node.parentId === null
          ? ""
          : (scopes.get(node.parentId) ?? ""),
    );
  const libraryOf = (node: XmlNode): string => scopes.get(node.id) ?? "";
  const elements = parsed.nodes
    .filter((n) => n.tag === "Element" && n.attrs.Type && n.attrs.Id)
    .map((node) => ({
      node,
      library: libraryOf(node),
      type: node.attrs.Type,
      id: node.attrs.Id,
      xml: xml.slice(node.start, node.end),
    }));
  const byKey = new Map<string, (typeof elements)[number]>();
  for (const element of elements) {
    const k = key(element.library, element.type, element.id);
    if (byKey.has(k)) throw new Error("TRIGGER_DUPLICATE_KEY: " + k);
    byKey.set(k, element);
  }
  type Ref = { node: XmlNode; library: string; type: string; id: string; key: string };
  const references = new Map<number, Ref[]>();
  const refs = (element: (typeof elements)[number]): Ref[] => {
    const cached = references.get(element.node.id);
    if (cached) return cached;
    const result: Ref[] = [],
      pending = [...element.node.childIds].reverse();
    while (pending.length) {
      const node = parsed.nodes[pending.pop()!];
      if (node.attrs.Type && node.attrs.Id)
        result.push({
          node,
          library: node.attrs.Library ?? element.library,
          type: node.attrs.Type,
          id: node.attrs.Id,
          key: key(node.attrs.Library ?? element.library, node.attrs.Type, node.attrs.Id),
        });
      for (let i = node.childIds.length - 1; i >= 0; i--) pending.push(node.childIds[i]);
    }
    references.set(element.node.id, result);
    return result;
  };
  return { parsed, libraries, elements, byKey, refs, libraryOf };
}
const graphViews = new WeakMap<ReturnType<typeof scanXml>, ReturnType<typeof buildGraph>>();
function graph(xml: string) {
  const parsed = scanXml(xml);
  let view = graphViews.get(parsed);
  if (!view) {
    view = buildGraph(xml, parsed);
    graphViews.set(parsed, view);
  }
  return view;
}
export type TriggerGraph = ReturnType<typeof graph>;
function trigger(xml: string, name: string) {
  const g = graph(xml);
  const split = name.indexOf("::"),
    scope = split < 0 ? undefined : name.slice(0, split),
    lookup = split < 0 ? name : name.slice(split + 2);
  const matches = g.elements.filter(
    (e) =>
      e.type === "Trigger" &&
      (scope === undefined || e.library === scope) &&
      (e.id === lookup ||
        e.node.childIds.some((id) => {
          const n = g.parsed.nodes[id];
          return (
            n.tag === "Identifier" &&
            decodeXmlValue(xml.slice(n.startTagEnd, n.endTagStart)) === lookup
          );
        })),
  );
  if (matches.length !== 1) throw new Error(`TRIGGER_NOT_UNIQUE: ${name} (${matches.length})`);
  return { ...matches[0], offset: matches[0].node.start };
}

export { key, graph, trigger };
