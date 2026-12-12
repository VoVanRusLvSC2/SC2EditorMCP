import { StringTableDocument } from "../text/stringTable.js";
import { parentPort, workerData } from "node:worker_threads";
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
function inspect({ documents, domain, id, mode, owner, complete, locale, strings }: CatalogInput) {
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
      card: api.entityCard(c, domain, id, { locale, locales }),
    };
  }
  const target = { namespace: domain, entityId: id };
  const relations = api
    .cardGraphOfCatalog(c)
    .incoming(domain, id)
    .map(({ to, path }) => ({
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
try {
  const output = inspect(workerData);
  const encoded = JSON.stringify(output);
  parentPort?.postMessage(
    encoded.length <= 128 * 1024 ? JSON.parse(encoded) : { state: "output_limit" },
  );
} catch (e) {
  parentPort?.postMessage({ state: "catalog_error", reason: String(e).slice(0, 180) });
}
