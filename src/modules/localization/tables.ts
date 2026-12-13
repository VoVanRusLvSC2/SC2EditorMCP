import * as z from "zod/v4";
import { Workspace } from "../../core/workspace.js";
import { scanXml } from "../../core/xmlScanner.js";
import { StringTableDocument, type StringTableEntry } from "../../core/formats/stringTable.js";
import { providers, translate, type TranslationRequest } from "./runtime.js";

export const locales = [
  "enUS",
  "ruRU",
  "deDE",
  "frFR",
  "itIT",
  "esES",
  "esMX",
  "plPL",
  "ptBR",
  "koKR",
  "zhCN",
  "zhTW",
] as const;
const tables = ["GameStrings", "ObjectStrings", "TriggerStrings"] as const;
const manifest = "ComponentList.SC2Components";
const fileOf = (locale: string, table: string) =>
  locale + ".SC2Data/LocalizedData/" + table + ".txt";
const location = z.object({ archive: z.string().min(1).max(512).optional() }).strict();
export const inspectSchema = location
  .extend({
    page: z
      .object({
        locale: z.enum(locales),
        table: z.enum(tables),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(25),
      })
      .strict()
      .optional(),
  })
  .strict();
export const translationSchema = location
  .extend({
    sourceLocale: z.enum(locales),
    targetLocale: z.enum(locales),
    provider: z.enum(providers).default("glossary"),
    tables: z.array(z.enum(tables)).min(1).max(tables.length).optional(),
    keys: z.array(z.string().min(1)).min(1).max(10000).optional(),
    overrides: z
      .array(
        z
          .object({ table: z.enum(tables), key: z.string().min(1), value: z.string().min(1) })
          .strict(),
      )
      .max(10000)
      .default([]),
    overwrite: z.boolean().default(false),
    dryRun: z.boolean().default(true),
    stage: z.boolean().default(true),
  })
  .strict();
export type Request = z.infer<typeof translationSchema>;

function parseTable(text: string, file: string) {
  const document = new StringTableDocument(text);
  const entries = document.list(undefined, Number.MAX_SAFE_INTEGER);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.key))
      throw Error("Duplicate localization key in " + file + " at line " + entry.line);
    seen.add(entry.key);
  }
  return { document, entries };
}

export async function inspectTables(ws: Workspace, page?: z.infer<typeof inspectSchema>["page"]) {
  if (page) {
    const file = fileOf(page.locale, page.table);
    const raw = await ws.readRaw(file);
    if (!raw.exists && !raw.staged) throw Error("Missing localization table " + file);
    const { entries } = parseTable(raw.text, file);
    const end = page.offset + page.limit;
    return {
      file,
      total: entries.length,
      items: entries.slice(page.offset, end).map(({ key, value }) => ({ key, value })),
      nextOffset: end < entries.length ? end : undefined,
    };
  }
  const available = [];
  for (const locale of locales) {
    const files = [];
    for (const table of tables) {
      const file = fileOf(locale, table);
      const raw = await ws.readRaw(file);
      if (raw.exists || raw.staged)
        files.push({
          table,
          entries: parseTable(raw.text, file).entries.length,
          staged: raw.staged,
        });
    }
    if (files.length) available.push({ locale, files });
  }
  return { locales: available, supported: locales };
}

function registerLocale(xml: string, source: string, target: string) {
  const parsed = scanXml(xml);
  const root = parsed.nodes[parsed.rootIds[0]];
  if (
    parsed.diagnostics.some((d) => d.severity === "error") ||
    parsed.rootIds.length !== 1 ||
    root?.tag !== "Components" ||
    root.selfClosing
  )
    throw Error("Invalid " + manifest);
  const matches = parsed.nodes.filter(
    (n) => n.parentId === root.id && n.tag === "DataComponent" && n.attrs.Type === "text",
  );
  if (matches.some((n) => n.attrs.Locale === target)) return xml;
  const src = matches.find((n) => n.attrs.Locale === source);
  const span = src?.attrSpans.find((a) => a.name === "Locale");
  if (!src || !span) throw Error("Missing " + source + " GameText registration in " + manifest);
  const duplicate =
    xml.slice(src.start, span.valueStart) + target + xml.slice(span.valueEnd, src.end);
  const indent = xml.slice(0, src.start).match(/(?:\r?\n)[ \t]*$/)?.[0] ?? "";
  return xml.slice(0, src.end) + indent + duplicate + xml.slice(src.end);
}

// Only literal text spans go to a translator. Preserve SC2 tags, references,
// formatting arguments, escaped line breaks and XML entities byte for byte.
const token =
  /(<(?:"[^"\r\n]*"|'[^'\r\n]*'|[^<>"'\r\n])+>|\[\[.*?\]\]|##.*?##|\{[^}\r\n]*\}|%(?:\d+\$)?[-+0-9.]*[a-zA-Z%]|%\d+|\\[nrt]|&(?:#x?\w+|\w+);)/g;
function tokens(value: string) {
  return value.match(token) ?? [];
}
function validate(source: string, value: string) {
  if (
    /[\r\n\0\u2028\u2029]/.test(value) ||
    Buffer.from(value).toString() !== value ||
    (source.trim() && !value.trim()) ||
    JSON.stringify(tokens(value)) !== JSON.stringify(tokens(source))
  )
    throw Error("Translation changed markup, placeholders or line structure");
}

type Part = string | number;
function split(entry: StringTableEntry, items: TranslationRequest["items"]) {
  const parts: Part[] = [];
  entry.value.split(token).forEach((part, index) => {
    if (index % 2 || !/\p{L}/u.test(part)) {
      parts.push(part);
      return;
    }
    const text = part.trim(),
      start = part.indexOf(text);
    parts.push(part.slice(0, start), items.length, part.slice(start + text.length));
    items.push({ key: entry.key, text });
  });
  return parts;
}

function freshTable(text: string, entries: StringTableEntry[], values: Map<string, string>) {
  let cursor = 0;
  const chunks: string[] = [];
  for (const row of entries) {
    chunks.push(text.slice(cursor, row.start));
    if (values.has(row.key))
      chunks.push(
        text.slice(row.start, row.valueStart),
        values.get(row.key)!,
        text.slice(row.valueEnd, row.end),
      );
    else if (row.start === 0 && text.startsWith("\uFEFF")) chunks.push("\uFEFF");
    cursor = row.end;
  }
  chunks.push(text.slice(cursor));
  return chunks.join("");
}

export async function planTranslation(ws: Workspace, args: Request, engine = translate) {
  const { sourceLocale: source, targetLocale: target, provider } = args;
  if (source === target) throw Error("Choose different source and target locales");
  const items: TranslationRequest["items"] = [];
  const selected = new Set(args.keys);
  const overrides = new Map(args.overrides.map((v) => [v.table + "/" + v.key, v.value]));
  if (overrides.size !== args.overrides.length) throw Error("Duplicate translation override");
  const plans = [];
  let skipped = 0;
  for (const table of new Set(args.tables ?? tables)) {
    const from = fileOf(source, table),
      file = fileOf(target, table);
    const original = await ws.readRaw(from);
    if (!original.exists && !original.staged) continue;
    const dest = await ws.readRaw(file);
    if (original.staged || dest.staged)
      throw Error("Save or discard staged localization tables first");
    const { entries } = parseTable(original.text, from);
    const { document } = parseTable(dest.text, file);
    const pending: { entry: StringTableEntry; parts: Part[]; via: string }[] = [];
    for (const entry of entries) {
      const { key, value } = entry;
      if (selected.size && !selected.has(key)) continue;
      const previous = document.get(key);
      const locked = /^DocInfo\/Name$|(?:^|\/)Hotkeys?(?:\/|$)/i.test(key);
      if (previous?.value.trim() && (locked || !args.overwrite)) {
        skipped++;
        continue;
      }
      const id = table + "/" + key;
      const override = overrides.get(id);
      if (override !== undefined) {
        if (locked) throw Error("Publication names and hotkeys are protected");
        validate(value, override);
        overrides.delete(id);
        pending.push({ entry, parts: [override], via: "override" });
      } else {
        const parts = locked ? [value] : split(entry, items);
        pending.push({
          entry,
          parts,
          via: parts.some((p) => typeof p === "number") ? "glossary" : "copied",
        });
      }
    }
    plans.push({ table, file, original, entries, document, dest, pending });
  }
  if (!plans.length) throw Error("No matching localization tables for " + source);
  if (overrides.size)
    throw Error(
      "Override does not match an editable source key. Check tables, keys and overwrite.",
    );
  const component = await ws.readRaw(manifest);
  if (component.staged) throw Error("Save or discard the staged component list first");
  const result = items.length ? await engine({ source, target, provider, items }) : undefined;
  const rows = result?.rows ?? [];
  if (rows.length !== items.length) throw Error("Localization result count mismatch");
  const changes = new Map<string, string>(),
    created: string[] = [];
  const preview: { table: string; key: string; value: string; via: string }[] = [];
  const missing: { table: string; key: string }[] = [];
  let translated = 0,
    copied = 0,
    unresolved = 0;
  for (const { table, file, original, entries, document, dest, pending } of plans) {
    const values = new Map<string, string>();
    for (const { entry, parts, via } of pending) {
      let method = via,
        unknown = false;
      const value = parts
        .map((part) => {
          if (typeof part === "string") return part;
          const row = rows[part];
          if (row.via === "unresolved" || !row.value?.trim()) {
            unknown = true;
            return "";
          }
          if (row.via !== "glossary") method = row.via;
          return row.value;
        })
        .join("");
      if (unknown) {
        unresolved++;
        if (missing.length < 50) missing.push({ table, key: entry.key });
        continue;
      }
      validate(entry.value, value);
      if (document.get(entry.key)?.value === value) {
        skipped++;
        continue;
      }
      if (method === "copied" || value === entry.value) copied++;
      else translated++;
      values.set(entry.key, value);
      if (preview.length < 12)
        preview.push({ table, key: entry.key, value: value.slice(0, 250), via: method });
    }
    if (!values.size) continue;
    if (dest.exists) {
      document.setMany([...values].map(([key, value]) => ({ key, value })));
      changes.set(file, document.source);
    } else {
      changes.set(file, freshTable(original.text, entries, values));
      created.push(file);
    }
  }
  if (component.exists && changes.size) {
    const xml = registerLocale(component.text, source, target);
    if (xml !== component.text) changes.set(manifest, xml);
  }
  return {
    changes,
    created,
    report: {
      sourceLocale: source,
      targetLocale: target,
      provider,
      runtime: result?.runtime,
      dryRun: args.dryRun,
      translated,
      copied,
      skipped,
      unresolved,
      missing,
      preview,
      files: [...changes.keys()],
    },
  };
}
