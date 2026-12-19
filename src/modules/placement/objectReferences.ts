import path from "node:path";
import type { Workspace } from "../../core/workspace.js";
import { scanPlacedObjectReferences } from "../../core/formats/placedObjectReferences.js";

/** Literal references in the effective map script and GUI. Dynamic IDs and external includes remain unresolved. */
export async function inspectObjectReferences(
  workspace: Workspace,
  objectIds: readonly number[],
  objectFile = "Objects",
) {
  const directory = path.posix.dirname(workspace.binary.key(objectFile));
  const [galaxy, triggers] = await Promise.all(
    ["MapScript.galaxy", "Triggers"].map((file) =>
      workspace.readRaw(path.posix.join(directory, file)),
    ),
  );
  return scanPlacedObjectReferences(objectIds, galaxy, triggers);
}

export async function assertNoObjectReferences(
  workspace: Workspace,
  objectIds: readonly number[],
  objectFile: string,
) {
  if (!objectIds.length) return;
  const { references, total } = await inspectObjectReferences(workspace, objectIds, objectFile);
  if (total)
    throw Error(
      "PLACEMENT_OBJECT_REFERENCED: " +
        JSON.stringify({ total, references: references.slice(0, 8) }),
    );
}
