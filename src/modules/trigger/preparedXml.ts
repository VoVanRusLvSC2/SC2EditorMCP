import { decodeXmlValue } from "../../core/xmlScanner.js";
import { XmlParseCache } from "../../core/xmlParseCache.js";
const cache = new XmlParseCache();
export const readTriggerXml = (source: string) => cache.read(source);
export const triggerXmlCacheStats = () => cache.stats();

export function inspectGuiVariables(xml: string, library = "") {
  const p = readTriggerXml(xml);
  const standard = p.nodes.find((n) => n.tag === "Standard")?.attrs.Id ?? "";
  const libOf = (node: (typeof p.nodes)[number]) => {
    let current = node;
    while (current.parentId !== null) {
      current = p.nodes[current.parentId];
      if (current.tag === "Library") return current.attrs.Id ?? "";
    }
    return standard;
  };
  // Preserve first-match initializers and repeated owner references in XML order.
  type Node = (typeof p.nodes)[number];
  const ownersById = new Map<string, Node[]>();
  const params = new Map<string, Map<string, Node>>();
  for (const node of p.nodes) {
    if (node.tag === "Element" && node.attrs.Type === "Param") {
      const scope = libOf(node);
      const entries = params.get(scope) ?? new Map<string, Node>();
      if (!entries.has(node.attrs.Id)) entries.set(node.attrs.Id, node);
      params.set(scope, entries);
    }
    if (node.tag !== "Variable" || node.attrs.Type !== "Variable" || node.parentId === null)
      continue;
    const owner = p.nodes[node.parentId];
    if (owner.tag !== "Element" || !["Trigger", "FunctionDef", "Structure"].includes(owner.attrs.Type))
      continue;
    if ((node.attrs.Library ?? libOf(node)) !== library) continue;
    const list = ownersById.get(node.attrs.Id) ?? [];
    list.push(owner);
    ownersById.set(node.attrs.Id, list);
  }
  return p.nodes
    .filter((n) => n.tag === "Element" && n.attrs.Type === "Variable" && libOf(n) === library)
    .map((n) => {
      const variableType = n.childIds.map((i) => p.nodes[i]).find((c) => c.tag === "VariableType");
      const children = variableType?.childIds.map((i) => p.nodes[i]) ?? [];
      const identifier = n.childIds.map((i) => p.nodes[i]).find((c) => c.tag === "Identifier");
      const owners = ownersById.get(n.attrs.Id) ?? [];
      const valueRef = n.childIds
          .map((i) => p.nodes[i])
          .find((c) => c.tag === "Value" && c.attrs.Type === "Param"),
        initializer = valueRef
          ? params.get(valueRef.attrs.Library ?? library)?.get(valueRef.attrs.Id)
          : undefined,
        value = initializer?.childIds.map((i) => p.nodes[i]).find((c) => c.tag === "Value");
      return {
        initialScalar: value
          ? decodeXmlValue(xml.slice(value.startTagEnd, value.endTagStart))
          : undefined,
        id: n.attrs.Id,
        name: identifier
          ? decodeXmlValue(xml.slice(identifier.startTagEnd, identifier.endTagStart))
          : "",
        library,
        type: children.find((c) => c.tag === "Type")?.attrs.Value ?? "",
        gameType: children.find((c) => c.tag === "GameType")?.attrs.Value,
        presetId: children.find((c) => c.tag === "TypeElement")?.attrs.Id,
        ownerIds: owners.map((o) => o.attrs.Id),
        scope: owners.some((o) => o.attrs.Type === "Structure")
          ? ("member" as const)
          : owners.length
            ? ("local" as const)
            : ("global" as const),
        typeElement: children.find((c) => c.tag === "TypeElement")
          ? {
              id: children.find((c) => c.tag === "TypeElement")!.attrs.Id,
              library: children.find((c) => c.tag === "TypeElement")!.attrs.Library ?? library,
              type: children.find((c) => c.tag === "TypeElement")!.attrs.Type as
                "Preset" | "Structure",
            }
          : undefined,
        arraySizes: children
          .filter((c) => c.tag === "ArraySize")
          .map((c) => ({
            dim: Number(c.attrs.Dim),
            value: c.attrs.Value,
            variableId: c.attrs.Id,
            library: c.attrs.Library ?? library,
          })),
        constant: [...children, ...n.childIds.map((i) => p.nodes[i])].some((c) =>
          ["FlagConstant", "FlagConst", "Constant"].includes(c.tag),
        ),
        array: [...children, ...n.childIds.map((i) => p.nodes[i])].some((c) =>
          /Array|Dimension/.test(c.tag),
        ),
      };
    });
}
