import type { MissionBuildProviders } from "../mission/buildMap.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { documentInfo } from "../../core/documentMetadata.js";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import { Workspace } from "../../core/workspace.js";
import {worldPalette} from "./worldPalette.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { placeArchitectureForces } from "./architectureForces.js";
import { auditBaseScale } from "./baseScale.js";
import { CaptureSurface, hasCampaignStages, plannedTerrain, summarizeCoverage } from "./buildSupport.js";

import { fitSceneMarkers, type MarkerSize } from "./frameMarker.js";
import { interceptionAccess } from "./interceptionAccess.js";
import { fitJungleSites } from "./jungleSites.js";
import { landscapeStories } from "./landscapeSemantics.js";
import { assertMissionCirculation, assertOperationalCourts, auditMissionArchitecture } from "./missionArchitectureAudit.js";

import { resolveOperationalCourts } from "./operationalCourts.js";

import { planWorld, type WorldSpec } from "./plan.js";
import { publishPlan } from "./planningStages.js";

import { structureLayout, worldPathing, type Structures } from "./structures.js";
import { compileWorldSurface } from "./surface.js";
import type {resources as resolveResources} from "./resourcePlan.js";
export {resources} from "./resourcePlan.js";
type Bound<T> = T extends (ctx:infer _Context,...args:infer A)=>infer R ? (...args:A)=>R : never;
export interface ZonePlanningContext {
  readonly providers:()=>MissionBuildProviders;
  readonly root:()=>string;
  readonly resources: Bound<typeof resolveResources>;
  readonly preflightArchitecture: Bound<typeof preflightArchitecture>;
  readonly savePlan: Bound<typeof savePlan>;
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
    const palette = worldPalette(browse,copy,providers.casc);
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
  resources: Awaited<ReturnType<typeof resolveResources>>,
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
  prepared?: Awaited<ReturnType<typeof resolveResources>>,
  preparedPreflight?: ReturnType<typeof preflightArchitecture>,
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
