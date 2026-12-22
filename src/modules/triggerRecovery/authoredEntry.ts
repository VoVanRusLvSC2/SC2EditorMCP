import { GalaxyDocument } from "../../core/formats/galaxyDocument.js";
import { scanXml } from "../../core/xmlScanner.js";
import { serializeAstElement } from "../trigger/ast/codec.js";

const name = "StartupBody";
export const startupCallback = "gf_" + name;
const initFunc = "SC2MCPStart";

/** Separate a standalone authored entry from the entry the GUI compiler owns. */
export function projectAuthoredEntry(doc: GalaxyDocument, source: string) {
  if (doc.includes.length || doc.diagnostics.some((row) => row.severity === "error")) return;
  const entry = doc.symbols.find((row) => row.kind === "function" && row.name === "InitMap");
  if (!entry || entry.signature.replace(/\s/g, "") !== "voidInitMap()") return;
  const refs = doc.tokens.filter((t) => t.value === "InitMap");
  if (
    refs.length !== 1 ||
    doc.tokens.some(
      (t) =>
        [
          name,
          startupCallback,
          initFunc,
          "InitTriggers",
          "InitLibs",
          "InitGlobals",
          "InitCustomScript",
        ].includes(t.value) || t.value === '"InitMap"',
    )
  )
    return;
  const token = refs[0]!;
  return source.slice(0, token.start) + startupCallback + source.slice(token.end);
}

/** Bind the recovered editable GUI action to the native custom-script startup phase. */
export function bindAuthoredEntry(xml: string) {
  const { nodes, diagnostics } = scanXml(xml);
  const document = nodes.find((n) => n.tag === "TriggerData" && n.parentId === null);
  const roots = nodes.filter((n) => n.tag === "Root" && n.parentId === document?.id);
  const callbacks = nodes.filter(
    (n) =>
      n.tag === "Element" &&
      n.parentId === document?.id &&
      n.attrs.Type === "FunctionDef" &&
      n.childIds.some((id) => {
        const child = nodes[id];
        return (
          child.tag === "Identifier" && xml.slice(child.startTagEnd, child.endTagStart) === name
        );
      }) &&
      n.childIds.some((id) => nodes[id].tag === "FlagAction"),
  );
  if (
    diagnostics.some((d) => d.severity === "error") ||
    !document ||
    roots.length !== 1 ||
    roots[0]!.selfClosing ||
    callbacks.length !== 1 ||
    nodes.some((n) => n.tag === "InitFunc")
  )
    throw Error("RECOVERY_STARTUP_CALLBACK_UNRESOLVED");
  const used = new Set(nodes.map((n) => n.attrs.Id?.toUpperCase()));
  let number = 0xa000000f;
  while (used.has(number.toString(16).toUpperCase())) number++;
  const ref = `Type="CustomScript" Id="${number.toString(16).toUpperCase()}"`;
  const registration = serializeAstElement({
    type: "CustomScript",
    id: number.toString(16).toUpperCase(),
    scriptCode: `void ${initFunc} () { ${startupCallback}(); }`,
    initFunc,
  });
  const rootEnd = roots[0]!.endTagStart;
  return (
    xml.slice(0, rootEnd) +
    `<Item ${ref}/>\n` +
    xml.slice(rootEnd, document.endTagStart) +
    registration +
    "\n" +
    xml.slice(document.endTagStart)
  );
}
