import { createHash } from "node:crypto";
import path from "node:path";

import { Workspace } from "../../core/workspace.js";
import { StringTableDocument } from "../../core/formats/stringTable.js";
import { type AnimationReader } from "./animationRecipe.js";
import { type DataAuthoringReference, type DataAuthoringReferenceResolver, type DataAuthoringVerdict } from "./authoringValidation.js";

import { CatalogObjectIndex } from "./catalogIndex.js";
import { DataCatalogRepository } from "./catalogRepository.js";
import { CatalogSession } from "./catalogSession.js";
import { normalizeCatalogPath as normalize, catalogProvenance as provenance } from "./catalogSupport.js";
import type { CatalogRecord } from "./catalogTypes.js";
import { DataContextQuery } from "./contextQuery.js";
import { DataDocument } from "./document.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { flattenDataFields, resolveEffectiveData } from "./effectiveData.js";

import { DataReferenceGraph } from "./referenceGraph.js";
import { DataSchemaRegistry } from "./schemaRegistry.js";
import type { DataObject, DataValidationReport } from "./types.js";
import { validateDataDocuments } from "./validator.js";

export class CatalogAccess {

  readonly catalogSession = new CatalogSession();
  protected readonly catalogRepository: DataCatalogRepository;
  protected readonly referenceGraph: DataReferenceGraph;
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
  protected actorIssues(records: CatalogRecord[], preparedIndex?: CatalogObjectIndex) {
    return this.referenceGraph.actorIssues(records, preparedIndex);
  }
  references(
    records: CatalogRecord[],
    scope: "all" | "workspace" = "all",
    preparedIndex?: CatalogObjectIndex,
  ) {
    return this.referenceGraph.references(records, scope, preparedIndex);
  }
  protected crossReferences() {
    return this.referenceGraph.crossReferences();
  }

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
  protected async externalStringReferences() {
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

  protected async resolveAuthoringReferences(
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

  protected projectedFields(fields: DataObject["fields"], needles: string[]): DataObject["fields"] {
    if (!needles.length) return fields;
    const visit = (entries: DataObject["fields"]): DataObject["fields"] =>
      entries.flatMap((field) => {
        const children = visit(field.children);
        const ownMatch = needles.some((needle) => field.path.toLowerCase().includes(needle));
        return ownMatch || children.length ? [{ ...field, children }] : [];
      });
    return visit(fields);
  }

  protected boundedFields(fields: DataObject["fields"], max: number) {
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

  protected async contextPage(args: DataContextQuery, identitiesOnly = false) {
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
