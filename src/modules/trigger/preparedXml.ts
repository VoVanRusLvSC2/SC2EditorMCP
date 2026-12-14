import { decodeXmlValue } from "../../core/xmlScanner.js";
import { XmlParseCache } from "../../core/xmlParseCache.js";
const cache = new XmlParseCache();
export const readTriggerXml = (source: string) => cache.read(source);
export const triggerXmlCacheStats = () => cache.stats();

export function inspectGuiVariables(xml: string, library = "") {
  const p = readTriggerXml(xml);
  const libOf = (node: (typeof p.nodes)[number]) => {
    let current = node;
    while (current.parentId !== null) {
      current = p.nodes[current.parentId];
      if (current.tag === "Library") return current.attrs.Id ?? "";
    }
    return p.nodes.find((n) => n.tag === "Standard")?.attrs.Id ?? "";
  };
  return p.nodes
    .filter((n) => n.tag === "Element" && n.attrs.Type === "Variable" && libOf(n) === library)
    .map((n) => {
      const variableType = n.childIds.map((i) => p.nodes[i]).find((c) => c.tag === "VariableType");
      const children = variableType?.childIds.map((i) => p.nodes[i]) ?? [];
      const identifier = n.childIds.map((i) => p.nodes[i]).find((c) => c.tag === "Identifier");
      const owners = p.nodes
        .filter(
          (ref) =>
            ref.tag === "Variable" &&
            ref.attrs.Type === "Variable" &&
            ref.attrs.Id === n.attrs.Id &&
            (ref.attrs.Library ?? libOf(ref)) === library &&
            ref.parentId !== null,
        )
        .map((ref) => p.nodes[ref.parentId!])
        .filter(
          (owner) =>
            owner.tag === "Element" &&
            ["Trigger", "FunctionDef", "Structure"].includes(owner.attrs.Type),
        );
      const valueRef = n.childIds
          .map((i) => p.nodes[i])
          .find((c) => c.tag === "Value" && c.attrs.Type === "Param"),
        initializer = valueRef
          ? p.nodes.find(
              (e) =>
                e.tag === "Element" &&
                e.attrs.Type === "Param" &&
                e.attrs.Id === valueRef.attrs.Id &&
                libOf(e) === (valueRef.attrs.Library ?? library),
            )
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
