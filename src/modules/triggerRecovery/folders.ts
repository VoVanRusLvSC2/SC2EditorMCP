import * as z from "zod/v4";
import type { ParsedXml } from "../../core/types.js";
import { decodeXmlValue } from "../../core/xmlScanner.js";
import type { StringTableDocument } from "../../core/formats/stringTable.js";
import { folderPath, type OrganizationArgs } from "../trigger/organization.js";

export const roots = ["FUNCTIONS", "MAIN", "GAMEPLAY", "OBJECTIVE", "CINEMATIC"];
export const assignmentSchema = z
  .object({
    library: z.string().max(128).default(""),
    type: z.enum(["Trigger", "FunctionDef", "Variable", "Preset", "Structure", "Comment"]),
    name: z.string().min(1).max(256),
    folder: folderPath.refine((folder) => roots.includes(folder.split("/")[0])),
  })
  .strict();

type Assignment = z.output<typeof assignmentSchema>;
const key = (library: string, type: string, name: string) => JSON.stringify([library, type, name]);

export function resolveFolderAssignments(
  xml: string,
  parsed: ParsedXml,
  labels: StringTableDocument,
  folders: readonly Assignment[],
) {
  const groups = new Map<string, NonNullable<OrganizationArgs["assignments"]>>();
  if (!folders.length) return groups;
  const wantedTypes = new Set<string>(folders.map((row) => row.type));
  const wanted = new Set(folders.map((row) => key(row.library, row.type, row.name)));
  const matches = new Map<string, string | null>();
  for (const node of parsed.nodes) {
    const { Type: type, Id: id } = node.attrs;
    if (node.tag !== "Element" || !wantedTypes.has(type) || node.parentId === null) continue;
    const owner = parsed.nodes[node.parentId];
    if (owner.tag !== "TriggerData" && !(owner.tag === "Library" && owner.attrs.Id)) continue;
    const library = owner.tag === "Library" ? owner.attrs.Id : "";
    const identifier = node.childIds
      .map((i) => parsed.nodes[i])
      .find((child) => child.tag === "Identifier");
    const localized = labels.get(type + "/Name/" + (library ? "lib_" + library + "_" : "") + id);
    const aliases = new Set([
      id,
      localized?.value,
      identifier && decodeXmlValue(xml.slice(identifier.startTagEnd, identifier.endTagStart)),
    ]);
    for (const name of aliases) {
      if (!name) continue;
      const alias = key(library, type, name);
      if (wanted.has(alias)) matches.set(alias, matches.has(alias) ? null : id);
    }
  }

  const assigned = new Set<string>();
  for (const row of folders) {
    const id = matches.get(key(row.library, row.type, row.name));
    if (id == null) throw Error("RECOVERY_FOLDER_OWNER_UNRESOLVED: " + row.name);
    const owner = key(row.library, row.type, id);
    if (assigned.has(owner)) throw Error("RECOVERY_FOLDER_OWNER_DUPLICATE: " + row.name);
    assigned.add(owner);
    const members = groups.get(row.library) ?? [];
    members.push({ type: row.type, id, folder: row.folder });
    groups.set(row.library, members);
  }
  return groups;
}
