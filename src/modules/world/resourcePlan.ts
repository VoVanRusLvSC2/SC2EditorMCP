import type { MissionBuildProviders } from "../mission/buildMap.js";

import type { DependencyResolution } from "../document/dependencies.js";

import { digest, versionFor } from "./buildSupport.js";
import { selectDecorCoverage } from "./decorCoverage.js";

import { campaignLandscapeEnabled, loadCampaignLandscape } from "./missionLandscape.js";

import { resolveSharedPalette, sharedTerrainCatalog, worldTerrainSets } from "./palettes.js";
import { planWorld, type WorldSpec } from "./plan.js";

import { loadRoomRecipes } from "./roomDressing.js";
import { type Structures } from "./structures.js";

export async function resources(
  ctx: {providers:()=>MissionBuildProviders},
  spec: WorldSpec,
  layout: ReturnType<typeof planWorld>,
  structures: Structures,
  resolved?: DependencyResolution,
  version = versionFor(spec),
) {
  const resolution =
    resolved ?? (await ctx.providers().document.dependencies.resolve(spec.dependencies, true));
  const sourceSets = worldTerrainSets(
    layout.zones.map((zone) => zone.tileSet),
    resolution.terrainSets,
  );
  const shared = spec.sharedPalette
    ? resolveSharedPalette(sourceSets, spec.sharedPalette)
    : undefined;
  const sets = shared?.physical ?? sourceSets;
  const sharedCatalog = shared ? sharedTerrainCatalog(sets[0], sourceSets[0]) : undefined;
  if (shared && resolution.terrainSets.some((set) => set.id === sets[0].id))
    throw Error("WORLD_SHARED_TERRAIN_ID_CONFLICT: " + sets[0].id);
  for (const zone of layout.zones) {
    const materials = zone.materials;
    if (zone.landform && (!campaignLandscapeEnabled(spec) || zone.biome !== "natural"))
      throw Error("WORLD_LANDFORM_REQUIRES_NATURAL_CAMPAIGN_ZONE: " + zone.id);
    if (zone.room && zone.biome !== "engineered")
      throw Error("WORLD_ROOM_REQUIRES_ENGINEERED_ZONE: " + zone.id);
    const required = [
      materials?.ground,
      materials?.road,
      materials?.roadEdge,
      materials?.trim,
      zone.composition?.pavingTexture,
      ...(zone.composition?.pockets.flatMap((pocket) => (pocket.paint ? [pocket.material] : [])) ??
        []),
      ...(materials?.scatter ?? []),
      zone.room?.floor,
      zone.room?.trim,
      ...(zone.decorGroups?.map((group) => group.material) ?? []),
      ...(zone.facility?.spaces.flatMap((part) => [
        part.floor,
        part.trim,
        ...part.inlays.map((inlay) => inlay.floor),
      ]) ?? []),
      ...(zone.facility?.passages.flatMap((part) => [part.floor, part.trim]) ?? []),
      zone.facility?.grounds?.floor,
      zone.facility?.grounds?.trim,
      zone.facility?.grounds?.exterior,
      ...(zone.facility?.terraces.flatMap((terrace) => (terrace.floor ? [terrace.floor] : [])) ??
        []),
    ];
    for (const id of required)
      if (id && !sets[zone.bank].textures.includes(id))
        throw Error("WORLD_MATERIAL_UNAVAILABLE: " + zone.id + "/" + id);
  }
  const campaign = await loadCampaignLandscape(spec, layout, sets, structures, shared?.logical);
  if (spec.decorBudget && spec.decorReference) throw Error("WORLD_DECOR_BUDGET_REFERENCE_CONFLICT");
  const reference = spec.decorReference ?? (campaign && !spec.decorBudget ? "auto" : undefined);
  const coverage = reference
    ? await selectDecorCoverage(layout, reference, spec.architecture?.referenceMode)
    : undefined;
  if (coverage && campaign) coverage.minimum = Math.max(coverage.minimum, campaign.decorBudget.min);
  return {
    sets,
    ...(shared ? { zonePalettes: shared.logical, sharedCatalog } : {}),
    generatorVersion: version,
    ...(structures.facility.spaces.some(
      ({ roomComposition }) => roomComposition && "activity" in roomComposition,
    )
      ? { roomRecipeRevision: (await loadRoomRecipes()).revision }
      : {}),
    campaign,
    coverage,
    localDependencies: resolution.source.localTrees.map((t) => ({
      root: t.root,
      sha256: digest(JSON.stringify(t.manifest)),
    })),
    build: resolution.source.build,
    dependencies: resolution.ordered.map((d) => d.file),
  };
}
