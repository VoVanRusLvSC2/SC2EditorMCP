import path from "node:path";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { Workspace } from "../../core/workspace.js";

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
// GUI graph IDs are allocated afresh on export. Number only declared local
// elements in definition order. Native library IDs and placement IDs must
// continue to match exactly. Preserve all literal text and ordered actions.
export function missionDigest(parts: Record<string, string>) {
  const xml = parts.Triggers;
  if (!xml || !parts["MapScript.galaxy"]) throw Error("WORLD_HOLD_MISSION_INCOMPLETE");
  const ids = new Map<string, string>();
  for (const m of xml.matchAll(/<Element Type="[^"]+" Id="([0-9A-F]{8})"/g)) {
    if (ids.has(m[1])) throw Error("WORLD_HOLD_DUPLICATE_ELEMENT");
    ids.set(m[1], "#" + ids.size);
  }
  if (!ids.size) throw Error("WORLD_HOLD_MISSION_EMPTY");
  const ref = (s: string) => ids.get(s) ?? s;
  const values = Object.keys(parts)
    .sort()
    .map((key) => {
      const value = parts[key];
      if (key === "Triggers")
        return [
          key,
          value.replace(/<[^>]+>/g, (tag) =>
            tag.includes(' Library="') ? tag : tag.replace(/(?<= Id=")[0-9A-F]{8}(?=")/g, ref),
          ),
        ];
      if (key === "MapScript.galaxy")
        return [key, value.replace(/(?<=StringExternal\("Param\/Value\/)[0-9A-F]{8}(?="\))/g, ref)];
      return [
        key,
        value.replace(
          /^(\uFEFF?[A-Za-z]+\/[A-Za-z]+\/)([0-9A-F]{8})(?==)/gm,
          (_, prefix: string, id: string) => prefix + ref(id),
        ),
      ];
    });
  return {
    elements: ids.size,
    files: Object.keys(parts).length,
    sha256: sha(JSON.stringify(values)),
  };
}

export async function verifyHoldMission(
  workspace: Workspace,
  archive: { audit: string; auditSha256: string },
  revision: string,
) {
  const file = workspace.resolveUserPath(archive.audit);
  const bytes = await fs.readFile(file);
  if (sha(bytes) !== archive.auditSha256) throw Error("WORLD_HOLD_AUDIT_CHANGED");
  const data = JSON.parse(bytes.toString("utf8"));
  if (data.archiveSha256 !== revision || !data.archiveComponentsVerified)
    throw Error("WORLD_HOLD_AUDIT_STALE");
  const parts: Record<string, string> = {};
  for (const name of Object.keys(data.components)) {
    if (
      !/^(?:Triggers|MapScript\.galaxy|[a-zA-Z]{4}\.SC2Data\/LocalizedData\/(?:Game|Trigger)Strings\.txt)$/.test(
        name,
      )
    )
      continue;
    const payload = await fs.readFile(path.join(path.dirname(file), "components", name));
    if (sha(payload) !== data.components[name]) throw Error("WORLD_HOLD_COMPONENT_CHANGED " + name);
    parts[name] = payload.toString("utf8");
  }
  return { ...missionDigest(parts), objects: data.components.Objects as string };
}
