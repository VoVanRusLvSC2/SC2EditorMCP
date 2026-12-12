import { research } from "../../integrations/encounter.js";
import type { CascWorkspace } from "../casc/workspace.js";
import { GalaxyDocument } from "./document.js";

// Match only calls, excluding member access and functions defined by the map.
export function compareNativeCalls(doc: GalaxyDocument) {
  const ref = research();
  if (!ref.data) return { state: ref.state, revision: ref.revision };
  const arities = new Map(ref.data.natives);
  const local = new Set(doc.symbols.filter((s) => s.kind === "function").map((s) => s.name));
  const offsets = new Map(
    doc
      .calls()
      .filter((c) => !c.member && !local.has(c.name))
      .map((c) => [c.offset, c.name]),
  );
  const differences: { name: string; offset: number; expected: number; actual: number }[] = [];
  let compared = 0;
  for (const [index, token] of doc.tokens.entries()) {
    const name = offsets.get(token.start);
    if (!name) continue;
    const expected = arities.get(name),
      end = doc.pairs.get(index + 1);
    if (expected === undefined || end === undefined) continue;
    let actual = end === index + 2 ? 0 : 1;
    for (let i = index + 2; i < end; i++) {
      const close = doc.pairs.get(i);
      if (close !== undefined && close > i) {
        i = close;
        continue;
      }
      if (doc.tokens[i].value === ",") actual++;
    }
    compared++;
    if (expected !== actual) differences.push({ name, offset: token.start, expected, actual });
  }
  return {
    state: ref.state,
    revision: ref.revision,
    build: 96921,
    compared,
    unverified: offsets.size - compared,
    mismatches: differences.length,
    examples: differences.slice(0, 12),
    scope: "Advisory historical native argument counts only. Unmatched helpers are not errors.",
  };
}

const prefix = "mods/core.sc2mod/base.sc2data/triggerlibs/";
const files = ["ai.galaxy", "tactical/tacticalai.galaxy"];

export function indexAiDeclarations(
  sources: { file: string; text: string }[],
  linked?: Set<string>,
) {
  const byName = new Map<
    string,
    { name: string; arity: number; signature: string; includes: string[]; linked?: boolean }
  >();
  for (const { file, text } of sources) {
    const doc = new GalaxyDocument(text);
    if (doc.diagnostics.some((d) => d.severity === "error"))
      throw Error("AI_LIBRARY_PARSE_FAILED: " + file);
    for (const fn of doc.symbols) {
      if (fn.kind !== "prototype" || !/^native\b/.test(fn.signature)) continue;
      const existing = byName.get(fn.name);
      const include = file.slice(prefix.length - "triggerlibs/".length, -7);
      const signature = fn.signature.trim().replace(/\s+/g, " ");
      if (existing && existing.signature.replace(/\s/g, "") !== signature.replace(/\s/g, ""))
        throw Error("AI_SIGNATURE_CONFLICT: " + fn.name);
      const row = existing ?? {
        name: fn.name,
        arity: fn.parameters?.length ?? 0,
        signature,
        includes: [] as string[],
        linked: linked ? false : undefined,
      };
      if (!row.includes.includes(include)) row.includes.push(include);
      if (linked?.has(file.toLowerCase())) row.linked = true;
      byName.set(fn.name, row);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

// Local, read-only extension. Keep optional AI libraries out of the unconditional native set.
export async function aiNativeSearch(
  casc: CascWorkspace,
  args: { query: string; limit: number; offset: number; entryFile?: string },
  base: ReadonlySet<string>,
  dependency?: { files: { file: string; text: string }[]; issues: string[] },
) {
  const { build } = await casc.refreshBuild();
  const sources = [];
  const linked = dependency ? new Set<string>() : undefined;
  for (const suffix of files) {
    const file = prefix + suffix;
    const read = await casc.readLimited(file, 1024 * 1024);
    if (read.metadata.buildKey !== build.buildKey) throw Error("AI_LIBRARY_BUILD_CHANGED");
    const text = read.bytes.toString("utf8");
    if (dependency?.files.some((f) => f.file.toLowerCase() === file && f.text === text))
      linked?.add(file);
    sources.push({ file, text });
  }
  const all = indexAiDeclarations(sources, linked);
  const rows = all.filter((row) => !base.has(row.name));
  const ref = research();
  const arities = new Map(ref.data?.natives);
  const compared = rows.map((r) => {
    const referenceArity = arities.get(r.name);
    return {
      ...r,
      referenceArity,
      arityMatches: referenceArity === undefined ? undefined : r.arity === referenceArity,
    };
  });
  const selected = compared.filter((r) => r.name.toLowerCase().includes(args.query.toLowerCase()));
  const end = args.offset + args.limit;
  return {
    version: build.version,
    reference: {
      state: ref.state,
      revision: ref.revision,
      build: 96921,
      bindings: arities.size,
      matched: compared.filter((r) => r.arityMatches).length,
      mismatches: compared.filter((r) => r.arityMatches === false).length,
      unverified: compared.filter((r) => r.arityMatches === undefined).length,
      referenceOnly: ref.data?.natives.filter(
        ([name]) => !base.has(name) && !all.some((r) => r.name === name),
      ).length,
    },
    overlap: all.length - rows.length,
    unique: rows.length,
    total: selected.length,
    items: selected.slice(args.offset, end),
    next: end < selected.length ? end : null,
    entryFile: args.entryFile,
    issues: dependency?.issues.slice(0, 8),
    scope:
      "Installed Core AI declarations. When an entry is supplied, linked means the identical Core source was resolved. Other links remain unconfirmed. Verify player AI context before use.",
    compiler: "NOT_EXECUTED",
  };
}
