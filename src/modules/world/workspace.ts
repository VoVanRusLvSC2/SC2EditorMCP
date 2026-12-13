import { promises as fs } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type * as z from "zod/v4";
import { MapInfoDocument } from "../../core/mapInfo.js";
import { PlanStore } from "../../core/planStore.js";
import { Workspace } from "../../core/workspace.js";
import { defineMissionPack, type MissionPack } from "../../mission-sdk.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { emptyMapBootstrap } from "../document/manifest.js";
import type { NativeMinimapWorkspace } from "../map/nativeMinimap.js";
import type { MissionBuildProviders } from "../mission/buildMap.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { type RetryAccent } from "./accentTrials.js";
import { compiledArchitectureSurvey as frozenSurvey } from "./architectureSurface.js";
import { archiveSurveyInput, surveyWorldArchive } from "./archiveSurvey.js";
import * as archiveVerification from "./archiveVerification.js";
import { groupLayout, markedLayout, type CourtEdit, type GroupEdit } from "./atlasGroups.js";
import {
  CaptureSurface,
  CompiledWorldSurface,
  digest,
  legacyRoster,
  versionFor,
} from "./buildSupport.js";
import * as campaignConcept from "./campaignConcept.js";
import {
  campaignCriticInput,
  campaignRefinementInput,
  reviewCampaignBuild,
} from "./campaignCritic.js";
import { type CampaignDesign } from "./campaignDesign.js";
import { readCampaignSurvey, studyCampaign } from "./campaignProfile.js";
import * as campaignRefinement from "./campaignRefinement.js";
import { studySources } from "./campaignStudies.js";
import { cellViewerData, inspectCell, type Cell } from "./cellIndex.js";
import { comparePlansInput, compareWorldPlans } from "./comparePlans.js";
import { planDefenseLayout, type defenseBrief } from "./defenseLayout.js";
import { describeBuild } from "./describeBuild.js";
import { planEquipment } from "./equipmentPlan.js";
import { type MarkerSize } from "./frameMarker.js";
import {
  AtlasReader,
  freezeScene,
  resolveScene,
  restoreScene,
  reviseFill,
  reviseGroups,
  reviseLights,
  reviseSurface,
  type Lights,
  type SurfaceBrush,
} from "./frozenScene.js";
import { inspectGameComposition } from "./gameComposition.js";
import { holdFloor } from "./holdBoundary.js";
import { inspectArea } from "./inspectArea.js";
import { compileWorldIntent, type WorldIntent } from "./intent.js";
import { fitJungleSites } from "./jungleSites.js";
import { resolveLandscapeZones } from "./landscapeSemantics.js";
import { resolveOperationalCourts } from "./operationalCourts.js";
import { resolveSharedPalette, worldTerrainSets } from "./palettes.js";
import { planWorld, resolveWorldSpec, worldDependencies, type WorldSpec } from "./plan.js";
import {
  assertInputs,
  conceptDecisions,
  publishPlan,
  readPlan,
  summary,
  zoneDecisions,
  type Level,
  type Planning,
  type Stage,
} from "./planningStages.js";
import { loadMissionPlugin } from "./plugin.js";
import { renderReferenceScheme, type ReferenceSchemeInput } from "./referenceScheme.js";
import { withCampaignFill, type CampaignFill } from "./regionalLighting.js";
import { renderBuildPreviews } from "./renderBuildPreviews.js";
import * as skeletonLayers from "./skeletonLayers.js";
import { campaignProfile } from "./stageReferences.js";
import { structureLayout, type Structures } from "./structures.js";
import {
  renderTacticalScheme,
  renderTacticalSurvey,
  type ArchitectureBrief,
  type TacticalSchemeInput,
  type TacticalStyle,
} from "./tacticalScheme.js";
import { renderTriggerScheme, triggerSchemeInput } from "./triggerSchemeWorkspace.js";
import { verifyBuild } from "./verifyBuild.js";
import { CoverageCache } from "./worldCoverage.js";
import * as zonePlanning from "./zonePlanning.js";
export class WorldWorkspace {
  private campaignConceptContext(): campaignConcept.CampaignConceptContext {
    return {
      frameCampaignMarkers: this.frameCampaignMarkers.bind(this),
      key: this.key.bind(this),
      loadSurfaceInputs: this.loadSurfaceInputs.bind(this),
      plan: this.plan.bind(this),
      planSpec: this.planSpec.bind(this),
      prepareSkeleton: this.prepareSkeleton.bind(this),
      renderSkeleton: this.renderSkeleton.bind(this),
      root: this.root.bind(this),
      workspace: this.workspace,
    };
  }
  private skeletonLayersContext(): skeletonLayers.SkeletonLayersContext {
    return { loadSurfaceInputs: this.loadSurfaceInputs.bind(this) };
  }
  private campaignRefinementContext(): campaignRefinement.CampaignRefinementContext {
    return {
      advance: this.advance.bind(this),
      build: this.build.bind(this),
      critic: this.critic.bind(this),
      plan: this.plan.bind(this),
      planSpec: this.planSpec.bind(this),
      reviseAtlas: this.reviseAtlas.bind(this),
      reviseComposition: this.reviseComposition.bind(this),
      root: this.root.bind(this),
      verify: this.verify.bind(this),
      workspace: this.workspace,
    };
  }
  private archiveVerificationContext(): archiveVerification.ArchiveVerificationContext {
    return {
      build: this.build.bind(this),
      key: this.key.bind(this),
      planSpec: this.planSpec.bind(this),
      providers: this.providers,
      resources: this.resources.bind(this),
      root: this.root.bind(this),
      verify: this.verify.bind(this),
      workspace: this.workspace,
    };
  }
  private zonePlanningContext(): zonePlanning.ZonePlanningContext {
    return {
      preflightArchitecture: this.preflightArchitecture.bind(this),
      providers: this.providers,
      resources: this.resources.bind(this),
      root: this.root.bind(this),
      savePlan: this.savePlan.bind(this),
    };
  }

  private readonly coverageCache = new CoverageCache();
  // Store only immutable plan IDs. Level two already commits to level one,
  // resolved design, seed, layout, references, dependency trees and generator.
  private readonly frozenIds = new PlanStore<string>(32, 8192, "WORLD_PLAN_ID_LIMIT");
  private cacheable() {
    return !this.workspace.draftFiles().length && !this.workspace.binary.draftFiles().length;
  }
  private async cachedScene(key: string, signal?: AbortSignal) {
    const id = this.frozenIds.get(key);
    if (!id || !this.cacheable()) return;
    signal?.throwIfAborted();
    try {
      const { stage } = await readPlan(this.root(), id, 3);
      if (!stage?.frozen) throw Error("WORLD_ATLAS_REQUIRED");
      await this.atlasReader.read(path.join(this.root(), id), stage.frozen);
      signal?.throwIfAborted();
      return { id, stage };
    } catch (error) {
      this.frozenIds.delete(key);
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return;
    }
  }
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
    return campaignConcept.planCampaign(
      this.campaignConceptContext(),
      source,
      seed,
      views,
      referenceSurvey,
    );
  }
  async portConcept(input: unknown, profile: "compound" | "distributed" = "compound") {
    return campaignConcept.portConcept(this.campaignConceptContext(), input, profile);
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
      let cacheKey: string | undefined;
      if (level === 2) this.preflightArchitecture(spec, current, structures, refreshed);
      if (level === 3) {
        const inputs = await this.prepareBuild(planId, "terrain", signal, scope, retryAccent, true);
        try {
          if (!retryAccent && this.cacheable()) {
            cacheKey = digest(JSON.stringify(["freeze", planId, options, scope, references]));
            const cached = await this.cachedScene(cacheKey, signal);
            if (cached) {
              stage = cached.stage;
              planId = cached.id;
              stages.push(summary(planId, stage));
              inputs.finishStage("revalidateFrozen");
              timings = inputs.elapsedMs;
              continue;
            }
          }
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
      if (cacheKey && this.cacheable()) this.frozenIds.set(cacheKey, planId);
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
      const key =
        "lights" in patch && this.cacheable()
          ? digest(JSON.stringify(["lights", planId, patch]))
          : undefined;
      if (key) {
        // A derived light revision must never mask damage to the source atlas.
        await this.atlasReader.read(path.join(this.root(), planId), stage.frozen);
        const cached = await this.cachedScene(key, signal);
        if (cached) {
          inputs.finishStage("revalidateLights");
          return {
            planId: cached.id,
            stage: { ...summary(cached.id, cached.stage), profile: await campaignProfile(spec) },
            timings: inputs.elapsedMs,
          };
        }
      }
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
      if (key && this.cacheable()) this.frozenIds.set(key, nextId);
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
    return skeletonLayers.prepareSkeleton(
      this.skeletonLayersContext(),
      planId,
      style,
      brief,
      compiled,
    );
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
    return zonePlanning.resources(
      this.zonePlanningContext(),
      spec,
      layout,
      structures,
      resolved,
      version,
    );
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
    return zonePlanning.frameCampaignMarkers(
      this.zonePlanningContext(),
      spec,
      editable,
      sizes,
      flexible,
    );
  }
  private async planTempleAssault(spec: WorldSpec, resolved?: DependencyResolution) {
    return zonePlanning.planTempleAssault(this.zonePlanningContext(), spec, resolved);
  }
  private preflightArchitecture(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resources: Awaited<ReturnType<WorldWorkspace["resources"]>>,
    captureSurface?: CaptureSurface,
  ) {
    return zonePlanning.preflightArchitecture(
      this.zonePlanningContext(),
      spec,
      layout,
      structures,
      resources,
      captureSurface,
    );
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
    return zonePlanning.savePlan(
      this.zonePlanningContext(),
      spec,
      layout,
      structures,
      resolved,
      prepared,
      preparedPreflight,
      captureSurface,
    );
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
    return archiveVerification.replayArchive(this.archiveVerificationContext(), archive, signal);
  }
  async rebuild(args: {
    basePlanId: string;
    baseRevision: string;
    planId: string;
    generatedRevision: string;
    editedArchive: string;
    editedSha256: string;
  }) {
    return archiveVerification.rebuild(this.archiveVerificationContext(), args);
  }

  async verify(
    planId: string,
    revision: string,
    area?: Parameters<typeof inspectArea>[0],
    sightlines = false,
  ) {
    return archiveVerification.verify(
      this.archiveVerificationContext(),
      planId,
      revision,
      area,
      sightlines,
    );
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
    return reviewCampaignBuild(
      this.workspace,
      input,
      { ...build, requestedFrontages },
      (file) => this.key(file),
      gameplay || undefined,
    );
  }

  async refineCampaign(input: z.output<typeof campaignRefinementInput>, signal?: AbortSignal) {
    return campaignRefinement.refineCampaign(this.campaignRefinementContext(), input, signal);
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
