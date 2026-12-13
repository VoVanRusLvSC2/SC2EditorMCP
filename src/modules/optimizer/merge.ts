import path from "node:path";
import { z } from "zod/v4";
import { Workspace } from "../../core/workspace.js";
import type { XmlNode } from "../../core/types.js";
import { DataDocument } from "../data/document.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import { catalogActivation } from "../data/activation.js";
import { DataReferenceGraph } from "../data/referenceGraph.js";

const lifecycle = { dryRun: z.boolean().default(true), stage: z.boolean().default(true) };
const identity = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*,[A-Za-z_][A-Za-z0-9_]*$/);
export const mergeProjectSchema = z
  .object({
    ...lifecycle,
    source: z.string().trim().min(1),
    objects: z.array(identity).min(1).max(512).optional(),
  })
  .strict();
export const mergeDuplicatesSchema = z
  .object({
    ...lifecycle,
    keep: identity.optional(),
    remove: z.array(identity).min(1).max(128).optional(),
  })
  .strict();
const base = "Base.SC2Data/GameData";
type RecordInfo = {
  key: string;
  file: string;
  node: XmlNode;
  raw: string;
  body: string;
  domain: string;
};
const normalize = (key: string) => key.toLowerCase();
const unchanged = { changed: [] as string[], staged: false, saved: false };

async function catalogs(ws: Workspace, src: Workspace) {
  const sources = new Map<string, DataDocument>();
  const names = new Map<string, string>();
  const objects = new Map<string, RecordInfo>();
  const ambiguous = new Set<string>();
  const defaults: string[] = [];
  let bytes = 0;
  async function visit(dir: string) {
    const include = (e: import("node:fs").Dirent) =>
      e.isDirectory() || e.isSymbolicLink() || /\.xml$/i.test(e.name);
    const entries = await ws.readDirectory(src.resolveUserPath(dir), "optimizer-catalogs", include);
    for (const entry of entries) {
      if (!include(entry)) continue;
      const file = dir + "/" + entry.name;
      if (entry.isSymbolicLink()) throw Error("Data Helper cannot follow a catalog link: " + file);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) {
        const lower = normalize(file);
        if (names.has(lower)) throw Error("Case-ambiguous catalog " + file);
        names.set(lower, file);
        if (names.size > 4096) throw Error("Catalog file limit exceeded");
      }
    }
  }
  await visit(base);
  const known = new Map<string, string>();
  const read = async (name: string) => {
    const file = names.get(normalize(name)) ?? name;
    if (known.has(file)) return known.get(file);
    const value = await ws.readDependency(src.resolveUserPath(file), true);
    if (!value) {
      if (names.has(normalize(file))) throw Error("Empty catalog " + file);
      return undefined;
    }
    if ((bytes += Buffer.byteLength(value)) > 128 * 1024 * 1024)
      throw Error("Catalog byte limit exceeded");
    known.set(file, value);
    return value;
  };
  const activation = await catalogActivation(read);
  if (activation.mode === "EXPLICIT_INCLUDES") {
    if (activation.warnings.length) throw Error(activation.warnings.join(", "));
    for (const file of activation.files)
      if (!names.has(file)) throw Error("Unsupported catalog outside GameData: " + file);
  }
  for (const [lower, file] of names) {
    if (activation.mode === "EXPLICIT_INCLUDES" && !activation.files.has(lower)) continue;
    const doc = new DataDocument((await read(file))!, file);
    if (
      doc.diagnostics.some((d) => d.severity === "error") ||
      doc.root().tag !== "Catalog" ||
      doc.nodes.filter((n) => n.parentId === null).length !== 1
    )
      throw Error("Invalid GameData XML: " + file);
    sources.set(file, doc);
    for (const node of doc.entries()) {
      const domain = dataDomainFromType(node.tag);
      if (!node.attrs.id || node.attrs.default === "1") {
        defaults.push(file + ":" + node.tag);
        continue;
      }
      if (!domain) throw Error("Unrecognized catalog type " + node.tag);
      const key = domain + "," + node.attrs.id,
        lower = normalize(key);
      if (objects.has(lower)) ambiguous.add(lower);
      const span = node.attrSpans.find((s) => s.name === "id")!;
      const body =
        doc.source.slice(node.start, span.valueStart) + doc.source.slice(span.valueEnd, node.end);
      objects.set(lower, {
        key,
        file,
        node,
        domain,
        body,
        raw: doc.source.slice(node.start, node.end),
      });
    }
  }
  return { sources, objects, ambiguous, defaults, mode: activation.mode, names };
}
function ready(ws: Workspace) {
  if (ws.draftFiles().length) throw Error("Save or discard drafts before merging catalogs.");
}
async function commit(
  ws: Workspace,
  next: Map<string, string>,
  args: { dryRun: boolean; stage: boolean },
  summary: string,
  newFiles: string[] = [],
) {
  const files = [...next.keys()];
  if (!files.length) return unchanged;
  for (const [name, text] of next)
    if (
      name.endsWith(".xml") &&
      new DataDocument(text, name).diagnostics.some((d) => d.severity === "error")
    )
      throw Error("Invalid merged XML: " + name);
  const transaction = await ws.applyRawTransaction(
    files,
    () => {
      ready(ws);
      return next;
    },
    {
      ...args,
      backup: true,
      requireExisting: newFiles.length === 0,
      requireMissing: newFiles,
      summary,
    },
  );
  return {
    changed: files,
    staged: !args.dryRun && args.stage,
    saved: !args.dryRun && !args.stage,
    transaction,
  };
}
function append(doc: DataDocument, items: string[]) {
  const root = doc.root(),
    src = doc.source;
  const nl = src.includes("\r\n") ? "\r\n" : "\n";
  const xml = nl + items.map((x) => "    " + x).join(nl) + nl;
  return root.selfClosing
    ? src.slice(0, root.startTagEnd).replace(/\/\s*>$/, ">") +
        xml +
        "</Catalog>" +
        src.slice(root.end)
    : src.slice(0, root.endTagStart) + xml + src.slice(root.endTagStart);
}
export function mergeProject(ws: Workspace, args: z.output<typeof mergeProjectSchema>) {
  return ws.withReadSet(async () => {
    ready(ws);
    const parent = process.env.SC2_DATA_IMPORT_ROOT
      ? new Workspace(process.env.SC2_DATA_IMPORT_ROOT)
      : ws;
    const from = parent.resolveUserPath(args.source);
    const relative = path.relative(ws.root, from).replaceAll("\\", "/");
    if (!relative || /^base\.sc2data(\/|$)/i.test(relative) || path.relative(from, ws.root) === "")
      throw Error("Select a different project.");
    const donor = await catalogs(ws, new Workspace(from));
    const local = await catalogs(ws, ws);
    const want = new Set(
      (args.objects ?? [...donor.objects.values()].map((o) => o.key)).map(normalize),
    );
    const conflicts: string[] = [],
      identical: string[] = [],
      incoming: RecordInfo[] = [];
    for (const key of want) {
      const o = donor.objects.get(key),
        target = local.objects.get(key);
      if (!o || donor.ambiguous.has(key) || local.ambiguous.has(key)) {
        conflicts.push(key);
        continue;
      }
      if (!target) incoming.push(o);
      else if (target.raw === o.raw) identical.push(o.key);
      else conflicts.push(o.key);
    }
    // A selected subset must carry its local typed dependencies unless the target already supplies them.
    const missing = new Set<string>();
    for (const o of incoming) {
      const doc = new DataDocument("<Catalog>" + o.raw + "</Catalog>");
      const check = (name: string) => {
        const id = normalize(name);
        if (donor.objects.has(id) && !want.has(id) && !local.objects.has(id)) missing.add(name);
      };
      for (const ref of doc.references())
        if (ref.targetDomain) check(ref.targetDomain + "," + ref.value);
      for (const node of doc.nodes)
        if (node.tag === "DataRecord" && node.attrs.Entry) check(node.attrs.Entry);
    }
    const report = {
      dryRun: args.dryRun,
      sourceMode: donor.mode,
      targetMode: local.mode,
      added: incoming.map((x) => x.key),
      identical,
      conflicts,
      missing: [...missing],
      excludedDefaults: donor.defaults,
    };
    if (conflicts.length || missing.size) {
      if (!args.dryRun)
        throw Error(
          "Merge blocked by conflicting or missing records: " +
            [...conflicts, ...missing].slice(0, 20).join(", "),
        );
      return { ...report, blocked: true, ...unchanged };
    }
    const groups = new Map<string, string[]>(),
      created: string[] = [];
    for (const o of incoming) {
      const conventional = base + "/" + o.domain + "Data.xml";
      const file =
        [...local.objects.values()].find((x) => x.domain === o.domain)?.file ??
        (local.mode === "EXPLICIT_INCLUDES"
          ? local.sources.keys().next().value
          : (local.names.get(normalize(conventional)) ?? conventional));
      if (!file) throw Error("Destination has no active catalog.");
      const list = groups.get(file) ?? [];
      list.push(o.raw);
      groups.set(file, list);
    }
    const next = new Map<string, string>();
    for (const [file, items] of groups) {
      const doc = local.sources.get(file);
      if (!doc) created.push(file);
      next.set(file, append(doc ?? DataDocument.create(file), items));
    }
    return {
      ...report,
      blocked: false,
      ...(await commit(ws, next, args, "Import GameData records", created)),
    };
  });
}

// Only remove byte-identical peers apart from their own id. Referenced tokens,
// unsupported consumers and collection members never get a global substitution.
export function mergeDuplicates(ws: Workspace, args: z.output<typeof mergeDuplicatesSchema>) {
  return ws.withReadSet(async () => {
    ready(ws);
    const db = await catalogs(ws, ws);
    const protectedKeys = new Set<string>();
    for (const doc of db.sources.values())
      for (const n of doc.nodes)
        if (n.tag === "DataRecord" && n.attrs.Entry) protectedKeys.add(normalize(n.attrs.Entry));
    const groups = new Map<string, string[]>();
    for (const [key, o] of db.objects) {
      if (
        db.ambiguous.has(key) ||
        protectedKeys.has(key) ||
        !identity.safeParse(o.key).success ||
        o.domain.startsWith("DataCollection")
      )
        continue;
      const list = groups.get(o.body) ?? [];
      list.push(o.key);
      groups.set(o.body, list);
    }
    const candidates = [...groups.values()].filter((g) => g.length > 1);
    if (!args.keep && !args.remove && args.dryRun)
      return { dryRun: true, candidates, mode: db.mode, ...unchanged };
    if (!args.keep || !args.remove) throw Error("Select keep and remove explicitly.");
    const keep = db.objects.get(normalize(args.keep));
    const list = keep && groups.get(keep.body);
    const requested = [...new Set(args.remove)];
    if (
      !keep ||
      !list?.includes(args.keep) ||
      requested.some((k) => k === args.keep || !list.includes(k))
    )
      throw Error("Different, missing, ambiguous or protected duplicate records.");
    const cross = await new DataReferenceGraph(ws).crossReferences();
    if (cross.issues.some((r) => !r.targetDomain || r.targetDomain === keep.domain))
      throw Error("Unresolved references in " + keep.domain + " consumers.");
    const originals = new Map([...db.sources].map(([file, doc]) => [file, doc.source]));
    for (const row of cross.files) originals.set(row.file, (await ws.readRaw(row.file)).text);
    const removes = requested.map((k) => db.objects.get(normalize(k))!);
    const ids = new Set(removes.map((o) => o.node.attrs.id));
    const edits = new Map<string, { start: number; end: number; text: string }[]>();
    function edit(file: string, start: number, end: number, text: string) {
      const changes = edits.get(file) ?? [];
      changes.push({ start, end, text });
      edits.set(file, changes);
    }
    for (const o of removes) edit(o.file, o.node.start, o.node.end, "");
    let redirected = 0;
    for (const [file, text] of originals) {
      const doc = db.sources.get(file);
      const references = doc ? doc.references() : cross.references.filter((r) => r.file === file);
      for (const r of references) {
        if (!ids.has(r.value) || r.targetDomain !== keep.domain || !r.sourceSpan) continue;
        const { start, end } = r.sourceSpan;
        if (removes.some((o) => o.file === file && o.node.start <= start && o.node.end >= end))
          continue;
        const raw = text.slice(start, end);
        if (
          ("rewrite" in r && r.rewrite === "readOnly") ||
          (raw !== r.value && raw !== JSON.stringify(r.value))
        )
          throw Error("Unsupported indirect reference in " + file);
        edit(
          file,
          start,
          end,
          raw === r.value ? keep.node.attrs.id : JSON.stringify(keep.node.attrs.id),
        );
        redirected++;
      }
    }
    const next = new Map<string, string>();
    for (const [file, original] of originals) {
      const changes = edits.get(file) ?? [];
      let text = original,
        last = original.length;
      for (const { start, end, text: replacement } of changes.sort((a, b) => b.start - a.start)) {
        if (end > last) throw Error("Overlapping duplicate edits.");
        text = text.slice(0, start) + replacement + text.slice(end);
        last = start;
      }
      // Refuse to delete a record when a consumer could not be retyped.
      for (const id of ids)
        if (new RegExp("(^|[^a-z0-9_])" + id + "(?![a-z0-9_])", "i").test(text))
          throw Error("Unresolved reference to " + id + " in " + file);
      if (changes.length) next.set(file, text);
    }
    return {
      dryRun: args.dryRun,
      keep: keep.key,
      removed: requested,
      redirected,
      mode: db.mode,
      ...(await commit(ws, next, args, "Redirect and merge duplicate GameData records")),
    };
  });
}
