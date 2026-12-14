import { organizeTriggerXml, ensureTriggerFolder } from "./organization.js";
import {
  renderCalls,
  registry,
  registryDigest,
  registrySourceDigest,
  digest,
  encode,
  type GuiRequest,
  type GuiText,
  validateGuiRequestSize,
  withGuiFunctions,
} from "./authoring.js";
import { triggerPlanSchema } from "./schemas.js";
import { nativeGuiProfile } from "./nativeProfile.js";
import { declareVariables } from "./variables.js";
import { declareGuiTypes } from "./declarations.js";
import { declareFunctions, populateFunctions } from "./functions.js";
import { planLinks, planLocalizedText } from "./planInputs.js";
import { randomBytes } from "node:crypto";
import type { XmlNode } from "../../core/types.js";
import { key, graph, trigger } from "./guiGraph.js";
export type { TriggerGraph } from "./guiGraph.js";
import type { TriggerLibraries } from "./libraries.js";
import type { GuiCatalogContext } from "./catalogContext.js";
import type { Workspace } from "../../core/workspace.js";
import type { PlanStore } from "../../core/planStore.js";
import type { localizedNames } from "./labelTables.js";

export interface GuiTriggerPlan {
  before: string;
  xml: string;
  schema: string;
  schemaFile: string;
  root: string;
  strings: Map<string, string>;
  stringRevisions: Map<string, string>;
  catalogRevision?: string;
  objectsRevision?: string;
  regionsRevision?: string;
  libraryRevision?: string;
  needsCatalogs?: boolean;
}

interface PlanGuiTriggersServices {
  workspace: Workspace;
  libraries: Pick<TriggerLibraries, "context">;
  registryFile: string;
  guiCatalogContext?: GuiCatalogContext;
  catalogRevision(values?: Array<{ domain: string; id: string }>): Promise<string>;
  localizedNames(): ReturnType<typeof localizedNames>;
  nameKey(type: string, library: string, id: string): string;
  stringFiles(): Promise<string[]>;
  plans: Pick<PlanStore<GuiTriggerPlan>, "set">;
}
export async function planGuiTriggers(services: PlanGuiTriggersServices, request: GuiRequest) {
  validateGuiRequestSize(request);
  request = triggerPlanSchema.parse(request);
  const { gamelinks, objectsRevision, regionsRevision } = await planLinks(
    services.workspace,
    request,
  );
  const libraryContext = await services.libraries.context(
      registry(services.registryFile),
      gamelinks.length > 0 && !services.guiCatalogContext,
    ),
    schema = libraryContext.registry;
  const catalogRevision = gamelinks.length ? await services.catalogRevision(gamelinks) : undefined;
  const before = (await services.workspace.readRaw("Triggers")).text;
  const { xml, target, names, texts, declared, headers, userTypes } = await composeTriggerXml(
    services,
    request,
    before,
    schema,
  );
  const result = graph(xml);
  for (const e of result.elements)
    for (const r of result.refs(e))
      if (r.library === e.library && !result.byKey.has(r.key))
        throw new Error("GUI_PLAN_DANGLING_REFERENCE: " + r.key);
  const { strings, stringRevisions } = await planLocalizedText(
    services.workspace,
    request.stringFiles ?? (names.length ? await services.stringFiles() : []),
    names,
    texts,
  );
  const planId = randomBytes(16).toString("hex");
  services.plans.set(planId, {
    before: digest(before),
    xml,
    schema: registryDigest(registry(services.registryFile)),
    schemaFile: registrySourceDigest(services.registryFile),
    root: services.workspace.root,
    strings,
    stringRevisions,
    catalogRevision,
    objectsRevision,
    regionsRevision,
    libraryRevision: libraryContext.revision,
    needsCatalogs: gamelinks.length > 0 && !services.guiCatalogContext,
  });
  return {
    planId,
    nativeProfile: nativeGuiProfile(xml, result.parsed),
    revision: digest(before),
    triggerId: target,
    variables: declared.variables,
    functions: headers.functions,
    presets: userTypes.presets,
    structures: userTypes.structures,
    definitionEditorValidation: headers.functions.length ? "NOT_EXECUTED" : undefined,
    customEventEditorValidation: headers.functions.some((f) => f.kind === "Event")
      ? "NOT_EXECUTED"
      : undefined,
    calls: request.calls.length,
    events: request.calls.filter((c) => c.kind === "Event").length,
    conditions: request.calls.filter((c) => c.kind === "Condition").length,
    actions: request.calls.filter((c) => c.kind === "Action" || c.kind === "Registration").length,
    registrations: request.calls.filter((c) => c.kind === "Registration").length,
    libraryContext: {
      libraries: libraryContext.libraries,
      cacheHit: libraryContext.cacheHit,
      build: libraryContext.build,
    },
    customResourceLibraryCreated: false,
    localizedTextValues: texts.length,
    catalogValidation:
      "Local/declared-dependency definition identities; engine activation is not certified",
    sourceOfTruth: "Triggers",
    regenerateGalaxyInEditor: true,
    compiler: "NOT_EXECUTED",
  };
}

async function composeTriggerXml(
  services: PlanGuiTriggersServices,
  request: GuiRequest,
  before: string,
  schema: ReturnType<typeof registry>,
) {
  let xml = before;
  const g = graph(xml),
    used = new Set([
      ...g.elements.map((e) => e.id),
      ...(schema.definitions ?? schema.functions).map((f) => f.id),
    ]);
  const nextId = () => {
    let id: string;
    do {
      id = randomBytes(4).toString("hex").toUpperCase();
    } while (used.has(id));
    used.add(id);
    return id;
  };
  const container = (g: ReturnType<typeof graph>, library: string) => {
    const nodes = library
      ? g.libraries.filter((n) => n.attrs.Id === library)
      : g.parsed.rootIds.map((id) => g.parsed.nodes[id]).filter((n) => n.tag === "TriggerData");
    if (nodes.length !== 1)
      throw new Error(library ? "GUI_LIBRARY_NOT_UNIQUE" : "GUI_ROOT_NOT_UNIQUE");
    return nodes[0];
  };
  const append = (source: string, node: XmlNode, fragment: string) =>
    node.selfClosing
      ? source.slice(0, node.start) +
        source.slice(node.start, node.startTagEnd).replace(/\/\s*>$/, ">") +
        fragment +
        `</${node.tag}>` +
        source.slice(node.end)
      : source.slice(0, node.endTagStart) + fragment + source.slice(node.endTagStart);
  let target = request.targetTrigger;
  const names: GuiText[] = [],
    texts: GuiText[] = [];
  if (request.create) {
    if (target) throw new Error("GUI_TARGET_CONFLICT");
    const c = { ...request.create, library: request.create.library ?? "" };
    if (c.category && c.folder) throw new Error("GUI_FOLDER_CATEGORY_CONFLICT");
    let folderId: string | undefined;
    if (c.folder || c.category) {
      const folders = ensureTriggerFolder(
        xml,
        c.library,
        c.folder ?? c.category!,
        nextId,
        await services.localizedNames(),
      );
      xml = folders.xml;
      folderId = folders.id;
      for (const folder of folders.created)
        names.push({ key: services.nameKey("Category", c.library, folder.id), value: folder.name });
    }
    const currentGraph = graph(xml),
      lib = container(currentGraph, c.library);
    const localLibrary = c.library ? ` Library="${encode(c.library)}"` : "";
    const id = nextId();
    target = id;
    names.push({
      key: services.nameKey("Trigger", c.library, id),
      value: c.identifier,
      translations: c.translations,
    });
    const item = `<Item Type="Trigger"${localLibrary} Id="${id}"/>`;
    let fragment = `<Element Type="Trigger" Id="${id}"><Identifier>${encode(c.identifier)}</Identifier></Element>`;
    const root = currentGraph.parsed.nodes.find((n) => n.tag === "Root" && n.parentId === lib.id);
    if (folderId) {
      const folder = currentGraph.byKey.get(key(c.library, "Category", folderId))!;
      xml = append(xml, folder.node, item);
    } else if (root) {
      xml =
        xml.slice(0, root.start) +
        (root.selfClosing
          ? xml.slice(root.start, root.startTagEnd).replace(/\/\s*>$/, ">") + item + "</Root>"
          : xml.slice(root.start, root.endTagStart) + item + "</Root>") +
        xml.slice(root.end);
    } else fragment = "<Root>" + item + "</Root>" + fragment;
    const current = container(graph(xml), c.library);
    xml = append(xml, current, fragment);
  }
  if (!target && (request.calls.length || request.variables?.some((v) => v.scope === "local")))
    throw new Error("GUI_TARGET_MISSING");
  const scope = target ? trigger(xml, target).library : "";
  const userTypes = declareGuiTypes(xml, request, scope, nextId, schema, (text) =>
    texts.push(text),
  );
  xml = userTypes.xml;
  names.push(...userTypes.names);
  const headers = declareFunctions(
    xml,
    request.functions ?? [],
    scope,
    nextId,
    schema,
    request.create?.folder,
  );
  xml = headers.xml;
  names.push(...headers.names);
  const declared = declareVariables(
    xml,
    request.variables ?? [],
    scope,
    target,
    nextId,
    withGuiFunctions(schema, xml, scope),
    (text) => texts.push(text),
  );
  xml = declared.xml;
  names.push(...declared.names);
  const bodies = populateFunctions(
    xml,
    request.functions ?? [],
    headers.functions,
    scope,
    nextId,
    schema,
    (text) => texts.push(text),
  );
  xml = bodies.xml;
  names.push(...bodies.names);
  if (request.calls.length) {
    const block = trigger(xml, target!),
      rendered = renderCalls(
        request.calls,
        block.library,
        nextId,
        xml,
        withGuiFunctions(schema, xml, scope),
        { triggerId: block.id, onText: (text) => texts.push(text) },
      );
    const currentGraph = graph(xml);
    const siblings = block.node.childIds.map((id) => currentGraph.parsed.nodes[id]);
    const inserts = new Map<number, string>();
    for (const kind of ["Event", "Condition", "Action"] as const) {
      const references = rendered.references
        .filter((ref) => ref.kind === kind)
        .map(
          (ref) =>
            `<${kind} Type="FunctionCall"${scope ? ` Library="${encode(scope)}"` : ""} Id="${ref.id}"/>`,
        )
        .join("");
      if (!references) continue;
      const offset =
        siblings.filter((node) => node.tag === kind).at(-1)?.end ??
        (kind === "Event"
          ? siblings.find((node) => node.tag === "Condition" || node.tag === "Action")?.start
          : kind === "Condition"
            ? siblings.find((node) => node.tag === "Action")?.start
            : undefined) ??
        block.node.endTagStart;
      inserts.set(offset, (inserts.get(offset) ?? "") + references);
    }
    xml = append(xml, container(currentGraph, block.library), rendered.elements);
    if (inserts.size && block.node.selfClosing) {
      xml =
        xml.slice(0, block.offset) +
        block.xml.replace(/\/\s*>$/, ">") +
        [...inserts.values()].join("") +
        "</Element>" +
        xml.slice(block.node.end);
    } else {
      for (const [offset, references] of [...inserts].sort(([a], [b]) => b - a))
        xml = xml.slice(0, offset) + references + xml.slice(offset);
    }
  }
  if (request.create?.folder) {
    const folder = request.create.folder,
      tree = graph(xml),
      lib = container(tree, scope),
      root = tree.parsed.nodes.find((n) => n.tag === "Root" && n.parentId === lib.id);
    const allowed = [
      "Trigger",
      "FunctionDef",
      "Variable",
      "CustomScript",
      "Preset",
      "Structure",
      "Comment",
    ] as const;
    const assignments = (root?.childIds ?? [])
      .map((i) => tree.parsed.nodes[i])
      .filter(
        (n) =>
          n.tag === "Item" &&
          allowed.includes(n.attrs.Type as (typeof allowed)[number]) &&
          !g.byKey.has(key(scope, n.attrs.Type, n.attrs.Id)),
      )
      .map((n) => ({ type: n.attrs.Type as (typeof allowed)[number], id: n.attrs.Id, folder }));
    const organized = organizeTriggerXml(
      xml,
      { genre: request.create.genre, library: scope, folders: [folder], assignments },
      await services.localizedNames(),
    );
    xml = organized.xml;
    for (const f of organized.created)
      names.push({ key: services.nameKey("Category", scope, f.id), value: f.name });
  }
  return { xml, target, names, texts, declared, headers, userTypes };
}
