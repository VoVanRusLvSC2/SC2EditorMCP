import { prepareBatch } from "./mutationPreflight.js";
import type { DataNativeFieldSpec } from "./types.js";
import { CatalogObjectIndex } from "./catalogIndex.js";
import { DataTiming } from "./timing.js";
import { catalogProvenance as provenance } from "./catalogSupport.js";
import { componentListWithGameData, gameDataIndexWithCatalog } from "./catalogRegistration.js";
import { createHash } from "node:crypto";
import { selectorAlias } from "./referenceEdits.js";
import path from "node:path";
import { scanXml } from "../../core/xmlScanner.js";
import { DataDocument, referenceSchema } from "./document.js";
import { validateDataDocuments } from "./validator.js";
import { partitionExistingDataErrors } from "./validationBaseline.js";
import {
  validateDataAuthoring,
  DataAuthoringError,
  type DataAuthoringVerdict,
} from "./authoringValidation.js";
import type { DataOperation, DataValidationReport } from "./types.js";
import type { DataWorkspace } from "./workspace.js";
export type BatchDataChangesRequest = {
  changes: Array<{ file: string; operations: DataOperation[] }>;
  componentListFile?: string;
  gameDataIndexFile?: string;
  dryRun?: boolean;
  stage?: boolean;
  backup?: boolean;
  expectedSha256?: Record<string, string>;
  preserveExistingErrors?: { reason: string };
};

interface BatchDataChangesServices {
  workspace: DataWorkspace["workspace"];
  extraRoots: DataWorkspace["extraRoots"];
  catalog: DataWorkspace["catalog"];
  externalStringReferences: DataWorkspace["externalStringReferences"];
  references: DataWorkspace["references"];
  schema: DataWorkspace["schema"];
  resolveAuthoringReferences: DataWorkspace["resolveAuthoringReferences"];
}
export async function batchDataChanges(
  services: BatchDataChangesServices,
  request: BatchDataChangesRequest,
) {
  const timing = new DataTiming();
  return services.workspace.withReadSet(async () => {
    const { targets, component, index, files, futureAliases } = prepareBatch(
      services.workspace,
      services.extraRoots,
      request,
    );
    const aliases = new Map<string, { file: string; key: string; id: string }>(),
      applied: Array<{ file: string; op: string; target: string }> = [];
    let verdicts: Array<{ file: string; authoring: DataAuthoringVerdict }> = [],
      validation: DataValidationReport | undefined;
    let validationDelta:
      | {
          reason: string;
          retainedErrors: DataValidationReport["diagnostics"];
          blockingErrors: DataValidationReport["diagnostics"];
        }
      | undefined;
    const transaction = await services.workspace.applyRawTransaction(
      files,
      async (sources) => {
        const next = new Map(sources),
          original = new Map(
            targets.map((file) => [
              file,
              sources.get(file)
                ? new DataDocument(sources.get(file)!, file)
                : DataDocument.create(file),
            ]),
          ),
          docs = new Map(
            targets.map((file) => [
              file,
              sources.get(file)
                ? new DataDocument(sources.get(file)!, file)
                : DataDocument.create(file),
            ]),
          );
        const resolveAlias = (value: string) =>
          value.startsWith("@")
            ? (aliases.get(value.slice(1))?.id ??
              futureAliases.get(value.slice(1)) ??
              (() => {
                throw new Error("DATA_BATCH_ALIAS_UNKNOWN: " + value);
              })())
            : value;
        const resolveFields = (fields: DataNativeFieldSpec[]): DataNativeFieldSpec[] =>
          fields.map((f) => ({
            ...f,
            value: typeof f.value === "string" ? resolveAlias(f.value) : f.value,
            link: f.link ? resolveAlias(f.link) : undefined,
            children: f.children ? resolveFields(f.children) : undefined,
          }));
        for (let i = 0; i < request.changes.length; i++) {
          const file = targets[i],
            doc = docs.get(file)!;
          for (const operation of request.changes[i].operations) {
            const selector =
              "object" in operation
                ? selectorAlias(
                    operation.object,
                    new Map(
                      [...aliases]
                        .filter(([, v]) => v.file === file)
                        .map(([name, v]) => [name, v.key]),
                    ),
                  )
                : undefined;
            let target: string;
            switch (operation.op) {
              case "object.create": {
                const node = doc.createObject(operation.ctype, operation.id, {
                  ...operation,
                  fields: operation.fields ? resolveFields(operation.fields) : undefined,
                });
                target = doc.objectKey(node);
                break;
              }
              case "object.clone": {
                const node = doc.cloneObject(selector!, operation.id, operation.parent);
                target = doc.objectKey(node);
                break;
              }
              case "object.setParent":
                doc.setParent(
                  selector!,
                  operation.parent ? resolveAlias(operation.parent) : undefined,
                );
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "object.setType": {
                const previous = doc.objectKey(doc.resolve(selector!));
                target = doc.objectKey(doc.setType(selector!, operation.ctype));
                for (const [name, value] of aliases)
                  if (value.file === file && value.key === previous)
                    aliases.set(name, { ...value, key: target });
                break;
              }
              case "object.setAttribute":
                doc.setObjectAttribute(selector!, operation.attribute, operation.value);
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "object.removeAttribute":
                doc.removeObjectAttribute(selector!, operation.attribute);
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "field.set":
                doc.setField(
                  selector!,
                  operation.path,
                  "value",
                  typeof operation.value === "string"
                    ? resolveAlias(operation.value)
                    : operation.value,
                );
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "field.setLink":
                doc.setField(selector!, operation.path, "Link", resolveAlias(operation.link));
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "field.setAttribute":
                doc.setField(
                  selector!,
                  operation.path,
                  operation.attribute,
                  typeof operation.value === "string"
                    ? resolveAlias(operation.value)
                    : operation.value,
                );
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "field.removeAttribute":
                doc.removeFieldAttribute(selector!, operation.path, operation.attribute);
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "field.remove":
                doc.removeField(selector!, operation.path);
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "array.append":
                doc.appendArray(selector!, operation.path, {
                  ...operation,
                  value:
                    typeof operation.value === "string"
                      ? resolveAlias(operation.value)
                      : operation.value,
                  link: operation.link ? resolveAlias(operation.link) : undefined,
                });
                target = doc.objectKey(doc.resolve(selector!));
                break;
              case "native.add":
                doc.addNative(selector!, operation.parentPath, resolveFields([operation.field])[0]);
                target = doc.objectKey(doc.resolve(selector!));
                break;
              default:
                throw new Error("DATA_BATCH_OPERATION_UNSUPPORTED: " + operation.op);
            }
            if ("as" in operation && operation.as) {
              if (aliases.has(operation.as))
                throw new Error("DATA_BATCH_ALIAS_DUPLICATE: " + operation.as);
              const object = doc.resolve(target);
              aliases.set(operation.as, { file, key: target, id: object.attrs.id });
            }
            applied.push({ file, op: operation.op, target });
          }
          next.set(file, doc.source);
        }
        next.set(component, componentListWithGameData(next.get(component) ?? ""));
        let include = next.get(index) ?? "";
        for (const file of targets) include = gameDataIndexWithCatalog(include, file);
        next.set(index, include);
        const records = await timing.measure("catalog", () => services.catalog(next));
        for (const file of targets)
          if (!records.some((r) => r.layer === "workspace" && r.file === file))
            records.push({
              file,
              absolute: services.workspace.resolveUserPath(file),
              layer: "workspace",
              provenance: ["workspace"],
              document: docs.get(file)!,
            });
        const objectIndex = timing.run("index", () => new CatalogObjectIndex(records));
        let external: ReadonlyMap<string, ReadonlySet<string>> = await timing.measure(
          "externalStrings",
          () => services.externalStringReferences(),
        );
        const check = () =>
          referenceSchema.withPinnedReads(() => {
            const references = timing.run("references", () =>
              services.references(records, "workspace", objectIndex),
            );
            const validation = timing.run("validation", () =>
              validateDataDocuments(
                targets[0],
                records,
                services.schema,
                references,
                external,
                objectIndex,
              ),
            );
            const verdicts = timing.run("authoring", () =>
              targets.map((file) => ({
                file,
                authoring: validateDataAuthoring(
                  file,
                  original.get(file)!,
                  docs.get(file)!,
                  records,
                  records.issues,
                  external,
                  objectIndex,
                ),
              })),
            );
            return { validation, verdicts };
          });
        let checked = check();
        const resolved = await services.resolveAuthoringReferences(
          checked.verdicts.map((v) => v.authoring),
          external,
        );
        if (resolved !== external) {
          external = resolved;
          checked = check();
        }
        validation = checked.validation;
        verdicts = checked.verdicts;
        await timing.measure("schemaGuards", async () => {
          for (const source of referenceSchema.sources()) {
            const text = await services.workspace.readDependency(source.file);
            if (createHash("sha256").update(text).digest("hex") !== source.sha256)
              throw new Error("STALE_DATA_BATCH_SCHEMA");
          }
        });
        const rejected = verdicts.filter((v) => !v.authoring.accepted);
        if (rejected.length) {
          // Every catalog has already been checked. Retain all findings so a
          // connected graph can be corrected in one review instead of exposing
          // a different failing catalog after each expensive retry.
          const incomplete = rejected.some((v) => v.authoring.completeness === "INCOMPLETE");
          const failed = rejected.some((v) => v.authoring.status === "REJECTED");
          throw new DataAuthoringError({
            ...rejected[0].authoring,
            completeness: incomplete ? "INCOMPLETE" : "COMPLETE",
            status: failed ? "REJECTED" : "INCOMPLETE",
            staticValidation: failed ? "FAIL" : "INCOMPLETE",
            diagnostics: rejected.flatMap((v) => v.authoring.diagnostics),
            scope:
              "All authored catalogs in the atomic Data batch; Editor and runtime not executed",
          });
        }
        let blockingErrors = validation.diagnostics.filter((d) => d.severity === "error");
        if (blockingErrors.length && request.preserveExistingErrors) {
          const beforeRecords = await services.catalog();
          const before = validateDataDocuments(
            targets[0],
            beforeRecords,
            services.schema,
            services.references(beforeRecords, "workspace"),
            external,
          );
          const unchanged = new Set(
            beforeRecords
              .filter(
                (r) =>
                  !targets.includes(r.file) &&
                  records.some(
                    (after) =>
                      after.file === r.file &&
                      after.layer === r.layer &&
                      after.document.source === r.document.source,
                  ),
              )
              .map((r) => r.file),
          );
          const delta = partitionExistingDataErrors(before, validation, unchanged);
          blockingErrors = delta.blocking;
          validationDelta = {
            reason: request.preserveExistingErrors.reason,
            retainedErrors: delta.retained,
            blockingErrors,
          };
        }
        if (blockingErrors.length)
          throw new Error(
            "DATA_BATCH_VALIDATION_FAILED: " +
              blockingErrors
                .slice(0, 5)
                .map((d) => d.code + " " + d.path)
                .join("; "),
          );
        for (const [file, text] of next)
          if (targets.includes(file) || file === component || file === index)
            if (scanXml(text).diagnostics.some((d) => d.severity === "error"))
              throw new Error("DATA_BATCH_XML_INVALID: " + file);
        return next;
      },
      {
        dryRun: request.dryRun ?? true,
        stage: request.stage ?? true,
        backup: request.backup ?? true,
        expectedSha256: request.expectedSha256,
        summary: "Strict multi-catalog Data batch",
      },
    );
    return {
      ...transaction,
      aliases: Object.fromEntries([...aliases].map(([name, v]) => ["@" + name, v])),
      applied,
      validation,
      validationDelta,
      authoring: verdicts,
      editor: "NOT_RUN",
      runtime: "NOT_RUN",
      timing: timing.report(),
    };
  });
}
