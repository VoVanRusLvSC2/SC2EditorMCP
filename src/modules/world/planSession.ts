import { promises as fs } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { Workspace } from "../../core/workspace.js";

import type { DependencyResolution } from "../document/dependencies.js";

import type { NativeMinimapWorkspace } from "../map/nativeMinimap.js";
import type { MissionBuildProviders } from "../mission/buildMap.js";

import { type RetryAccent } from "./accentTrials.js";

import { digest, legacyRoster, versionFor } from "./buildSupport.js";

import { resolveOperationalCourts } from "./operationalCourts.js";

import { planWorld, resolveWorldSpec, type WorldSpec } from "./plan.js";
import { assertInputs, readPlan, type Stage } from "./planningStages.js";

import { structureLayout, type Structures } from "./structures.js";

import { CoverageCache } from "./worldCoverage.js";
import {resources as resolveResources} from "./resourcePlan.js";

export class WorldPlanSession {

  protected readonly coverageCache = new CoverageCache();
  constructor(
    protected workspace: Workspace,
    protected providers: () => MissionBuildProviders,
    protected nativeMinimap?: () => NativeMinimapWorkspace | undefined,
  ) {}
  protected async campaignDigest(spec: WorldSpec) {
    const policy = spec.architecture?.referenceMode;
    if (!policy) return;
    return (await import("./sceneEvidence.js")).campaignRevision(policy);
  }
  protected async loadSurfaceInputs(planId: string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const saved = JSON.parse(payload) as {
      spec: unknown;
      stage?: Stage;
      resources: Awaited<ReturnType<WorldPlanSession["resources"]>>;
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
  protected root() {
    return this.workspace.resolveUserPath(".sc2mcp-output/world");
  }
  protected key(file: string) {
    return path.relative(this.workspace.root, file).replaceAll("\\", "/");
  }
  protected async resources(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
    version = versionFor(spec),
  ) {
    return resolveResources(
      {providers:this.providers},
      spec,
      layout,
      structures,
      resolved,
      version,
    );
  }
  protected async prepareBuild(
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
}
export type BuildInputs = Awaited<ReturnType<WorldPlanSession["prepareBuild"]>>;
