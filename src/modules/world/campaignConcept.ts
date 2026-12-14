import { promises as fs } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { CompiledWorldSurface, digest } from "./buildSupport.js";
import { campaignDesign, compileCampaignDesign, type CampaignDesign } from "./campaignDesign.js";
import { campaignPool, campaignPoolShape } from "./campaignPools.js";
import { readCampaignSurvey, studyCampaign } from "./campaignProfile.js";
import { campaignCandidates, planningDeadline } from "./campaignSearch.js";
import { edgeStations } from "./edgeDressing.js";
import { editableRelief } from "./editableRelief.js";
import { fitSceneMarkers, type MarkerSize } from "./frameMarker.js";
import { compareLayouts, layoutProfile } from "./layoutSimilarity.js";
import { planWorld, resolveWorldSpec, seedFor } from "./plan.js";
import { designPortCells } from "./portCells.js";
import { resolvePortFinishing } from "./portFinishing.js";
import { compileWorldSurface } from "./surface.js";
import { parseTacticalSurvey } from "./tacticalScheme.js";
import type { WorldGeneration } from "./generation.js";
export type CampaignConceptContext = {
  readonly frameCampaignMarkers: WorldGeneration["frameCampaignMarkers"];
  readonly key: WorldGeneration["key"];
  readonly loadSurfaceInputs: WorldGeneration["loadSurfaceInputs"];
  readonly plan: WorldGeneration["plan"];
  readonly planSpec: WorldGeneration["planSpec"];
  readonly prepareSkeleton: WorldGeneration["prepareSkeleton"];
  readonly renderSkeleton: WorldGeneration["renderSkeleton"];
  readonly root: WorldGeneration["root"];
  readonly workspace: WorldGeneration["workspace"];
};

export async function planCampaign(
  ctx: CampaignConceptContext,
  source: CampaignDesign | string,
  seed: number,
  views: boolean,
  referenceSurvey?: string,
) {
  const campaignSearchStage = await prepareCampaignSearch(ctx, source, seed, views, referenceSurvey);
  const campaignConceptStage = await selectCampaignConcept(campaignSearchStage);
  const {
    specification, started, result, reference, surface, design, search, index, markerTrials,
    useDiversity, concepts, decorationVariants, requested, threshold, measureRelief, alternatives,
    options
  } = campaignConceptStage;
  const stations = (edge: Parameters<typeof edgeStations>[0]) =>
    edgeStations(edge).map(([{ actor, x, y }]) => ({
      actor,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
    }));
  const cliffDressing = (specification.siteContours ?? []).flatMap((contour) =>
    contour.dressing ? [{ id: contour.id, stations: stations(contour.dressing) }] : [],
  );
  const shoreDressing = (specification.pools ?? []).flatMap((pool, i) =>
    (campaignPoolShape(campaignPool.parse(pool), seed).shore ?? []).map((shore) => ({
      pool: i,
      id: shore.id,
      purpose: shore.purpose,
      stations: stations(shore),
    })),
  );

  const plannedMs = Math.round(performance.now() - started);
  const artifact = ctx.key(path.join(ctx.root(), result.planId, "plan.json"));
  const prepared =
    views || reference
      ? await ctx.prepareSkeleton(result.planId, "architecture", undefined, surface)
      : undefined;
  const sketch = views && prepared ? await ctx.renderSkeleton(prepared, "architecture") : undefined;
  const renderMs = sketch ? Math.round(performance.now() - started) - plannedMs : undefined;
  const benchmark =
    reference && prepared
      ? studyCampaign(reference, parseTacticalSurvey(prepared.source))
      : undefined;
  return {
    planId: result.planId,
    name: design.name,
    seed,
    stages: design.beats.length,
    ...(search && {
      composition: {
        selected: index,
        ...(markerTrials.length && { markerTrials }),
        ...(useDiversity && {
          concepts,
          decorationVariants,
          requested,
          threshold,
          scope: "preflight plans, normalized editable features, eight orientations",
          ...(measureRelief && {
            reliefScope:
              "Compiled editable feature delta against identical terrain without those features. Cell mean +/-1 or changed cliff. Pooled Jaccard at the layout orientation.",
          }),
        }),
        referenceSurvey: search.referenceSurvey,
        structuralFamilies: useDiversity
          ? concepts.length
          : new Set(alternatives?.map((a) => a.fingerprint.structure)).size,
        ...(useDiversity && {
          candidateFamilies: new Set(alternatives?.map((a) => a.fingerprint.structure)).size,
          ...(concepts.length < requested && {
            shortfall: requested - concepts.length,
            reason: decorationVariants.length
              ? "Fixed layout. Alternatives vary only in dressing or stations."
              : "No more eligible candidates within the search budget. See rejected candidates.",
          }),
        }),
        alternatives,
        rejected: search.rejected,
        policy: options?.catalog ?? "wol_main",
      },
    }),
    phase: "planned",
    artifact,
    plannedMs,
    ...(benchmark && { benchmark }),
    ...(cliffDressing.length ? { cliffDressing } : {}),
    ...(shoreDressing.length ? { shoreDressing } : {}),
    ...(specification.sideObjectives ? { sideObjectives: specification.sideObjectives } : {}),
    ...(specification.stages?.some((stage) => stage.waves)
      ? {
          waves: specification.stages.flatMap((stage) =>
            (stage.waves ?? []).map((wave) => ({ ...wave, stage: stage.id, site: stage.zone })),
          ),
        }
      : {}),
    ...(result.campaignPreflight && { preflight: result.campaignPreflight }),
    ...(sketch && {
      geometrySha256: sketch.geometrySha256,
      renderMs,
      levels: {
        concept: sketch.conceptPreview,
        districts: [sketch.layoutPreview, sketch.districtMaterials, sketch.districtForces],
        technical: [
          sketch.gridPreview,
          sketch.materialsPreview,
          sketch.sectorPreview,
          sketch.reliefPreview,
          sketch.atlas,
          ...(sketch.equipment ? [sketch.equipment] : []),
        ],
      },
      survey: sketch.survey,
    }),
  };
}

export async function portConcept(
  ctx: CampaignConceptContext,
  input: unknown,
  profile: "compound" | "distributed" = "compound",
) {
  const source = resolveWorldSpec(input);
  if (!source.portLandscape) throw Error("WORLD_PORT_CONCEPT_REQUIRES_PORT_LANDSCAPE");
  const spec = resolveWorldSpec({
    ...source,
    portLandscape: {
      ...source.portLandscape,
      style: source.portLandscape.style ?? "covert-industrial",
      garrisons: {
        ...source.portLandscape.garrisons,
        profile,
        colors: source.portLandscape.garrisons?.colors ?? { player: 2, fort: 6, exchange: 15 },
      },
    },
  });
  const sketch = planWorld(spec);
  const cells =
    sketch.portCells ??
    designPortCells(spec, sketch.portFloors!, sketch.routes, sketch.portShorePassages);
  const detailed = { ...spec, portLandscape: { ...spec.portLandscape!, cellPlan: cells } };
  const plan = await ctx.plan(detailed);
  const folder = path.join(ctx.root(), plan.planId);
  const concept = {
    version: 1,
    title: spec.name,
    seed: spec.seed,
    width: spec.width,
    height: spec.height,
    style: detailed.portLandscape.style,
    baseProfile: profile,
    playableBounds: spec.playableBounds,
    sites: sketch
      .portFloors!.filter((floor) => floor.zone)
      .map((floor) => ({
        zone: floor.zone,
        role: floor.role,
        level: floor.level,
        center: sketch.zones.find((zone) => zone.id === floor.zone)!.center,
        base: profile === "distributed" || ["arrival", "customs", "exchange"].includes(floor.role),
      })),
    routes: spec.connections.map(({ from, to, width }) => ({ from, to, width })),
    ...(sketch.architecture ? { missionArchitecture: sketch.architecture } : {}),
    ...(detailed.portLandscape.frontages ? { frontages: detailed.portLandscape.frontages } : {}),
    ...(detailed.portLandscape.districts ? { districts: detailed.portLandscape.districts } : {}),
    ...(detailed.portLandscape.finishing
      ? { finishing: resolvePortFinishing(spec, sketch.portFloors!) }
      : {}),
    ...(detailed.portLandscape.shoreRoutes
      ? { shoreRoutes: detailed.portLandscape.shoreRoutes }
      : {}),
    ...(sketch.portShorePassages ? { shorePassages: sketch.portShorePassages } : {}),
    ...(detailed.portLandscape.surfaceWorks
      ? { surfaceWorks: detailed.portLandscape.surfaceWorks }
      : {}),
    ...(detailed.portLandscape.approaches
      ? { baseApproaches: detailed.portLandscape.approaches }
      : {}),
    approaches: spec.portLandscape?.approachScenes ?? [],
    scrappingAreas: sketch
      .portFloors!.filter((floor) => floor.role === "scrap")
      .map((floor) => ({
        center: floor.props[0],
        machinery: floor.machinery,
      })),
    runoffBasins:
      sketch.portDrains?.map(({ basin, bank, cellCount, id, purpose }) => ({
        basin,
        bank,
        cellCount,
        id,
        purpose,
      })) ?? [],
  };
  const files = {
    concept: "Port-Concept.json",
    grid: "Port-Grid-5x5.json",
    input: "Port-WorldSpec.json",
  };
  for (const [file, value] of [
    [files.concept, concept],
    [files.grid, cells],
    [files.input, detailed],
  ] as const)
    await fs.writeFile(path.join(folder, file), JSON.stringify(value, null, 2));
  return {
    ...plan,
    concept: ctx.key(path.join(folder, files.concept)),
    grid: ctx.key(path.join(folder, files.grid)),
    input: ctx.key(path.join(folder, files.input)),
    cellPlanSha256: digest(JSON.stringify(cells)),
    gridSize: [cells.columns, cells.rows],
    step: cells.step,
  };
}

async function prepareCampaignSearch(
  ctx: CampaignConceptContext,
  source: CampaignDesign | string,
  seed: number,
  views: boolean,
  referenceSurvey?: string,) {
  let design: CampaignDesign;
  if (typeof source === "string") {
    const file = ctx.workspace.resolveUserPath(source);
    if (path.extname(file).toLowerCase() !== ".json" || (await fs.stat(file)).size > 512 * 1024)
      throw Error("WORLD_INVALID_CAMPAIGN_DESIGN_FILE");
    design = campaignDesign.parse(
      JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")),
    );
  } else design = source;
  const reference = referenceSurvey
    ? await readCampaignSurvey(ctx.workspace, referenceSurvey)
    : undefined;
  const started = performance.now();
  const deadline = planningDeadline(design.compositionSearch?.budgetMs);
  const search = design.compositionSearch
    ? await campaignCandidates(design, seed, reference, deadline)
    : undefined;
  const alternatives = search?.variants.map(({ spec, ...details }) => details);
  const candidates = search?.variants ?? [{ spec: compileCampaignDesign(design, seed), index: 0 }];
  const options = design.compositionSearch;
  const editable = new Set(
    Object.entries(options?.sites ?? {})
      .filter(([, s]) => s.vary.includes("landmark"))
      .map(([id]) => id),
  );
  // All candidates in one search share the same declared packages and site actors.
  const flexible = new Set(
    [...editable].filter((id) => options?.sites[id].vary.includes("landmarkSide")),
  );
  const markerSizes = new Map<string, MarkerSize>();
  const markerTrials: { index: number; decisions: ReturnType<typeof fitSceneMarkers> }[] = [];
  const requested = options?.concepts ?? 1;
  const useDiversity = !!(options?.concepts || options?.previousPlanIds?.length);
  const threshold = options?.minimumDifference ?? 0.15;
  const measureRelief =
    useDiversity &&
    design.sites.some(
      (s) => s.biome === "natural" && options?.sites[s.id]?.vary.includes("landform"),
    );
  const history: { planId: string; profile: ReturnType<typeof layoutProfile> }[] = [];
  for (const planId of new Set(options?.previousPlanIds ?? [])) {
    deadline.check("history");
    const saved = measureRelief ? await ctx.loadSurfaceInputs(planId) : undefined;
    const previous = saved?.spec ?? (await ctx.planSpec(planId));
    if (!previous.architecture?.referenceMode)
      throw Error("WORLD_SIMILARITY_REQUIRES_CAMPAIGN " + planId);
    const profile = layoutProfile(previous, design);
    if (saved) {
      const { spec, layout, sets, campaign, structures, zonePalettes } = saved;
      profile.relief = editableRelief(profile.editableSites, [
        spec,
        layout,
        sets,
        campaign,
        structures,
        zonePalettes,
      ]);
      deadline.check("history relief");
    }
    history.push({ planId, profile });
  }
  const decorationVariants: { index: number; planId: string; artifact: string }[] = [];
  const concepts: {
    index: number;
    planId: string;
    artifact: string;
    summary: ReturnType<typeof layoutProfile>["summary"];
    nearest?: ReturnType<typeof compareLayouts> & { planId: string };
  }[] = [];
  return {
    candidates, useDiversity, design, concepts, search, history, deadline, measureRelief, seed,
    decorationVariants, requested, threshold, editable, ctx, markerSizes, flexible, markerTrials, views,
    reference, started, alternatives, options
  };
}

async function selectCampaignConcept(stageInput: Awaited<ReturnType<typeof prepareCampaignSearch>>) {
  const {
    candidates, useDiversity, design, concepts, search, history, deadline, measureRelief, seed,
    decorationVariants, requested, threshold, editable, ctx, markerSizes, flexible, markerTrials, views,
    reference, started, alternatives, options
  } = stageInput;
  let surface: CompiledWorldSurface | undefined;
  const select = async () => {
    let primary;
    const measured = new Map<
      number,
      { result: Awaited<ReturnType<WorldGeneration["plan"]>>; surface?: CompiledWorldSurface }
    >();
    const ranked = candidates.map((c) => ({
      ...c,
      profile: useDiversity ? layoutProfile(c.spec, design) : undefined,
      nearest: undefined as (typeof concepts)[number]["nearest"],
      cost: search?.variants.find((v) => v.index === c.index)?.cost ?? 0,
    }));
    const compareTo = (h: (typeof history)[number], list = ranked) => {
      for (const candidate of list) {
        const profile = candidate.profile;
        if (!profile || !Object.values(profile.permission).some(Boolean)) continue;
        const distance = compareLayouts(profile, h.profile);
        if (!candidate.nearest || distance.difference < candidate.nearest.difference)
          candidate.nearest = { planId: h.planId, ...distance };
      }
    };
    for (const previous of history) compareTo(previous);
    while (ranked.length) {
      deadline.check("ranking");
      const minCost = Math.min(...ranked.map((v) => v.cost));
      // Preserve the best fit. Within a narrow tolerance choose reproducibly
      // among different families, favouring distance from every accepted plan.
      if (useDiversity)
        ranked.sort(
          (a, b) =>
            Number(a.cost > minCost + 0.15) - Number(b.cost > minCost + 0.15) ||
            // An unmeasured relief can still reach distance 1. Its label only orders probes.
            (measureRelief
              ? (b.profile?.relief ? (b.nearest?.difference ?? 1) : 1) -
                  (a.profile?.relief ? (a.nearest?.difference ?? 1) : 1) ||
                Number(!!b.profile?.relief) - Number(!!a.profile?.relief)
              : 0) ||
            (b.nearest?.difference ?? 1) - (a.nearest?.difference ?? 1) ||
            (seedFor(seed, "concept/" + a.index) >>> 0) -
              (seedFor(seed, "concept/" + b.index) >>> 0) ||
            a.index - b.index,
        );
      const candidate = ranked.shift()!;
      const { spec, index, profile, nearest } = candidate;
      const cached = measured.get(index);
      measured.delete(index);
      const decorationOnly =
        profile && concepts.length > 0 && !Object.values(profile.permission).some(Boolean);
      if (decorationOnly && decorationVariants.length + 1 >= requested) break;
      if (nearest && (!measureRelief || cached) && nearest.difference < threshold) {
        search!.rejected.push({
          index,
          reason: "similar to " + nearest.planId + " " + JSON.stringify(nearest),
        });
        continue;
      }
      try {
        if (!cached && editable.size && spec.zones.some((z) => z.landmark && editable.has(z.id))) {
          const resolved = resolveWorldSpec(spec);
          const decisions = await ctx.frameCampaignMarkers(
            resolved,
            editable,
            markerSizes,
            flexible,
          );
          markerTrials.push({ index, decisions });
          for (const trial of decisions) {
            const composition = spec.architecture!.sites[trial.site].composition;
            if (composition) composition.landmarkFrame = "east28";
            if (composition && flexible.has(trial.site))
              composition.interfaceFrame = "standard16x9";
            if (!trial.changed) continue;
            const zone = spec.zones.find((z) => z.id === trial.site)!;
            zone.landmark!.offset = trial.selected;
            spec.architecture!.sites[trial.site].view!.target =
              resolved.architecture!.sites[trial.site].view!.target;
          }
          deadline.check("landmarks");
        }
        let captured = cached?.surface;
        let inputs: Parameters<typeof compileWorldSurface> | undefined;
        const render: boolean = !primary && (views || !!reference);
        const result: Awaited<ReturnType<WorldGeneration["plan"]>> =
          cached?.result ??
          (await ctx.plan(
            spec,
            undefined,
            undefined,
            render || measureRelief
              ? (compiled, args) => {
                  captured = compiled;
                  inputs = args;
                }
              : undefined,
          ));
        deadline.check("preflight");
        if (measureRelief && profile && !cached) {
          if (!inputs || !captured) throw Error("WORLD_TERRAIN_RELIEF_PREFLIGHT");
          profile.relief = editableRelief(profile.editableSites, inputs, captured);
          profile.summary.reliefCells = profile.relief.counts;
          const change = inputs[3]?.features.find(
            (f) => f.fit && profile.editableSites.has(f.zone),
          );
          if (change && !Object.values(profile.relief.counts).some(Boolean))
            throw Error("WORLD_LANDFORM_NO_VISIBLE_RELIEF: " + change.zone + "/" + change.form);
          deadline.check("relief");
          // Discard provisional scores and re-rank against all accepted plans.
          // Retain only the surface needed for a possible primary preview.
          if (history.length) {
            candidate.nearest = undefined;
            for (const previous of history) compareTo(previous, [candidate]);
            measured.set(index, { result, surface: render ? captured : undefined });
            ranked.push(candidate);
            continue;
          }
        }
        if (render) surface = captured;
        if (decorationOnly) {
          if (
            !concepts.some((c) => c.planId === result.planId) &&
            !decorationVariants.some((c) => c.planId === result.planId)
          )
            decorationVariants.push({
              index,
              planId: result.planId,
              artifact: ctx.key(path.join(ctx.root(), result.planId, "plan.json")),
            });
          continue;
        }
        primary ??= { specification: spec, result, index };
        if (profile) {
          if (concepts.length + 1 < requested) {
            const accepted = { planId: result.planId, profile };
            history.push(accepted);
            compareTo(accepted);
          }
          concepts.push({
            index,
            planId: result.planId,
            artifact: ctx.key(path.join(ctx.root(), result.planId, "plan.json")),
            summary: profile.summary,
            nearest,
          });
        }
        if (!profile || concepts.length >= requested) return primary;
      } catch (error) {
        if (
          !search ||
          !(error instanceof Error) ||
          !/^WORLD_(ARCHITECTURE|COURT|SITE|ZONE|ROUTE|CONTOUR|FORCE|LANDFORM|CAMPAIGN|TERRAIN|ROAD|LAYOUT|DECOR|STAGE)/.test(
            error.message,
          )
        )
          throw error;
        search.rejected.push({ index, reason: error.message.slice(0, 600) });
        if (!primary) surface = undefined;
      }
    }
    deadline.check("selection");
    if (primary) return primary;
    throw Error("WORLD_COMPOSITION_SEARCH_FAILED: " + JSON.stringify(search?.rejected));
  };
  const { specification, result, index } = await select();
  return {
    specification, started, result, reference, surface, design, search, index, markerTrials,
    useDiversity, concepts, decorationVariants, requested, threshold, measureRelief, alternatives,
    options
  };
}
