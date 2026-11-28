import { decodeGalaxyString, type GalaxyDocument, type Token } from "./document.js";

const catalogCalls = new Set([
  "CatalogEntryIsValid",
  "CatalogFieldValueGet",
  "CatalogFieldValueGetAsInt",
  "CatalogFieldValueGetFlagsAsInt",
  "CatalogFieldValueSet",
]);

export type GalaxyResourceReference = { file: string; offset: number; call: string } & (
  { kind: "text" | "layout"; key: string } | { kind: "data"; key: string; domain: string }
);

function argumentsOf(document: GalaxyDocument, open: number) {
  const close = document.pairs.get(open);
  if (close === undefined) return [];
  const args: Array<Token | undefined> = [];
  let start = open + 1;
  for (let index = start; index <= close; index++) {
    if (index === close || document.tokens[index]?.value === ",") {
      args.push(start + 1 === index ? document.tokens[start] : undefined);
      start = index + 1;
    } else {
      const nested = document.pairs.get(index);
      if (nested !== undefined && nested > index) index = nested;
    }
  }
  return args;
}

export function galaxyResourceReferences(
  documents: ReadonlyMap<string, GalaxyDocument>,
  limit: number,
) {
  const references: GalaxyResourceReference[] = [];
  let dynamic = 0;
  let total = 0;
  for (const [file, document] of documents) {
    const shadowed = new Set(
      document.symbols.filter((symbol) => symbol.kind === "function").map((symbol) => symbol.name),
    );
    const offsets = new Map(
      document
        .calls()
        .filter((call) => !call.member)
        .map((call) => [call.offset, call.name]),
    );
    for (const [index, token] of document.tokens.entries()) {
      const call = offsets.get(token.start);
      if (!call || shadowed.has(call)) continue;
      const catalog = catalogCalls.has(call);
      const position =
        call === "StringExternal"
          ? 0
          : call === "DialogControlHookup"
            ? 2
            : catalog ||
                call === "DialogControlHookupStandard" ||
                call === "DialogControlHookupUnitStatus"
              ? 1
              : -1;
      if (position < 0) continue;
      const args = argumentsOf(document, index + 1);
      const literal = args[position];
      const domain =
        catalog && args[0]?.kind === "identifier"
          ? /^c_gameCatalog([A-Z][A-Za-z0-9]*)$/.exec(args[0].value)?.[1]
          : undefined;
      if (literal?.kind !== "string" || (catalog && !domain)) {
        dynamic++;
        continue;
      }
      total++;
      if (references.length >= limit) continue;
      const origin = { file, offset: token.start, call, key: decodeGalaxyString(literal.value) };
      references.push(
        domain
          ? { ...origin, kind: "data", domain }
          : { ...origin, kind: position === 0 ? "text" : "layout" },
      );
    }
  }
  return { references, dynamic, total, truncated: total > limit };
}
