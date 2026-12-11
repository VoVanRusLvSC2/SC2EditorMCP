import type { ParsedXml, XmlNode } from "../../core/types.js";

// Built-in NativeLib IDs, verified against the bundled authoring registry in tests.
export const nativeLabels = {
  General: "00000002", Timer: "00000004", Player: "00000006", Unit: "00000007",
  Trigger: "00000008", Game: "00000009", Condition: "00000010", Event: "00000017",
  Action: "00000018", Camera: "00000025", UI: "00000026", AI: "00000027",
  Cinematics: "00000033", Objective: "00000035", Dialog: "00000038",
  Variable: "CE915C5A", Function: "29920330", Ability: "196A8DD2",
} as const;

type Label = keyof typeof nativeLabels;
const folderRoles = new Map<string, Label>([
  ["MAIN", "Trigger"], ["INITIALIZATION", "Trigger"], ["MISSION STATE", "Variable"],
  ["VARIABLES", "Variable"], ["BRIEFING", "UI"], ["RADIO", "UI"], ["UI", "UI"],
  ["OBJECTIVE", "Objective"], ["MAIN OBJECTIVES", "Objective"], ["OBJECTIVES", "Objective"],
  ["FUNCTIONS", "Function"], ["GAMEPLAY", "Game"], ["CINEMATIC", "Cinematics"],
  ["CINEMATICS", "Cinematics"], ["CAMERAS", "Camera"], ["DIALOGS", "Dialog"],
  ["TIMERS", "Timer"], ["PLAYERS", "Player"], ["UNITS", "Unit"], ["HEROES", "Unit"],
  ["ABILITIES", "Ability"], ["AI", "AI"], ["WAVES", "AI"],
]);

/** The nearest named role wins. Generic function folders retain the declaration's own kind. */
export function defaultLabel(path: string, kind?: Label) {
  for (const part of path.toUpperCase().split("/").reverse()) {
    const role = folderRoles.get(part);
    if (role) return labelXml(role === "Function" && kind ? kind : role);
  }
  return labelXml(kind ?? "General");
}

function labelXml(role: Label) {
  return `<Label Type="Label" Library="Ntve" Id="${nativeLabels[role]}"/>`;
}

/** Apply metadata to the requested nodes in one pass, preserving existing labels and call sites. */
export function labelOrganizedItems(
  xml: string,
  parsed: ParsedXml,
  targets: Map<XmlNode, string>,
) {
  const patches = [];
  for (const [node, path] of targets) {
    const children = node.childIds.map(id => parsed.nodes[id]);
    if (children.some(child => child.tag === "Label" || child.tag === "FlagNative")) continue;
    const identifier = children.find(child => child.tag === "Identifier");
    const has = (tag: string) => children.some(child => child.tag === tag);
    let kind: Label | undefined;
    if (node.attrs.Type === "FunctionDef") {
      if (has("FlagCondition")) kind = "Condition";
      else if (has("FlagEvent")) kind = "Event";
      else if (has("FlagAction")) kind = "Action";
      else kind = "Function";
    }
    const label = defaultLabel(path, kind);
    const start = identifier?.end ?? node.startTagEnd;
    if (node.selfClosing) {
      const open = xml.slice(node.start, node.startTagEnd).replace(/\/\s*>$/, ">");
      patches.push({ start: node.start, end: node.end, text: open + label + "</Element>" });
    } else {
      patches.push({ start, end: start, text: label });
    }
  }
  const chunks: string[] = [];
  let cursor = 0;
  for (const patch of patches.sort((a, b) => a.start - b.start)) {
    chunks.push(xml.slice(cursor, patch.start), patch.text);
    cursor = patch.end;
  }
  return chunks.join("") + xml.slice(cursor);
}
