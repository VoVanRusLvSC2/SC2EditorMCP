import { promises as fs } from "node:fs";
import path from "node:path";
import { documentInfo } from "../../core/documentMetadata.js";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import { Workspace } from "../../core/workspace.js";
import { ModelMeasurements } from "../assets/measurement.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { placeArchitectureForces } from "./architectureForces.js";
import { auditBaseScale } from "./baseScale.js";
import {
  CaptureSurface,
  digest,
  hasCampaignStages,
  plannedTerrain,
  summarizeCoverage,
  versionFor,
} from "./buildSupport.js";
import { selectDecorCoverage } from "./decorCoverage.js";
import { fitSceneMarkers, type MarkerSize } from "./frameMarker.js";
import { interceptionAccess } from "./interceptionAccess.js";
import { fitJungleSites } from "./jungleSites.js";
import { landscapeStories } from "./landscapeSemantics.js";
import {
  assertMissionCirculation,
  assertOperationalCourts,
  auditMissionArchitecture,
} from "./missionArchitectureAudit.js";
import { campaignLandscapeEnabled, loadCampaignLandscape } from "./missionLandscape.js";
import { resolveOperationalCourts } from "./operationalCourts.js";
import { resolveSharedPalette, sharedTerrainCatalog, worldTerrainSets } from "./palettes.js";
import { planWorld, type WorldSpec } from "./plan.js";
import { publishPlan } from "./planningStages.js";
import { loadRoomRecipes } from "./roomDressing.js";
import { structureLayout, worldPathing, type Structures } from "./structures.js";
import { compileWorldSurface } from "./surface.js";
import type { WorldWorkspace } from "./workspace.js";
export type ZonePlanningContext = {
  readonly preflightArchitecture: WorldWorkspace["preflightArchitecture"];
  readonly providers: WorldWorkspace["providers"];
  readonly resources: WorldWorkspace["resources"];
  readonly root: WorldWorkspace["root"];
  readonly savePlan: WorldWorkspace["savePlan"];
};

export async function resources(
  ctx: ZonePlanningContext,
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

export async function frameCampaignMarkers(
  ctx: ZonePlanningContext,
  spec: WorldSpec,
  editable: Set<string>,
  sizes: Map<string, MarkerSize>,
  flexible: Set<string>,
) {
  const providers = ctx.providers();
  const resolution = await providers.document.dependencies.resolve(spec.dependencies, true);
  const layout = planWorld(spec),
    structures = structureLayout(spec, layout);
  const { sets, campaign, zonePalettes } = await ctx.resources(
    spec,
    layout,
    structures,
    resolution,
  );
  const surface = compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
  const terrain = plannedTerrain(spec, structures, surface.files);
  const forces = placeArchitectureForces(spec, layout, structures, terrain);
  if (spec.zones.every((z) => !z.landmark || sizes.has(z.id)))
    return fitSceneMarkers(spec, layout, structures, terrain, forces, sizes, editable, flexible);
  await fs.mkdir(ctx.root(), { recursive: true });
  const tmp = await fs.mkdtemp(path.join(ctx.root(), "marker-"));
  try {
    const declared = resolution.direct.map((e) => e.specification);
    await fs.writeFile(path.join(tmp, "DocumentInfo"), documentInfo(declared, false));
    const copy = new Workspace(tmp);
    const native = new Set([
      ...implicitSc2CatalogFiles,
      ...(await providers.catalogFiles()),
      "actordata.xml",
      "modeldata.xml",
    ]);
    const browse = await prepareMissionCatalog(
      copy,
      providers.casc,
      { resolvedDependencies: resolution },
      native,
    );
    const palette = new DecorPalette(
      browse,
      new ModelMeasurements(copy, providers.casc),
      undefined,
      true,
    );
    await browse.withSnapshot(async () => {
      for (const z of spec.zones) {
        const m = z.landmark;
        if (!m) continue;
        const asset = await palette.resolve({
          id: m.actor,
          variation: m.variation ?? 0,
          preview: false,
        });
        const { min, max } = asset.measured.measurement.bounds;
        sizes.set(z.id, {
          radius: Math.hypot(
            Math.max(Math.abs(min[0]), Math.abs(max[0])),
            Math.max(Math.abs(min[1]), Math.abs(max[1])),
          ),
          roof: max[2],
        });
      }
    });
    return fitSceneMarkers(spec, layout, structures, terrain, forces, sizes, editable, flexible);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

export async function planTempleAssault(
  ctx: ZonePlanningContext,
  spec: WorldSpec,
  resolved?: DependencyResolution,
) {
  const resolution =
    resolved ?? (await ctx.providers().document.dependencies.resolve(spec.dependencies, true));
  const failures: { seed: number; issue: string }[] = [];
  // Preserve authored coordinates. Try nearby terrain seeds only when the native
  // relief intersects the otherwise valid temple court or its route to the road.
  for (let attempt = 0; attempt < 5; attempt++) {
    const seed = (spec.seed + attempt) & 0x7fffffff;
    const candidate = { ...spec, seed };
    const layout = planWorld(candidate);
    const structures = structureLayout(candidate, layout);
    fitJungleSites(candidate, layout, structures);
    const resources = await ctx.resources(candidate, layout, structures, resolution);
    try {
      compileWorldSurface(
        candidate,
        layout,
        resources.sets,
        resources.campaign,
        structures,
        resources.zonePalettes,
      );
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/^(WORLD_TEMPLE_COMPLEX_CLEARANCE|WORLD_TEMPLE_OUTPOST_CLEARANCE|HEIGHT_QUANTIZATION_RANGE):/.test(
          error.message,
        )
      )
        throw error;
      failures.push({ seed, issue: error.message });
      continue;
    }
    return {
      ...(await ctx.savePlan(candidate, layout, structures, resolution, resources)),
      seed,
      templeTerrainSelection: { requestedSeed: spec.seed, failures },
    };
  }
  throw Error("WORLD_TEMPLE_TERRAIN_NO_CANDIDATE: " + JSON.stringify(failures));
}

export function preflightArchitecture(
  ctx: ZonePlanningContext,
  spec: WorldSpec,
  layout: ReturnType<typeof planWorld>,
  structures: Structures,
  resources: Awaited<ReturnType<WorldWorkspace["resources"]>>,
  captureSurface?: CaptureSurface,
) {
  const architecture = layout.architecture;
  const courts = resolveOperationalCourts(architecture, structures);
  const hasBaseTargets = spec.architecture?.firstLook?.stops.some((stop) => stop.scaleTarget);
  const stagePlan = hasCampaignStages(spec);
  if (architecture && (hasBaseTargets || courts.length || stagePlan)) {
    const { sets, campaign, zonePalettes } = resources;
    const surface = compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
    // The audit adds a pathing mask. Keep the reusable render inputs pristine.
    const terrain = plannedTerrain(spec, structures, surface.files);
    captureSurface?.(surface, [spec, layout, sets, campaign, structures, zonePalettes]);
    const authored = placeArchitectureForces(spec, layout, structures, terrain);
    const baseScale = hasBaseTargets
      ? auditBaseScale(spec, layout, structures, authored)
      : undefined;
    if (!courts.length && !stagePlan)
      return { baseScale, operationalCourts: undefined, campaignPreflight: undefined };
    terrain.sources.set("CellAttribute_Pnp", worldPathing(spec, structures));
    const units = authored.map((unit) => ({ ...unit, id: unit.catalogId }));
    const movement = auditMissionArchitecture(
      spec,
      architecture,
      terrain,
      authored.filter((unit) => unit.stationary),
      [],
      undefined,
      [],
      structures.facility.terraces,
      courts,
      units,
    );
    if (stagePlan) assertMissionCirculation(movement);
    else assertOperationalCourts(movement);
    return {
      baseScale,
      operationalCourts: movement.operationalCourts,
      ...(stagePlan && {
        campaignPreflight: {
          forces: authored.length,
          courts: courts.length,
          journeys: movement.journeys.map((j) => ({
            id: j.id,
            profiles: j.options[0].profiles.map(({ profile, passed, length, minimumWidth }) => ({
              profile,
              passed,
              length,
              minimumWidth,
            })),
          })),
          evidence: "compiled terrain and stationary roster before decoration",
        },
      }),
    };
  }
}

export async function savePlan(
  ctx: ZonePlanningContext,
  spec: WorldSpec,
  layout: ReturnType<typeof planWorld>,
  structures: Structures,
  resolved?: DependencyResolution,
  prepared?: Awaited<ReturnType<WorldWorkspace["resources"]>>,
  preparedPreflight?: ReturnType<WorldWorkspace["preflightArchitecture"]>,
  captureSurface?: CaptureSurface,
) {
  const resources = prepared ?? (await ctx.resources(spec, layout, structures, resolved));
  if (
    !resources.campaign &&
    (spec.landscape === "campaign" ||
      spec.decorBudget ||
      spec.zones.some((z) => z.style) ||
      structures.embankments.length ||
      structures.edges.some((edge) => edge.area) ||
      structures.facility.terraces.length)
  )
    throw Error("WORLD_CAMPAIGN_LANDSCAPE_REQUIRED");
  const preflight =
    preparedPreflight ??
    ctx.preflightArchitecture(spec, layout, structures, resources, captureSurface);
  const payload = JSON.stringify({ spec, resources, layout });
  const planId = await publishPlan(ctx.root(), payload);
  return {
    planId,
    mode: spec.mode,
    landscapeStories: await landscapeStories(spec),
    ...(spec.referenceDensity
      ? { referenceDensity: spec.referenceDensity, decorTarget: spec.decorTarget }
      : {}),
    zones: layout.zones.map((z, i) => ({
      id: z.id,
      center: z.center,
      tileSet: z.tileSet,
      blocks: layout.counts[i],
      ...(z.composition ? { composition: z.composition } : {}),
    })),
    routes: layout.routes,
    ...(layout.architecture ? { architecture: layout.architecture } : {}),
    ...(preflight || {}),
    ...(layout.freightArchitecture ? { freightArchitecture: layout.freightArchitecture } : {}),
    ...(layout.railways
      ? { railways: layout.railways.map(({ id, knots, length }) => ({ id, knots, length })) }
      : {}),
    ...(layout.railways?.some((rail) => rail.interception)
      ? { interceptions: interceptionAccess(layout, spec.starts[0]) }
      : {}),
    ...(spec.stages ? { stages: spec.stages } : {}),
    ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
    ...(layout.regionalMassif ? { regionalMassif: layout.regionalMassif } : {}),
    ...(layout.farmPlots ? { farmPlots: layout.farmPlots } : {}),
    ...(layout.decorGroups.length ? { decorGroups: layout.decorGroups } : {}),
    structures,
    ...(resources.campaign
      ? {
          landscape: {
            ...(resources.coverage ? {} : { decorBudget: resources.campaign.decorBudget }),
            zones: resources.campaign.zones.map(({ id, profile, style, materials, roles }) => ({
              id,
              profile,
              style,
              materials,
              requiredRoles: roles.map((r) => r.label),
            })),
            cliffs: resources.campaign.features
              .filter((f) => f.strokes.length)
              .map(({ strokes, peak, rotation, ...feature }) => feature),
            ...(layout.zones.some((zone) => zone.landform)
              ? {
                  landforms: [
                    ...layout.zones
                      .filter((zone) => zone.landform === "plain")
                      .map((zone) => ({ zone: zone.id, form: zone.landform })),
                    ...resources.campaign.features
                      .filter((feature) => feature.form)
                      .map(({ strokes, peak, rotation, ...feature }) => feature),
                  ],
                }
              : {}),
          },
        }
      : {}),
    palettes: resources.sets.map((s) => ({ id: s.id, textures: s.textures })),
    ...(spec.sharedPalette ? { sharedPalette: spec.sharedPalette } : {}),
    ...(spec.blendNaturalBoundaries ? { blendNaturalBoundaries: true } : {}),
    ...(resources.coverage ? { decorCoverage: summarizeCoverage(resources.coverage) } : {}),
    gameBuild: resources.build,
  };
}
