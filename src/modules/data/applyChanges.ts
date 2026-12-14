import { createHash } from "node:crypto";
import path from "node:path";
import { scanXml } from "../../core/xmlScanner.js";
import { visualRecipePreloads } from "./actorRecipes.js";
import { applyAnimationRecipe } from "./animationRecipe.js";
import {
  DataAuthoringError,
  validateDataAuthoring,
  type DataAuthoringVerdict,
} from "./authoringValidation.js";
import { cardReviewSummary } from "./cardBindings.js";
import { CatalogObjectIndex } from "./catalogIndex.js";
import { componentListWithGameData, gameDataIndexWithCatalog } from "./catalogRegistration.js";
import { normalizeCatalogPath as normalize } from "./catalogSupport.js";
import { DataDocument, referenceSchema } from "./document.js";
import { referenceEditFiles } from "./mutationPreflight.js";
import type { CatalogPreload } from "./projectileRecipe.js";
import { applyDataRecipe } from "./recipePlanner.js";
import { applyReferenceEdit, selectorAlias } from "./referenceEdits.js";
import { expandSpellRecipe, spellPreloads } from "./spellRecipe.js";
import { DataTiming } from "./timing.js";
import type { DataOperation, DataValidationReport } from "./types.js";
import { validateDataDocuments } from "./validator.js";
import type { CatalogAccess } from "./catalogAccess.js";
export type ApplyChangesContext = {
  readonly actorIssues: CatalogAccess["actorIssues"];
  readonly animationModelReader: CatalogAccess["animationModelReader"];
  readonly catalog: CatalogAccess["catalog"];
  readonly crossReferences: CatalogAccess["crossReferences"];
  readonly externalStringReferences: CatalogAccess["externalStringReferences"];
  readonly extraRoots: CatalogAccess["extraRoots"];
  readonly nativePackageProfile: CatalogAccess["nativePackageProfile"];
  readonly open: CatalogAccess["open"];
  readonly referenceGraph: CatalogAccess["referenceGraph"];
  readonly references: CatalogAccess["references"];
  readonly resolveAuthoringReferences: CatalogAccess["resolveAuthoringReferences"];
  readonly schema: CatalogAccess["schema"];
  readonly workspace: CatalogAccess["workspace"];
};

export async function applyTracked(
  ctx: ApplyChangesContext,
  initialRequest: {
    file?: string;
    componentListFile?: string;
    gameDataIndexFile?: string;
    referenceFiles?: string[];
    operations: DataOperation[];
    dryRun?: boolean;
    stage?: boolean;
    backup?: boolean;
    validate?: boolean;
    allowInvalid?: boolean;
    expectedSha256?: Record<string, string>;
    authoringPolicy?: "strict" | "compatibility";
  },
) {
  const trackedChangesStage = await prepareTrackedChanges(ctx, initialRequest);
  const {files, request, timing, authoredOperationCount} = trackedChangesStage;
  const {transform, outcome} = trackedTransform(ctx, trackedChangesStage);
  const transaction = await ctx.workspace.applyRawTransaction(
    files,
    transform,
    {
      dryRun: request.dryRun ?? true,
      stage: request.stage ?? true,
      backup: request.backup ?? true,
      expectedSha256: request.expectedSha256,
      summary: `Apply ${request.operations.length} Data operations atomically`,
    },
  );
  const {validation, authoring, aliases, applied, cardReviews} = outcome();
  const nativeMutations = request.operations.reduce(
    (total, operation) =>
      total +
      (operation.op === "recipe.weaponBurn"
        ? 6
        : operation.op === "recipe.unitTextureByVital"
          ? operation.textures.length * 2 + 2
          : 1),
    0,
  );
  return {
    ...transaction,
    applied,
    aliases,
    validation,
    ...(cardReviews.length
      ? { cardReviews: cardReviews.slice(0, 16), cardReviewCount: cardReviews.length }
      : {}),
    authoring: authoring
      ? {
          ...authoring,
          executionPolicy: request.authoringPolicy === "compatibility" ? "COMPATIBILITY" : "STRICT",
        }
      : {
          status: "INCOMPLETE",
          accepted: false,
          parse: "PASS",
          completeness: "INCOMPLETE",
          executionPolicy: "COMPATIBILITY",
          staticValidation: "INCOMPLETE",
          editor: "NOT_RUN",
          runtime: "NOT_RUN",
          diagnostics: [],
          scope: "Authoring validation disabled",
        },
    authoringPolicy: request.authoringPolicy ?? "strict",
    timing: timing.report(),
    referenceCoverage: "PARTIAL",
    referenceScope:
      "Declared XSD XML carriers, supported actor selectors/messages, GUI gamelinks, Objects v27 and supported native Galaxy arguments within configured roots",
    excludedScope: ["Unknown free-text/custom carriers", "Unconfigured external consumers"],
    efficiency: {
      toolCalls: 1,
      authoredOperations: authoredOperationCount,
      operations: request.operations.length,
      nativeMutations,
      files: transaction.files.length,
      includesValidation: request.validate ?? true,
      includesDiff: true,
    },
  };
}

async function prepareTrackedChanges(
  ctx: ApplyChangesContext,
  request: {
    file?: string;
    componentListFile?: string;
    gameDataIndexFile?: string;
    referenceFiles?: string[];
    operations: DataOperation[];
    dryRun?: boolean;
    stage?: boolean;
    backup?: boolean;
    validate?: boolean;
    allowInvalid?: boolean;
    expectedSha256?: Record<string, string>;
    authoringPolicy?: "strict" | "compatibility";
  },) {
  const timing = new DataTiming();
  const authoredOperationCount = request.operations.length;
  const spells = request.operations.filter(
    (o): o is Extract<DataOperation, { op: "recipe.spell" }> => o.op === "recipe.spell",
  );
  const bundlePreloads = spells.flatMap(spellPreloads);
  request = {
    ...request,
    operations: request.operations.flatMap((o) => {
      if (o.op !== "recipe.spell") return [o];
      const { op: _op, ...spell } = o;
      void _op;
      return expandSpellRecipe(spell);
    }),
  };
  const target = ctx.workspace.resolveUserPath(
    request.file ?? "Base.SC2Data/GameData/UnitData.xml",
  );
  if (ctx.extraRoots.some((root) => target === root || target.startsWith(root + path.sep)))
    throw new Error("DATA_DEPENDENCY_READ_ONLY");
  if (!request.operations.length) throw new Error("data.apply requires at least one operation");
  if (request.operations.length > 500) throw new Error("data.apply accepts at most 500 operations");
  const targetFile = normalize(request.file ?? "Base.SC2Data/GameData/UnitData.xml");
  const componentFile = normalize(request.componentListFile ?? "ComponentList.SC2Components");
  const indexFile = normalize(request.gameDataIndexFile ?? "Base.SC2Data/GameData.xml");
  const records = await timing.measure("catalogBefore", () => ctx.catalog());
  const initialIndex = timing.run("indexBefore", () => new CatalogObjectIndex(records));
  const actorRecipeObjects = request.operations.some(
    (o) =>
      o.op === "recipe.unitActor" ||
      o.op === "recipe.effectModel" ||
      o.op === "recipe.instantAbility" ||
      o.op === "recipe.targetAbility" ||
      o.op === "recipe.veterancy",
  )
    ? records
        .filter((r) => r.engineActive !== false)
        .flatMap((r) => initialIndex.objectsFor(r.document))
    : [];
  const cross = await timing.measure("consumerReferences", () => ctx.crossReferences());
  // Incoming-reference preflight is consumed only by rename/delete below.
  // Keep consumer reads/guards for every operation and full final validation.
  const hasReferenceEdits = request.operations.some(
    (operation) => operation.op === "object.rename" || operation.op === "object.delete",
  );
  cross.issues.push(
    ...timing.run("actorCoverage", () =>
      hasReferenceEdits ? ctx.actorIssues(records, initialIndex) : [],
    ),
  );
  const allReferences = [
    ...timing.run("referencesBefore", () =>
      hasReferenceEdits ? ctx.references(records, "all", initialIndex) : [],
    ),
    ...cross.references,
  ];
  for (const schema of referenceSchema.sources()) {
    const source = await ctx.workspace.readDependency(schema.file);
    if (createHash("sha256").update(source).digest("hex") !== schema.sha256)
      throw new Error("STALE_DATA_SCHEMA_TRANSACTION");
  }
  const referenceFiles = await referenceEditFiles(
    request,
    targetFile,
    records,
    cross,
    allReferences,
    () => ctx.open(targetFile),
  );
  const visualRecipes = request.operations.filter(
    (o): o is Extract<DataOperation, { op: "recipe.effectModel" }> => o.op === "recipe.effectModel",
  );
  const hasProjectiles = request.operations.some((o) => o.op === "recipe.projectileEffect");
  const hasUnitCopies = request.operations.some((o) => o.op === "recipe.unitCopy");
  const preloadFile = path.posix.join(path.posix.dirname(componentFile), "Preload.xml");
  const files = ctx.workspace.coupledDraftFiles([
    targetFile,
    componentFile,
    indexFile,
    ...referenceFiles,
    ...(visualRecipes.length || hasProjectiles || hasUnitCopies ? [preloadFile] : []),
  ]);
  if (files.length > 64)
    throw new Error(
      `Atomic Data rename touches ${files.length} files; narrow referenceFiles to at most 61 catalog files`,
    );
  return { ctx, files, bundlePreloads, targetFile, request, records, actorRecipeObjects, cross, referenceFiles, visualRecipes, preloadFile, componentFile, indexFile, timing, initialIndex, authoredOperationCount };
}

function verifyChangedXml(next: Map<string,string>, targetFile:string, componentFile?:string, indexFile?:string) {
      for (const [file, text] of next)
        if (
          file === targetFile ||
          file === componentFile ||
          file === indexFile ||
          /\.xml$/i.test(file) ||
          file === "Triggers" ||
          file === "Objects"
        )
          if (scanXml(text).diagnostics.some((d) => d.severity === "error"))
            throw new Error("DATA_XML_INVALID: " + file);
}

function trackedTransform(ctx:ApplyChangesContext, trackedChangesStage:Awaited<ReturnType<typeof prepareTrackedChanges>>) {
  const { bundlePreloads, targetFile, request, records, actorRecipeObjects, cross, referenceFiles, visualRecipes, preloadFile, componentFile, indexFile, timing, initialIndex } = trackedChangesStage;
  let validation: DataValidationReport | undefined;
  let authoring: DataAuthoringVerdict | undefined;
  let aliases: Record<string, string> = {};
  let applied: Array<{
    index: number;
    op: string;
    target?: string;
    animation?: Awaited<ReturnType<typeof applyAnimationRecipe>>;
  }> = [];
  const cardReviews: Array<{ operation: number; review: ReturnType<typeof cardReviewSummary> }> =
    [];
  async function transform(sources: ReadonlyMap<string,string>) {
      const next = new Map(sources);
      const projectilePreloads: CatalogPreload[] = [...bundlePreloads];
      const originalDocument = sources.get(targetFile)
        ? new DataDocument(sources.get(targetFile)!, targetFile)
        : DataDocument.create(targetFile);
      const document = sources.get(targetFile)
        ? new DataDocument(sources.get(targetFile)!, targetFile)
        : DataDocument.create(targetFile);
      const aliasMap = new Map<string, string>();
      applied = [];
      cardReviews.length = 0;
      for (let index = 0; index < request.operations.length; index++) {
        const operation = request.operations[index];
        let target: string | undefined;
        let animation: (typeof applied)[number]["animation"];
        const recipe = applyDataRecipe(
          {
            workspace: ctx.workspace,
            document,
            records,
            targetFile,
            actorRecipeObjects,
            projectilePreloads,
            index,
            cardReviews,
          },
          operation,
        );
        if (recipe) target = recipe.target;
        else
          switch (operation.op) {
            case "recipe.unitAbilityAnimation": {
              animation = await applyAnimationRecipe({
                workspace: ctx.workspace,
                targetFile,
                records,
                document,
                operation,
                extraRoots: ctx.extraRoots,
                nativePackageProfile: (root) => ctx.nativePackageProfile(root),
                readModels: ctx.animationModelReader,
              });
              target = animation.target;
              break;
            }
            case "object.create": {
              const node = document.createObject(operation.ctype, operation.id, operation);
              target = document.objectKey(node);
              break;
            }
            case "object.clone": {
              const node = document.cloneObject(
                selectorAlias(operation.object, aliasMap),
                operation.id,
                operation.parent,
              );
              target = document.objectKey(node);
              break;
            }
            case "object.rename":
            case "object.delete":
              target = applyReferenceEdit({
                operation,
                aliasMap,
                workspace: ctx.workspace,
                records,
                cross,
                document,
                targetFile,
                next,
                referenceFiles,
                graph: ctx.referenceGraph,
              });
              break;
            case "object.setParent": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.setParent(selector, operation.parent);
              target = document.objectKey(document.resolve(selector));
              break;
            }
            case "object.setType": {
              const selector = selectorAlias(operation.object, aliasMap),
                before = document.objectKey(document.resolve(selector));
              target = document.objectKey(document.setType(selector, operation.ctype));
              for (const [alias, value] of aliasMap)
                if (value === before) aliasMap.set(alias, target);
              break;
            }
            case "object.setAttribute": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.setObjectAttribute(selector, operation.attribute, operation.value);
              target = `${document.objectKey(document.resolve(selector))}@${operation.attribute}`;
              break;
            }
            case "object.removeAttribute": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.removeObjectAttribute(selector, operation.attribute);
              target = `${document.objectKey(document.resolve(selector))}@${operation.attribute}`;
              break;
            }
            case "field.set": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.setField(selector, operation.path, "value", operation.value);
              target = `${document.objectKey(document.resolve(selector))}.${operation.path}`;
              break;
            }
            case "field.setLink": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.setField(selector, operation.path, "Link", operation.link);
              target = `${document.objectKey(document.resolve(selector))}.${operation.path}`;
              break;
            }
            case "field.setAttribute": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.setField(selector, operation.path, operation.attribute, operation.value);
              target = `${document.objectKey(document.resolve(selector))}.${operation.path}@${operation.attribute}`;
              break;
            }
            case "field.removeAttribute": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.removeFieldAttribute(selector, operation.path, operation.attribute);
              target = `${document.objectKey(document.resolve(selector))}.${operation.path}@${operation.attribute}`;
              break;
            }
            case "field.remove": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.removeField(selector, operation.path);
              target = `${document.objectKey(document.resolve(selector))}.${operation.path}`;
              break;
            }
            case "array.append": {
              const selector = selectorAlias(operation.object, aliasMap);
              const added = document.appendArray(selector, operation.path, operation);
              target = `${document.objectKey(document.resolve(selector))}.${added}`;
              break;
            }
            case "native.add": {
              const selector = selectorAlias(operation.object, aliasMap);
              document.addNative(selector, operation.parentPath, operation.field);
              target = `${document.objectKey(document.resolve(selector))}.${operation.field.name}`;
              break;
            }
          }
        if ("as" in operation && operation.as) {
          if (!target) throw new Error(`Operation ${index} did not produce an alias target`);
          const objectTarget = target.split(".", 1)[0];
          aliasMap.set(operation.as, objectTarget);
        }
        applied.push({ index, op: operation.op, target, ...(animation ? { animation } : {}) });
      }
      next.set(targetFile, document.source);
      if (visualRecipes.length || projectilePreloads.length)
        next.set(
          preloadFile,
          visualRecipePreloads(
            sources.get(preloadFile) ?? "",
            document,
            visualRecipes,
            projectilePreloads,
          ),
        );
      next.set(componentFile, componentListWithGameData(next.get(componentFile) ?? ""));
      next.set(indexFile, gameDataIndexWithCatalog(next.get(indexFile) ?? "", targetFile));
      if ((request.validate ?? true) || request.authoringPolicy !== "compatibility") {
        const validationRecords = await timing.measure("catalogAfter", () => ctx.catalog(next));
        if (
          !validationRecords.some(
            (record) => record.layer === "workspace" && record.file === targetFile,
          )
        )
          validationRecords.unshift({
            file: targetFile,
            absolute: ctx.workspace.resolveUserPath(targetFile),
            layer: "workspace",
            provenance: ["workspace"],
            document,
          });
        const external = await timing.measure("externalStrings", () =>
          ctx.externalStringReferences(),
        );
        const check = (confirmed: ReadonlyMap<string, ReadonlySet<string>> = external) =>
          referenceSchema.withPinnedReads(() => {
            const index = timing.run(
              "indexAfter",
              () => new CatalogObjectIndex(validationRecords, initialIndex),
            );
            const refs = timing.run("referencesAfter", () =>
              ctx.references(validationRecords, "workspace", index),
            );
            const validation = timing.run("validation", () =>
              validateDataDocuments(
                targetFile,
                validationRecords,
                ctx.schema,
                refs,
                confirmed === external ? new Map() : confirmed,
                index,
              ),
            );
            const authoring = timing.run("authoring", () =>
              validateDataAuthoring(
                targetFile,
                originalDocument,
                document,
                validationRecords,
                validationRecords.issues,
                confirmed,
                index,
              ),
            );
            return { validation, authoring };
          });
        let checked = check();
        const resolved = await ctx.resolveAuthoringReferences([checked.authoring], external);
        if (resolved !== external) checked = check(resolved);
        validation = checked.validation;
        authoring = checked.authoring;
        enforceDataPolicy(request,authoring,validation);
      }
      verifyChangedXml(next, targetFile, componentFile, indexFile);
      for (const schema of referenceSchema.sources()) {
        const source = await ctx.workspace.readDependency(schema.file);
        if (createHash("sha256").update(source).digest("hex") !== schema.sha256)
          throw new Error("STALE_DATA_SCHEMA_TRANSACTION");
      }
      aliases = Object.fromEntries([...aliasMap].map(([name, value]) => [`@${name}`, value]));
      return next;
  }
  return {transform, outcome: () => ({validation, authoring, aliases, applied, cardReviews})};
}

function enforceDataPolicy(
  request: Parameters<typeof prepareTrackedChanges>[1],
  authoring: DataAuthoringVerdict, validation: DataValidationReport
){
  if (request.authoringPolicy !== "compatibility" && !authoring.accepted)
    throw new DataAuthoringError(authoring);
  if (!validation.valid && !request.allowInvalid)
    throw new Error(
      `Data validation failed with ${validation.errors} error(s): ${validation.diagnostics
        .filter((entry) => entry.severity === "error")
        .slice(0, 5)
        .map((entry) => `${entry.path}: ${entry.message}`)
        .join("; ")}`,
    );
}
