import * as z from "zod/v4";

/** A previous inspect page can be supplied directly. Only attributes supplied
 * by the caller are compared, and values use exact XML text after entity decoding. */
export const expectedEffects = z
  .array(
    z.object({
      id: z.string().min(1).max(256),
      kind: z.string().regex(/^CCutscene(Node|Element)[A-Za-z0-9]+$/),
      parent: z.string().min(1).max(256).nullable().optional(),
      properties: z.record(z.string().max(256), z.string().max(65536)).optional(),
    }),
  )
  .min(1)
  .max(250);

export type ExpectedEffects = z.infer<typeof expectedEffects>;
type Entry = { id: number; parentId: number | null; tag: string; attrs: Record<string, string> };

export function checkEffectRetention(nodes: readonly Entry[], expected: ExpectedEffects) {
  const index = new Map<string, Entry | null>();
  for (const n of nodes) {
    const id = n.attrs.guid;
    if (id) index.set(id, index.has(id) ? null : n);
  }
  const changes: { id: string; reason: string; fields?: string[] }[] = [];
  for (const item of expected) {
    const current = index.get(item.id);
    if (!current) {
      changes.push({ id: item.id, reason: current === null ? "ambiguous" : "missing" });
      continue;
    }
    const parent = current.parentId === null ? null : (nodes[current.parentId].attrs.guid ?? null);
    if (current.tag !== item.kind) changes.push({ id: item.id, reason: "kind" });
    else if (item.parent !== undefined && parent !== item.parent)
      changes.push({ id: item.id, reason: "parent" });
    else if (item.properties) {
      const fields = Object.entries(item.properties)
        .filter(
          ([key, value]) => !Object.hasOwn(current.attrs, key) || current.attrs[key] !== value,
        )
        .map(([key]) => key);
      if (fields.length) changes.push({ id: item.id, reason: "attributes", fields });
    }
  }
  return {
    passed: changes.length === 0,
    retention: {
      checked: expected.length,
      changes,
      comparison: "guid-kind-parent-and-specified-attributes" as const,
    },
  };
}

/** Editor 98745 omitted Glaze on save for animated 1.3 catalog tracks.
 * Keep raw attributes untouched for round-trip comparisons. */
export function resolveMaterialMode(
  root: Pick<Entry, "tag" | "attrs">,
  attrs: Entry["attrs"],
  hasClips: boolean,
) {
  const mode = attrs.modelMaterialType;
  if (mode === "Glaze" || mode === "Replacement") return { mode, source: "explicit" } as const;
  if (
    mode === undefined &&
    root.tag === "CutsceneState" &&
    Number(root.attrs.cutsceneVersion) === 1.3 &&
    attrs.modelMaterialModel?.trim() &&
    !/[/\\]|\.m3$/i.test(attrs.modelMaterialModel) &&
    !attrs.modelMaterialActor &&
    hasClips
  )
    return { mode: "Glaze", source: "editor-98745-default" } as const;
  return { mode: undefined, source: "unresolved" } as const;
}
