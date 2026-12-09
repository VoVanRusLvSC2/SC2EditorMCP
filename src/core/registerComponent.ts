import { decodeXmlValue, scanXml } from "./xmlScanner.js";

/** Return the registered manifest, or undefined when another path already owns this type. */
export function registerComponent(source: string, type: string, value: string): string | undefined {
  const xml = source || "<Components/>";
  const parsed = scanXml(xml);
  const root = parsed.rootIds.length === 1 ? parsed.nodes[parsed.rootIds[0]] : undefined;
  if (root?.tag !== "Components" || parsed.diagnostics.some(d => d.severity === "error"))
    throw Error("UI_COMPONENT_MANIFEST_INVALID");
  const matches = root.childIds.map(id => parsed.nodes[id]).filter(
    node => node.tag === "DataComponent" && node.attrs.Type?.toLowerCase() === type.toLowerCase(),
  );
  if (matches.length) {
    const node = matches[0];
    const current = decodeXmlValue(xml.slice(node.startTagEnd, node.endTagStart)).trim();
    if (matches.length !== 1) throw Error("UI_COMPONENT_REGISTRATION_CONFLICT");
    if (current.replaceAll("\\", "/").toLowerCase() !== value.toLowerCase()) return undefined;
    return xml;
  }
  const text = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const fragment = `<DataComponent Type="${type}">${text}</DataComponent>`;
  if (root.selfClosing)
    return xml.slice(0, root.startTagEnd - 2) + ">" + fragment + "</Components>" + xml.slice(root.end);
  return xml.slice(0, root.endTagStart) + fragment + xml.slice(root.endTagStart);
}
