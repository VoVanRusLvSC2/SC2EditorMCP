import { StringTableDocument } from "../../core/formats/stringTable.js";
import { parentPort } from "node:worker_threads";
import { createRequire } from "node:module";
import { dependencyFile } from "../../integrations/encounter.js";
import type { CatalogInput } from "./encounterCatalog.js";

interface Entity {
  namespace: string;
  id: string;
}
interface Catalog {
  loadFromFiles(files: unknown[], options: { mod: string }): void;
  get(ns: string, id: string): unknown;
}
interface Library {
  TypedCatalog: new (options: { schema: unknown }) => Catalog;
  createBuiltinRegistry(): unknown;
  parseCatalogXml(xml: string, opts: { filePath: string; trackSource: boolean }): unknown;
  entityCard(c: Catalog, ns: string, id: string, options: unknown): Record<string, unknown>;
  cardGraphOfCatalog(c: Catalog): {
    incoming(ns: string, id: string): { to: Entity; path: string }[];
  };
  analyzeStarcraft2GraphIsolation(snapshot: unknown, request: unknown): Record<string, unknown>;
}
type Row = Record<string, unknown>;
function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A single indexed XML element may be a scalar. Supply empty index records
// only for gaps. Keep the original declarations and inherited fields intact.
function indexedSlots(value: unknown, prepare: (row: Row) => Row) {
  const rows = Array.isArray(value) ? value : [value];
  const occupied = new Set<number>();
  for (const row of rows) {
    if (!isRow(row) || !/^\d+$/.test(String(row.index))) return value;
    const index = Number(row.index);
    if (index > 255) return value;
    occupied.add(index);
  }
  const slots: Row[] = [];
  const last = Math.max(...occupied);
  for (let i = 0; i < last; ++i) if (!occupied.has(i)) slots.push({ index: String(i) });
  return [...slots, ...rows.map(prepare)];
}

function unitCardView(entry: unknown) {
  if (!isRow(entry) || !isRow(entry.data) || !entry.data.CardLayouts) return entry;
  const layouts = indexedSlots(entry.data.CardLayouts, (layout) =>
    layout.LayoutButtons
      ? { ...layout, LayoutButtons: indexedSlots(layout.LayoutButtons, (row) => row) }
      : layout,
  );
  return { ...entry, data: { ...entry.data, CardLayouts: layouts } };
}

function readCard(api: Library, source: Catalog, domain: string, id: string, options: unknown) {
  try {
    return api.entityCard(source, domain, id, options);
  } catch (error) {
    // The pinned card renderer dereferences empty resolved slots. Retry
    // this specific failure without mutating the shared catalog or graph.
    if (
      domain !== "Unit" ||
      !(error instanceof TypeError) ||
      !/Cannot read properties of (null|undefined) .*'(Face|CardId)'/.test(error.message)
    )
      throw error;
    const view = new Proxy(source, {
      get(target, key) {
        if (key === "get")
          return (ns: string, keyId: string) => {
            const entry = target.get(ns, keyId);
            return ns === "Unit" ? unitCardView(entry) : entry;
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return api.entityCard(view, domain, id, options);
  }
}

let catalog: Catalog | undefined,
  library: Library | undefined,
  relationsIndex: ReturnType<Library["cardGraphOfCatalog"]> | undefined;
function inspect(
  { documents, domain, id, mode, owner, complete, locale, strings }: CatalogInput,
  timing: { parseMs: number; graphMs: number },
) {
  if (!catalog || !library) {
    const began = performance.now();
    const file = dependencyFile("modkit.cjs");
    if (file.state !== "ready") return { state: file.state };
    const api = createRequire(import.meta.url)(file.file) as Library;
    const c = new api.TypedCatalog({ schema: api.createBuiltinRegistry() });
    for (const mod of new Set(documents.map((d) => d.layer))) {
      const entries = documents
        .filter((d) => d.layer === mod)
        .map((d) => api.parseCatalogXml(d.xml, { filePath: d.file, trackSource: true }));
      c.loadFromFiles(entries, { mod });
    }
    catalog = c;
    library = api;
    timing.parseMs = performance.now() - began;
  }
  const c = catalog,
    api = library;
  if (!c.get(domain, id)) return { state: "not_in_catalog" };
  if (mode === "card") {
    const locales = new Map();
    if (strings) {
      const table = new StringTableDocument(strings);
      const values = new Map<string, string>();
      for (const row of table.list(undefined, Number.MAX_SAFE_INTEGER)) {
        if (!values.has(row.key)) values.set(row.key, row.value);
      }
      locales.set(locale.toLowerCase(), new Map([["GameStrings", values]]));
    }
    return {
      state: "ready",
      locale,
      hasLocalStrings: !!strings,
      card: readCard(api, c, domain, id, { locale, locales }),
    };
  }
  const target = { namespace: domain, entityId: id };
  if (!relationsIndex) {
    const start = performance.now();
    relationsIndex = api.cardGraphOfCatalog(c);
    timing.graphMs = performance.now() - start;
  }
  const relations = relationsIndex.incoming(domain, id).map(({ to, path }) => ({
    from: { namespace: to.namespace, entityId: to.id },
    to: target,
    role: path,
  }));
  const graph = {
    state: "ready",
    incoming: relations.length,
    edges: relations.slice(0, 30),
    truncated: relations.length > 30,
    completeWithinLoadedCatalog: complete,
  };
  if (!owner) return graph;
  const field = owner.field.replace(/@/g, ".").replace(/\[([^\]]+)\]/g, ".$1");
  const candidates = relations.filter(
    (r) =>
      r.from.namespace === owner.domain &&
      r.from.entityId === owner.id &&
      (r.role === field || r.role.replace(/\.\d+(?=\.|$)/g, "") === field),
  );
  if (candidates.length !== 1)
    return {
      ...graph,
      isolation: {
        state: "unavailable",
        reason: "owner_field_not_unique",
        matches: candidates.length,
      },
    };
  const edge = candidates[0];
  const isolation = api.analyzeStarcraft2GraphIsolation(
    { definitions: [target, ...relations.map((r) => r.from)], relations, complete },
    { schemaVersion: 1, owner: edge.from, target, ownerFieldPath: edge.role.split(".") },
  );
  return {
    ...graph,
    isolation:
      isolation.state === "unavailable" ? { ...isolation, cloneRequired: null } : isolation,
  };
}
parentPort?.on("message", (input: CatalogInput) => {
  try {
    const started = performance.now(),
      timing = { parseMs: 0, graphMs: 0, queryMs: 0 };
    const output = { ...inspect(input, timing), timing };
    timing.queryMs = performance.now() - started - timing.parseMs - timing.graphMs;
    const encoded = JSON.stringify(output);
    parentPort?.postMessage(
      encoded.length <= 128 * 1024 ? JSON.parse(encoded) : { state: "output_limit" },
    );
  } catch (e) {
    parentPort?.postMessage({ state: "catalog_error", reason: String(e).slice(0, 180) });
  }
});
