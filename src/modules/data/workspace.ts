import { CatalogAccess } from "./catalogAccess.js";
import { createHash } from "node:crypto";

import { PlanStore } from "../../core/planStore.js";

import type { BatchDataChangesRequest } from "./batchDataChanges.js";
import { cardReviewSummary, reviewCardBinding } from "./cardBindings.js";

import { DataContextQuery } from "./contextQuery.js";
import { referenceSchema } from "./document.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { flattenDataFields, resolveEffectiveData } from "./effectiveData.js";
import { nativeClassObservations } from "./nativeClasses.js";
import { compactDataContext } from "./peek.js";

import type { DataOperation } from "./types.js";

export {} from "./contextQuery.js";

export { componentListWithGameData, gameDataIndexWithCatalog } from "./catalogRegistration.js";

/** Coordinates catalog loading, dependency resolution, validation and staged edits for Data tools. */
import type * as applyChanges from "./applyChanges.js";
import type * as contextReport from "./contextReport.js";
export class DataWorkspace extends CatalogAccess {
  private contextReportContext(): contextReport.ContextReportContext {
    return {
      actorIssues: this.actorIssues.bind(this),
      contextPage: this.contextPage.bind(this),
      crossReferences: this.crossReferences.bind(this),
      references: this.references.bind(this),
      schema: this.schema,
      validate: this.validate.bind(this),
    };
  }
  private applyChangesContext(): applyChanges.ApplyChangesContext {
    return {
      actorIssues: this.actorIssues.bind(this),
      animationModelReader: this.animationModelReader,
      catalog: this.catalog.bind(this),
      crossReferences: this.crossReferences.bind(this),
      externalStringReferences: this.externalStringReferences.bind(this),
      extraRoots: this.extraRoots,
      nativePackageProfile: this.nativePackageProfile.bind(this),
      open: this.open.bind(this),
      referenceGraph: this.referenceGraph,
      references: this.references.bind(this),
      resolveAuthoringReferences: this.resolveAuthoringReferences.bind(this),
      schema: this.schema,
      workspace: this.workspace,
    };
  }

  private plans = new PlanStore<{
    request: Parameters<DataWorkspace["applyTracked"]>[0];
    fingerprint: string;
    schemaSources: Array<{ file: string; sha256: string }>;
  }>(64, 32 * 1024 * 1024, "DATA_PLAN_BYTE_LIMIT");

  async peek(
    args: Pick<
      DataContextQuery,
      "text" | "ids" | "domains" | "fields" | "includeDependencies" | "offset" | "limit"
    >,
  ) {
    const includeFields = !!args.fields?.length;
    const { records, objects, pagination } = await this.contextPage(
      {
        ...args,
        includeInherited: includeFields,
        includeReferences: false,
        includeRaw: false,
      },
      !includeFields,
    );
    return compactDataContext(
      {
        objects,
        pagination,
        coverageIssues: records.issues,
        coveragePagination: { total: records.issues.length },
      },
      includeFields,
    );
  }

  /** Same page and inheritance as context, without unrelated diagnostics and consumer scans. */
  async browseObjects(args: Pick<DataContextQuery, "domains" | "ids"> = {}) {
    const { objects } = await this.contextPage({ ...args, limit: 500_000 });
    return objects;
  }

  async context(args: DataContextQuery = {}) {
    return (await import("./contextReport.js")).context(this.contextReportContext(), args);
  }

  async referenceQuery(
    args: {
      id?: string;
      domain?: string;
      direction?: "incoming" | "outgoing" | "both";
      offset?: number;
      limit?: number;
      issueOffset?: number;
      issueLimit?: number;
    } = {},
    snapshot?: Awaited<ReturnType<DataWorkspace["catalog"]>>,
  ) {
    const records = snapshot ?? (await this.catalog());
    const cross = await this.crossReferences();
    const review = this.referenceGraph.review(records);
    cross.issues.push(...review.issues);
    const all = [...review.references, ...cross.references].filter((r) => {
      const incoming =
        (!args.id || r.value === args.id) &&
        (!args.domain || !r.targetDomain || r.targetDomain === args.domain);
      const [ctype, ...parts] = r.object.split(":");
      const outgoing =
        (!args.id || parts.join(":") === args.id) &&
        (!args.domain || dataDomainFromType(ctype) === args.domain);
      return args.direction === "incoming"
        ? incoming
        : args.direction === "outgoing"
          ? outgoing
          : incoming || outgoing;
    });
    const offset = args.offset ?? 0,
      limit = args.limit ?? 100;
    const coverageIssues = [
        ...records.issues,
        ...cross.issues,
        {
          code: "EXTERNAL_CONSUMERS_NOT_INDEXED",
          scope: "Unknown catalog calls and unconfigured external consumers",
        },
      ],
      issueOffset = args.issueOffset ?? 0,
      issueLimit = args.issueLimit ?? 100;
    return {
      schema: referenceSchema.manifest()?.source,
      scope: "Loaded GameData XML, supported Galaxy catalog calls, GUI gamelinks and Objects v27",
      coverage: "PARTIAL",
      issues: structuredClone(coverageIssues.slice(issueOffset, issueOffset + issueLimit)),
      issuePagination: {
        total: coverageIssues.length,
        offset: issueOffset,
        truncated: issueOffset + issueLimit < coverageIssues.length,
        next: issueOffset + issueLimit < coverageIssues.length ? issueOffset + issueLimit : null,
      },
      total: all.length,
      items: structuredClone(all.slice(offset, offset + limit)),
      truncated: offset + limit < all.length,
      next: offset + limit < all.length ? offset + limit : null,
    };
  }

  async resolveFields(args: { id: string; domain: string; fields?: string[] }) {
    const context = await this.context({
      ids: [args.id],
      domains: [args.domain],
      fields: args.fields,
      includeReferences: false,
    });
    return {
      objects: context.objects
        .filter((o) => o.id === args.id && o.domain === args.domain)
        .map((o) => ({
          id: o.id,
          domain: o.domain,
          file: o.file,
          layer: o.layer,
          declarationKey: o.declarationKey,
          effective: o.effective,
        })),
      coverage: "PARTIAL",
      scope:
        "Loaded declarations and available parents; unresolved runtime layer rules remain explicit",
    };
  }

  async query(args: {
    text?: string;
    ids?: string[];
    ctypes?: string[];
    domains?: string[];
    field?: string;
    link?: string;
    parent?: string;
    invalidOnly?: boolean;
    includeDependencies?: boolean;
    offset?: number;
    limit?: number;
  }) {
    const context = await this.context({
      text: args.text,
      parent: args.parent,
      link: args.link,
      offset: args.offset,
      ids: args.ids,
      ctypes: args.ctypes,
      domains: args.domains,
      fields: args.field ? [args.field] : undefined,
      includeDependencies: args.includeDependencies,
      includeReferences: true,
      includeInherited: false,
      limit: args.limit ?? 200,
    });
    const needle = args.text?.toLowerCase();
    const objects = context.objects.filter(
      (object) =>
        (!needle ||
          object.id?.toLowerCase().includes(needle) ||
          object.ctype.toLowerCase().includes(needle)) &&
        (!args.parent || object.parent?.toLowerCase() === args.parent.toLowerCase()) &&
        (!args.link ||
          flattenDataFields([object]).some((field) => field.link === args.link) ||
          context.references?.some(
            (reference) =>
              reference.file === object.file &&
              reference.object === `${object.ctype}:${object.id}` &&
              reference.value === args.link,
          )),
    );
    const diagnostics = args.invalidOnly
      ? (await this.validate()).diagnostics.filter((entry) => entry.severity !== "info")
      : undefined;
    return {
      objects,
      pagination: context.pagination,
      referencePagination: context.referencePagination,
      coverageIssues: context.coverageIssues,
      references: context.references?.filter(
        (reference) => !args.link || reference.value.toLowerCase() === args.link.toLowerCase(),
      ),
      diagnostics,
    };
  }

  async describeType(ctype?: string) {
    const records = await this.catalog();
    const objects = records.flatMap((record) =>
      record.document
        .objects()
        .map((object) => ({ ...object, layer: record.layer, provenance: record.provenance })),
    );
    return {
      ...this.schema.describe(ctype, objects),
      nativeClassObservations: nativeClassObservations(ctype),
    };
  }

  async unitMetrics(
    id: string,
  ): Promise<
    { minerals?: number; vespene?: number; supply?: number; provenance: string[] } | undefined
  > {
    const records = await this.catalog();
    const all = records.flatMap((record) =>
      record.document.objects().map((object) => ({
        ...object,
        file: record.file,
        layer: record.layer,
        provenance: record.provenance,
        engineActive: record.engineActive,
      })),
    );
    const unit = all.find(
      (object) => object.domain === "Unit" && object.id?.toLowerCase() === id.toLowerCase(),
    );
    if (!unit) return undefined;
    const effective = resolveEffectiveData(unit, all);
    const numberAt = (...paths: string[]) => {
      for (const fieldPath of paths) {
        const value = effective.fields[fieldPath]?.value;
        if (value !== undefined && Number.isFinite(Number(value))) return Number(value);
      }
      return undefined;
    };
    return {
      minerals: numberAt("CostResource[Minerals]", "Cost[Minerals]", "Minerals"),
      vespene: numberAt("CostResource[Vespene]", "CostResource[Gas]", "Cost[Vespene]", "Vespene"),
      supply: numberAt("Food", "Supply"),
      provenance: unit.provenance,
    };
  }

  async batch(request: BatchDataChangesRequest) {
    const { batchDataChanges } = await import("./batchDataChanges.js");
    return batchDataChanges(
      {
        workspace: this.workspace,
        extraRoots: this.extraRoots,
        catalog: this.catalog.bind(this),
        externalStringReferences: this.externalStringReferences.bind(this),
        references: this.references.bind(this),
        schema: this.schema,
        resolveAuthoringReferences: this.resolveAuthoringReferences.bind(this),
      },
      request,
    );
  }

  private async planFingerprint() {
    const records = await this.catalog(),
      cross = await this.crossReferences();
    const info = (await this.workspace.readRaw("DocumentInfo")).text;
    const material = {
      roots: this.extraRoots,
      info,
      records: records.map((r) => [
        r.file,
        r.layer,
        r.engineActive,
        r.dependencyAvailability,
        createHash("sha256").update(r.document.source).digest("hex"),
      ]),
      issues: records.issues,
      cross: cross.references.map((r) => [r.file, r.path, r.value, r.targetDomain, r.resolution]),
      consumerFiles: cross.files,
      crossIssues: cross.issues,
      schema: referenceSchema.manifest()?.source,
    };
    return createHash("sha256").update(JSON.stringify(material)).digest("hex");
  }

  async plan(request: Parameters<DataWorkspace["applyTracked"]>[0]) {
    const before = await this.planFingerprint();
    const preview = await this.apply({
      ...request,
      dryRun: true,
      authoringPolicy: "strict",
      validate: true,
      allowInvalid: false,
    });
    const after = await this.planFingerprint();
    if (before !== after) throw new Error("STALE_DATA_PLAN_DURING_PREVIEW");
    const normalized = {
      ...request,
      operations: request.operations.map((op, index) =>
        op.op === "recipe.unitAbilityAnimation"
          ? {
              ...op,
              expectedAssetRevision: preview.applied.find((a) => a.index === index)?.animation
                ?.assetRevision,
            }
          : op,
      ),
      authoringPolicy: "strict" as const,
      validate: true,
      allowInvalid: false,
    };
    const planId = createHash("sha256")
      .update(JSON.stringify({ request: normalized, fingerprint: after, preview: preview.files }))
      .digest("hex");
    this.plans.set(planId, {
      request: normalized,
      fingerprint: after,
      schemaSources: referenceSchema.sources(),
    });

    return {
      planId,
      fingerprint: after,
      files: preview.files,
      applied: preview.applied,
      aliases: preview.aliases,
      validation: preview.validation,
      authoring: preview.authoring,
      ...(preview.cardReviews
        ? { cardReviews: preview.cardReviews, cardReviewCount: preview.cardReviewCount }
        : {}),
      readyToApply: preview.authoring.accepted,
      policy: "strict",
      editor: "NOT_RUN",
      runtime: "NOT_RUN",
    };
  }

  async applyPlan(planId: string, dryRun = true, stage = true) {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error("DATA_PLAN_NOT_FOUND");
    if ((await this.planFingerprint()) !== plan.fingerprint) throw new Error("STALE_DATA_PLAN");
    for (const schema of plan.schemaSources) {
      const source = await this.workspace.readDependency(schema.file);
      if (createHash("sha256").update(source).digest("hex") !== schema.sha256)
        throw new Error("STALE_DATA_PLAN_SCHEMA");
    }
    const result = await this.apply({ ...plan.request, dryRun, stage });
    if (!dryRun) this.plans.delete(planId);
    return { ...result, planId };
  }

  async apply(request: Parameters<DataWorkspace["applyTracked"]>[0]) {
    return this.workspace.withReadSet(() => this.applyTracked(request));
  }
  private async applyTracked(request: {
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
  }) {
    return (await import("./applyChanges.js")).applyTracked(this.applyChangesContext(), request);
  }

  async cardCheck(unit: string, offset = 0, limit = 25) {
    const objects = (await this.catalog())
      .filter((r) => r.engineActive !== false)
      .flatMap((r) => r.document.objects());
    const review = reviewCardBinding(objects, unit),
      { accepted, ...summary } = cardReviewSummary(review);
    return {
      ...summary,
      bindingAccepted: accepted,
      status: !review.layoutResolved
        ? "unverified"
        : review.conflicts.length
          ? "review_required"
          : "no_known_conflicts",
      bindings: review.bindings.slice(offset, offset + limit),
      offset,
      total: review.bindings.length,
      nextOffset: offset + limit < review.bindings.length ? offset + limit : null,
      scope:
        "Known active Unit-parent cards, measured implicit-root/explicit-index overlays. Shared-face/cell findings do not prove simultaneous native visibility or actual user hotkeys; no engine presentation acceptance.",
    };
  }
}
