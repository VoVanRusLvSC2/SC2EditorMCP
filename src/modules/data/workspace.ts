import { createHash } from "node:crypto";
import path from "node:path";
import { PlanStore } from "../../core/planStore.js";
import { Workspace } from "../../core/workspace.js";
import { StringTableDocument } from "../../core/formats/stringTable.js";
import { type AnimationReader } from "./animationRecipe.js";
import {
  type DataAuthoringReference,
  type DataAuthoringReferenceResolver,
  type DataAuthoringVerdict,
} from "./authoringValidation.js";
import { batchDataChanges, type BatchDataChangesRequest } from "./batchDataChanges.js";
import { cardReviewSummary, reviewCardBinding } from "./cardBindings.js";
import { CatalogObjectIndex } from "./catalogIndex.js";
import { DataCatalogRepository } from "./catalogRepository.js";
import { CatalogSession } from "./catalogSession.js";
import {
  normalizeCatalogPath as normalize,
  catalogProvenance as provenance,
} from "./catalogSupport.js";
import type { CatalogRecord } from "./catalogTypes.js";
import { DataContextQuery } from "./contextQuery.js";
import { DataDocument, referenceSchema } from "./document.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { flattenDataFields, resolveEffectiveData } from "./effectiveData.js";
import { nativeClassObservations } from "./nativeClasses.js";
import { compactDataContext } from "./peek.js";
import { DataReferenceGraph } from "./referenceGraph.js";
import { DataSchemaRegistry } from "./schemaRegistry.js";
import type { DataObject, DataOperation, DataValidationReport } from "./types.js";
import { validateDataDocuments } from "./validator.js";
export {} from "./contextQuery.js";

export { componentListWithGameData, gameDataIndexWithCatalog } from "./catalogRegistration.js";

/** Coordinates catalog loading, dependency resolution, validation and staged edits for Data tools. */
import type * as applyChanges from "./applyChanges.js";
import type * as contextReport from "./contextReport.js";
export class DataWorkspace {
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

  readonly catalogSession = new CatalogSession();
  private readonly catalogRepository: DataCatalogRepository;
  private readonly referenceGraph: DataReferenceGraph;
  get extraRoots() {
    return this.catalogRepository.extraRoots;
  }
  get nativeCatalogFiles() {
    return this.catalogRepository.nativeCatalogFiles;
  }
  set nativeCatalogFiles(files: ReadonlySet<string>) {
    this.catalogRepository.nativeCatalogFiles = files;
  }
  cacheStats() {
    return this.catalogRepository.cacheStats();
  }
  nativePackageProfile(root: string) {
    return this.catalogRepository.nativePackageProfile(root);
  }
  addDependencyRoot(root: string, builtinPackage?: string) {
    this.catalogRepository.addDependencyRoot(root, builtinPackage);
  }
  removeDependencyRoot(root: string) {
    this.catalogRepository.removeDependencyRoot(root);
  }
  async catalog(overrides?: ReadonlyMap<string, string>) {
    await this.dependencyRefresh?.();
    return this.catalogRepository.catalog(overrides);
  }
  private actorIssues(records: CatalogRecord[], preparedIndex?: CatalogObjectIndex) {
    return this.referenceGraph.actorIssues(records, preparedIndex);
  }
  references(
    records: CatalogRecord[],
    scope: "all" | "workspace" = "all",
    preparedIndex?: CatalogObjectIndex,
  ) {
    return this.referenceGraph.references(records, scope, preparedIndex);
  }
  private crossReferences() {
    return this.referenceGraph.crossReferences();
  }

  private plans = new PlanStore<{
    request: Parameters<DataWorkspace["applyTracked"]>[0];
    fingerprint: string;
    schemaSources: Array<{ file: string; sha256: string }>;
  }>(64, 32 * 1024 * 1024, "DATA_PLAN_BYTE_LIMIT");

  constructor(
    readonly workspace: Workspace,
    readonly schema = new DataSchemaRegistry(),
    extraRoots = (process.env.SC2_ASSET_ROOTS ?? "").split(path.delimiter).filter(Boolean),
  ) {
    this.catalogRepository = new DataCatalogRepository(workspace, extraRoots);
    this.referenceGraph = new DataReferenceGraph(workspace);
  }
  dependencyRefresh?: () => Promise<void>;
  animationModelReader?: AnimationReader;
  async open(file = "Base.SC2Data/GameData/UnitData.xml") {
    const raw = await this.workspace.readRaw(file);
    return {
      ...raw,
      document:
        raw.exists || raw.staged
          ? new DataDocument(raw.text, raw.file)
          : DataDocument.create(raw.file),
    };
  }

  async metadataEntry(domain: string, id: string) {
    const records = await this.catalog();
    const matches = [];
    for (const record of records) {
      if (
        record.engineActive === false ||
        (record.layer === "dependency" &&
          record.dependencyAvailability !== "DECLARED_AVAILABLE" &&
          !record.provenance.some((p) => /^core\.sc2mod$/i.test(p)))
      )
        continue;
      if (!record.document.source.includes(id)) continue;
      for (const node of record.document.entries())
        if (node.attrs.id === id && dataDomainFromType(node.tag) === domain)
          matches.push({
            id,
            domain,
            ctype: node.tag,
            parent: node.attrs.parent,
            layer: record.layer,
            file: record.absolute,
            sha256: createHash("sha256").update(record.document.source).digest("hex"),
          });
    }
    return { available: matches.length > 0, matches, coverageIssues: records.issues };
  }
  private async externalStringReferences() {
    const keys = new Set<string>();
    let total = 0,
      count = 0;
    const collect = (text: string) => {
      total += Buffer.byteLength(text);
      if (total > 64 * 1024 * 1024 || ++count > 512) throw Error("DATA_LOCALIZATION_READ_LIMIT");
      for (const e of new StringTableDocument(text).list(undefined, Number.MAX_SAFE_INTEGER))
        keys.add(e.key);
    };
    for (const file of await this.workspace.listStringFiles())
      collect((await this.workspace.readRaw(file)).text);
    for (const root of this.extraRoots) {
      const locales = await this.workspace.readDirectory(
        root,
        "data-locales",
        (e) => e.isDirectory() && /^[a-z]{4}\.SC2Data$/i.test(e.name),
      );
      for (const locale of locales) {
        const folder = path.join(root, locale.name, "LocalizedData");
        const files = await this.workspace
          .readDirectory(
            folder,
            "data-localized-strings",
            (e) => e.isFile() && /Strings\.txt$/i.test(e.name),
          )
          .catch((e: NodeJS.ErrnoException) => {
            if (e.code === "ENOENT") return [];
            throw e;
          });
        for (const file of files)
          collect(await this.workspace.readDependency(path.join(folder, file.name)));
      }
    }
    return new Map<string, ReadonlySet<string>>([
      ["String", keys],
      ["Hotkey", keys],
    ]);
  }

  /** Optional identity evidence supplied only by the owning live document. */
  authoringReferenceResolver?: DataAuthoringReferenceResolver;

  private async resolveAuthoringReferences(
    verdicts: readonly DataAuthoringVerdict[],
    external: ReadonlyMap<string, ReadonlySet<string>>,
  ) {
    if (!this.authoringReferenceResolver) return external;
    const pending = new Map<string, DataAuthoringReference>();
    const identity = ({ domain, id }: DataAuthoringReference) => JSON.stringify([domain, id]);
    for (const verdict of verdicts) {
      for (const { code, reference } of verdict.diagnostics) {
        if (
          !reference ||
          (code !== "DATA_AUTHOR_REFERENCE_MISSING" &&
            code !== "DATA_AUTHOR_REFERENCE_SCOPE_INCOMPLETE")
        )
          continue;
        const entry = { domain: reference.kind, id: reference.value };
        pending.set(identity(entry), entry);
      }
    }
    if (!pending.size) return external;
    const resolved = await this.authoringReferenceResolver([...pending.values()]);
    if (!resolved.length) return external;
    const extended = new Map(external);
    for (const entry of resolved) {
      if (!pending.has(identity(entry))) throw Error("DATA_AUTHOR_REFERENCE_EVIDENCE_MISMATCH");
      extended.set(entry.domain, new Set([...(extended.get(entry.domain) ?? []), entry.id]));
    }
    return extended;
  }

  private projectedFields(fields: DataObject["fields"], needles: string[]): DataObject["fields"] {
    if (!needles.length) return fields;
    const visit = (entries: DataObject["fields"]): DataObject["fields"] =>
      entries.flatMap((field) => {
        const children = visit(field.children);
        const ownMatch = needles.some((needle) => field.path.toLowerCase().includes(needle));
        return ownMatch || children.length ? [{ ...field, children }] : [];
      });
    return visit(fields);
  }

  private boundedFields(fields: DataObject["fields"], max: number) {
    let total = 0,
      remaining = max;
    const visit = (entries: DataObject["fields"]): DataObject["fields"] =>
      entries.flatMap((field) => {
        total++;
        const keep = remaining-- > 0;
        const children = visit(field.children);
        return keep ? [{ ...field, children }] : [];
      });
    const selected = visit(fields);
    return { selected, total, truncated: total > max };
  }

  private async contextPage(args: DataContextQuery, identitiesOnly = false) {
    const records = await this.catalog();
    const requested = args.file ? normalize(args.file) : undefined;
    if (
      requested &&
      !records.some((record) => record.layer === "workspace" && record.file === requested)
    ) {
      const opened = await this.open(requested);
      if (opened.exists || opened.staged)
        records.unshift({
          file: opened.file,
          absolute: opened.absolute,
          layer: "workspace",
          provenance: provenance(opened.absolute),
          document: opened.document,
        });
    }
    const all = records.flatMap((record) =>
      record.document.objects(args.includeRaw ?? false, !identitiesOnly).map((object) => ({
        ...object,
        declarationKey: { file: record.absolute, start: object.declarationKey?.start ?? 0 },
        file: record.file,
        layer: record.layer,
        provenance: record.provenance,
        engineActive: record.engineActive,
        activationMode: record.activationMode,
        dependencyAvailability: record.dependencyAvailability,
        declarationOrder: record.declarationOrder,
        recordKey: `${record.layer}:${record.absolute}`,
      })),
    );
    const ids = new Set((args.ids ?? []).map((value) => value.toLowerCase()));
    const ctypes = new Set((args.ctypes ?? []).map((value) => value.toLowerCase()));
    const domains = new Set((args.domains ?? []).map((value) => value.toLowerCase()));
    const needles = (args.fields ?? []).map((value) => value.toLowerCase());
    const text = args.text?.toLowerCase(),
      parent = args.parent?.toLowerCase();
    const linkReferences = args.link ? this.references(records) : undefined;
    const linkMatches = new Set(
      linkReferences?.filter((r) => r.value === args.link).map((r) => r.file + "\0" + r.object),
    );
    const matchingObjects = all.filter(
      (object) =>
        (!text ||
          object.id?.toLowerCase().includes(text) ||
          object.ctype.toLowerCase().includes(text)) &&
        (!parent || object.parent?.toLowerCase() === parent) &&
        (!args.activeOnly || object.engineActive === true) &&
        (!requested || object.file === requested) &&
        (args.includeDependencies !== false || object.layer === "workspace") &&
        (!ids.size || (object.id && ids.has(object.id.toLowerCase()))) &&
        (!ctypes.size || ctypes.has(object.ctype.toLowerCase())) &&
        (!domains.size || (object.domain && domains.has(object.domain.toLowerCase()))) &&
        (!args.link ||
          linkMatches.has(object.file + "\0" + object.ctype + ":" + object.id) ||
          flattenDataFields([object]).some((field) => field.link === args.link)),
    );
    const offset = args.offset ?? 0,
      limit = args.limit ?? 200;
    const filtered = matchingObjects.slice(offset, offset + limit);
    const parentIndex = new Map<string, (typeof all)[number]>(),
      verifiedParents = new Map<string, (typeof all)[number]>();
    const indexes = {
      defaults: new Map<string, typeof all>(),
      layers: new Map<string, typeof all>(),
    };
    if (args.includeInherited !== false && filtered.length)
      for (const object of all) {
        if (object.engineActive === false) continue;
        if (object.isDefault && !object.id) {
          const list = indexes.defaults.get(object.ctype);
          if (list) list.push(object);
          else indexes.defaults.set(object.ctype, [object]);
        }
        if (object.id) {
          const key = object.domain + "\0" + object.id,
            list = indexes.layers.get(key);
          if (list) list.push(object);
          else indexes.layers.set(key, [object]);
        }
        const key = `${object.domain ?? object.ctype}\0${object.id ?? ""}`;
        if (!parentIndex.has(key)) parentIndex.set(key, object);
        if (object.engineActive === true && !verifiedParents.has(key))
          verifiedParents.set(key, object);
      }
    const objects = filtered.map((object) => {
      const publicObject: Omit<typeof object, "recordKey"> & { recordKey?: string } = { ...object };
      delete publicObject.recordKey;
      const effective =
        args.includeInherited === false
          ? undefined
          : resolveEffectiveData(
              object,
              all,
              object.engineActive === true ? verifiedParents : parentIndex,
              indexes,
            );
      const fieldSummary = this.boundedFields(
        this.projectedFields(object.fields, needles),
        args.includeRaw ? Number.MAX_SAFE_INTEGER : 200,
      );
      const effectiveEntries = effective
        ? Object.entries(effective.fields).filter(
            ([fieldPath]) =>
              !needles.length || needles.some((needle) => fieldPath.toLowerCase().includes(needle)),
          )
        : [];
      return {
        ...publicObject,
        fields: fieldSummary.selected,
        fieldPagination: {
          total: fieldSummary.total,
          truncated: fieldSummary.truncated,
          details: "Select fields in data.context/data.resolve or explicitly includeRaw",
        },
        effective: effective
          ? {
              ...effective,
              fields: Object.fromEntries(
                effectiveEntries.slice(0, args.includeRaw ? Number.MAX_SAFE_INTEGER : 200),
              ),
              fieldPagination: {
                total: effectiveEntries.length,
                truncated: !args.includeRaw && effectiveEntries.length > 200,
                details: "Select fields in data.resolve",
              },
            }
          : undefined,
      };
    });
    const pagination = {
      total: matchingObjects.length,
      offset,
      truncated: offset + limit < matchingObjects.length,
      next: offset + limit < matchingObjects.length ? offset + limit : null,
    };
    return {
      records,
      requested,
      all,
      filtered,
      ids,
      ctypes,
      domains,
      needles,
      linkReferences,
      objects,
      pagination,
    };
  }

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
  async validate(file = "Base.SC2Data/GameData/UnitData.xml"): Promise<DataValidationReport> {
    const records = await this.catalog();
    if (
      !records.some((record) => record.layer === "workspace" && record.file === normalize(file))
    ) {
      const opened = await this.open(file);
      records.unshift({
        file: opened.file,
        absolute: opened.absolute,
        layer: "workspace",
        provenance: ["workspace"],
        document: opened.document,
      });
    }
    return validateDataDocuments(
      normalize(file),
      records,
      this.schema,
      this.references(records, "workspace"),
      await this.externalStringReferences(),
    );
  }
}
