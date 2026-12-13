import type { Workspace } from "../../core/workspace.js";
import type { CatalogRecords } from "./catalogTypes.js";
import type { DataObject, DataObjectSelector, DataOperation } from "./types.js";
import { DataDocument } from "./document.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { galaxyReferences, guiReferences, objectReferences } from "./crossReferences.js";
import type { DataReferenceGraph } from "./referenceGraph.js";

export function selectorAlias(
  selector: DataObjectSelector,
  aliases: Map<string, string>,
): DataObjectSelector {
  if (typeof selector === "string" && selector.startsWith("@")) {
    const value = aliases.get(selector.slice(1));
    if (!value) throw new Error(`Unknown Data operation alias '${selector}'`);
    return value;
  }
  return selector;
}

interface ReferenceEdit {
  operation: Extract<DataOperation, { op: "object.rename" | "object.delete" }>;
  aliasMap: Map<string, string>;
  workspace: Pick<Workspace, "resolveUserPath">;
  records: CatalogRecords;
  cross: Awaited<ReturnType<DataReferenceGraph["crossReferences"]>>;
  document: DataDocument;
  targetFile: string;
  next: Map<string, string>;
  referenceFiles: ReadonlySet<string>;
  graph: Pick<DataReferenceGraph, "referenceTokenResolver" | "references" | "actorIssues">;
}

// Rename and delete see all earlier edits in this transaction, including consumer files.
function candidateGraph({
  records,
  document,
  targetFile,
  next,
  cross,
  workspace,
  graph,
}: ReferenceEdit) {
  const live = records.map((record) =>
    record.layer === "workspace"
      ? {
          ...record,
          document:
            record.file === targetFile
              ? document
              : next.has(record.file)
                ? new DataDocument(next.get(record.file)!, record.file)
                : record.document,
        }
      : record,
  );
  if (!live.some((r) => r.layer === "workspace" && r.file === targetFile))
    live.push({
      file: targetFile,
      absolute: workspace.resolveUserPath(targetFile),
      layer: "workspace",
      provenance: ["workspace"],
      document,
    });
  const refs = [...graph.references(live), ...cross.references.filter((r) => !next.has(r.file))];
  for (const [file, text] of next) {
    const result = /\.galaxy$/i.test(file)
      ? galaxyReferences(file, text)
      : file === "Triggers"
        ? guiReferences(file, text)
        : file === "Objects"
          ? objectReferences(file, text)
          : undefined;
    if (result) refs.push(...result.references);
  }
  return { references: refs, issues: graph.actorIssues(live) };
}

export function applyReferenceEdit(input: ReferenceEdit): string {
  const { operation, aliasMap, records, cross, document, targetFile, next, referenceFiles, graph } =
    input;
  const referenceTokens = (objects: DataObject[], ctype: string, id?: string) =>
    graph.referenceTokenResolver(objects)(ctype, id);
  const live = candidateGraph(input),
    currentReferences = live.references;
  let target: string;
  switch (operation.op) {
    case "object.rename": {
      const selector = selectorAlias(operation.object, aliasMap);
      const before = document.resolve(selector);
      const beforeId = before.attrs.id;
      if (!beforeId) throw new Error(`Cannot rename ${document.objectKey(before)} without id`);
      if (
        records.issues.length ||
        currentReferences.some(
          (ref) =>
            ref.resolution === "unknown" &&
            (!ref.targetDomain || ref.targetDomain === dataDomainFromType(before.tag)),
        )
      )
        throw new Error("DATA_REFERENCE_COVERAGE_UNKNOWN");
      if (
        [...cross.issues, ...live.issues].some(
          (issue) => !issue.targetDomain || issue.targetDomain === dataDomainFromType(before.tag),
        )
      )
        throw new Error("DATA_REFERENCE_COVERAGE_UNKNOWN");
      if (
        currentReferences.some(
          (ref) =>
            ref.value === beforeId &&
            (!ref.targetDomain || ref.targetDomain === dataDomainFromType(before.tag)) &&
            ref.rewritePolicy === "readOnly",
        )
      )
        throw new Error("DATA_REFERENCE_REWRITE_UNSUPPORTED: inherited token context");
      const externalIncoming = currentReferences.filter(
        (ref) =>
          ref.file !== targetFile &&
          ref.value === beforeId &&
          (!ref.targetDomain || ref.targetDomain === dataDomainFromType(before.tag)),
      );
      if (externalIncoming.length && !operation.updateReferences)
        throw new Error("Data object has incoming reference(s); set updateReferences=true");
      if (externalIncoming.some((ref) => !referenceFiles.has(ref.file)))
        throw new Error("DATA_REFERENCE_BATCH_SCOPE_UNRESOLVED");
      if (
        cross.references.some(
          (ref) =>
            ref.value === beforeId &&
            ref.targetDomain === dataDomainFromType(before.tag) &&
            ref.rewrite === "readOnly",
        )
      )
        throw new Error("DATA_REFERENCE_REWRITE_UNSUPPORTED");
      const internalIncoming = currentReferences
        .filter((r) => r.file === targetFile)
        .filter(
          (reference) =>
            reference.value === beforeId &&
            (!reference.targetDomain ||
              reference.targetDomain === dataDomainFromType(before.tag)) &&
            reference.object !== document.objectKey(before),
        );
      if (internalIncoming.length && !operation.updateReferences)
        throw new Error(
          `Data object '${beforeId}' has ${internalIncoming.length} incoming reference(s); set updateReferences=true`,
        );
      const candidateDomains = new Set([
        ...records
          .flatMap((record) => record.document.objects())
          .filter((object) => object.id === beforeId)
          .map((object) => object.domain ?? object.ctype),
        ...document
          .objects()
          .filter((object) => object.id === beforeId)
          .map((object) => object.domain ?? object.ctype),
      ]);
      const hasLinkReferences =
        internalIncoming.some((reference) => reference.carrier === "Link") ||
        currentReferences.some(
          (reference) => reference.value === beforeId && reference.carrier === "Link",
        );
      if (operation.updateReferences && hasLinkReferences && candidateDomains.size > 1)
        throw new Error(
          `Cannot safely rename ambiguous catalog id '${beforeId}': native Link references exist and the id occurs in ${candidateDomains.size} domains`,
        );
      const result = document.renameObject(selector, operation.newId);
      if (operation.updateReferences) {
        document.patchReferences(result.oldId, operation.newId, result.domain, true, (entry) =>
          referenceTokens(
            [
              ...records.filter((r) => r.file !== targetFile).flatMap((r) => r.document.objects()),
              ...document.objects(),
            ],
            entry.tag,
            entry.attrs.id,
          ),
        );
        for (const file of referenceFiles) {
          if (file === targetFile) continue;
          const currentExternal = /\.galaxy$/i.test(file)
            ? galaxyReferences(file, next.get(file)!).references
            : file === "Triggers"
              ? guiReferences(file, next.get(file)!).references
              : file === "Objects"
                ? objectReferences(file, next.get(file)!).references
                : [];
          const external = currentExternal.filter(
            (ref) => ref.value === result.oldId && ref.targetDomain === result.domain,
          );
          if (external.length) {
            let text = next.get(file)!;
            for (const ref of external.sort((a, b) => b.sourceSpan!.start - a.sourceSpan!.start)) {
              const span = ref.sourceSpan!;
              const replacement =
                ref.rewrite === "galaxyLiteral"
                  ? JSON.stringify(operation.newId)
                  : operation.newId
                      .replaceAll("&", "&amp;")
                      .replaceAll("<", "&lt;")
                      .replaceAll('"', "&quot;")
                      .replaceAll("'", "&apos;");
              text = text.slice(0, span.start) + replacement + text.slice(span.end);
            }
            next.set(file, text);
            continue;
          }
          const referenced = new DataDocument(next.get(file) ?? "", file);
          referenced.patchReferences(result.oldId, operation.newId, result.domain, true, (entry) =>
            referenceTokens(
              [
                ...records.filter((r) => r.file !== file).flatMap((r) => r.document.objects()),
                ...referenced.objects(),
              ],
              entry.tag,
              entry.attrs.id,
            ),
          );
          next.set(file, referenced.source);
        }
      }
      target = `${result.ctype}:${operation.newId}`;
      for (const [alias, value] of aliasMap)
        if (value === `${result.ctype}:${result.oldId}`) aliasMap.set(alias, target);
      return target;
    }
    case "object.delete": {
      const selector = selectorAlias(operation.object, aliasMap);
      const node = document.resolve(selector);
      target = document.objectKey(node);
      if (
        records.issues.length ||
        currentReferences.some(
          (ref) =>
            ref.resolution === "unknown" &&
            (!ref.targetDomain || ref.targetDomain === dataDomainFromType(node.tag)),
        )
      )
        throw new Error("DATA_REFERENCE_COVERAGE_UNKNOWN");
      if (
        [...cross.issues, ...live.issues].some(
          (issue) => !issue.targetDomain || issue.targetDomain === dataDomainFromType(node.tag),
        )
      )
        throw new Error("DATA_REFERENCE_COVERAGE_UNKNOWN");
      const externalIncoming = currentReferences.filter(
        (ref) =>
          ref.file !== targetFile &&
          ref.value === node.attrs.id &&
          (!ref.targetDomain || ref.targetDomain === dataDomainFromType(node.tag)),
      );
      if (externalIncoming.length && !operation.force)
        throw new Error("Data object has incoming reference(s); delete blocked");
      const id = node.attrs.id;
      const incoming = id
        ? currentReferences
            .filter((r) => r.file === targetFile)
            .filter(
              (reference) =>
                reference.value === id &&
                (!reference.targetDomain ||
                  reference.targetDomain === dataDomainFromType(node.tag)) &&
                reference.object !== target,
            )
        : [];
      if (incoming.length && !operation.force)
        throw new Error(
          `Data object '${id}' has ${incoming.length} incoming reference(s); delete is blocked unless force=true`,
        );
      document.removeObject(selector);
      return target;
    }
  }
}
