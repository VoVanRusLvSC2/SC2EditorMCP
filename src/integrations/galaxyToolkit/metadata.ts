import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Workspace } from "../../core/workspace.js";
import type { GalaxyResourceReference } from "../../modules/script/resourceReferences.js";
import { GalaxyToolkitRuntime, toolkitRevision } from "./runtime.js";

interface Archive {
  findFiles(pattern: string[]): Promise<string[]>;
  getDependencyList(): Promise<string[]>;
}
interface XmlNode {
  tag?: string;
  start: number;
  children: XmlNode[];
  getAttributeValue(name: string): string;
}
interface DataDeclaration {
  ctype: string;
  id: string;
  uri: string;
  position: { line: number; character: number };
}
interface Catalog {
  docCount: number;
  update(
    doc: {
      uri: string;
      lineCount: number;
      getText(range: {
        start: { line: number; character: number };
        end: { character: number };
      }): string;
    },
    archive: Archive,
  ): void;
  findEntryByName(domain: number, id: string): Iterable<DataDeclaration>;
}
interface TriggerElement {
  id: string;
  name?: string;
  libId?: string;
  textKey(kind: string): string;
  returnType?: { galaxyType?: string };
  getParameters?(): Array<
    | {
        name?: string;
        id: string;
        galaxyType?: string;
        type?: { gameType?: string };
      }
    | undefined
  >;
}
interface TriggerContainer {
  getElements(): ReadonlyMap<string, TriggerElement>;
}
interface TriggerStore extends TriggerContainer {
  getLibraries(): ReadonlyMap<string, TriggerContainer>;
}
interface StringFile extends Map<string, string> {
  read(source: string): void;
}
interface TextStore {
  merge(file: StringFile): void;
  text(key: string): string | undefined;
}
interface Request {
  locale: string;
  limit: number;
  data?: { domain: string; id: string };
  textKey?: string;
  trigger?: string;
}
export interface Frame {
  path: string;
  file: string;
  offset: number;
}
export interface XmlCatalogMatch {
  id: string;
  type: string;
  file: string;
  offset: number;
  evidence: "toolkit-xml";
}

const resourcePath = (file: string) => file.replaceAll("\\", "/");
const catalogPath = /(?:^|\/)GameData\/.+\.xml$/i;
const libraryPath = /\.(TriggerLib|SC2Lib)$/i;
const stringPath = /^(?:.*\/)?([a-z]{2}[A-Z]{2})\.SC2Data\/LocalizedData\/([^/]+Strings)\.txt$/i;
const normalizedLocale = (locale: string) =>
  locale.slice(0, 2).toLowerCase() + locale.slice(2).toUpperCase();

function indexFrames(root: XmlNode, file: string, index: Map<string, Frame[]>) {
  const desc = path.posix.basename(file).replace(/\.(SC2|Storm)Layout$/i, "");
  const pending = [{ node: root, prefix: desc }];
  while (pending.length) {
    const { node, prefix } = pending.pop()!;
    const name = node.tag === "Frame" ? node.getAttributeValue("name") : "";
    const fullPath = name ? prefix + "/" + name : prefix;
    if (name) {
      const row = { path: fullPath, file, offset: node.start };
      for (const key of new Set([fullPath, fullPath.slice(desc.length + 1)])) {
        const matches = index.get(key) ?? [];
        matches.push(row);
        index.set(key, matches);
      }
    }
    for (const child of node.children) pending.push({ node: child, prefix: fullPath });
  }
}

export async function auditToolkitMetadata(
  runtime: GalaxyToolkitRuntime,
  workspace: Workspace,
  request: Request,
  scriptReferences: readonly GalaxyResourceReference[],
) {
  const mods = await runtime.load<{ SC2Archive: new (name: null, directory: string) => Archive }>(
    "mod",
    ["SC2Archive"],
  );
  if (!mods) return undefined;
  const [xml, data, trigger, strings] = await Promise.all([
    runtime.load<{ parse(source: string): { root: XmlNode } }>("xml", ["parse"]),
    runtime.load<{
      CatalogStore: new () => Catalog;
      S2DataCatalogDomain: Record<string, number | string>;
    }>("data", ["CatalogStore", "S2DataCatalogDomain"]),
    runtime.load<{
      TriggerStore: new () => TriggerStore;
      XMLReader: new (store: TriggerStore) => {
        load(source: string): Promise<TriggerStore>;
        loadLibrary(source: string): Promise<TriggerContainer>;
      };
    }>("trigger", ["TriggerStore", "XMLReader"]),
    runtime.load<{
      LocalizationFile: new () => StringFile;
      LocalizationTextStore: new () => TextStore;
    }>("text", ["LocalizationFile", "LocalizationTextStore"]),
  ]);
  if (!xml || !data || !trigger || !strings) return undefined;
  const archive = new mods.SC2Archive(null, workspace.root);
  const [discovered, layouts, stringFiles] = await Promise.all([
    archive.findFiles([
      "Base.SC2Data/GameData/**/*.xml",
      "Triggers",
      "*.{TriggerLib,SC2Lib}",
      "Base.SC2Data/TriggerLibs/**/*.{TriggerLib,SC2Lib}",
    ]),
    workspace.listLayoutFiles(),
    workspace.listStringFiles(),
  ]);
  const catalog = new data.CatalogStore();
  const wantedData = new Map<string, Set<string>>();
  for (const query of [
    ...scriptReferences
      .filter((ref) => ref.kind === "data")
      .map((ref) => ({
        domain: ref.domain,
        id: ref.key,
      })),
    ...(request.data ? [request.data] : []),
  ]) {
    const domains = wantedData.get(query.id) ?? new Set<string>();
    domains.add(query.domain);
    wantedData.set(query.id, domains);
  }
  const xmlCatalog = new Map<string, XmlCatalogMatch[]>();
  const locales = new Map<string, TextStore>();
  const frames = new Map<string, Frame[]>();
  const triggerStores: Array<{ file: string; store: TriggerStore }> = [];
  const catalogFiles = new Map<string, string>();
  const failures: Array<{ file: string; message: string }> = [];
  const scanned = { data: 0, trigger: 0, text: 0, layout: 0 };
  const filePaths = [
    ...discovered.map(resourcePath),
    ...workspace
      .draftFiles()
      .filter(
        (file) => catalogPath.test(file) || libraryPath.test(file) || /^Triggers$/i.test(file),
      ),
    ...layouts,
    ...stringFiles,
  ];
  const files = [...new Map(filePaths.map((file) => [file.toLowerCase(), file])).values()];
  let bytes = 0;
  let skipped = 0;
  for (const [index, file] of files.entries()) {
    if (index >= 128 || bytes >= 12 * 1024 * 1024) {
      skipped += files.length - index;
      break;
    }
    const localeName = file.match(stringPath)?.[1];
    const locale = localeName && normalizedLocale(localeName);
    try {
      if (locale && !["enUS", request.locale].includes(locale)) continue;
      const raw = await workspace.readRaw(file);
      if (!raw.exists && !raw.staged) continue;
      const size = Buffer.byteLength(raw.text);
      if (size > 8 * 1024 * 1024 || bytes + size > 12 * 1024 * 1024) {
        skipped++;
        continue;
      }
      bytes += size;
      if (catalogPath.test(file)) {
        const uri = pathToFileURL(raw.absolute).href;
        const lines = raw.text.split(/\r\n|\r|\n/);
        catalog.update(
          {
            uri,
            lineCount: lines.length,
            getText: (range) =>
              lines[range.start.line]?.slice(range.start.character, range.end.character) ?? "",
          },
          archive,
        );
        catalogFiles.set(uri, file);
        scanned.data++;
        if (wantedData.size) {
          const root = xml.parse(raw.text).root.children[0];
          for (const entry of root?.tag === "Catalog" ? root.children : []) {
            const id = entry.getAttributeValue("id");
            const expected = wantedData.get(id);
            if (!expected || !entry.tag?.startsWith("C")) continue;
            const type = entry.tag.slice(1);
            const parts = type.split(/(?=[A-Z])/);
            let domain = type;
            while (!Object.hasOwn(data.S2DataCatalogDomain, domain) && parts.length > 1) {
              parts.pop();
              domain = parts.join("");
            }
            if (!expected.has(domain)) continue;
            const key = domain + "/" + id;
            const matches = xmlCatalog.get(key) ?? [];
            if (matches.length < request.limit)
              matches.push({ id, type, file, offset: entry.start, evidence: "toolkit-xml" });
            xmlCatalog.set(key, matches);
          }
        }
      } else if (/^Triggers$/i.test(file) || libraryPath.test(file)) {
        const store = new trigger.TriggerStore();
        const reader = new trigger.XMLReader(store);
        const isStandardLibrary =
          libraryPath.test(file) &&
          xml.parse(raw.text).root.children[0]?.children.some((node) => node.tag === "Standard");
        if (isStandardLibrary) await reader.loadLibrary(raw.text);
        else await reader.load(raw.text);
        triggerStores.push({ file, store });
        scanned.trigger++;
      } else if (locale) {
        const layer = new strings.LocalizationFile();
        layer.read(raw.text);
        const store = locales.get(locale) ?? new strings.LocalizationTextStore();
        store.merge(layer);
        locales.set(locale, store);
        scanned.text++;
      } else if (layouts.includes(file)) {
        indexFrames(xml.parse(raw.text).root, file, frames);
        scanned.layout++;
      }
    } catch (error) {
      failures.push({ file, message: error instanceof Error ? error.message : String(error) });
    }
  }
  const lookupData = (domain: string, id: string) => {
    const family = Object.hasOwn(data.S2DataCatalogDomain, domain)
      ? data.S2DataCatalogDomain[domain]
      : undefined;
    if (typeof family !== "number") return [];
    const exact = xmlCatalog.get(domain + "/" + id) ?? [];
    const confirmedFiles = new Set(exact.map((row) => row.file));
    const indexed = [...catalog.findEntryByName(family, id)]
      .map((row) => ({
        id: row.id,
        type: row.ctype,
        file: catalogFiles.get(row.uri),
        position: row.position,
        evidence: "toolkit-catalog" as const,
      }))
      .filter((row) => !row.file || !confirmedFiles.has(row.file));
    return [...exact, ...indexed].slice(0, request.limit);
  };
  const lookupText = (key: string) =>
    [request.locale, ...(request.locale === "enUS" ? [] : ["enUS"])].flatMap((locale) => {
      const value = locales.get(locale)?.text(key);
      return value === undefined ? [] : [{ locale, value: value.slice(0, 2048) }];
    });
  const {triggerKinds,triggerMatches,triggerEntries}=matchTriggerDefinitions(triggerStores,request,lookupText);
  const references = scriptReferences.map((reference) => {
    const key = reference.key.replaceAll("\\", "/");
    const matches =
      reference.kind === "data"
        ? lookupData(reference.domain, reference.key)
        : reference.kind === "text"
          ? lookupText(reference.key)
          : (frames.get(key) ?? []);
    return {
      ...reference,
      status: matches.length ? "local_candidates" : "not_in_local_snapshot",
      matches: matches.slice(0, 3),
    };
  });
  let dependencies: { scope: string; files?: string[] } = { scope: "unavailable" };
  try {
    const info = await workspace.readRaw("DocumentInfo");
    dependencies = info.staged
      ? { scope: "committed snapshot unavailable while DocumentInfo is staged" }
      : {
          scope: "Toolkit directory-level dependency names",
          files: (await archive.getDependencyList()).slice(0, 128),
        };
  } catch (error) {
    failures.push({
      file: "DocumentInfo",
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return {
    status: skipped || failures.length ? "incomplete" : "compared",
    revision: toolkitRevision,
    scope: "local components including staged text; no dependency-wide lookup",
    dependencies,
    scanned,
    skipped,
    failures: failures.slice(0, request.limit),
    failedFiles: failures.length,
    data: {
      indexedFiles: catalog.docCount,
      query: request.data,
      declarations: request.data ? lookupData(request.data.domain, request.data.id) : undefined,
    },
    triggers: {
      kinds: triggerKinds,
      query: request.trigger,
      matches: triggerMatches,
      entries: triggerEntries,
    },
    localization: {
      locale: request.locale,
      locales: [...locales.keys()],
      key: request.textKey,
      values: request.textKey ? lookupText(request.textKey) : undefined,
    },
    references,
  };
}

function matchTriggerDefinitions(triggerStores:{file:string;store:TriggerStore}[], request:Request,
 lookupText:(key:string)=>{locale:string;value:string}[]){
  const triggerEntries = [];
  const triggerKinds: Record<string, number> = {};
  let triggerMatches = 0;
  for (const { file, store } of triggerStores) {
    for (const container of [store, ...store.getLibraries().values()]) {
      for (const element of container.getElements().values()) {
        const kind = element.constructor.name;
        triggerKinds[kind] = (triggerKinds[kind] ?? 0) + 1;
        if (
          !request.trigger ||
          ![element.id, element.name, element.toString()].includes(request.trigger)
        )
          continue;
        triggerMatches++;
        if (triggerEntries.length >= request.limit) continue;
        const key = element.textKey("Name");
        triggerEntries.push({
          file,
          kind,
          id: element.id,
          library: element.libId,
          name: element.name,
          galaxy: element.toString(),
          localizationKey: key,
          localized: lookupText(key),
          returnType: element.returnType?.galaxyType,
          parameters: element
            .getParameters?.()
            .slice(0, 32)
            .map((parameter) =>
              parameter
                ? {
                    id: parameter.id,
                    name: parameter.name,
                    type: parameter.galaxyType,
                    gameLinkDomain: parameter.type?.gameType,
                  }
                : { unresolved: true },
            ),
        });
      }
    }
  }
  return {triggerKinds,triggerMatches,triggerEntries};
}
