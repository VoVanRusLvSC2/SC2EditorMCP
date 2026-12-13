import path from "node:path";
import type { Workspace } from "../../core/workspace.js";
import { normalizeCatalogPath as normalize } from "./catalogSupport.js";
import type { DataOperation, DataReference } from "./types.js";
import type { CatalogRecords } from "./catalogTypes.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { referenceSchema, type DataDocument } from "./document.js";
import type { CrossReference, CrossIssue } from "./crossReferences.js";

export function prepareBatch(
  workspace: Workspace,
  roots: readonly string[],
  request: {
    changes: { file: string; operations: DataOperation[] }[];
    componentListFile?: string;
    gameDataIndexFile?: string;
  },
) {
  if (!request.changes.length || request.changes.length > 48)
    throw new Error("DATA_BATCH_FILE_LIMIT");
  if (request.changes.reduce((n, c) => n + c.operations.length, 0) > 1000)
    throw new Error("DATA_BATCH_OPERATION_LIMIT");
  const targets = request.changes.map((c) => normalize(c.file));
  for (const target of targets) {
    const absolute = workspace.resolveUserPath(target);
    if (roots.some((root) => absolute === root || absolute.startsWith(root + path.sep)))
      throw new Error("DATA_DEPENDENCY_READ_ONLY");
  }
  if (new Set(targets).size !== targets.length) throw new Error("DATA_BATCH_DUPLICATE_FILE");
  for (const target of targets)
    if (!/(?:^|\/)GameData\/[^/]+\.xml$/i.test(target))
      throw new Error("DATA_BATCH_CATALOG_PATH_REQUIRED: " + target);
  const component = normalize(request.componentListFile ?? "ComponentList.SC2Components"),
    index = normalize(request.gameDataIndexFile ?? "Base.SC2Data/GameData.xml");
  const files = workspace.coupledDraftFiles([...targets, component, index]);
  if (files.length > 64) throw new Error("DATA_BATCH_FILE_LIMIT");
  const futureAliases = new Map<string, string>();
  for (const group of request.changes)
    for (const op of group.operations)
      if ("as" in op && op.as) {
        if (futureAliases.has(op.as)) throw new Error("DATA_BATCH_ALIAS_DUPLICATE: " + op.as);
        if (op.op === "object.create" || op.op === "object.clone") futureAliases.set(op.as, op.id);
      }

  return { targets, component, index, files, futureAliases };
}

export async function referenceEditFiles(
  request: { referenceFiles?: string[]; operations: DataOperation[] },
  targetFile: string,
  records: CatalogRecords,
  cross: { issues: CrossIssue[]; references: CrossReference[] },
  allReferences: DataReference[],
  open: () => Promise<{ document: DataDocument }>,
) {
  const referenceFiles = new Set((request.referenceFiles ?? []).map(normalize));
  for (const operation of request.operations) {
    if (operation.op !== "object.rename" && operation.op !== "object.delete") continue;
    if (typeof operation.object === "string" && operation.object.startsWith("@")) continue;
    const opened = await open();
    const node = opened.document.resolve(operation.object);
    const oldId = node.attrs.id;
    if (!oldId) continue;
    const domain = dataDomainFromType(node.tag);
    if (!referenceSchema.manifest()) throw new Error("DATA_SCHEMA_UNAVAILABLE");
    if (
      allReferences.some(
        (ref) => ref.resolution === "unknown" && (!ref.targetDomain || ref.targetDomain === domain),
      )
    )
      throw new Error(
        "DATA_REFERENCE_COVERAGE_UNKNOWN: unresolved token reference in affected domain",
      );
    if (records.issues.length)
      throw new Error(
        "DATA_REFERENCE_COVERAGE_UNKNOWN: unreadable or malformed catalog: " +
          records.issues[0].file,
      );
    if (cross.issues.some((issue) => !issue.targetDomain || issue.targetDomain === domain))
      throw new Error("DATA_REFERENCE_COVERAGE_UNKNOWN: dynamic consumer in affected domain");
    if (
      operation.op === "object.rename" &&
      allReferences.some(
        (ref) =>
          ref.value === oldId &&
          (!ref.targetDomain || ref.targetDomain === domain) &&
          ref.rewritePolicy === "readOnly",
      )
    )
      throw new Error(
        "DATA_REFERENCE_REWRITE_UNSUPPORTED: inherited token context requires local field materialization",
      );
    if (
      cross.references.some(
        (ref) => ref.value === oldId && ref.targetDomain === domain && ref.rewrite === "readOnly",
      ) &&
      operation.op === "object.rename"
    )
      throw new Error("DATA_REFERENCE_REWRITE_UNSUPPORTED: computed or embedded script consumer");
    const incoming = allReferences.filter(
      (reference) =>
        reference.value === oldId &&
        (!reference.targetDomain || reference.targetDomain === dataDomainFromType(node.tag)) &&
        reference.file !== targetFile,
    );
    if (incoming.length && operation.op === "object.rename" && !operation.updateReferences)
      throw new Error(
        `Data object '${oldId}' has ${incoming.length} incoming reference(s); set updateReferences=true`,
      );
    if (incoming.length && operation.op === "object.delete" && !operation.force)
      throw new Error(
        `Data object '${oldId}' has ${incoming.length} incoming reference(s); delete is blocked unless force=true`,
      );
    if (operation.op === "object.rename" && operation.updateReferences)
      for (const reference of incoming)
        if (
          records.some(
            (record) => record.layer === "workspace" && record.file === reference.file,
          ) ||
          cross.references.some((ref) => ref.file === reference.file)
        )
          referenceFiles.add(reference.file);
  }

  return referenceFiles;
}
