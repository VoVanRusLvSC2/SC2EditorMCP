import { createHash } from "node:crypto";
import type { TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import { escapeXml } from "../../core/formats/documentSchemas.js";
import type {WorldSpec} from "./layoutContracts.js";

type SharedPalette = NonNullable<WorldSpec["sharedPalette"]>;
type MaterialPreferences = Partial<Record<"ground" | "path" | "floor" | "accent" | "scatter", string[]>>;

export function sharedTerrainId(parent: string, palette: SharedPalette) {
  const key = createHash("sha256").update(JSON.stringify([parent, palette])).digest("hex");
  return "MCPSharedTerrain_" + key.slice(0, 16);
}

export function sharedTerrainCatalog(set: TerrainSet, parent: TerrainSet) {
  const array = (tag: "BlendTextures" | "CliffSets", values: string[], inheritedCount: number) => {
    const entries = values.map((id, index) => `    <${tag} index="${index}" value="${escapeXml(id)}"/>`);
    for (let index = values.length; index < inheritedCount; index++)
      entries.push(`    <${tag} index="${index}" removed="1"/>`);
    return entries.join("\n");
  };
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<Catalog>",
    `  <CTerrain id="${escapeXml(set.id)}" parent="${escapeXml(parent.id)}">`,
    array("BlendTextures", set.textures, parent.textures.length),
    array("CliffSets", set.cliffs, parent.cliffs.length),
    "  </CTerrain>",
    "</Catalog>",
    "",
  ].join("\n");
}

export function worldTerrainSets(ids: readonly string[], catalog: TerrainSet[]) {
  return [...new Set(ids)].map((id) => {
    const set = catalog.find((s) => s.id === id);
    if (!set || set.generic || set.unsupported?.length || !set.textures.length || set.textures.length > 8)
      throw Error("WORLD_PALETTE_UNAVAILABLE: " + id);
    return set;
  });
}

export function resolveSharedPalette(sources: TerrainSet[], palette: SharedPalette) {
  const byId = new Map(sources.map((set) => [set.id, set]));
  for (const slot of palette) {
    if (!byId.get(slot.tileSet)?.textures.includes(slot.id))
      throw Error("WORLD_SHARED_TEXTURE_UNAVAILABLE: " + slot.tileSet + "/" + slot.id);
  }
  const textures = palette.map((slot) => slot.id);
  const logical = sources.map((set) => {
    const allowed = textures.filter((id) => set.textures.includes(id));
    if (!allowed.length) throw Error("WORLD_SHARED_TILESET_UNCOVERED: " + set.id);
    return { ...set, textures: allowed };
  });
  return {
    logical,
    physical: [{
      ...sources[0],
      id: sharedTerrainId(sources[0].id, palette),
      textures,
      cliffs: [...new Set(sources.flatMap((set) => set.cliffs))],
      sourcePaths: [...new Set(sources.flatMap((set) => set.sourcePaths))],
    }],
  };
}

export function selectSharedPalette(
  sources: TerrainSet[],
  zones: ReadonlyArray<{ tileSet: string; biome: "natural" | "engineered"; style?: string }>,
  styles: Record<string, { profile: string; materials: MaterialPreferences }>,
  budget: number,
) {
  const groups = sources.map((set) => {
    const consumers = zones.filter((zone) => zone.tileSet === set.id);
    const preferred = styles[set.id]?.materials;
    const forest = consumers.some((zone) =>
      zone.biome === "natural" && (zone.style ?? styles[set.id]?.profile) === "forest");
    const built = consumers.some((zone) => zone.biome === "engineered");
    const vegetation = forest ? set.textures.filter((id) => /grass|brush|moss/i.test(id)) : [];
    const usable = (...candidates: Array<string[] | undefined>) =>
      [...new Set(candidates.flatMap((list) => list ?? []))].filter((id) => set.textures.includes(id));
    const ground = usable(built ? preferred?.floor : vegetation, preferred?.ground, set.textures)[0];
    const pathCandidates = usable(preferred?.path, preferred?.ground, set.textures);
    const path = pathCandidates.find((id) => id !== ground) ?? ground;
    const extras = usable(built ? preferred?.accent : vegetation, preferred?.scatter, set.textures)
      .filter((id) => id !== ground && id !== path);
    return { set, ground, path, extras };
  });
  const slots = new Map<string, SharedPalette[number]>();
  for (const role of ["ground", "path"] as const) {
    for (const group of groups) {
      const id = group[role];
      if (slots.has(id)) continue;
      if (slots.size >= budget)
        throw Error(`WORLD_SHARED_PALETTE_BUDGET: ${group.set.id}/${role} (${id}) in ${budget} slots`);
      slots.set(id, { id, tileSet: group.set.id });
    }
  }
  for (let rank = 0; rank < 8 && slots.size < budget; rank++) {
    for (const { set, extras } of groups) {
      if (slots.size >= budget) break;
      const id = extras[rank];
      if (id && !slots.has(id)) slots.set(id, { id, tileSet: set.id });
    }
  }
  const materials = new Map(groups.map(({ set, ground, path }) => [set.id, {
    ground,
    road: path,
    scatter: [...slots.keys()].filter((id) => set.textures.includes(id)),
  }]));
  return { slots: [...slots.values()], materials };
}
