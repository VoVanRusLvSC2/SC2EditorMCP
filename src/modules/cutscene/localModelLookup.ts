import { scanXml } from "../../core/xmlScanner.js";

type ReadCatalog = (file: string) => Promise<{ text: string; staged: boolean; exists: boolean }>;

// Only claim a local binding for a unique, explicit CModel/Model. An unresolved
// link may still belong to another component or to the game's dependencies.
export async function localModelIndex(read: ReadCatalog) {
  const file = await read("Base.SC2Data/GameData/ModelData.xml");
  const result = new Map<string, string | null>();
  if (!file.staged && !file.exists) return result;
  const { nodes, rootIds, diagnostics } = scanXml(file.text);
  if (diagnostics.length || rootIds.length !== 1 || nodes[rootIds[0]].tag !== "Catalog")
    throw new Error("CUTSCENE_LOCAL_CATALOG_INVALID");
  for (const id of nodes[rootIds[0]].childIds) {
    const row = nodes[id];
    const key = row.attrs.id;
    if (row.tag !== "CModel" || !key) continue;
    const fields = row.childIds.map((i) => nodes[i]).filter((n) => n.tag === "Model");
    const single =
      fields.length === 1 && !fields[0].attrs.removed && !row.attrs.removed && !result.has(key);
    result.set(key, single ? fields[0].attrs.value || null : null);
  }
  return result;
}
export function localModelLookup(read: ReadCatalog) {
  let index: ReturnType<typeof localModelIndex> | undefined;
  return async (id: string) => {
    const value = (await (index ??= localModelIndex(read))).get(id);
    if (value === null) throw new Error("CUTSCENE_LOCAL_CATALOG_AMBIGUOUS: " + id);
    return value;
  };
}
