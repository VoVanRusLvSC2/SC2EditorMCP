import { inspectArchive, readPlacementComponent } from "../../archive/archiveAdapter.js";
import { PlacementDocument } from "../../core/formats/placementDocument.js";
import { scanPlacedObjectReferences } from "../../core/formats/placedObjectReferences.js";
import { scanXml } from "../../core/xmlScanner.js";

type Candidate = {
  layer: "Units" | "Doodads";
  type: string;
  x: number;
  y: number;
  owner?: number;
};

type Components = { Objects: string; Triggers?: string; "MapScript.galaxy"?: string };

async function savedComponents(archive: string): Promise<Components> {
  const { entries } = await inspectArchive(archive);
  const documents: Partial<Components> = {};
  for (const file of ["Objects", "Triggers", "MapScript.galaxy"] as const) {
    const matches = entries.filter((entry) => entry.name.toLowerCase() === file.toLowerCase());
    if (!matches.length) continue;
    if (matches.length !== 1 || matches[0].locale !== 0 || matches[0].size > 16 * 1024 * 1024)
      throw Error("Unsupported archive member");
    const bytes = await readPlacementComponent(archive, file);
    if (bytes.length !== matches[0].size) throw Error("Archive component changed");
    documents[file] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  if (!documents.Objects) throw Error("Missing Objects");
  return { ...documents, Objects: documents.Objects };
}

export function savedPlacementReferences(target: Candidate, files: Components) {
  const objects = new PlacementDocument(files.Objects).list();
  const matches = objects.filter((object) => {
    const [x, y] = (object.position ?? "").split(",").map(Number);
    return (
      object.kind === (target.layer === "Units" ? "ObjectUnit" : "ObjectDoodad") &&
      object.catalogId === target.type &&
      x === target.x &&
      y === target.y &&
      (target.owner === undefined || Number(object.attributes.Player ?? 0) === target.owner)
    );
  });
  const ids = matches.flatMap(({ id }) => (id === undefined ? [] : [id]));
  const source = (file: keyof Components) => ({
    file,
    text: files[file] ?? "",
    exists: files[file] !== undefined,
  });
  const references = scanPlacedObjectReferences(
    ids,
    source("MapScript.galaxy"),
    source("Triggers"),
  );
  const validGui =
    files.Triggers === undefined ||
    !scanXml(files.Triggers).diagnostics.some((d) => d.severity === "error");
  const unique =
    matches.length === 1 && ids.length === 1 && objects.filter((o) => o.id === ids[0]).length === 1;
  return { unique, validGui, ...references };
}

/** A row key cannot identify a serialized object. Never use it to look up script references. */
export async function guardPlacementDeletion(
  archive: string,
  target: Candidate,
  dirty: boolean,
  acknowledged: boolean,
  load = savedComponents,
) {
  let result: ReturnType<typeof savedPlacementReferences> | undefined;
  try {
    result = savedPlacementReferences(target, await load(archive));
  } catch {
    // Older, unreadable or ambiguous archives cannot provide proof of absence.
  }
  if (result?.total)
    throw Error(
      "LIVE_PLACEMENT_OBJECT_REFERENCED: " + JSON.stringify(result.references.slice(0, 5)),
    );
  const reason = !result
    ? "archive_unreadable"
    : !result.unique
      ? "unresolved_identity"
      : !result.validGui
        ? "invalid_gui"
        : result.unresolved
          ? "dynamic_ids"
          : dirty
            ? "unsaved_edits"
            : undefined;
  if (reason && !acknowledged)
    throw Error(
      "LIVE_PLACEMENT_REFERENCES_UNVERIFIED: " +
        reason +
        ". Inspect GUI, Galaxy and unsaved changes. Only after manual review use a fresh snapshot with acknowledgeUncheckedReferences=true.",
    );
  return {
    referenceSafety: reason ? "not_checked" : "saved_literals_checked",
    referenceReview: {
      reason,
      inspected: result?.inspected ?? [],
      acknowledged,
      externalIncludesChecked: false,
      unsavedChecked: false,
    },
  };
}
