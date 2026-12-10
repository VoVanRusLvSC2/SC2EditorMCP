// Prepare and verify the XML and strings used for original Trigger Library import and export.
// References are kept with the library that owns them.

import { createHash } from "node:crypto";
import { decodeXmlValue, scanXml } from "../../core/xmlScanner.js";
import type { XmlNode } from "../../core/types.js";
import { registry } from "../trigger/authoring.js";

const encode = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export const libraryLimit = 1024 * 1024;

/** Custom events compiled from typed plans forward the original implicit trigger. */
function implicitEventHelper(source: string, nodes: XmlNode[], root: XmlNode, script: XmlNode) {
  const parent = (node: XmlNode) => node.parentId === null ? undefined : nodes[node.parentId];
  const parts = (node: XmlNode | undefined) => node?.childIds.map(id => nodes[id]) ?? [];
  const local = (node: XmlNode, type: string, id?: string) =>
    node.attrs.Type === type && !!node.attrs.Id && !node.attrs.Library && (id === undefined || node.attrs.Id === id);
  const element = (node: XmlNode | undefined, type: string): node is XmlNode =>
    node?.tag === "Element" && node.parentId === root.id && local(node, type);
  const value = (node: XmlNode) => decodeXmlValue(source.slice(node.startTagEnd, node.endTagStart)).trim();
  const parameter = parent(script);
  if (!element(parameter, "Param") || script.childIds.length || value(script) !== "t") return;
  const children = parts(parameter);
  const formal = children.find(node => node.tag === "ParameterDef" && local(node, "ParamDef"));
  if (!formal || children.length !== 3 || !children.some(node => node.tag === "CustomType" && node.attrs.Type === "trigger"))
    return;
  const declarations = nodes.filter(node => element(node, "ParamDef") && node.attrs.Id === formal.attrs.Id);
  if (declarations.length !== 1) return;
  const declaration = parts(declarations[0]);
  if (!declaration.some(node => node.tag === "Identifier" && value(node) === "mcpTrigger") ||
      !parts(declaration.find(node => node.tag === "ParameterType")).some(node => node.tag === "Type" && node.attrs.Value === "trigger"))
    return;
  const uses = nodes.filter(node => node.tag !== "Element" && local(node, "Param", parameter.attrs.Id));
  if (uses.length !== 1 || uses[0].tag !== "Parameter") return;
  const call = parent(uses[0]);
  if (!element(call, "FunctionCall") || parts(call).find(node => node.tag === "Parameter") !== uses[0]) return;
  const owners = nodes.filter(node => node.tag !== "Element" && local(node, "FunctionCall", call.attrs.Id));
  if (owners.length !== 1 || owners[0].tag !== "FunctionCall") return;
  const owner = parent(owners[0]);
  if (!element(owner, "FunctionDef") || !parts(owner).some(node => node.tag === "FlagEvent")) return;
  const callee = parts(call).find(node => node.tag === "FunctionDef" && local(node, "FunctionDef"));
  if (!callee || !/^[a-f0-9]{8}$/i.test(callee.attrs.Id)) return;
  const helper = nodes.filter(node => element(node, "FunctionDef") && node.attrs.Id === callee.attrs.Id);
  if (helper.length !== 1) return;
  const signature = parts(helper[0]);
  const name = signature.find(node => node.tag === "Identifier");
  const label = signature.find(node => node.tag === "Section");
  const first = signature.find(node => node.tag === "Parameter");
  if (!name || !label || value(label) !== "SC2MCPEventRegistration" || !first || !local(first, "ParamDef", formal.attrs.Id) ||
      !["FlagNative", "FlagAction", "FlagHidden", "FlagNoScriptPrefix"].every(tag => signature.some(node => node.tag === tag)))
    return;
  const core = registry();
  const nativeName = value(name);
  if ((core.definitions ?? core.functions).some(fn => fn.library === "Ntve" && fn.name === nativeName &&
    fn.flags.includes("FlagNative") && fn.flags.includes("FlagEvent"))) return { id: callee.attrs.Id, label };
}

/** Native library transfer embeds display names instead of external TriggerStrings.
 * Only a self-contained map-root graph and the implicit Core library are accepted.
 * Other localization forms refuse before import rather than silently losing text.
 */
export function createTriggerLibrary(source: string, strings: string, name: string) {
  const parsed = scanXml(source);
  const root = parsed.nodes[parsed.rootIds[0]];
  if (
    Buffer.byteLength(source) > libraryLimit ||
    parsed.rootIds.length !== 1 ||
    root?.tag !== "TriggerData" ||
    parsed.diagnostics.some((d) => d.severity === "error")
  )
    throw Error("LIVE_TRIGGER_INVALID_GRAPH");
  const eventHelpers = new Map<string, XmlNode>();
  for (const node of parsed.nodes) {
    if (["Library", "Standard", "CustomScript", "FlagCustomScript"].includes(node.tag) ||
        node.attrs.Type === "CustomScript" || (node.attrs.Library && node.attrs.Library !== "Ntve"))
      throw Error("LIVE_TRIGGER_SELF_CONTAINED_GUI_REQUIRED");
    if (node.tag === "ScriptCode") {
      const helper = implicitEventHelper(source, parsed.nodes, root, node);
      if (!helper) throw Error("LIVE_TRIGGER_SELF_CONTAINED_GUI_REQUIRED");
      eventHelpers.set(helper.id, helper.label);
    }
  }
  const names = new Map<string, string>();
  for (const line of strings.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const equals = line.indexOf("=");
    if (equals < 1) throw Error("LIVE_TRIGGER_STRINGS_INVALID");
    const key = line.slice(0, equals);
    if (!/^[A-Za-z]+\/Name\/[A-Fa-f0-9]{8}$/.test(key))
      throw Error("LIVE_TRIGGER_LOCALIZATION_UNSUPPORTED: " + key);
    if (names.has(key)) throw Error("LIVE_TRIGGER_STRINGS_DUPLICATE");
    names.set(key, line.slice(equals + 1));
  }
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const rootName = parsed.nodes.find((n) => n.parentId === root.id && n.tag === "Name");
  if (rootName) throw Error("LIVE_TRIGGER_LIBRARY_NAME_ALREADY_PRESENT");
  edits.push({
    start: root.startTagEnd,
    end: root.startTagEnd,
    text: "\n<Name>" + encode(name) + "</Name>",
  });
  if (eventHelpers.size) {
    const rootList = parsed.nodes.find(node => node.parentId === root.id && node.tag === "Root");
    if (!rootList) throw Error("LIVE_TRIGGER_EVENT_ROOT_REQUIRED");
    // The marker is generator metadata. The original library format keeps
    // the hidden definition only when it has a Root item and omits Section.
    for (const label of eventHelpers.values()) edits.push({ start: label.start, end: label.end, text: "" });
    for (const id of rootList.childIds) {
      const item = parsed.nodes[id];
      if (item.tag === "Item" && item.attrs.Type === "FunctionDef" && !item.attrs.Library)
        eventHelpers.delete(item.attrs.Id);
    }
    const references = [...eventHelpers.keys()].map(id => `<Item Type="FunctionDef" Id="${id}"/>`).join("");
    if (references) edits.push(rootList.selfClosing
      ? { start: rootList.start, end: rootList.end, text:
        source.slice(rootList.start, rootList.end).replace(/\/\s*>$/, ">") + references + "</Root>" }
      : { start: rootList.endTagStart, end: rootList.endTagStart, text: references });
  }
  for (const node of parsed.nodes.filter((n) => n.tag === "Element")) {
    if (node.selfClosing) throw Error("LIVE_TRIGGER_EMPTY_ELEMENT_UNSUPPORTED");
    const key = node.attrs.Type + "/Name/" + node.attrs.Id;
    const identifier = node.childIds
      .map((id) => parsed.nodes[id])
      .find((n) => n.tag === "Identifier");
    const value =
      names.get(key) ??
      (identifier
        ? decodeXmlValue(source.slice(identifier.startTagEnd, identifier.endTagStart))
        : "");
    names.delete(key);
    if (node.childIds.some((id) => parsed.nodes[id].tag === "Name"))
      throw Error("LIVE_TRIGGER_EMBEDDED_NAME_ALREADY_PRESENT");
    edits.push({
      start: node.startTagEnd,
      end: node.startTagEnd,
      text: "\n<Name>" + encode(value) + "</Name>",
    });
  }
  if (names.size) throw Error("LIVE_TRIGGER_ORPHAN_LOCALIZATION");
  let output = source;
  // Apply insertions backwards so earlier scanner offsets remain valid.
  for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end))
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  if (Buffer.byteLength(output) > libraryLimit) throw Error("LIVE_TRIGGER_LIBRARY_BYTE_LIMIT");
  return output;
}

/** Native serialization reorders definitions and unique scalar metadata. Executable
 * reference lists, IDs, duplicate fields and exact leaf values remain significant. */
export function triggerLibrarySignature(source: string) {
  const parsed = scanXml(source);
  if (
    Buffer.byteLength(source) > libraryLimit ||
    parsed.rootIds.length !== 1 ||
    parsed.nodes[parsed.rootIds[0]]?.tag !== "TriggerData" ||
    parsed.diagnostics.some((d) => d.severity === "error")
  )
    throw Error("LIVE_TRIGGER_LIBRARY_INVALID");
  // Native export may omit a GameType already established by its owner. Keep
  // all candidate domains so ambiguous ownership cannot erase a real change.
  const implicitGameTypes = new Map<string, Set<string>>();
  const addDomain = (id: string, domain: string) => {
    let domains = implicitGameTypes.get(id);
    if (!domains) implicitGameTypes.set(id, (domains = new Set()));
    domains.add(domain);
  };
  for (const owner of parsed.nodes.filter(
    (n) => n.tag === "Element" && n.attrs.Type === "Variable",
  )) {
    const children = owner.childIds.map((id) => parsed.nodes[id]);
    const type = children.find((n) => n.tag === "VariableType");
    const domain = type?.childIds.map((id) => parsed.nodes[id]).find((n) => n.tag === "GameType")
      ?.attrs.Value;
    const value = children.find((n) => n.tag === "Value" && n.attrs.Type === "Param");
    if (domain && value?.attrs.Id) addDomain(value.attrs.Id, domain);
  }
  if (parsed.nodes.some((n) => n.tag === "ValueType" && n.attrs.GameType)) {
    // Resolve Core parameters by definition ID; display names are not unique.
    const core = registry(),
      domains = new Map<string, Set<string>>();
    for (const fn of core.definitions ?? core.functions)
      for (const parameter of fn.parameters)
        if (parameter.type === "gamelink" && parameter.gameType) {
          let set = domains.get(parameter.id);
          if (!set) domains.set(parameter.id, (set = new Set()));
          set.add(parameter.gameType);
        }
    for (const param of parsed.nodes.filter(
      (n) => n.tag === "Element" && n.attrs.Type === "Param",
    )) {
      const def = param.childIds
        .map((id) => parsed.nodes[id])
        .find((n) => n.tag === "ParameterDef" && n.attrs.Library === "Ntve");
      for (const domain of domains.get(def?.attrs.Id ?? "") ?? [])
        addDomain(param.attrs.Id, domain);
    }
  }
  const attrs = (id: number) => {
    const node = parsed.nodes[id],
      parent = node.parentId === null ? undefined : parsed.nodes[node.parentId];
    const domains =
      parent?.tag === "Element" && parent.attrs.Type === "Param"
        ? implicitGameTypes.get(parent.attrs.Id)
        : undefined;
    // Original export omits only this redundant attribute. The owning VariableType
    // or exact Core ParamDef must establish the same single domain; other changes
    // and untyped/wrong domains remain significant.
    const redundant =
      node.tag === "ValueType" &&
      node.attrs.Type === "gamelink" &&
      domains?.size === 1 &&
      domains.has(node.attrs.GameType);
    return Object.entries(node.attrs)
      .filter(([key]) => !redundant || key !== "GameType")
      .sort(([a], [b]) => a.localeCompare(b));
  };
  const render = (id: number): unknown => {
    const node = parsed.nodes[id],
      values: unknown[] = [];
    if (!node.childIds.length) {
      let value = node.selfClosing ? "" :
        decodeXmlValue(source.slice(node.startTagEnd, node.endTagStart)).replaceAll("\r\n", "\n");
      if (node.tag === "ScriptCode" && value.trim() === "t" && node.parentId !== null &&
          parsed.nodes[node.parentId].childIds.some(child => parsed.nodes[child].tag === "CustomType" && parsed.nodes[child].attrs.Type === "trigger"))
        value = "t";
      return [
        node.tag,
        attrs(id),
        value,
      ];
    }
    let children = node.childIds;
    if (node.tag === "TriggerData") {
      const definitions = children.filter((id) => parsed.nodes[id].tag === "Element");
      const key = (id: number) => parsed.nodes[id].attrs.Type + ":" + parsed.nodes[id].attrs.Id;
      if (new Set(definitions.map(key)).size !== definitions.length)
        throw Error("LIVE_TRIGGER_DUPLICATE_DEFINITION");
      children = [
        ...children.filter((id) => parsed.nodes[id].tag !== "Element"),
        ...definitions.sort((a, b) => key(a).localeCompare(key(b))),
      ];
    }
    if (node.tag === "Element") {
      const scalarTags = new Set(["Name", "Identifier", "ValueType", "Value"]);
      if (node.attrs.Type === "Param") {
        const arrayStart = children.findIndex(child => parsed.nodes[child].tag === "Array");
        const memberId = children[children.length - 1];
        const member = parsed.nodes[memberId];
        if (arrayStart > 0 && arrayStart < children.length - 1 &&
            parsed.nodes[children[arrayStart - 1]].tag === "Variable" &&
            member.tag === "StructMember" && member.attrs.Type === "Param" && member.attrs.Id) {
          const indexes = children.slice(arrayStart, -1);
          // The Editor writes the member before the contiguous base indexes.
          // Their order and all reference IDs remain part of the signature.
          if (indexes.every(id => {
            const index = parsed.nodes[id];
            return index.tag === "Array" && index.attrs.Type === "Param" && index.attrs.Id;
          })) children = [...children.slice(0, arrayStart), memberId, ...indexes];
        }
      }
      if (node.attrs.Type === "Param" && children.some(child => parsed.nodes[child].tag === "CustomType" && parsed.nodes[child].attrs.Type === "trigger")) {
        scalarTags.add("ParameterDef");
      }
      if (node.attrs.Type === "FunctionDef" && children.some(child => ["FlagEvent", "FlagAction"].includes(parsed.nodes[child].tag))) {
        for (const tag of ["FlagAction", "FlagNative", "FlagHidden", "FlagNoScriptPrefix"]) scalarTags.add(tag);
        children = children.filter(child => {
          const item = parsed.nodes[child];
          if (item.tag !== "ReturnType" || item.childIds.length !== 1 || Object.keys(item.attrs).length) return true;
          const value = parsed.nodes[item.childIds[0]];
          return value.tag !== "Type" || value.attrs.Value !== "void" || Object.keys(value.attrs).length !== 1 || !value.selfClosing;
        });
      }
      const metadata = children.filter((id) => scalarTags.has(parsed.nodes[id].tag));
      if (new Set(metadata.map((id) => parsed.nodes[id].tag)).size === metadata.length)
        children = [
          ...metadata.sort((a, b) => parsed.nodes[a].tag.localeCompare(parsed.nodes[b].tag)),
          ...children.filter((id) => !scalarTags.has(parsed.nodes[id].tag)),
        ];
    }
    // Source gaps carry comments/formatting, not graph fields. Keep non-whitespace
    // gaps in original order, then canonicalize only the explicitly known groups.
    let cursor = node.startTagEnd;
    for (const childId of node.childIds) {
      const child = parsed.nodes[childId],
        text = decodeXmlValue(source.slice(cursor, child.start)).trim();
      if (text) values.push(text);
      cursor = child.end;
    }
    if (!node.selfClosing) {
      const tail = decodeXmlValue(source.slice(cursor, node.endTagStart)).trim();
      if (tail) values.push(tail);
    }
    values.push(...children.map(render));
    return [node.tag, attrs(id), values];
  };
  return createHash("sha256")
    .update(JSON.stringify(render(parsed.rootIds[0])))
    .digest("hex");
}
