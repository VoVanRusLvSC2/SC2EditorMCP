import path from "node:path";
import type { Workspace } from "../../core/workspace.js";
import { decodeXmlValue, scanXml } from "../../core/xmlScanner.js";
import { GalaxyDocument } from "../../core/formats/galaxyDocument.js";

const lookups = {
  UnitFromId: "unit", PointFromId: "point", CameraInfoFromId: "camera", DoodadFromId: "doodad",
} as const;
type ObjectKind = typeof lookups[keyof typeof lookups];
type Reference = { objectId: number; kind: ObjectKind; file: string; offset: number; owner?: string };
const maxMatches = 250;

/** Literal references in the effective map script and GUI. Dynamic IDs and external includes remain unresolved. */
export async function inspectObjectReferences(workspace: Workspace, objectIds: readonly number[], objectFile = "Objects") {
  const directory = path.posix.dirname(workspace.binary.key(objectFile));
  const [galaxy, triggers] = await Promise.all(["MapScript.galaxy","Triggers"]
    .map(file => workspace.readRaw(path.posix.join(directory, file))));
  const wanted = new Set(objectIds), references: Reference[] = [];
  let total = 0, unresolved = 0;
  const record = (row: Reference) => {
    if (!wanted.has(row.objectId)) return;
    total++;
    if (references.length < maxMatches) references.push(row);
  };
  function readGalaxy(source: string, file: string, offset = 0, owner?: string) {
    const doc = new GalaxyDocument(source);
    for (const [name, kind] of Object.entries(lookups)) {
      for (const {token,index} of doc.referencesByName.get(name) ?? []) {
        if (token.kind !== "identifier" || doc.tokens[index + 1]?.value !== "(") continue;
        const arg = doc.tokens[index + 2];
        if (arg?.kind !== "number" || !/^(?:\d+|0x[0-9a-f]+)$/i.test(arg.value)
          || doc.tokens[index + 3]?.value !== ")") { unresolved++; continue; }
        record({ objectId: Number(arg.value), kind, file, offset: offset + token.start, owner });
      }
    }
  }
  if (galaxy.exists || galaxy.staged) readGalaxy(galaxy.text, galaxy.file);
  if (triggers.exists || triggers.staged) {
    const xml = scanXml(triggers.text);
    for (const node of xml.nodes) {
      if (node.tag === "ScriptCode") {
        const owner = node.parentId === null ? undefined : xml.nodes[node.parentId]?.attrs.Id;
        readGalaxy(decodeXmlValue(triggers.text.slice(node.startTagEnd,node.endTagStart)), triggers.file, node.startTagEnd, owner);
      }
      if (node.tag !== "Element" || node.attrs.Type !== "Param") continue;
      const children = node.childIds.map(id=>xml.nodes[id]);
      const kind = children.find(child=>child.tag==="ValueType")?.attrs.Type as ObjectKind | undefined;
      const value = children.find(child=>child.tag==="ValueId")?.attrs.Id;
      if (!kind || !Object.values(lookups).includes(kind) || !value || !/^\d+$/.test(value)) continue;
      record({objectId:Number(value),kind,file:triggers.file,offset:node.start,owner:node.attrs.Id});
    }
  }
  return {
    total,references,truncated:total>references.length,unresolved,
    inspected:[galaxy,triggers].filter(file=>file.exists||file.staged).map(file=>file.file),
    scope:"Literal Galaxy calls and typed GUI literals in this map. External includes and dynamic IDs are not resolved. Custom Script offsets refer to decoded code.",
  };
}

export async function assertNoObjectReferences(workspace: Workspace, objectIds: readonly number[], objectFile: string) {
  if (!objectIds.length) return;
  const { references, total } = await inspectObjectReferences(workspace, objectIds, objectFile);
  if (total) throw Error("PLACEMENT_OBJECT_REFERENCED: " + JSON.stringify({total,references:references.slice(0,8)}));
}
