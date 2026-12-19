import { scanXml } from "../xmlScanner.js";
import type { XmlNode } from "../types.js";
/** Blizzard <?token?> declarations are data, never executable instructions. */
export function modelTokens(text: string, node: XmlNode) {
  const tokens: Record<string, string> = {};
  for (const [name, value] of Object.entries(node.attrs))
    if (!["id", "parent", "default"].includes(name)) tokens[name.toLowerCase()] = value;
  for (const m of text.slice(node.start, node.end).matchAll(/<\?token\b([\s\S]*?)\?>/g)) {
    const p = scanXml("<Token " + m[1] + "/>");
    if (p.diagnostics.some((d) => d.severity === "error"))
      throw new Error("CUTSCENE_MODEL_TOKEN_XML");
    const attrs = p.nodes[0]?.attrs;
    if (attrs?.id && attrs.value !== undefined) tokens[attrs.id.toLowerCase()] = attrs.value;
  }
  return tokens;
}
