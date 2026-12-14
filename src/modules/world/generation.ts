import {WorldPlanSession} from "./planSession.js";
import { promises as fs } from "node:fs";
import path from "node:path";

import { PlanStore } from "../../core/planStore.js";

import { defineMissionPack, type MissionPack } from "../../mission-sdk.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { emptyMapBootstrap } from "../document/manifest.js";

import { type RetryAccent } from "./accentTrials.js";
import { compiledArchitectureSurvey as frozenSurvey } from "./architectureSurface.js";

import { groupLayout, markedLayout, type CourtEdit, type GroupEdit } from "./atlasGroups.js";
import { CaptureSurface, CompiledWorldSurface, digest } from "./buildSupport.js";

import { cellViewerData, inspectCell, type Cell } from "./cellIndex.js";

import { describeBuild } from "./describeBuild.js";
import { planEquipment } from "./equipmentPlan.js";
import { type MarkerSize } from "./frameMarker.js";
import { AtlasReader, freezeScene, resolveScene, restoreScene, reviseFill, reviseGroups, reviseLights, reviseSurface, type Lights, type SurfaceBrush } from "./frozenScene.js";

import { compileWorldIntent, type WorldIntent } from "./intent.js";
import { fitJungleSites } from "./jungleSites.js";
import { resolveLandscapeZones } from "./landscapeSemantics.js";

import { resolveSharedPalette, worldTerrainSets } from "./palettes.js";
import { planWorld, resolveWorldSpec, worldDependencies, type WorldSpec } from "./plan.js";
import { assertInputs, conceptDecisions, publishPlan, readPlan, summary, zoneDecisions, type Level, type Planning, type Stage } from "./planningStages.js";
import { loadMissionPlugin } from "./plugin.js";

import { withCampaignFill, type CampaignFill } from "./regionalLighting.js";
import { renderBuildPreviews } from "./renderBuildPreviews.js";
import * as skeletonLayers from "./skeletonLayers.js";
import { campaignProfile } from "./stageReferences.js";
import { structureLayout, type Structures } from "./structures.js";
import { renderTacticalSurvey, type ArchitectureBrief, type TacticalStyle } from "./tacticalScheme.js";

import { verifyBuild } from "./verifyBuild.js";

import * as zonePlanning from "./zonePlanning.js";

export class WorldGeneration extends WorldPlanSession {
  protected skeletonLayersContext(): skeletonLayers.SkeletonLayersContext {
    return { loadSurfaceInputs: this.loadSurfaceInputs.bind(this) };
  }
  protected zonePlanningContext(): zonePlanning.ZonePlanningContext {
    return {
      preflightArchitecture: this.preflightArchitecture.bind(this),
      providers: this.providers,
      resources: this.resources.bind(this),
      root: this.root.bind(this),
      savePlan: this.savePlan.bind(this),
    };
  }
  // Store only immutable plan IDs. Level two already commits to level one,
  // resolved design, seed, layout, references, dependency trees and generator.
  protected readonly frozenIds = new PlanStore<string>(32, 8192, "WORLD_PLAN_ID_LIMIT");
  protected cacheable() {
    return !this.workspace.draftFiles().length && !this.workspace.binary.draftFiles().length;
  }
  protected async cachedScene(key: string, signal?: AbortSignal) {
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
  protected readonly atlasReader = new AtlasReader();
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
  protected async stageView(planId: string, stage: Stage) {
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
  protected async drawSkeleton(
    planId: string,
    style?: TacticalStyle,
    brief?: ArchitectureBrief,
    compiled?: CompiledWorldSurface,
  ) {
    return this.renderSkeleton(await this.prepareSkeleton(planId, style, brief, compiled), style);
  }
  protected async renderSkeleton(
    prepared: Awaited<ReturnType<WorldGeneration["prepareSkeleton"]>>,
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
  protected async prepareSkeleton(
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
  protected async loadPack(file: string, embedded?: MissionPack) {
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
          resources: Awaited<ReturnType<WorldGeneration["resources"]>>;
          preflight: ReturnType<WorldGeneration["preflightArchitecture"]>;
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
  protected async frameCampaignMarkers(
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
  protected async planTempleAssault(spec: WorldSpec, resolved?: DependencyResolution) {
    return zonePlanning.planTempleAssault(this.zonePlanningContext(), spec, resolved);
  }
  protected preflightArchitecture(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resources: Awaited<ReturnType<WorldGeneration["resources"]>>,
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
  protected async savePlan(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    prepared?: Awaited<ReturnType<WorldGeneration["resources"]>>,
    preparedPreflight?: ReturnType<WorldGeneration["preflightArchitecture"]>,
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

  protected async planSpec(planId: string) {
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
