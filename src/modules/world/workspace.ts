import { campaignProfile } from "./stageReferences.js";
import { onlyCampaignFill, withCampaignFill, type CampaignFill } from "./regionalLighting.js";
import {
  addedGroups,
  groupLayout,
  markedLayout,
  type CourtEdit,
  type GroupEdit,
} from "./atlasGroups.js";
import {
  lightAdditions,
  repairSteps,
  verifyComponents,
  publishPlan,
  readPlan,
  conceptDecisions,
  zoneDecisions,
  assertInputs,
  summary,
  type Stage,
  type Planning,
  type Level,
} from "./planningStages.js";
import {
  AtlasReader,
  reviseFill,
  reviseGroups,
  reviseLights,
  reviseSurface,
  type SurfaceBrush,
  type Lights,
  freezeScene,
  openScene,
  resolveScene,
  restoreScene,
} from "./frozenScene.js";
import { cellViewerData, inspectCell, type Cell } from "./cellIndex.js";
import { compiledArchitectureSurvey as frozenSurvey } from "./architectureSurface.js";
import { verifyHoldMission } from "./holdMission.js";
import { holdFloor } from "./holdBoundary.js";
import { CourtMarkingConflict, dropCourtTrial } from "./courtMarkings.js";
import { ReplanAccents, type RetryAccent } from "./accentTrials.js";
import { sceneVisibility } from "./sceneVisibility.js";
import { inspectRepairScope } from "./repairScope.js";
import { inspectArea } from "./inspectArea.js";
import { renderReferenceScheme, type ReferenceSchemeInput } from "./referenceScheme.js";
import {
  parseTacticalSurvey,
  renderTacticalScheme,
  renderTacticalSurvey,
  type ArchitectureBrief,
  type TacticalSchemeInput,
  type TacticalStyle,
} from "./tacticalScheme.js";
import { readCampaignSurvey, studyCampaign } from "./campaignProfile.js";
import { planEquipment } from "./equipmentPlan.js";
import { edgeStations } from "./edgeDressing.js";
import { campaignPool, campaignPoolShape } from "./campaignPools.js";
import { facilitySides, partitionSpans } from "./facility.js";
import {
  architectureStoryLayers,
  architectureTerrainObjects,
  sampleArchitectureCliffs,
  sampleArchitectureSurface,
  sampleArchitectureWater,
} from "./architectureSurface.js";
import { placeArchitectureForces } from "./architectureForces.js";
import { auditBaseScale } from "./baseScale.js";
import { surveyWorldArchive, archiveSurveyInput } from "./archiveSurvey.js";
import { resolveOperationalCourts } from "./operationalCourts.js";
import { performance } from "node:perf_hooks";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Workspace } from "../../core/workspace.js";
import { implicitSc2CatalogFiles } from "../../core/sc2BuiltinDependencies.js";
import type { DependencyResolution } from "../document/dependencies.js";
import type { MissionBuildProviders } from "../mission/buildMap.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { ModelMeasurements } from "../assets/measurement.js";
import { PlacementDocument } from "../placement/document.js";
import type { Point2 } from "../terrain/types.js";
import { compileWorldIntent, type WorldIntent } from "./intent.js";
import { resolveSharedPalette, sharedTerrainCatalog, worldTerrainSets } from "./palettes.js";
import { planWorld, resolveWorldSpec, worldDependencies, type WorldSpec } from "./plan.js";
import { campaignLandscapeEnabled, loadCampaignLandscape } from "./missionLandscape.js";
import { compileWorldSurface } from "./surface.js";
import { interceptionAccess } from "./interceptionAccess.js";
import { farmBed } from "./agriaPlanting.js";
import { fitJungleSites } from "./jungleSites.js";
import { selectDecorCoverage } from "./decorCoverage.js";
import { loadRoomRecipes } from "./roomDressing.js";
import { documentInfo } from "../../core/documentMetadata.js";
import { spillRepair } from "./sceneSpill.js";
import { fitSceneMarkers, type MarkerSize } from "./frameMarker.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { structureLayout, type Structures, worldPathing } from "./structures.js";
import { loadMissionPlugin } from "./plugin.js";
import { compareWorldArchives } from "./archiveReplay.js";
import { mergeWorldComponents } from "./rebuild.js";
import { defineMissionPack, type MissionPack } from "../../mission-sdk.js";
import { planDefenseLayout, type defenseBrief } from "./defenseLayout.js";
import type * as z from "zod/v4";
import { MapInfoDocument } from "../../core/mapInfo.js";
import { placePortGarrisons } from "./portGarrisons.js";
import {
  inspectGameComposition,
  exhaustedSurface,
  exhaustedAccents,
  lightRepair,
  compositionRepair,
  reduceAccents,
  accentOptions,
  verticalPalette,
  verticalTrials,
} from "./gameComposition.js";
import { seedFor } from "./plan.js";
import { editableRelief } from "./editableRelief.js";
import { layoutProfile, compareLayouts } from "./layoutSimilarity.js";
import { studySources } from "./campaignStudies.js";
import { campaignCandidates, planningDeadline } from "./campaignSearch.js";
import { CoverageCache, textureCoverage } from "./worldCoverage.js";
import {
  assertMissionCirculation,
  assertOperationalCourts,
  auditMissionArchitecture,
} from "./missionArchitectureAudit.js";
import { emptyMapBootstrap } from "../document/manifest.js";
import { comparePlansInput, compareWorldPlans } from "./comparePlans.js";
import {
  assertCampaignRefinement,
  campaignCriticInput,
  campaignRefinementInput,
  reviewCampaignBuild,
} from "./campaignCritic.js";
import { landscapeBrief, resolveLandscapeZones, landscapeStories } from "./landscapeSemantics.js";
import { renderTriggerScheme, triggerSchemeInput } from "./triggerSchemeWorkspace.js";
import { designPortCells } from "./portCells.js";
import { resolvePortFinishing } from "./portFinishing.js";
import type { NativeMinimapWorkspace } from "../map/nativeMinimap.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { campaignDesign, compileCampaignDesign, type CampaignDesign } from "./campaignDesign.js";
import {
  digest,
  hasCampaignStages,
  versionFor,
  legacyRoster,
  CompiledWorldSurface,
  CaptureSurface,
  geometrySha,
  plannedTerrain,
  summarizeCoverage,
} from "./buildSupport.js";
import { renderBuildPreviews } from "./renderBuildPreviews.js";
import { verifyBuild } from "./verifyBuild.js";
import { describeBuild } from "./describeBuild.js";
export class WorldWorkspace {
  private readonly coverageCache = new CoverageCache();
  private readonly atlasReader = new AtlasReader();
  constructor(
    private workspace: Workspace,
    private providers: () => MissionBuildProviders,
    private nativeMinimap?: () => NativeMinimapWorkspace | undefined,
  ) {}
  surveyArchive(input: z.output<typeof archiveSurveyInput>) {
    return surveyWorldArchive(this.workspace, input);
  }
  async defenseLayout(directory: string, brief: z.output<typeof defenseBrief>) {
    const [xml, bytes, mapInfo] = await Promise.all(
      ["t3Terrain.xml", "t3HeightMap", "MapInfo"].map((file) =>
        fs.readFile(this.workspace.resolveUserPath(path.join(directory, file))),
      ),
    );
    const descriptor = new TerrainDescriptor(xml.toString("utf8"));
    const heights = new HeightMap(bytes, descriptor);
    if (heights.width !== brief.width + 1 || heights.height !== brief.height + 1)
      throw Error("WORLD_DEFENSE_GRID_MISMATCH");
    return planDefenseLayout(
      { ...brief, playable: new MapInfoDocument(mapInfo).playableBounds },
      (x, y) => heights.mask(x, y) & 255,
    );
  }
  referenceScheme(request: ReferenceSchemeInput) {
    return renderReferenceScheme(this.workspace, request);
  }
  tacticalScheme(request: TacticalSchemeInput) {
    return renderTacticalScheme(this.workspace, request);
  }
  comparePlans(request: z.output<typeof comparePlansInput>) {
    return compareWorldPlans(this.workspace, request);
  }
  triggerScheme(request: z.output<typeof triggerSchemeInput>) {
    return renderTriggerScheme(this.workspace, request);
  }
  studySources(
    entries: Parameters<typeof studySources>[1],
    catalog?: Parameters<typeof studySources>[2],
  ) {
    return studySources(this.workspace, entries, catalog);
  }
  async studyCampaign(reference: string, candidate?: string, targetSize?: [number, number]) {
    const [baseline, proposed] = await Promise.all([
      readCampaignSurvey(this.workspace, reference),
      candidate ? readCampaignSurvey(this.workspace, candidate) : undefined,
    ]);
    return studyCampaign(baseline, proposed, targetSize);
  }
  async planCampaign(
    source: CampaignDesign | string,
    seed: number,
    views: boolean,
    referenceSurvey?: string,
  ) {
    let design: CampaignDesign;
    if (typeof source === "string") {
      const file = this.workspace.resolveUserPath(source);
      if (path.extname(file).toLowerCase() !== ".json" || (await fs.stat(file)).size > 512 * 1024)
        throw Error("WORLD_INVALID_CAMPAIGN_DESIGN_FILE");
      design = campaignDesign.parse(
        JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")),
      );
    } else design = source;
    const reference = referenceSurvey
      ? await readCampaignSurvey(this.workspace, referenceSurvey)
      : undefined;
    const started = performance.now();
    let surface: CompiledWorldSurface | undefined;
    const deadline = planningDeadline(design.compositionSearch?.budgetMs);
    const search = design.compositionSearch
      ? await campaignCandidates(design, seed, reference, deadline)
      : undefined;
    const alternatives = search?.variants.map(({ spec, ...details }) => details);
    const candidates = search?.variants ?? [
      { spec: compileCampaignDesign(design, seed), index: 0 },
    ];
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
      const saved = measureRelief ? await this.loadSurfaceInputs(planId) : undefined;
      const previous = saved?.spec ?? (await this.planSpec(planId));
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
    const select = async () => {
      let primary;
      const measured = new Map<
        number,
        { result: Awaited<ReturnType<WorldWorkspace["plan"]>>; surface?: CompiledWorldSurface }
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
          if (
            !cached &&
            editable.size &&
            spec.zones.some((z) => z.landmark && editable.has(z.id))
          ) {
            const resolved = resolveWorldSpec(spec);
            const decisions = await this.frameCampaignMarkers(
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
          const result: Awaited<ReturnType<WorldWorkspace["plan"]>> =
            cached?.result ??
            (await this.plan(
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
                artifact: this.key(path.join(this.root(), result.planId, "plan.json")),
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
              artifact: this.key(path.join(this.root(), result.planId, "plan.json")),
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
    const artifact = this.key(path.join(this.root(), result.planId, "plan.json"));
    const prepared =
      views || reference
        ? await this.prepareSkeleton(result.planId, "architecture", undefined, surface)
        : undefined;
    const sketch =
      views && prepared ? await this.renderSkeleton(prepared, "architecture") : undefined;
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
  async portConcept(input: unknown, profile: "compound" | "distributed" = "compound") {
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
    const plan = await this.plan(detailed);
    const folder = path.join(this.root(), plan.planId);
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
          base:
            profile === "distributed" || ["arrival", "customs", "exchange"].includes(floor.role),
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
      concept: this.key(path.join(folder, files.concept)),
      grid: this.key(path.join(folder, files.grid)),
      input: this.key(path.join(folder, files.input)),
      cellPlanSha256: digest(JSON.stringify(cells)),
      gridSize: [cells.columns, cells.rows],
      step: cells.step,
    };
  }
  private async campaignDigest(spec: WorldSpec) {
    const policy = spec.architecture?.referenceMode;
    if (!policy) return;
    return (await import("./sceneEvidence.js")).campaignRevision(policy);
  }
  async planCampaignStages(
    source: CampaignDesign | string,
    seed: number,
    reference: string | undefined,
    options: Planning,
    signal?: AbortSignal,
  ) {
    const plan = await this.planCampaign(source, seed, false, reference);
    const candidates = plan.composition?.concepts?.length
      ? plan.composition.concepts
      : [{ planId: plan.planId, index: plan.composition?.selected }];
    // Every advertised alternative is itself a concept, including dressing variants.
    const concept = async <T extends { planId: string }>(entry: T) => {
      const first = await this.advance(
        entry.planId,
        { ...options, throughLevel: 1, views: false },
        signal,
      );
      return { ...entry, planId: first.planId, artifact: first.artifact };
    };
    const choices = [];
    for (const entry of candidates.slice(0, 3)) choices.push(await concept(entry));
    const variants = [];
    for (const entry of plan.composition?.decorationVariants ?? [])
      variants.push(await concept(entry));
    const rejected: { index: number | undefined; reason: string }[] = [];
    for (const candidate of choices) {
      try {
        const resolved = await this.advance(candidate.planId, options, signal);
        const composition = plan.composition && {
          ...plan.composition,
          selected: candidate.index,
          concepts: choices,
          decorationVariants: variants,
          spatialRejections: rejected,
        };
        if (candidate === choices[0]) return { ...plan, ...resolved, composition };
        // The primary candidate's measurements never describe a fallback.
        return {
          ...resolved,
          composition,
          name: plan.name,
          seed,
          phase: plan.phase,
          stages: plan.stages,
        };
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !/^WORLD_(ATLAS_PASSAGE_BLOCKED|ARCHITECTURE_(COURT_FAILED|SITE_BLOCKED|ACTION_SPACE|JOURNEY_BLOCKED|ACTOR_CAP)):/.test(
            error.message,
          )
        )
          throw error;
        rejected.push({ index: candidate.index, reason: error.message });
      }
    }
    throw Error("WORLD_NO_ACCESSIBLE_CONCEPT: " + JSON.stringify(rejected));
  }
  async advance(
    planId: string,
    options: Planning = {},
    signal?: AbortSignal,
    retryAccent?: RetryAccent,
  ) {
    const saved = await readPlan(this.root(), planId);
    const { spec, layout, resources } = saved;
    const target = options.throughLevel ?? 3,
      scope = options.scope ?? saved.stage?.scope ?? "full";
    if (saved.stage && (scope !== saved.stage.scope || target < saved.stage.level))
      throw Error("WORLD_INVALID_STAGE_TRANSITION");
    const current = planWorld(resolveWorldSpec(spec));
    const structures = structureLayout(spec, current);
    const refreshed = await this.resources(spec, current, structures);
    assertInputs(planId, { spec, layout: current, resources: refreshed }, saved.stage);
    const references = await this.campaignDigest(spec);
    if (saved.stage && saved.stage.references !== references)
      throw Error("WORLD_REFERENCE_CHANGED");
    const stages = [];
    let stage = saved.stage;
    if (stage) {
      stages.push(summary(planId, stage));
      let parent = stage.parent;
      while (parent) {
        const previous = await readPlan(this.root(), parent);
        stages.unshift(summary(parent, previous.stage!));
        parent = previous.stage!.parent;
      }
    }
    let timings;
    for (const level of [1, 2, 3] as const) {
      if (level > target || level <= (stage?.level ?? 0)) continue;
      signal?.throwIfAborted();
      const parent = stage ? planId : undefined;
      let snapshot;
      if (level === 2) this.preflightArchitecture(spec, current, structures, refreshed);
      if (level === 3) {
        const inputs = await this.prepareBuild(planId, "terrain", signal, scope, retryAccent, true);
        try {
          snapshot = await freezeScene(inputs);
          timings = inputs.elapsedMs;
        } finally {
          await fs.rm(inputs.attempt, { recursive: true, force: true });
        }
      }
      const decisions =
        level === 1 ? conceptDecisions(saved) : level === 2 ? zoneDecisions(saved) : undefined;
      stage = { version: 1, level, scope, parent, references, decisions, frozen: snapshot?.frozen };
      planId = await publishPlan(
        this.root(),
        JSON.stringify({ spec, resources, layout, stage }),
        snapshot?.bytes,
      );
      stages.push(summary(planId, stage));
    }
    const sketch = options.views === false ? undefined : await this.stageView(planId, stage!);
    return {
      planId,
      stage: { ...summary(planId, stage!), profile: await campaignProfile(spec) },
      planningHistory: stages,
      timings,
      artifact: this.key(path.join(this.root(), planId, "plan.json")),
      ...(sketch && {
        levels: {
          concept: sketch.conceptPreview,
          ...(target >= 2 && {
            districts: [sketch.layoutPreview, sketch.districtMaterials, sketch.districtForces],
          }),
          ...(target === 3 && {
            technical: [
              sketch.gridPreview,
              sketch.materialsPreview,
              sketch.sectorPreview,
              sketch.reliefPreview,
              sketch.atlas,
              sketch.equipment,
            ].filter(Boolean),
          }),
        },
        survey: sketch.survey,
      }),
    };
  }
  private async stageView(planId: string, stage: Stage) {
    if (!stage.frozen)
      return this.renderSkeleton(
        await this.prepareSkeleton(planId, "architecture"),
        "architecture",
        stage.level,
      );
    const { spec, layout } = await readPlan(this.root(), planId);
    const structures = structureLayout(spec, layout);
    const { state, objects, index } = await this.atlasReader.read(
      path.join(this.root(), planId),
      stage.frozen,
    );
    const survey = frozenSurvey(
      spec,
      layout,
      structures,
      state,
      objects.list(),
      planId,
      stage.frozen.sha256,
    );
    // A plan has no archive revision. In particular it must never attest to trigger execution.
    const source = { ...survey, source: { gridOrigin: "southwest", planId } };
    return renderTacticalSurvey(
      this.workspace,
      Buffer.from(JSON.stringify(source)),
      true,
      "architecture",
      undefined,
      layout.architecture && layout.decorGroups.length
        ? planEquipment(layout, structures)
        : undefined,
      cellViewerData(spec, layout, state, objects.list(), index),
    );
  }
  async reviseComposition(
    planId: string,
    patch: GroupEdit[] | CampaignFill | CourtEdit,
    signal?: AbortSignal,
    retry?: RetryAccent,
  ) {
    const saved = await readPlan(this.root(), planId);
    if (!saved.stage?.frozen) throw Error("WORLD_ATLAS_REQUIRED");
    const { scope, references } = saved.stage;
    const { spec, layout, groups } = Array.isArray(patch)
      ? groupLayout(saved.spec, saved.layout, patch)
      : "style" in patch
        ? markedLayout(saved.spec, patch)
        : (() => {
            const spec = resolveWorldSpec(withCampaignFill(saved.spec, patch));
            return { spec, layout: planWorld(spec), groups: undefined };
          })();
    const decisions = [conceptDecisions, zoneDecisions] as const;
    for (const select of decisions)
      if (JSON.stringify(select(saved)) !== JSON.stringify(select({ spec, layout })))
        throw Error("WORLD_GROUP_LAYOUT_CHANGED");
    const inputs = await this.prepareBuild(planId, "terrain", signal, scope);
    try {
      const structures = structureLayout(spec, layout);
      const resolveInputs = () => this.resources(spec, layout, structures);
      const resources = await resolveInputs();
      if (JSON.stringify(resources) !== JSON.stringify(saved.resources))
        throw Error("WORLD_GROUP_RESOURCES_CHANGED");
      const revised = {
        ...inputs,
        spec,
        layout,
        structures,
        architecture: layout.architecture,
        resources,
        resolveInputs,
      };
      const { frozen, bytes } = groups
        ? await reviseGroups(revised, groups, retry)
        : await reviseFill(revised);
      if (references !== (await this.campaignDigest(spec))) throw Error("WORLD_REFERENCE_CHANGED");
      const planningHistory = [];
      let parent: string | undefined;
      // The spec includes the new composition. Republish its ancestry without running surface generation.
      for (const level of [1, 2, 3] as const) {
        signal?.throwIfAborted();
        const stage: Stage = {
          version: 1,
          level,
          scope,
          parent,
          references,
          decisions: level === 3 ? undefined : decisions[level - 1]({ spec, layout }),
          frozen: level === 3 ? frozen : undefined,
        };
        parent = await publishPlan(
          this.root(),
          JSON.stringify({ spec, resources, layout, stage }),
          level === 3 ? bytes : undefined,
        );
        planningHistory.push(summary(parent, stage));
      }
      return {
        planId: parent!,
        stage: { ...planningHistory.at(-1)!, profile: await campaignProfile(spec) },
        planningHistory,
        timings: inputs.elapsedMs,
      };
    } finally {
      await fs.rm(inputs.attempt, { recursive: true, force: true });
    }
  }
  async reviseAtlas(
    planId: string,
    patch: { lights: Lights } | { paint: Omit<SurfaceBrush, "directory">[] },
    signal?: AbortSignal,
  ) {
    const { stage, spec, resources, layout } = await readPlan(this.root(), planId);
    if (!stage?.frozen) throw Error("WORLD_ATLAS_REQUIRED");
    const inputs = await this.prepareBuild(planId, "terrain", signal, stage.scope);
    try {
      const { bytes, frozen } =
        "lights" in patch
          ? await reviseLights(inputs, patch.lights)
          : await reviseSurface(inputs, patch.paint);
      const next = { ...stage, frozen };
      const nextId = await publishPlan(
        this.root(),
        JSON.stringify({ spec, resources, layout, stage: next }),
        bytes,
      );
      return {
        planId: nextId,
        stage: { ...summary(nextId, next), profile: await campaignProfile(spec) },
        timings: inputs.elapsedMs,
      };
    } finally {
      await fs.rm(inputs.attempt, { recursive: true, force: true });
    }
  }
  async cell(planId: string, at: Cell) {
    const { stage, spec, layout } = await readPlan(this.root(), planId);
    if (!stage?.frozen) throw Error("WORLD_ATLAS_REQUIRED");
    const { state, objects, index } = await this.atlasReader.read(
      path.join(this.root(), planId),
      stage.frozen,
    );
    if (stage.frozen.lightingRevision && spec.architecture)
      spec.architecture.localLights = [
        ...(spec.architecture.localLights ?? []),
        ...stage.frozen.lightingRevision.additions,
      ];
    return {
      planId,
      stage: summary(planId, stage),
      cell: inspectCell(at, spec, layout, state, objects.list(), index),
    };
  }
  async skeleton(planId: string, style?: TacticalStyle, brief?: ArchitectureBrief) {
    const { stage } = await readPlan(this.root(), planId);
    if (stage) {
      if (brief) throw Error("WORLD_ATLAS_BRIEF_ALREADY_RESOLVED");
      return this.stageView(planId, stage);
    }
    return this.drawSkeleton(planId, style, brief);
  }
  private async drawSkeleton(
    planId: string,
    style?: TacticalStyle,
    brief?: ArchitectureBrief,
    compiled?: CompiledWorldSurface,
  ) {
    return this.renderSkeleton(await this.prepareSkeleton(planId, style, brief, compiled), style);
  }
  private async renderSkeleton(
    prepared: Awaited<ReturnType<WorldWorkspace["prepareSkeleton"]>>,
    style?: TacticalStyle,
    throughLevel: Level = 3,
  ) {
    const rendered = await renderTacticalSurvey(
      this.workspace,
      prepared.source,
      true,
      style,
      undefined,
      prepared.equipment,
      undefined,
      throughLevel,
    );
    return {
      ...rendered,
      ...prepared.metadata,
      ...(prepared.metadata.missionArchitecture && { conceptPng: rendered.conceptPreview }),
    };
  }
  private async loadSurfaceInputs(planId: string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const saved = JSON.parse(payload) as {
      spec: unknown;
      stage?: Stage;
      resources: Awaited<ReturnType<WorldWorkspace["resources"]>>;
    };
    const spec = resolveWorldSpec(saved.spec);
    if (
      saved.resources.generatorVersion !== versionFor(spec) &&
      !legacyRoster(spec, saved.resources.generatorVersion)
    )
      throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const { sets, campaign, zonePalettes } = saved.resources;
    assertInputs(planId, { spec, resources: saved.resources, layout }, saved.stage);
    return { spec, layout, sets, campaign, structures, zonePalettes };
  }
  private async prepareSkeleton(
    planId: string,
    style?: TacticalStyle,
    brief?: ArchitectureBrief,
    compiled?: CompiledWorldSurface,
  ) {
    const { spec, layout, sets, campaign, structures, zonePalettes } =
      await this.loadSurfaceInputs(planId);
    const {
      files,
      defense,
      ridges,
      regionalMassif,
      regionalRanges,
      regionalUplands,
      regionalOutcrops,
      valleyWall,
      regionalHills,
      hillTerraces,
      naturalEscarpments,
      regionalDryFloors,
      volcanicLowlands,
      volcanicRims,
      objectivePad,
      redstoneTalus,
      redstoneWaysides,
      redstoneCliffFinish,
      redstoneCanyons,
      agriaForestCrests,
      ruralWoodland,
      roadsideYards,
      redstoneDrainage,
      redstoneCauseway,
      redstoneLavaArms,
      regionalBaseContours,
      reliefSelection,
      jungleSites,
      portUnits,
    } = compiled ?? compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
    const terrainState = plannedTerrain(spec, structures, files);
    const { heights, visibility } = terrainState;
    const { width, height } = spec;
    const architecture = style === "architecture";
    const plannedForces = architecture
      ? placeArchitectureForces(spec, layout, structures, terrainState).map(
          ({ catalogId, owner, x, y, rotation }) => ({
            kind: "Unit" as const,
            id: catalogId,
            owner,
            x,
            y,
            rotation,
          }),
        )
      : [];
    const grid = <T>(w: number, h: number, sample: (x: number, y: number) => T) =>
      Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => sample(x, y)));
    const relays = new Map(layout.campaignRelays?.map((relay) => [relay.id, relay]));
    const portFloors = layout.portFloors ?? [];
    const priorities = new Set([
      ...spec.starts,
      spec.objective,
      ...relays.keys(),
      ...jungleSites.map((site) => site.zone),
      ...portFloors.map((floor) => floor.zone),
    ]);
    const baseIds = new Set(defense?.bases.map((base) => base.id));
    const rank = (id: string) => (priorities.has(id) ? 0 : baseIds.has(id) ? 1 : 2);
    const zones = [...layout.zones].sort((a, b) => rank(a.id) - rank(b.id));
    const features = zones.map((zone) => {
      const portFloor = portFloors.find((floor) => floor.zone === zone.id);
      if (portFloor)
        return {
          title: zone.id,
          xy: [zone.center.x, zone.center.y],
          outline: portFloor.outline.map((p) => [p.x, p.y]),
        };
      const jungleSite = jungleSites.find((site) => site.zone === zone.id);
      if (jungleSite) {
        const { minX, minY, maxX, maxY } = jungleSite.bounds;
        return {
          title: (zone.id + " / " + jungleSite.role).slice(0, 60),
          xy: [jungleSite.center.x, jungleSite.center.y],
          outline: [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
          ],
        };
      }
      const deck = defense?.bases.find((b) => b.id === zone.id);
      const relay = relays.get(zone.id);
      if (deck) {
        const rows = deck.strokes.filter((s) => s.parameters.level === 2).map((s) => s.area);
        const outline = [
          ...rows.flatMap((r) => [
            [r.minX, r.minY],
            [r.minX, r.maxY],
          ]),
          ...rows
            .slice()
            .reverse()
            .flatMap((r) => [
              [r.maxX, r.maxY],
              [r.maxX, r.minY],
            ]),
        ];
        const title = relay?.captureGarrison
          ? zone.id + " / capture relay"
          : deck.garrison
            ? zone.id + " / " + deck.garrison.length + " defenders"
            : deck.zergBase
              ? zone.id + " / " + deck.townHall
              : zone.id;
        return { title: title.slice(0, 60), xy: [zone.center.x, zone.center.y], outline };
      }
      if (objectivePad && zone.id === spec.objective) {
        const { center, radius } = objectivePad;
        const outline = Array.from({ length: 16 }, (_, i) => [
          center.x + radius * Math.cos((i * Math.PI) / 8),
          center.y + radius * Math.sin((i * Math.PI) / 8),
        ]);
        return {
          title: (zone.id + " / service yard").slice(0, 60),
          xy: [zone.center.x, zone.center.y],
          outline,
        };
      }
      const terrace =
        (architecture
          ? structures.facility.grounds.find((ground) => ground.zone === zone.id)?.area
          : undefined) ?? structures.facility.terraces.find((deck) => deck.zone === zone.id)?.area;
      const title = relay
        ? zone.id +
          (relay.holdSeconds
            ? " / hold " + relay.holdSeconds + "s"
            : relay.defenders?.length
              ? " / guarded relay"
              : relay.reinforcements?.length
                ? " / aid post"
                : " / relay")
        : zone.id;
      return {
        title: title.slice(0, 60),
        xy: [zone.center.x, zone.center.y],
        ...(terrace
          ? {
              outline: [
                [terrace.minX, terrace.minY],
                [terrace.maxX, terrace.minY],
                [terrace.maxX, terrace.maxY],
                [terrace.minX, terrace.maxY],
              ],
            }
          : {}),
      };
    });
    const liquid = spec.portLandscape
      ? "Runoff basin"
      : spec.zones[0].tileSet === "Redstone"
        ? "Lava"
        : "Wetland";
    const shorelines = structures.pools.flatMap((pool, index) =>
      pool.outline
        ? [
            {
              title: liquid + " " + (index + 1),
              xy: [pool.x, pool.y],
              outline: pool.outline.points.map((p) => [p.x, p.y]),
            },
          ]
        : [],
    );
    if (spec.portLandscape) {
      const scrap = portFloors.filter((floor) => floor.role === "scrap");
      features.splice(
        portFloors.filter((floor) => floor.zone).length,
        0,
        ...scrap.map((floor, index) => ({
          title: "Scrap yard " + (index + 1),
          xy: [floor.props[0].x, floor.props[0].y],
          outline: floor.outline.map((p) => [p.x, p.y]),
        })),
        ...shorelines.slice(0, 2),
      );
    } else features.splice(spec.starts.length + (spec.objective ? 1 : 0), 0, ...shorelines);
    for (const b of defense?.bases ?? [])
      for (const [i, g] of b.gates.entries())
        features.push({
          title: b.id.slice(0, 45) + " / ramp " + (i + 1),
          xy: [g.center.x, g.center.y],
        });
    for (const site of jungleSites.filter((site) => site.elevated))
      features.splice(2, 0, {
        title: (site.zone + " / ramp").slice(0, 60),
        xy: [site.entrance.x, site.entrance.y],
      });
    for (const terrace of architecture ? [] : structures.facility.terraces) {
      for (const [i, stair] of terrace.stairs.entries()) {
        features.push({
          title: terrace.id.slice(0, 48) + " / ramp " + (i + 1),
          xy: [stair.center.x, stair.center.y],
        });
      }
    }
    const cropPlots = [
      ...(layout.farmPlots ?? []),
      ...layout.zones.flatMap(
        (zone) => zone.composition?.pockets.filter((p) => p.material === "AgriaCrops") ?? [],
      ),
    ];
    const xy = ({ x, y }: Point2) => [x, y];
    const facilities = structures.facility;
    const campaignArchitecture = layout.architecture;
    const { directions, firstLook, designedScenes, designedActorRoute } = architectureStoryLayers(
      spec,
      layout,
      structures,
    );
    const architectureLayers = architecture
      ? {
          playable: spec.playableBounds,
          brief: brief ?? landscapeBrief(spec),
          ...(directions?.length && { directions }),
          ...(firstLook && { firstLook }),
          ...(designedScenes && { designedScenes }),
          ...(designedActorRoute && { designedActorRoute }),
          ...sampleArchitectureSurface(terrainState),
          ...sampleArchitectureWater(terrainState),
          ...sampleArchitectureCliffs(terrainState),
          zones: layout.zones.map((zone) => {
            const feature = features.find((row) => row.title.split(" / ")[0] === zone.id);
            const title =
              campaignArchitecture?.sites.find((site) => site.id === zone.id)?.title ??
              zone.id.replace(/([a-z])([A-Z])/g, "$1 $2");
            return {
              id: zone.id,
              title: title.slice(0, 64),
              xy: xy(zone.center),
              ...(feature && "outline" in feature ? { outline: feature.outline } : {}),
            };
          }),
          roadWidths: Object.fromEntries([
            ...layout.routes.map((route, i) => [
              route.from + "-" + route.to + "-" + i,
              route.width,
            ]),
            ...facilities.passages.map((passage) => [
              "facility-" + passage.zone + "-" + passage.id,
              passage.width,
            ]),
          ]),
          walls: [
            ...structures.perimeter.flatMap((edge) =>
              edge.spans.map(({ from, to }) =>
                edge.vertical
                  ? [
                      [edge.fixed, from],
                      [edge.fixed, to],
                    ]
                  : [
                      [from, edge.fixed],
                      [to, edge.fixed],
                    ],
              ),
            ),
            ...facilities.spaces.flatMap((space) =>
              space.partitions.flatMap((part) => {
                const vertical = part.from.x === part.to.x;
                return partitionSpans(part).map(([from, to]) =>
                  vertical
                    ? [
                        [part.from.x, from],
                        [part.from.x, to],
                      ]
                    : [
                        [from, part.from.y],
                        [to, part.from.y],
                      ],
                );
              }),
            ),
          ],
          interiors: facilities.spaces.flatMap((space) =>
            space.purpose
              ? [
                  {
                    id: space.id,
                    zone: space.zone,
                    title: space.title ?? space.id,
                    purpose: space.purpose,
                    at: xy(space.center),
                    floor: space.floor,
                    size: [space.width, space.height],
                    aisles: (space.aisles ?? []).map((aisle) => ({
                      from: xy(aisle.from),
                      to: xy(aisle.to),
                      width: aisle.width,
                    })),
                  },
                ]
              : [],
          ),
          platforms: [
            ...structures.workDecks.map((deck) => deck.area.points.map(xy)),
            ...structures.contours
              .filter((contour) => contour.cliffLevel === undefined)
              .map((contour) => contour.points.map(xy)),
            ...facilities.spaces.map((space) => {
              const {
                center: { x, y },
                width,
                height,
              } = space;
              if (space.shape === "ellipse")
                return Array.from({ length: 24 }, (_, i) => {
                  const phase = (i * Math.PI) / 12;
                  return [x + (width / 2) * Math.cos(phase), y + (height / 2) * Math.sin(phase)];
                });
              return [
                [x - width / 2, y - height / 2],
                [x + width / 2, y - height / 2],
                [x + width / 2, y + height / 2],
                [x - width / 2, y + height / 2],
              ];
            }),
            ...facilities.terraces.map(({ area: { minX, minY, maxX, maxY } }) => [
              [minX, minY],
              [maxX, minY],
              [maxX, maxY],
              [minX, maxY],
            ]),
          ],
          ramps: [
            ...portFloors.flatMap((floor) => floor.ramps),
            ...facilities.terraces.flatMap((terrace) => terrace.stairs),
          ].flatMap((ramp) => {
            const { x, y } = ramp.center,
              normal = facilitySides[ramp.direction];
            const trace = [
              { x: x - normal.x * 2.5, y: y - normal.y * 2.5 },
              { x: x + normal.x * 2.5, y: y + normal.y * 2.5 },
            ];
            return trace.every((p) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height)
              ? [trace.map(xy)]
              : [];
          }),
        }
      : {};
    const survey = {
      version: 1,
      name: spec.name.slice(0, 64),
      source: { gridOrigin: "southwest", planId },
      width,
      height,
      heightRows: grid(width + 1, height + 1, (x, y) => heights.z(x, y)),
      cliffLevels: grid(width + 1, height + 1, (x, y) => heights.mask(x, y)),
      cliffMeshCells: grid(width, height, (x, y) => (visibility?.raw(x, y) ?? 0) & 1),
      ...(cropPlots.length
        ? {
            cropPlots: cropPlots.map((plot) => {
              const bed = farmBed(plot);
              return {
                center: [plot.center.x, plot.center.y],
                radius: plot.radius,
                ...(bed.type === "polygon"
                  ? { outline: bed.points.map(({ x, y }) => [x, y]) }
                  : {}),
              };
            }),
          }
        : {}),
      ...(architecture || defense
        ? {
            placements: [
              ...(defense?.bases ?? []).flatMap((base) => [
                { kind: "Unit", id: base.townHall, ...base.center },
                ...base.minerals.map((point) => ({ kind: "Unit", id: "MineralField", ...point })),
                ...base.support.map(({ id, position }) => ({ kind: "Unit", id, ...position })),
                ...(base.garrison ?? []).map(({ id, position }) => ({
                  kind: "Unit",
                  id,
                  ...position,
                })),
              ]),
              ...(architecture
                ? [
                    ...(portUnits ?? placePortGarrisons(spec, layout, terrainState)).map(
                      (unit) => ({
                        kind: "Unit",
                        id: unit.catalogId,
                        x: unit.x,
                        y: unit.y,
                        owner: unit.owner,
                      }),
                    ),
                    ...plannedForces,
                    ...architectureTerrainObjects(terrainState),
                  ]
                : []),
            ],
          }
        : {}),
      roads: Object.fromEntries([
        ...layout.routes.map((route, i) => [
          route.from + "-" + route.to + "-" + i,
          route.points.map((p) => [p.x, p.y]),
        ]),
        ...(layout.railways ?? []).map((rail) => [rail.id, rail.knots.map((p) => [p.x, p.y])]),
        ...jungleSites.map((site) => [
          site.zone + "-approach",
          [
            layout.zones.find((zone) => zone.id === site.zone)!.center,
            site.apron,
            site.entrance,
            site.center,
          ].map((p) => [p.x, p.y]),
        ]),
        ...(architecture
          ? facilities.passages.map((passage) => [
              "facility-" + passage.zone + "-" + passage.id,
              passage.points.map(xy),
            ])
          : []),
      ]),
      features: features.slice(0, 12).map((row) => {
        if (!architecture) return row;
        const id = row.title.split(" / ")[0];
        const role = spec.starts.includes(id)
          ? "entry"
          : id === spec.objective
            ? "objective"
            : /gate|checkpoint/i.test(id)
              ? "checkpoint"
              : priorities.has(id)
                ? "base"
                : "terrain";
        const title = row.title.replace(/([a-z])([A-Z])/g, "$1 $2");
        return { ...row, role, title: title.slice(0, 60) };
      }),
      ...architectureLayers,
    };
    const missionArchitecture =
      style === "architecture" && layout.architecture ? layout.architecture : undefined;
    return {
      source: Buffer.from(JSON.stringify(survey) + "\n"),
      equipment:
        missionArchitecture && layout.decorGroups.length
          ? planEquipment(layout, structures)
          : undefined,
      metadata: {
        ...(missionArchitecture && { missionArchitecture }),
        planId,
        ...(reliefSelection ? { reliefSelection } : {}),
        zoneCount: layout.zones.length,
        geometrySha256: geometrySha(files),
        ...(objectivePad ? { regionalObjectivePad: objectivePad } : {}),
        ...(layout.farmPlots ? { farmPlots: layout.farmPlots } : {}),
        ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
        ...(regionalMassif ? { regionalMassif } : {}),
        ...(valleyWall ? { valleyWall } : {}),
        ...(naturalEscarpments ? { naturalEscarpments } : {}),
        ...(regionalDryFloors.length ? { regionalDryFloors } : {}),
        ...(volcanicLowlands ? { volcanicLowlands } : {}),
        ...(volcanicRims ? { volcanicRims } : {}),
        ...(redstoneTalus.length ? { redstoneTalus } : {}),
        ...(redstoneWaysides.length ? { redstoneWaysides } : {}),
        ...(redstoneCliffFinish ? { redstoneCliffFinish } : {}),
        ...(redstoneCanyons.length ? { redstoneCanyons } : {}),
        ...(agriaForestCrests.length ? { agriaForestCrests } : {}),
        ...(ruralWoodland.length
          ? {
              ruralWoodland,
              ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: ruralWoodland } : {}),
            }
          : {}),
        ...(roadsideYards.length ? { roadsideYards } : {}),
        ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
        ...(jungleSites.length ? { jungleSites } : {}),
        ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
        ...(redstoneDrainage ? { redstoneDrainage } : {}),
        ...(redstoneCauseway ? { redstoneCauseway } : {}),
        ...(redstoneLavaArms
          ? {
              redstoneLavaArms: {
                arms: redstoneLavaArms.arms,
                centralCells: redstoneLavaArms.centralCells,
                islands: redstoneLavaArms.shoreline.islands,
                bankVertices: redstoneLavaArms.shoreline.bankVertices,
                sharpBanks: redstoneLavaArms.sharpBanks,
              },
            }
          : {}),
        ...(regionalBaseContours.length ? { regionalBaseContours } : {}),
        ...(ridges.length ? { regionalRidges: ridges.map(({ rows, ...ridge }) => ridge) } : {}),
        ...(regionalRanges.length
          ? { regionalRanges: regionalRanges.map(({ rows, ...range }) => range) }
          : {}),
        ...(regionalUplands.length
          ? { regionalUplands: regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) }
          : {}),
        ...(regionalOutcrops.length
          ? { regionalOutcrops: regionalOutcrops.map(({ rows, ...form }) => form) }
          : {}),
        ...(regionalHills?.length ? { regionalHills, hillTerraces } : {}),
        phase: "before-build",
      },
    };
  }
  private root() {
    return this.workspace.resolveUserPath(".sc2mcp-output/world");
  }
  private key(file: string) {
    return path.relative(this.workspace.root, file).replaceAll("\\", "/");
  }
  private async resources(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    version = versionFor(spec),
  ) {
    const resolution =
      resolved ?? (await this.providers().document.dependencies.resolve(spec.dependencies, true));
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
        ...(zone.composition?.pockets.flatMap((pocket) =>
          pocket.paint ? [pocket.material] : [],
        ) ?? []),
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
    if (spec.decorBudget && spec.decorReference)
      throw Error("WORLD_DECOR_BUDGET_REFERENCE_CONFLICT");
    const reference = spec.decorReference ?? (campaign && !spec.decorBudget ? "auto" : undefined);
    const coverage = reference
      ? await selectDecorCoverage(layout, reference, spec.architecture?.referenceMode)
      : undefined;
    if (coverage && campaign)
      coverage.minimum = Math.max(coverage.minimum, campaign.decorBudget.min);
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
  private async loadPack(file: string, embedded?: MissionPack) {
    if (embedded) throw Error("WORLD_PACK_SPECIFY_FILE_OR_INLINE");
    const name = this.workspace.resolveUserPath(file);
    if (!name.toLowerCase().endsWith(".json") || (await fs.stat(name)).size > 512 * 1024)
      throw Error("WORLD_INVALID_PACK_FILE");
    return defineMissionPack(JSON.parse(await fs.readFile(name, "utf8")));
  }
  async planIntent(intent: WorldIntent, seed: number, packFile?: string, plugin?: string) {
    if (plugin) {
      if (packFile || intent.missionPack) throw Error("WORLD_MULTIPLE_PACK_SOURCES");
      intent = {
        ...intent,
        missionPack: await loadMissionPlugin(plugin, {
          seed,
          width: intent.width,
          height: intent.height,
          zones: intent.zones.map((z) => z.id),
        }),
      };
    }
    if (packFile)
      intent = { ...intent, missionPack: await this.loadPack(packFile, intent.missionPack) };
    const resolution = await this.providers().document.dependencies.resolve(
      worldDependencies(intent.mode, intent.dependencies, intent.railTraffic),
      true,
    );
    let prepared:
      | {
          resources: Awaited<ReturnType<WorldWorkspace["resources"]>>;
          preflight: ReturnType<WorldWorkspace["preflightArchitecture"]>;
        }
      | undefined;
    const { spec, layout, structures, layoutVariant, layoutRejections } = await compileWorldIntent(
      intent,
      seed,
      resolution.terrainSets,
      intent.architecture &&
        (intent.architecture.courts ||
          intent.architecture.firstLook?.stops.some((stop) => stop.scaleTarget))
        ? async ({ spec, layout, structures }) => {
            const resources = await this.resources(spec, layout, structures, resolution);
            const preflight = this.preflightArchitecture(spec, layout, structures, resources);
            prepared = { resources, preflight };
          }
        : undefined,
    );
    return {
      ...(await this.savePlan(
        spec,
        layout,
        structures,
        resolution,
        prepared?.resources,
        prepared?.preflight,
      )),
      seed,
      ...(layoutVariant ? { layoutVariant, layoutRejections } : {}),
    };
  }
  async plan(input: unknown, packFile?: string, plugin?: string, captureSurface?: CaptureSurface) {
    let spec = resolveWorldSpec(input);
    if (plugin) {
      if (packFile || spec.missionPack) throw Error("WORLD_MULTIPLE_PACK_SOURCES");
      spec.missionPack = await loadMissionPlugin(plugin, {
        seed: spec.seed,
        width: spec.width,
        height: spec.height,
        zones: spec.zones.map((z) => z.id),
      });
    }
    if (packFile) spec.missionPack = await this.loadPack(packFile, spec.missionPack);
    spec = resolveWorldSpec(spec);
    let resolution;
    if (spec.zones.some((zone) => zone.landscapeScene)) {
      resolution = await this.providers().document.dependencies.resolve(spec.dependencies, true);
      const sets = worldTerrainSets(
        spec.zones.map((zone) => zone.tileSet),
        resolution.terrainSets,
      );
      const palettes = spec.sharedPalette
        ? resolveSharedPalette(sets, spec.sharedPalette).logical
        : sets;
      spec = resolveWorldSpec({
        ...spec,
        zones: await resolveLandscapeZones(spec.zones, palettes),
      });
    }
    if (spec.templeAssault && !spec.missionPack && !plugin)
      return this.planTempleAssault(spec, resolution);
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    fitJungleSites(spec, layout, structures);
    return this.savePlan(
      spec,
      layout,
      structures,
      resolution,
      undefined,
      undefined,
      captureSurface,
    );
  }
  private async frameCampaignMarkers(
    spec: WorldSpec,
    editable: Set<string>,
    sizes: Map<string, MarkerSize>,
    flexible: Set<string>,
  ) {
    const providers = this.providers();
    const resolution = await providers.document.dependencies.resolve(spec.dependencies, true);
    const layout = planWorld(spec),
      structures = structureLayout(spec, layout);
    const { sets, campaign, zonePalettes } = await this.resources(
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
    await fs.mkdir(this.root(), { recursive: true });
    const tmp = await fs.mkdtemp(path.join(this.root(), "marker-"));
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
  private async planTempleAssault(spec: WorldSpec, resolved?: DependencyResolution) {
    const resolution =
      resolved ?? (await this.providers().document.dependencies.resolve(spec.dependencies, true));
    const failures: { seed: number; issue: string }[] = [];
    // Preserve authored coordinates. Try nearby terrain seeds only when the native
    // relief intersects the otherwise valid temple court or its route to the road.
    for (let attempt = 0; attempt < 5; attempt++) {
      const seed = (spec.seed + attempt) & 0x7fffffff;
      const candidate = { ...spec, seed };
      const layout = planWorld(candidate);
      const structures = structureLayout(candidate, layout);
      fitJungleSites(candidate, layout, structures);
      const resources = await this.resources(candidate, layout, structures, resolution);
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
        ...(await this.savePlan(candidate, layout, structures, resolution, resources)),
        seed,
        templeTerrainSelection: { requestedSeed: spec.seed, failures },
      };
    }
    throw Error("WORLD_TEMPLE_TERRAIN_NO_CANDIDATE: " + JSON.stringify(failures));
  }
  private preflightArchitecture(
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
  private async savePlan(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    prepared?: Awaited<ReturnType<WorldWorkspace["resources"]>>,
    preparedPreflight?: ReturnType<WorldWorkspace["preflightArchitecture"]>,
    captureSurface?: CaptureSurface,
  ) {
    const resources = prepared ?? (await this.resources(spec, layout, structures, resolved));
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
      this.preflightArchitecture(spec, layout, structures, resources, captureSurface);
    const payload = JSON.stringify({ spec, resources, layout });
    const planId = await publishPlan(this.root(), payload);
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
  async layout(planId: string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    return planWorld(resolveWorldSpec(JSON.parse(payload).spec));
  }
  private async prepareBuild(
    planId: string,
    minimapMode: "terrain" | "native" = "terrain",
    signal?: AbortSignal,
    scope: "full" | "landscape" | "layout" = "full",
    retryAccent?: RetryAccent,
    staging = false,
  ) {
    const landscapeOnly = scope === "landscape";
    const draftLayout = scope === "layout";
    const elapsedMs: Record<string, number> = {};
    const revalidationMs: Record<string, number> = {};
    let priorCheck = 0;
    const sampled = (key: string) => {
      const now = performance.now();
      revalidationMs[key] = Math.round(now - priorCheck);
      priorCheck = now;
    };
    let started = performance.now();
    const finishStage = (stage: string) => {
      const now = performance.now();
      elapsedMs[stage] = Math.round(now - started);
      started = now;
    };
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    signal?.throwIfAborted();
    const nativeMinimap = minimapMode === "native" ? this.nativeMinimap?.() : undefined;
    if (minimapMode === "native" && !nativeMinimap?.editor.configuration().available)
      throw Error("WORLD_NATIVE_MINIMAP_EDITOR_UNAVAILABLE");
    const parent = path.join(this.root(), planId);
    const saved = await readPlan(this.root(), planId);
    if (staging && saved.stage?.level !== 2) throw Error("WORLD_EXPECTED_ZONE_LAYOUT");
    if (saved.stage) {
      if (saved.stage.references !== (await this.campaignDigest(saved.spec)))
        throw Error("WORLD_REFERENCE_CHANGED");
      if (!staging && saved.stage.level !== 3) throw Error("WORLD_ATLAS_REQUIRED");
      if (scope !== saved.stage.scope || (!staging && retryAccent))
        throw Error("WORLD_ATLAS_SCOPE_CHANGED");
    }
    const spec = resolveWorldSpec(saved.spec),
      layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const architecture = layout.architecture;
    const courts = resolveOperationalCourts(architecture, structures);
    finishStage("layout");
    const legacy = legacyRoster(spec, saved.resources.generatorVersion);
    const resolveInputs = () =>
      this.resources(
        spec,
        layout,
        structures,
        undefined,
        legacy ? saved.resources.generatorVersion : versionFor(spec),
      );
    const resources = await resolveInputs();
    finishStage("resolveDependencies");
    assertInputs(planId, { spec, resources, layout }, saved.stage);
    const attempt = await fs.mkdtemp(path.join(parent, staging ? "staging-" : "build-"));
    const key = (file: string) => this.key(file),
      getProviders = () => this.providers();
    const beginVerification = () => {
      priorCheck = started;
    };
    const { workspace, coverageCache } = this;
    return {
      attempt,
      frozen: saved.stage?.frozen,
      spec,
      finishStage,
      layout,
      resources,
      structures,
      courts,
      draftLayout,
      scope,
      legacy,
      landscapeOnly,
      architecture,
      signal,
      planId,
      retryAccent,
      nativeMinimap,
      minimapMode,
      resolveInputs,
      sampled,
      elapsedMs,
      revalidationMs,
      key,
      beginVerification,
      getProviders,
      workspace,
      coverageCache,
    };
  }
  async build(
    planId: string,
    minimapMode: "terrain" | "native" = "terrain",
    signal?: AbortSignal,
    scope: "full" | "landscape" | "layout" = "full",
    retryAccent?: RetryAccent,
  ) {
    const inputs = await this.prepareBuild(planId, minimapMode, signal, scope, retryAccent);
    const { attempt } = inputs;
    try {
      const prepared = inputs.frozen
        ? await restoreScene(inputs, inputs.frozen)
        : await resolveScene(inputs);
      const context = { ...inputs, ...prepared };
      const previews = await renderBuildPreviews(context);
      const verification = await verifyBuild(context);
      const receipt = await describeBuild({ ...context, ...previews, ...verification });
      await fs.writeFile(path.join(attempt, "receipt.json"), JSON.stringify(receipt));
      return receipt;
    } catch (error) {
      await fs.rm(attempt, { recursive: true, force: true });
      throw error;
    }
  }
  async replayArchive(archive: string, signal?: AbortSignal) {
    if (!/\.sc2map$/i.test(archive)) throw Error("WORLD_REPLAY_EXPECTED_MAP");
    const source = this.workspace.resolveUserPath(archive);
    const bytes = await fs.readFile(source);
    const sourceRevision = digest(bytes);
    const root = this.root();
    const plans = await fs.readdir(root, { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    let planId: string | undefined;
    let scope: "full" | "landscape" | "layout" = "full";
    for (const entry of plans) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      signal?.throwIfAborted();
      const receipt = await this.verify(entry.name, sourceRevision).catch((error) => {
        if (error.message === "WORLD_REVISION_NOT_FOUND") return undefined;
        throw error;
      });
      if (!receipt || receipt.rebuild) continue;
      planId = entry.name;
      if (receipt.scope === "landscape" || receipt.scope === "layout") scope = receipt.scope;
      break;
    }
    if (!planId) throw Error("WORLD_REPLAY_GENERATOR_RECEIPT_NOT_FOUND");
    const built = await this.build(planId, "terrain", signal, scope);
    const scratch = await fs.mkdtemp(path.join(root, "replay-"));
    try {
      const baseline = path.join(scratch, "source.SC2Map");
      await fs.writeFile(baseline, bytes);
      const { map } = this.providers();
      const sourceDir = path.join(scratch, "source");
      const builtDir = path.join(scratch, "generated");
      await map.import(this.key(baseline), this.key(sourceDir), false);
      await map.import(built.archive, this.key(builtDir), false);
      const comparison = await compareWorldArchives(sourceDir, builtDir);
      if (digest(await fs.readFile(source)) !== sourceRevision)
        throw Error("WORLD_REPLAY_SOURCE_CHANGED");
      return {
        planId,
        source: this.key(source),
        sourceRevision,
        archive: built.archive,
        revision: built.revision,
        archiveBytesEqual: sourceRevision === built.revision,
        ...comparison,
      };
    } finally {
      await fs.rm(scratch, { recursive: true, force: true });
    }
  }
  async rebuild(args: {
    basePlanId: string;
    baseRevision: string;
    planId: string;
    generatedRevision: string;
    editedArchive: string;
    editedSha256: string;
  }) {
    const base = await this.verify(args.basePlanId, args.baseRevision);
    const generated = await this.verify(args.planId, args.generatedRevision);
    if (base.mode !== "mission" || generated.mode !== "mission")
      throw Error("WORLD_REBUILD_REQUIRES_MISSION");
    if (base.rebuild || generated.rebuild)
      throw Error("WORLD_REBUILD_REQUIRES_GENERATOR_BASELINES");
    const readSpec = async (id: string) =>
      resolveWorldSpec(
        JSON.parse(await fs.readFile(path.join(this.root(), id, "plan.json"), "utf8")).spec,
      );
    const [oldSpec, newSpec] = await Promise.all([
      readSpec(args.basePlanId),
      readSpec(args.planId),
    ]);
    if (
      oldSpec.width !== newSpec.width ||
      oldSpec.height !== newSpec.height ||
      oldSpec.seed !== newSpec.seed
    )
      throw Error("WORLD_REBUILD_CHANGED_COORDINATE_FRAME");
    if (!/\.sc2map$/i.test(args.editedArchive)) throw Error("WORLD_REBUILD_EXPECTED_MAP");
    const source = this.workspace.resolveUserPath(args.editedArchive);
    const parent = path.join(this.root(), args.planId);
    const attempt = await fs.mkdtemp(path.join(parent, "build-"));
    try {
      const map = this.providers().map;
      for (const [file, label, expected] of [
        [base.archive, "base", args.baseRevision],
        [generated.archive, "generated", args.generatedRevision],
        [args.editedArchive, "edited", args.editedSha256],
      ]) {
        const snapshot = path.join(attempt, label + ".SC2Map");
        await fs.copyFile(this.workspace.resolveUserPath(file), snapshot);
        if (digest(await fs.readFile(snapshot)) !== expected) throw Error("WORLD_REVISION_CHANGED");
        await map.import(this.key(snapshot), this.key(path.join(attempt, label)), false);
      }
      const merged = await mergeWorldComponents(
        path.join(attempt, "base"),
        path.join(attempt, "edited"),
        path.join(attempt, "generated"),
      );
      const archive = path.join(attempt, "world.SC2Map");
      const result = await map.export(
        this.key(path.join(attempt, "edited")),
        this.key(archive),
        false,
        false,
      );
      if (!("verification" in result) || !result.verification.reopened)
        throw Error("WORLD_PACK_VERIFICATION_FAILED");
      if (digest(await fs.readFile(source)) !== args.editedSha256)
        throw Error("WORLD_EDITED_SOURCE_CHANGED");
      const receipt = {
        planId: args.planId,
        revision: digest(await fs.readFile(archive)),
        archive: this.key(archive),
        mode: "mission",
        archiveReopened: true,
        editorVerification: "not_run",
        gameVerification: "not_run",
        rebuild: { ...args, ...merged },
      };
      await fs.writeFile(path.join(attempt, "receipt.json"), JSON.stringify(receipt));
      return receipt;
    } catch (error) {
      await fs.rm(attempt, { recursive: true, force: true });
      throw error;
    }
  }

  async verify(
    planId: string,
    revision: string,
    area?: Parameters<typeof inspectArea>[0],
    sightlines = false,
  ) {
    if (![planId, revision].every((id) => /^[a-f0-9]{64}$/.test(id)))
      throw Error("WORLD_INVALID_REVISION");
    const root = path.join(this.root(), planId);
    for (const row of await fs.readdir(root, { withFileTypes: true })) {
      if (!row.isDirectory() || !row.name.startsWith("build-")) continue;
      const dir = path.join(root, row.name);
      const raw = await fs.readFile(path.join(dir, "receipt.json"), "utf8").catch((error) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      if (!raw) continue;
      const receipt = JSON.parse(raw);
      if (receipt.revision !== revision) continue;
      let inspection, visibility, textureProof;
      const verifiedWorkplaces: import("./workplaceAccess.js").WorkTarget[] = [];
      if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
        throw Error("WORLD_REVISION_CHANGED");
      const { stage } = await readPlan(this.root(), planId);
      const frozen = receipt.rebuild ? undefined : stage?.frozen;
      if (frozen) {
        if (receipt.planId !== planId || stage?.scope !== (receipt.scope ?? "full"))
          throw Error("WORLD_ATLAS_RECEIPT_MISMATCH");
        await openScene(root, frozen);
      }
      if (receipt.architecture?.auditSha256) {
        const bytes = await fs.readFile(this.workspace.resolveUserPath(receipt.architecture.audit));
        if (digest(bytes) !== receipt.architecture.auditSha256) throw Error("WORLD_AUDIT_CHANGED");
        const audit = JSON.parse(bytes.toString("utf8"));
        if (frozen)
          verifyComponents(
            { ...frozen.components, "Minimap.tga": receipt.minimap.sha256 },
            audit.components ?? {},
          );
        if (audit.archiveSha256 !== revision || !audit.archiveComponentsVerified)
          throw Error("WORLD_AUDIT_STALE");
        if (audit.compositionAudit && audit.coverage) {
          textureProof = audit.textureCoverage;
          if (!textureProof && audit.components?.t3TextureMasks) {
            const raw = await fs.readFile(path.join(dir, "components", "t3TextureMasks"));
            if (digest(raw) !== audit.components.t3TextureMasks)
              throw Error("WORLD_REPAIR_MASK_CHANGED");
            textureProof = textureCoverage(
              new (await import("../terrain/document.js")).TextureMasks(raw),
              audit.coverage.width,
              audit.coverage.height,
            );
            audit.textureCoverage = textureProof;
          }
        }
        assertMissionCirculation(audit);
        for (const c of audit.operationalCourts ?? [])
          for (const w of c.workplaces ?? []) {
            if (!w.passed || !w.target || w.target.court !== c.id || !w.path?.length)
              throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING: " + c.id + "/" + w.id);
            const start = c.approaches
              .find((a: { id: string }) => a.id === w.approach)
              ?.points.at(-1);
            if (!start) throw Error("WORLD_WORKPLACE_UNKNOWN_GATE: " + c.id + "/" + w.id);
            verifiedWorkplaces.push({ ...w.target, start });
          }
        const spec = await this.planSpec(planId);
        if (
          spec.architecture?.referenceMode &&
          (!audit.compositionAudit ||
            !audit.coverage ||
            audit.coverage.width !== spec.width ||
            audit.coverage.height !== spec.height)
        )
          throw Error("WORLD_ARCHITECTURE_COVERAGE_GRID_MISMATCH");
        const expected = (spec.architecture?.courts ?? []).flatMap((c) =>
          (c.workplaces ?? []).map((w) => ({ ...w, court: c.id })),
        );
        if (
          expected.length !== verifiedWorkplaces.length ||
          expected.some(
            (w) =>
              !verifiedWorkplaces.some(
                (v) =>
                  v.court === w.court &&
                  v.id === w.id &&
                  v.approach === w.approach &&
                  v.group === w.group,
              ),
          )
        )
          throw Error("WORLD_WORKPLACE_EVIDENCE_MISSING");
        if (sightlines && audit.requiredViews?.length) {
          const providers = this.providers();
          const resolution = await providers.document.dependencies.resolve(spec.dependencies, true);
          const layout = planWorld(spec);
          const resources = await this.resources(
            spec,
            layout,
            structureLayout(spec, layout),
            resolution,
          );
          assertInputs(
            planId,
            { spec, resources, layout },
            (await readPlan(this.root(), planId)).stage,
          );
          const temp = await fs.mkdtemp(path.join(this.root(), "visibility-"));
          try {
            const restored = path.join(temp, "components");
            const imported = await providers.map.import(
              this.key(path.join(dir, "world.SC2Map")),
              this.key(restored),
              false,
            );
            if (
              !("verification" in imported) ||
              !audit.components ||
              !audit.components.Objects ||
              Object.keys(imported.verification.contentSha256).length !==
                Object.keys(audit.components).length ||
              Object.entries(audit.components).some(
                ([k, v]) => imported.verification.contentSha256[k] !== v,
              )
            )
              throw Error("WORLD_VISIBILITY_COMPONENTS_CHANGED");
            const copy = new Workspace(restored);
            const native = new Set([
              ...implicitSc2CatalogFiles,
              ...(await providers.catalogFiles()),
              "actordata.xml",
              "modeldata.xml",
              "unitdata.xml",
              "abildata.xml",
              "waterdata.xml",
              "footprintdata.xml",
              "lightdata.xml",
            ]);
            const browse = await prepareMissionCatalog(
              copy,
              providers.casc,
              { resolvedDependencies: resolution },
              native,
            );
            const objects = new PlacementDocument(
              await fs.readFile(path.join(restored, "Objects"), "utf8"),
            ).list();
            const atlas = receipt.architecture.atlas;
            const source = await fs.readFile(this.workspace.resolveUserPath(atlas.survey));
            if (digest(source) !== atlas.surveySha256)
              throw Error("WORLD_VISIBILITY_SURVEY_CHANGED");
            const survey = JSON.parse(source.toString("utf8"));
            if (survey.source?.sha256 !== revision || survey.source?.planId !== planId)
              throw Error("WORLD_VISIBILITY_SURVEY_REVISION");
            // The extracted archive is private to this read-only verification.
            // Share one catalogue index within it, never across revisions.
            const views = audit.requiredViews;
            const palette = new DecorPalette(
              browse,
              new ModelMeasurements(copy, providers.casc),
              undefined,
              true,
            );
            visibility = await browse.withSnapshot(() =>
              sceneVisibility(spec, views, objects, palette, survey),
            );
            if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
              throw Error("WORLD_REVISION_CHANGED");
          } finally {
            await fs.rm(temp, { recursive: true, force: true });
          }
        }
        if (area && audit.compositionAudit && receipt.architecture.atlas?.survey) {
          const atlas = receipt.architecture.atlas;
          const source = await fs.readFile(this.workspace.resolveUserPath(atlas.survey));
          if (digest(source) !== atlas.surveySha256) throw Error("WORLD_AREA_SURVEY_CHANGED");
          const survey = JSON.parse(source.toString("utf8"));
          if (
            survey.source?.planId !== planId ||
            survey.source?.sha256 !== revision ||
            survey.source.gridOrigin !== "southwest"
          )
            throw Error("WORLD_AREA_SURVEY_REVISION");
          inspection = inspectArea(area, survey, audit.compositionAudit, audit.requiredViews ?? []);
        }
      }
      if (sightlines && !visibility) throw Error("WORLD_VISIBILITY_REQUIRES_CAMERAS");
      if (area && !inspection) throw Error("WORLD_AREA_REQUIRES_COMPOSITION_AUDIT");
      return {
        ...receipt,
        verifiedWorkplaces,
        ...(stage && frozen && { stage: summary(planId, stage) }),
        ...(textureProof && { textureCoverage: textureProof }),
        ...(inspection && { inspection }),
        ...(visibility && { sightlines: visibility }),
        archive: this.key(path.join(dir, "world.SC2Map")),
        verifiedArchiveHash: true,
      };
    }
    throw Error("WORLD_REVISION_NOT_FOUND");
  }
  async critic(input: z.output<typeof campaignCriticInput>) {
    const build = await this.verify(input.planId, input.revision, undefined, input.sightlines);
    const spec = await this.planSpec(input.planId);
    const gameplay =
      input.gameReport &&
      (await inspectGameComposition(
        this.workspace,
        input.gameReport,
        input.revision,
        build.architecture?.auditSha256
          ? JSON.parse(
              await fs.readFile(this.workspace.resolveUserPath(build.architecture.audit), "utf8"),
            ).components
          : undefined,
        (await this.layout(input.planId)).zones.map((z) => ({
          ...z,
          holdRadius: holdFloor(spec, z.id, z.center)?.radius,
        })),
        async (file) => {
          const dir = await fs.mkdtemp(path.join(this.root(), "check-probe-"));
          try {
            const result = await this.providers().map.import(
              file,
              this.key(path.join(dir, "components")),
              false,
            );
            if (!("verification" in result)) throw Error("WORLD_PROBE_IMPORT_UNVERIFIED");
            return result.verification.contentSha256;
          } finally {
            await fs.rm(dir, { recursive: true, force: true });
          }
        },
        build.verifiedWorkplaces,
        input.repeatGameReport,
      ));
    const requestedFrontages = spec.zones
      .filter((z) => spec.architecture?.sites[z.id]?.composition?.frontage)
      .map((z) => z.id);
    const reviewed = await reviewCampaignBuild(
      this.workspace,
      input,
      { ...build, requestedFrontages },
      (file) => this.key(file),
      gameplay || undefined,
    );
    if (!build.stage) return reviewed;
    return {
      ...reviewed,
      repairPlan: reviewed.repairs.map(({ axis, title }) => ({
        axis,
        title,
        levels: repairSteps(axis),
      })),
    };
  }

  async refineCampaign(input: z.output<typeof campaignRefinementInput>, signal?: AbortSignal) {
    const baseline = await this.critic({ ...input.review, release: false });
    if (baseline.status !== "revise") throw Error("WORLD_CRITIC_REFINEMENT_REQUIRES_FINDINGS");
    const [source, original] = await Promise.all([
      this.verify(input.review.planId, input.review.revision),
      this.planSpec(input.review.planId),
    ]);
    const reviewedStage = (await readPlan(this.root(), input.review.planId)).stage;
    const frozen = reviewedStage?.frozen;
    if (frozen?.lightingRevision && original.architecture)
      original.architecture.localLights = [
        ...(original.architecture.localLights ?? []),
        ...frozen.lightingRevision.additions,
      ];
    const confirmed = baseline.gameplay?.repeat?.stable ?? baseline.gameplay?.views ?? [];
    let dressing = input.preferDressing;
    let previousSurfaceDecision:
      | { planId: string; revision: string; report: string; lower: number; upper: number }
      | undefined;
    const clusters =
      input.autoComposition && baseline.gameplay?.repeat && !confirmed.some((v) => v.repair)
        ? (
            await (
              await import("./sceneEvidence.js")
            ).campaignIndex(original.architecture?.referenceMode)
          ).sources.flatMap((s) => s.clusters ?? [])
        : [];
    let repair = input.autoComposition
      ? compositionRepair(original, confirmed, planWorld(original), true, dressing, 0, clusters)
      : input.autoLighting
        ? baseline.spill.length && !confirmed.some((v) => v.repair)
          ? spillRepair(original, baseline.spill)
          : lightRepair(original, confirmed, baseline.gameplay?.repeat?.run.views)
        : undefined;
    let preparedPlan: string | undefined;
    const prior = input.previousSurface;
    if (
      prior &&
      baseline.gameplay?.repeat &&
      !baseline.technicalFailures.length &&
      repair &&
      repair.changes.length &&
      repair.changes.every((c) => "id" in c && /^(Wear|Verge|Hold)[0-9]+G/.test(c.id))
    ) {
      preparedPlan = (await this.plan(repair.candidate)).planId;
      if (preparedPlan === prior.planId) {
        const previous = await this.critic({
          ...prior,
          observations: [],
          keyZones: [],
          release: false,
        });
        if (
          !previous.technicalFailures.length &&
          previous.gameplay?.repeat &&
          exhaustedSurface(baseline.gameplay, previous.gameplay)
        ) {
          const impact = await inspectRepairScope(
            this.workspace,
            source,
            await this.verify(prior.planId, prior.revision),
            repair.changes.map((c) => c.site),
          );
          if (
            !impact.unrequested.length &&
            !impact.regions.length &&
            !impact.surface.length &&
            impact.materials.texels > 0
          ) {
            previousSurfaceDecision = {
              planId: prior.planId,
              revision: prior.revision,
              report: previous.report,
              lower: previous.gameplay.repeat.lower,
              upper: baseline.gameplay.repeat.upper,
            };
            const rimOnly = repair.changes.every((c) => "id" in c && /^Hold[0-9]+G0$/.test(c.id));
            dressing = rimOnly ? undefined : true;
            preparedPlan = undefined;
            repair = compositionRepair(
              original,
              confirmed,
              planWorld(original),
              true,
              dressing,
              0,
              [],
              rimOnly,
            );
          }
        }
      }
    }
    const previousDressingDecisions: {
      planId: string;
      revision: string;
      report: string;
      sites: string[];
    }[] = [];
    const pastDressing = input.previousDressing ?? [];
    while (
      previousDressingDecisions.length < pastDressing.length &&
      baseline.gameplay?.repeat &&
      !baseline.technicalFailures.length &&
      repair?.changes.length &&
      repair.changes.every(
        (c) => "id" in c && /^Accent[0-9]+$/.test(c.id) && "sector" in c && c.sector,
      )
    ) {
      preparedPlan ??= (await this.plan(repair.candidate)).planId;
      const match = pastDressing.find((r) => r.planId === preparedPlan);
      if (!match || previousDressingDecisions.some((d) => d.planId === preparedPlan)) break;
      const previous = await this.critic({
        ...match,
        observations: [],
        keyZones: [],
        release: false,
      });
      const sites = repair.changes.map((c) => c.site);
      if (
        previous.technicalFailures.length ||
        !previous.gameplay?.repeat ||
        !exhaustedAccents(baseline.gameplay, previous.gameplay, sites)
      )
        break;
      const impact = await inspectRepairScope(
        this.workspace,
        source,
        await this.verify(match.planId, match.revision),
        sites,
      );
      const additions = repair.changes.map((c) => ({
        site: c.site,
        count: "actors" in c ? c.actors.length : 0,
      }));
      if (
        impact.unrequested.length ||
        impact.surface.length ||
        impact.materials.texels ||
        impact.regions.length !== sites.length ||
        !additions.every(
          (c) =>
            c.count &&
            impact.regions.some(
              (r) => r.site === c.site && r.requested && r.removed === 0 && r.added === c.count,
            ),
        )
      )
        break;
      previousDressingDecisions.push({
        planId: match.planId,
        revision: match.revision,
        report: previous.report,
        sites,
      });
      preparedPlan = undefined;
      repair = compositionRepair(
        original,
        confirmed,
        planWorld(original),
        true,
        dressing,
        previousDressingDecisions.length,
        clusters,
      );
    }
    const reductions: ReturnType<typeof reduceAccents> = [];
    const options = new Map<string, ReturnType<typeof accentOptions>>();
    const retry: RetryAccent = (group, attempt) => {
      if (
        !input.autoComposition ||
        !repair ||
        signal?.aborted ||
        !/^(?:Accent|Spire)[0-9]+$/.test(group.id)
      )
        return;
      const index = repair.changes.findIndex(
        (c) => "id" in c && c.id === group.id && c.site === group.zone,
      );
      if (index < 0) return;
      const item = repair.changes[index];
      const targeted = "sector" in item && item.sector ? [group.id] : [];
      if ("sector" in item && item.sector) {
        const zone = repair.candidate.zones.find((z) => z.id === group.zone);
        const anchor = zone?.decorGroups?.find((g) => g.id === group.id && g.afterDressing);
        const view = confirmed.find((v) => v.site === group.zone);
        if (!view || !anchor || anchor.placement.kind !== "anchor")
          throw Error("WORLD_INVALID_ACCENT_RETRY");
        let choices = options.get(group.id);
        if (!choices) {
          choices =
            zone && group.id.startsWith("Spire") && "role" in item
              ? verticalTrials(view, verticalPalette(item.role, zone), zone.landmark?.offset)
              : accentOptions(view, anchor, zone?.landmark?.offset);
          if (previousDressingDecisions.length || "pair" in item) {
            const { offset, heading } = anchor.placement;
            const start = choices.findIndex(
              (o) =>
                o.placement.offset.x === offset.x &&
                o.placement.offset.y === offset.y &&
                o.placement.heading === heading,
            );
            if (start > 0) choices = [...choices.slice(start), ...choices.slice(0, start)];
          }
          options.set(group.id, choices);
        }
        const next = choices[attempt + 1];
        if (next) {
          const trial = {
            site: group.zone,
            id: group.id,
            before: anchor.members.map((m) => m.actor),
            after: next.members.map((m) => m.actor),
            reason: "insufficient clearance",
            attempt,
            rejected: anchor.placement,
            proposed: next.placement,
          };
          reductions.push(trial);
          anchor.members = next.members;
          anchor.placement = next.placement;
          item.actors = trial.after;
          item.sector = next.sector;
          item.offset = next.placement.offset;
          return { ...structuredClone(anchor), zone: group.zone };
        }
      }
      const [change] = reduceAccents(repair.candidate, [group.id], attempt, targeted);
      if (!change) return;
      reductions.push(change);
      if (!change.after.length) {
        repair.changes.splice(index, 1);
        return null;
      }
      const updated = repair.candidate.zones
        .find((z) => z.id === change.site)
        ?.decorGroups?.find((g) => g.id === change.id);
      if (!updated || !("actors" in item)) throw Error("WORLD_INVALID_ACCENT_RETRY");
      item.actors = change.after;
      if ("offset" in item && updated.placement.kind === "anchor")
        item.offset = updated.placement.offset;
      return { ...structuredClone(updated), zone: group.zone };
    };
    const stagedRepair = !!reviewedStage;
    const additions =
      frozen && input.autoLighting && repair
        ? lightAdditions(original, repair.candidate)
        : undefined;
    const fill =
      frozen && input.autoLighting && repair
        ? onlyCampaignFill(original, repair.candidate)
        : undefined;
    if (fill)
      preparedPlan = (await this.reviseComposition(input.review.planId, fill, signal)).planId;
    if (additions) {
      assertCampaignRefinement(original, repair!.candidate);
      preparedPlan = (await this.reviseAtlas(input.review.planId, { lights: additions }, signal))
        .planId;
    }
    // Replay the original local brush groups only after an automatic replan.
    // Explicit candidate IDs always describe exactly the author's chosen surface.
    const replayPaint = repair && !additions && !fill && frozen?.surfaceRevision;
    if (replayPaint && !frozen?.paintHistory?.length) throw Error("WORLD_MISSING_PAINT_HISTORY");
    let localGroups = false;
    const construct = async () => {
      for (let attempt = 0; ; attempt++) {
        if (stagedRepair && attempt >= 3) throw Error("WORLD_REPAIR_BUDGET_EXHAUSTED");
        const groups =
          stagedRepair && repair && input.autoComposition
            ? addedGroups(original, repair.candidate)
            : undefined;
        try {
          if (groups) {
            assertCampaignRefinement(original, repair!.candidate);
            const edited = await this.reviseComposition(
              input.review.planId,
              groups,
              signal,
              attempt === 0 ? retry : undefined,
            );
            const built = await this.build(
              edited.planId,
              "terrain",
              signal,
              source.scope ?? "full",
            );
            localGroups = true;
            return { built, planId: edited.planId };
          }
          let planId =
            preparedPlan ??
            (repair ? (await this.plan(repair.candidate)).planId : input.candidatePlanId!);
          preparedPlan = undefined;
          if (planId === input.review.planId)
            throw Error(
              repair ? "WORLD_REPAIR_NO_NEW_CHANGE" : "WORLD_CRITIC_REFINEMENT_REQUIRES_NEW_PLAN",
            );
          assertCampaignRefinement(original, await this.planSpec(planId));
          const retryAccent = attempt === 0 && input.autoComposition ? retry : undefined;
          if (stagedRepair) {
            const candidate = await readPlan(this.root(), planId);
            if (
              !candidate.stage?.frozen &&
              JSON.stringify(candidate.spec) === JSON.stringify(original)
            )
              throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
            planId = (
              await this.advance(
                planId,
                { throughLevel: 3, scope: source.scope ?? "full", views: false },
                signal,
                retryAccent,
              )
            ).planId;
            if (replayPaint)
              for (const paint of frozen!.paintHistory!) {
                signal?.throwIfAborted();
                planId = (await this.reviseAtlas(planId, { paint }, signal)).planId;
              }
          }
          const built = await this.build(
            planId,
            "terrain",
            signal,
            source.scope ?? "full",
            stagedRepair ? undefined : retryAccent,
          );
          return { built, planId };
        } catch (error) {
          if (
            error instanceof CourtMarkingConflict &&
            input.autoComposition &&
            repair &&
            !signal?.aborted
          ) {
            const index = repair.changes.findIndex(
              (c) => c.site === error.site && "id" in c && c.id.startsWith("CourtMarkings"),
            );
            if (index < 0 || !dropCourtTrial(repair.candidate, original, error.site)) throw error;
            const [rejected] = repair.changes.splice(index, 1);
            reductions.push({
              site: error.site,
              id: "id" in rejected ? rejected.id : "",
              before: ["Decal"],
              after: [],
              attempt,
              reason: error.message,
            });
            if (!repair.changes.length)
              throw Error("WORLD_REPAIR_NO_NEW_CHANGE " + JSON.stringify(reductions), {
                cause: error,
              });
            continue;
          }
          if (!(error instanceof ReplanAccents) || attempt !== 0 || !repair || signal?.aborted)
            throw error;
          // All vertical placements were blocked. Keep the existing surface/detail fallback reachable.
          if (
            !repair.changes.length &&
            reductions.length &&
            reductions.every((r) => /^Spire[0-9]+$/.test(r.id))
          ) {
            repair = compositionRepair(original, confirmed, planWorld(original), false, dressing);
            continue;
          }
          if (!repair.changes.length)
            throw Error("WORLD_REPAIR_NO_NEW_CHANGE " + JSON.stringify(reductions), {
              cause: error,
            });
        }
      }
    };
    const { planId, built } = await construct();
    const verified = repair && (await this.verify(planId, built.revision));
    const impact =
      repair &&
      (await inspectRepairScope(
        this.workspace,
        source,
        verified,
        repair.changes.map((c) => c.site),
      ));
    let missionProof;
    if (
      repair?.changes.some((c) => "id" in c && /^Hold[0-9]+G[01]$/.test(c.id)) &&
      (source.scope ?? "full") === "full"
    ) {
      const [before, after] = await Promise.all([
        verifyHoldMission(this.workspace, source.architecture, input.review.revision),
        verifyHoldMission(this.workspace, verified.architecture, built.revision),
      ]);
      if (!before.objects || before.objects !== after.objects || before.sha256 !== after.sha256)
        throw Error("WORLD_HOLD_GAMEPLAY_CHANGED");
      missionProof = before;
    }
    return {
      status: "needs_review",
      planId,
      revision: built.revision,
      ...(missionProof && { missionProof }),
      ...(repair && { changes: repair.changes, impact, reductions }),
      draftArchive: built.archive,
      ...(previousSurfaceDecision && { previousSurfaceDecision }),
      ...(previousDressingDecisions.length && { previousDressingDecisions }),
      ...(stagedRepair && {
        repairPlan: "repairPlan" in baseline ? baseline.repairPlan : [],
        localLightEdit: !!additions,
        campaignFillEdit: !!fill,
        localGroups,
      }),
      baselineReview: baseline.report,
      repairs: baseline.repairs,
    };
  }

  private async planSpec(planId: string) {
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    return resolveWorldSpec(JSON.parse(payload).spec);
  }

  async prepareLayoutProbe(source: string, revision: string) {
    const root = path.join(this.root(), "layout-probes");
    await fs.mkdir(root, { recursive: true });
    const scratch = await fs.mkdtemp(path.join(root, "probe-"));
    const components = path.join(scratch, "components");
    const output = path.join(scratch, "Movement.SC2Map");
    const { map } = this.providers();
    try {
      const sourceFile = this.workspace.resolveUserPath(source);
      if (digest(await fs.readFile(sourceFile)) !== revision)
        throw Error("WORLD_PROBE_SOURCE_CHANGED");
      const before = await map.import(source, this.key(components), false);
      if (!("verification" in before)) throw Error("WORLD_PROBE_IMPORT_UNVERIFIED");
      await fs.writeFile(path.join(components, "MapScript.galaxy"), emptyMapBootstrap, {
        flag: "wx",
      });
      const after = await map.export(this.key(components), this.key(output), false, false);
      if (!("verification" in after) || !after.verification.reopened)
        throw Error("WORLD_PROBE_EXPORT_UNVERIFIED");
      const verified = before.verification.contentSha256;
      const hashes = after.verification.contentSha256;
      if (
        Object.keys(hashes).length !== Object.keys(verified).length + 1 ||
        hashes["MapScript.galaxy"] !== digest(emptyMapBootstrap) ||
        Object.entries(verified).some(([entry, sha]) => hashes[entry] !== sha)
      )
        throw Error("WORLD_PROBE_ARCHIVE_COMPONENT_CHANGED");
      if (digest(await fs.readFile(sourceFile)) !== revision)
        throw Error("WORLD_PROBE_SOURCE_CHANGED");
      return {
        kind: "private-layout-probe",
        archive: this.key(output),
        sourceRevision: revision,
        revision: digest(await fs.readFile(output)),
        addedComponent: "MapScript.galaxy",
        verifiedComponents: Object.keys(verified).length,
      };
    } finally {
      await fs.rm(components, { recursive: true, force: true });
    }
  }
}

export type BuildInputs = Awaited<ReturnType<WorldWorkspace["prepareBuild"]>>;
