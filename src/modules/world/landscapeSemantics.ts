import { z } from "zod/v4";
import { materialRoles, materialCatalog, chooseMaterial } from "../terrain/materialSemantics.js";
import type { TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import type { WorldSpec } from "./plan.js";
import { readDecorEvidence } from "../../core/authoring/decorEvidence.js";

const phrase = z.string().trim().min(1).max(170);
const role = z.enum(materialRoles);
export const landscapeScene = z
  .object({
    purpose: phrase,
    trace: phrase,
    clueGroups: z
      .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/))
      .max(16)
      .optional(),
    surfaces: z
      .object({ ground: role.optional(), road: role.optional(), trim: role.optional() })
      .strict()
      .optional(),
  })
  .strict();

type SceneZone = Pick<
  WorldSpec["zones"][number],
  "id" | "tileSet" | "materials" | "landscapeScene" | "decorGroups"
>;

export async function resolveLandscapeZones<T extends SceneZone>(
  input: T[],
  palettes: TerrainSet[],
): Promise<T[]> {
  const catalogs = new Map<string, Awaited<ReturnType<typeof materialCatalog>>>();
  const zones = [];
  for (const zone of input) {
    const scene = zone.landscapeScene;
    for (const id of scene?.clueGroups ?? [])
      if (!zone.decorGroups?.some((group) => group.id === id))
        throw Error("WORLD_UNKNOWN_SCENE_GROUP: " + zone.id + "/" + id);
    if (!scene?.surfaces) {
      zones.push(zone);
      continue;
    }
    const materials = { ...zone.materials };
    for (const slot of ["ground", "road", "trim"] as const) {
      const meaning = scene.surfaces[slot];
      if (!meaning || materials[slot]) continue;
      if (!catalogs.has(zone.tileSet))
        catalogs.set(zone.tileSet, await materialCatalog({ tileSet: zone.tileSet }));
      const allowed = palettes.find((p) => p.id === zone.tileSet)?.textures ?? [];
      const rows = catalogs
        .get(zone.tileSet)!
        .items.filter(
          (row) => allowed.includes(row.id) && row.evidence !== "CATALOG_ASSET_UNAVAILABLE",
        );
      const texture = chooseMaterial(rows, meaning);
      if (!texture)
        throw Error("WORLD_MATERIAL_ROLE_UNAVAILABLE: " + zone.id + "/" + slot + "/" + meaning);
      materials[slot] = texture;
    }
    zones.push({ ...zone, materials });
  }
  return zones;
}

export async function landscapeStories(spec: WorldSpec) {
  const decor = spec.zones.some((z) => z.landscapeScene?.clueGroups?.length)
    ? await readDecorEvidence()
    : undefined;
  return spec.zones.flatMap((zone) => {
    const scene = zone.landscapeScene;
    const site = spec.architecture?.sites[zone.id];
    if (!scene && !site?.scene) return [];
    return [
      {
        zone: zone.id,
        purpose: scene?.purpose ?? site!.purpose,
        trace: scene?.trace ?? site!.scene!.focus,
        requestedRoles: scene?.surfaces,
        surfaces: zone.materials,
        clueGroups: scene?.clueGroups ?? [],
        ...(scene?.clueGroups?.length
          ? {
              clues: zone
                .decorGroups!.filter((group) => scene.clueGroups!.includes(group.id))
                .map((group) => ({
                  group: group.id,
                  placement: group.placement,
                  material: group.material,
                  members: group.members.map(({ actor, count }) => {
                    const guide = decor?.actors[actor];
                    const rule = guide && decor?.rules[guide.role];
                    return {
                      actor,
                      count,
                      role: guide?.role,
                      evidence: guide?.evidence ?? "unclassified",
                      groupWith: rule?.groupWith,
                      keepClear: rule?.clear,
                    };
                  }),
                })),
            }
          : {}),
        support: site?.scene?.support ?? [],
      },
    ];
  });
}
export function landscapeBrief(spec: WorldSpec) {
  const arch = spec.architecture;
  const scenes = spec.zones.flatMap((zone) =>
    zone.landscapeScene
      ? [[zone.id, zone.landscapeScene.purpose + " · " + zone.landscapeScene.trace]]
      : [],
  );
  if (!arch && !scenes.length) return;
  const focus = spec.zones.find((z) => z.id === spec.objective && z.landscapeScene)
    ?? spec.zones.find((z) => z.landscapeScene);
  return {
    goal: arch?.goal ?? focus?.landscapeScene?.purpose ?? spec.name,
    stages: arch?.phases.map((p) => p.goal) ?? [],
    zones: Object.fromEntries([
      ...Object.entries(arch?.sites ?? {}).map(([id, site]) => [id, site.purpose]),
      ...scenes,
    ]),
  };
}
