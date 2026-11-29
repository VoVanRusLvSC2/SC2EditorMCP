import { renderReferenceScheme, type ReferenceSchemeInput } from "./referenceScheme.js";
import { renderTacticalScheme, renderTacticalSurvey, type TacticalSchemeInput } from "./tacticalScheme.js";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Workspace } from "../../core/workspace.js";
import type { DependencyResolution } from "../document/dependencies.js";
import { componentListWithGameData, gameDataIndexWithCatalog } from "../data/catalogRegistration.js";
import type { MissionBuildProviders } from "../mission/buildMap.js";
import { prepareMissionCatalog } from "../mission/appearance.js";
import { ModelMeasurements } from "../assets/measurement.js";
import { PlacementDocument, componentListWithObjects } from "../placement/document.js";
import type { Point2 } from "../terrain/types.js";
import { SettingsWorkspace } from "../settings/workspace.js";
import type { SettingsOperation } from "../settings/schemas.js";
import { TriggerWorkspace } from "../trigger/workspace.js";
import { parseState } from "../terrain/operations.js";
import { compileWorldIntent, type WorldIntent } from "./intent.js";
import { resolveSharedPalette, sharedTerrainCatalog, worldTerrainSets } from "./palettes.js";
import { planWorld, resolveWorldSpec, routeEdgeDistance, worldDependencies, type WorldSpec } from "./plan.js";
import { campaignLandscapeEnabled, loadCampaignLandscape } from "./missionLandscape.js";
import { compileWorldSurface } from "./surface.js";
import { farmBed } from "./agriaPlanting.js";
import { traceFacilityFloorJoints } from "./floorJoints.js";
import { worldDecor } from "./decor.js";
import { selectDecorCoverage, type DecorCoverage } from "./decorCoverage.js";
import { loadRoomRecipes } from "./roomDressing.js";
import { DecorPalette } from "../placement/decorPalette.js";
import { TerrainWorkspace } from "../terrain/workspace.js";
import {
  structureLayout,
  riverDepth,
  type Structures,
  worldPathing,
  structureObjects,
  gateRequests,
  waterOperations,
} from "./structures.js";
import { loadMissionPlugin } from "./plugin.js";
import { compareWorldArchives } from "./archiveReplay.js";
import { mergeWorldComponents } from "./rebuild.js";
import { defineMissionPack, type MissionPack } from "../../mission-sdk.js";
import { planDefenseLayout, type defenseBrief } from "./defenseLayout.js";
import type * as z from "zod/v4";
import { MapInfoDocument } from "../map/mapInfo.js";
import { regionalDepthFog, regionalLighting } from "./regionalLighting.js";
import { LightingCatalog } from "../terrain/lighting.js";
import type { NativeMinimapWorkspace } from "../map/nativeMinimap.js";
import { worldTerrainMinimap } from "./minimap.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import { regionalBaseProps } from "./regionalBases.js";
import { redstoneWaysideAisles } from "./redstoneWaysides.js";
import { roadsideAisles } from "./roadside.js";
import { planCanyonLava } from "./redstoneLava.js";
import { placeRegionalBaseScenes } from "./regionalBaseScenes.js";
import { paintRegionalBaseYards, paintRegionalRouteYard, placeRegionalYardMarkings } from "./regionalYards.js";
import { assignMinerals, campaignSiteObjective, miningInitialization, rescueMission, stageTriggers, worldTriggers } from "./gameplay.js";

const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const generatorVersion = 149;
const geometryKeys = ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags"];
const geometrySha = (files: ReadonlyMap<string, Buffer>) => digest(JSON.stringify(geometryKeys.map(name => [name, digest(files.get(name)!)])));
const summarizeCoverage = (coverage: DecorCoverage) => ({
  minimum: coverage.minimum,
  zones: coverage.zones.map(({ id, reference, trainingSources, composition }) => ({
    id,
    reference: reference ?? null,
    ...(composition ? { composition: composition.composition } : {}),
    ...(trainingSources.length ? { trainingSources } : {}),
  })),
});
export class WorldWorkspace {
  constructor(
    private workspace: Workspace,
    private providers: () => MissionBuildProviders,
    private nativeMinimap?: () => NativeMinimapWorkspace | undefined,
  ) {}
  async defenseLayout(directory: string, brief: z.output<typeof defenseBrief>) {
    const [xml,bytes,mapInfo]=await Promise.all(["t3Terrain.xml","t3HeightMap","MapInfo"].map(file=>
      fs.readFile(this.workspace.resolveUserPath(path.join(directory,file)))));
    const descriptor=new TerrainDescriptor(xml.toString("utf8"));
    const heights=new HeightMap(bytes,descriptor);
    if(heights.width!==brief.width+1 || heights.height!==brief.height+1) throw Error("WORLD_DEFENSE_GRID_MISMATCH");
    return planDefenseLayout({...brief,playable:new MapInfoDocument(mapInfo).playableBounds},(x,y)=>heights.mask(x,y)&255);
  }
  referenceScheme(request: ReferenceSchemeInput) {
    return renderReferenceScheme(this.workspace, request);
  }
  tacticalScheme(request: TacticalSchemeInput) {
    return renderTacticalScheme(this.workspace, request);
  }
  async skeleton(planId: string) {
    if (!/^[a-f0-9]{64}$/.test(planId)) throw Error("WORLD_INVALID_PLAN_ID");
    const payload = await fs.readFile(path.join(this.root(), planId, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const saved = JSON.parse(payload) as { spec: unknown; resources: Awaited<ReturnType<WorldWorkspace["resources"]>> };
    if (saved.resources.generatorVersion !== generatorVersion) throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const spec = resolveWorldSpec(saved.spec);
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    const { sets, campaign, zonePalettes } = saved.resources;
    if (digest(JSON.stringify({ spec, resources: saved.resources, layout })) !== planId) throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const { files, defense, ridges, regionalMassif, regionalRanges, regionalUplands, regionalOutcrops, valleyWall, regionalHills, hillTerraces, naturalEscarpments, regionalDryFloors, volcanicLowlands, volcanicRims, objectivePad, redstoneTalus, redstoneWaysides, redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards, redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, reliefSelection } =
      compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
    const { heights, visibility } = parseState(files);
    const { width, height } = spec;
    const grid = (w: number, h: number, sample: (x: number, y: number) => number) =>
      Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => sample(x, y)));
    const relays = new Map(layout.campaignRelays?.map(relay => [relay.id, relay]));
    const priorities = new Set([...spec.starts, spec.objective, ...relays.keys()]);
    const baseIds = new Set(defense?.bases.map(base => base.id));
    const rank = (id: string) => priorities.has(id) ? 0 : baseIds.has(id) ? 1 : 2;
    const zones = [...layout.zones].sort((a, b) => rank(a.id) - rank(b.id));
    const features = zones.map(zone => {
      const deck=defense?.bases.find(b=>b.id===zone.id);
      const relay = relays.get(zone.id);
      if (deck) {
        const rows=deck.strokes.filter(s=>s.parameters.level===2).map(s=>s.area);
        const outline=[...rows.flatMap(r=>[[r.minX,r.minY],[r.minX,r.maxY]]),
          ...rows.slice().reverse().flatMap(r=>[[r.maxX,r.maxY],[r.maxX,r.minY]])];
        const title = relay?.captureGarrison ? zone.id + " / capture relay" :
          deck.garrison ? zone.id + " / " + deck.garrison.length + " defenders" :
          deck.zergBase ? zone.id + " / " + deck.townHall : zone.id;
        return {title:title.slice(0,60),xy:[zone.center.x,zone.center.y],outline};
      }
      if (objectivePad && zone.id === spec.objective) {
        const { center, radius } = objectivePad;
        const outline = Array.from({ length: 16 }, (_, i) => [
          center.x + radius * Math.cos(i * Math.PI / 8),
          center.y + radius * Math.sin(i * Math.PI / 8),
        ]);
        return { title: (zone.id + " / service yard").slice(0, 60),
          xy: [zone.center.x, zone.center.y], outline };
      }
      const terrace = structures.facility.terraces.find(deck => deck.zone === zone.id)?.area;
      const title = relay ? zone.id + (relay.holdSeconds ? " / hold " + relay.holdSeconds + "s"
        : relay.defenders?.length ? " / guarded relay"
          : relay.reinforcements?.length ? " / aid post" : " / relay") : zone.id;
      return { title: title.slice(0, 60), xy: [zone.center.x, zone.center.y], ...(terrace ? { outline: [
        [terrace.minX, terrace.minY], [terrace.maxX, terrace.minY], [terrace.maxX, terrace.maxY], [terrace.minX, terrace.maxY],
      ] } : {}) };
    });
    const liquid = spec.zones[0].tileSet === "Redstone" ? "Lava" : "Wetland";
    const shorelines = structures.pools.flatMap((pool, index) => pool.outline ? [{
      title: liquid + " " + (index + 1), xy: [pool.x, pool.y], outline: pool.outline.points.map(p => [p.x, p.y]),
    }] : []);
    features.splice(spec.starts.length + (spec.objective ? 1 : 0), 0, ...shorelines);
    for (const b of defense?.bases ?? []) for(const [i,g] of b.gates.entries())
      features.push({title:b.id.slice(0,45)+" / ramp "+(i+1),xy:[g.center.x,g.center.y]});
    for (const terrace of structures.facility.terraces) {
      for (const [i, stair] of terrace.stairs.entries()) {
        features.push({ title: terrace.id.slice(0, 48) + " / ramp " + (i + 1), xy: [stair.center.x, stair.center.y] });
      }
    }
    const cropPlots = [
      ...(layout.farmPlots ?? []),
      ...layout.zones.flatMap(zone => zone.composition?.pockets.filter(p => p.material === "AgriaCrops") ?? []),
    ];
    const survey = {
      version: 1, name: spec.name.slice(0, 64), source: { gridOrigin: "southwest", planId }, width, height,
      heightRows: grid(width + 1, height + 1, (x, y) => heights.z(x, y)),
      cliffLevels: grid(width + 1, height + 1, (x, y) => heights.mask(x, y)),
      cliffMeshCells: grid(width, height, (x, y) => (visibility?.raw(x, y) ?? 0) & 1),
      ...(cropPlots.length ? { cropPlots: cropPlots.map(plot => {
        const bed = farmBed(plot);
        return { center: [plot.center.x, plot.center.y], radius: plot.radius,
          ...(bed.type === "polygon" ? { outline: bed.points.map(({ x, y }) => [x, y]) } : {}) };
      }) } : {}),
      ...(defense ? { placements: defense.bases.flatMap(base => [
        { kind: "Unit", id: base.townHall, ...base.center },
        ...base.minerals.map(point => ({ kind: "Unit", id: "MineralField", ...point })),
        ...base.support.map(({ id, position }) => ({ kind: "Unit", id, ...position })),
        ...(base.garrison ?? []).map(({ id, position }) => ({ kind: "Unit", id, ...position })),
      ]) } : {}),
      roads: Object.fromEntries(layout.routes.map((route, i) => [route.from + "-" + route.to + "-" + i,
        route.points.map(p => [p.x, p.y])])), features: features.slice(0, 12),
    };
    const rendered = await renderTacticalSurvey(this.workspace, Buffer.from(JSON.stringify(survey) + "\n"), true);
    return { ...rendered, planId, ...(reliefSelection ? { reliefSelection } : {}), zoneCount: layout.zones.length, geometrySha256: geometrySha(files),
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
      ...(ruralWoodland.length ? { ruralWoodland,
        ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: ruralWoodland } : {}),
      } : {}),
      ...(roadsideYards.length ? { roadsideYards } : {}),
      ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
      ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
      ...(redstoneDrainage ? { redstoneDrainage } : {}),
      ...(redstoneCauseway ? { redstoneCauseway } : {}),
      ...(redstoneLavaArms ? { redstoneLavaArms: {
        arms: redstoneLavaArms.arms, centralCells: redstoneLavaArms.centralCells,
        islands: redstoneLavaArms.shoreline.islands, bankVertices: redstoneLavaArms.shoreline.bankVertices,
        sharpBanks: redstoneLavaArms.sharpBanks,
      } } : {}),
      ...(regionalBaseContours.length ? { regionalBaseContours } : {}),
      ...(ridges.length ? { regionalRidges: ridges.map(({ rows, ...ridge }) => ridge) } : {}),
      ...(regionalRanges.length ? { regionalRanges: regionalRanges.map(({ rows, ...range }) => range) } : {}),
      ...(regionalUplands.length ? { regionalUplands: regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) } : {}),
      ...(regionalOutcrops.length ? { regionalOutcrops: regionalOutcrops.map(({ rows, ...form }) => form) } : {}),
      ...(regionalHills?.length ? { regionalHills, hillTerraces } : {}), phase: "before-build" };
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
  ) {
    const resolution =
      resolved ?? (await this.providers().document.dependencies.resolve(spec.dependencies, true));
    const sourceSets = worldTerrainSets(layout.zones.map((zone) => zone.tileSet), resolution.terrainSets);
    const shared = spec.sharedPalette ? resolveSharedPalette(sourceSets, spec.sharedPalette) : undefined;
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
        ...(zone.composition?.pockets.flatMap(pocket => pocket.paint ? [pocket.material] : []) ?? []),
        ...(materials?.scatter ?? []),
        zone.room?.floor,
        zone.room?.trim,
        ...(zone.decorGroups?.map(group => group.material) ?? []),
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
    const coverage = reference ? await selectDecorCoverage(layout, reference) : undefined;
    if (coverage && campaign)
      coverage.minimum = Math.max(coverage.minimum, campaign.decorBudget.min);
    return {
      sets,
      ...(shared ? { zonePalettes: shared.logical, sharedCatalog } : {}),
      generatorVersion,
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
      worldDependencies(intent.mode, intent.dependencies),
      true,
    );
    const { spec, layout, structures } = await compileWorldIntent(
      intent,
      seed,
      resolution.terrainSets,
    );
    return { ...(await this.savePlan(spec, layout, structures, resolution)), seed };
  }
  async plan(input: unknown, packFile?: string, plugin?: string) {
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
    const layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    return this.savePlan(spec, layout, structures);
  }
  private async savePlan(
    spec: WorldSpec,
    layout: ReturnType<typeof planWorld>,
    structures: Structures,
    resolved?: DependencyResolution,
  ) {
    const resources = await this.resources(spec, layout, structures, resolved);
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
    const payload = JSON.stringify({ spec, resources, layout });
    const planId = digest(payload),
      root = this.root();
    await fs.mkdir(root, { recursive: true });
    const draft = await fs.mkdtemp(path.join(root, "pending-"));
    try {
      await fs.writeFile(path.join(draft, "plan.json"), payload);
      await fs.rename(draft, path.join(root, planId)).catch(async (error) => {
        if (
          !["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code) ||
          (await fs.readFile(path.join(root, planId, "plan.json"), "utf8")) !== payload
        )
          throw error;
      });
    } finally {
      await fs.rm(draft, { recursive: true, force: true });
    }
    return {
      planId,
      mode: spec.mode,
      ...(spec.referenceDensity ? { referenceDensity: spec.referenceDensity, decorTarget: spec.decorTarget } : {}),
      zones: layout.zones.map((z, i) => ({
        id: z.id,
        center: z.center,
        tileSet: z.tileSet,
        blocks: layout.counts[i],
        ...(z.composition ? { composition: z.composition } : {}),
      })),
      routes: layout.routes,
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
              cliffs: resources.campaign.features.filter(f => f.strokes.length)
                .map(({ strokes, peak, rotation, ...feature }) => feature),
              ...(layout.zones.some(zone => zone.landform) ? {
                landforms: [
                  ...layout.zones.filter(zone => zone.landform === "plain")
                    .map(zone => ({ zone: zone.id, form: zone.landform })),
                  ...resources.campaign.features.filter(feature => feature.form)
                    .map(({ strokes, peak, rotation, ...feature }) => feature),
                ],
              } : {}),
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
  async build(planId: string, minimapMode: "terrain" | "native" = "terrain", signal?: AbortSignal) {
    const elapsedMs: Record<string, number> = {};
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
    const payload = await fs.readFile(path.join(parent, "plan.json"), "utf8");
    if (digest(payload) !== planId) throw Error("WORLD_STALE_PLAN");
    const spec = resolveWorldSpec(JSON.parse(payload).spec),
      layout = planWorld(spec);
    const structures = structureLayout(spec, layout);
    finishStage("layout");
    const resources = await this.resources(spec, layout, structures);
    finishStage("resolveDependencies");
    if (digest(JSON.stringify({ spec, resources, layout })) !== planId)
      throw Error("WORLD_PLAN_INPUTS_CHANGED");
    const attempt = await fs.mkdtemp(path.join(parent, "build-"));
    try {
      const dir = path.join(attempt, "components"),
        archive = path.join(attempt, "world.SC2Map"),
        providers = this.providers();
      const foundation = await providers.document.plan({
        kind: "map",
        name: spec.name,
        destination: this.key(dir),
        dependencies: spec.dependencies,
        map: { width: spec.width, height: spec.height },
        terrain: { enabled: true, tileSet: spec.zones[0].tileSet, baseHeight: 4 },
      });
      await providers.document.create(foundation.id, false);
      finishStage("document");
      const surface = compileWorldSurface(
        spec,
        layout,
        resources.sets,
        resources.campaign,
        structures,
        resources.zonePalettes,
      );
      for (const [name, bytes] of surface.files) await fs.writeFile(path.join(dir, name), bytes);
      if (resources.sharedCatalog) {
        const catalogPath = "GameData/TerrainData.xml";
        const catalog = path.join(dir, "Base.SC2Data", catalogPath);
        const index = path.join(dir, "Base.SC2Data/GameData.xml");
        const components = path.join(dir, "ComponentList.SC2Components");
        await fs.mkdir(path.dirname(catalog), { recursive: true });
        await fs.writeFile(catalog, resources.sharedCatalog, { flag: "wx" });
        await fs.writeFile(index, gameDataIndexWithCatalog(await fs.readFile(index, "utf8"), catalogPath));
        await fs.writeFile(components, componentListWithGameData(await fs.readFile(components, "utf8")));
      }
      const copy = new Workspace(dir),
        state = parseState(surface.files);
      finishStage("surface");
      const lighting = regionalLighting(spec);
      const depthFog = lighting && regionalDepthFog(spec.zones[0].tileSet);
      const nativeCatalogs = new Set(await providers.catalogFiles());
      if (lighting) nativeCatalogs.add("lightdata.xml");
      // These stock catalogs are loaded implicitly from declared Blizzard packages.
      for (const file of [
        "actordata.xml",
        "modeldata.xml",
        "unitdata.xml",
        "abildata.xml",
        "waterdata.xml",
        "footprintdata.xml",
      ])
        nativeCatalogs.add(file);
      const browse = await prepareMissionCatalog(copy, providers.casc, foundation, nativeCatalogs);
      finishStage("catalog");
      const objects = PlacementDocument.create();
      const addGroundUnit = (catalogId: string, owner: number, point: Point2) => {
        const { x, y } = point;
        const terrain = state.heights.sample(point);
        if (!terrain.mask || !Number.isFinite(terrain.height))
          throw Error("WORLD_UNIT_REQUIRES_TERRAIN: " + catalogId + " " + x + "," + y);
        // Native ObjectUnit Position.Z is a terrain-relative height offset.
        return objects.add({ kind: "Unit", catalogId, owner, position: { x, y, z: 0 } });
      };
      const pointOnGround = ({ x, y }: Point2) => ({
        x,
        y,
        z: state.heights.sample({ x, y }).height,
      });
      const starts = spec.starts.map((name) => {
        const z = layout.zones.find((z) => z.id === name)!;
        return objects.addPoint({ name, type: "StartLoc", position: pointOnGround(z.center) });
      });
      const goal = layout.zones.find((z) => z.id === spec.objective)?.center;
      if (goal) objects.addPoint({ name: spec.objective!, position: pointOnGround(goal) });
      const roster: number[] = [];
      for (const [i, start] of spec.starts.entries()) {
        const p = layout.zones.find((z) => z.id === start)!.center;
        if (spec.mode === "ladder") {
          const sign = i === 0 ? 1 : -1;
          for (const site of [p, layout.expansions[i]])
            for (const offset of [
              [-5, 5],
              [-3, 6],
              [-1, 7],
              [1, 7],
              [3, 6],
              [5, 5],
              [-6, 3],
              [6, 3],
              [-7, -4],
              [7, -4],
            ]) {
              const x = site.x + offset[0] * sign,
                y = site.y + offset[1] * sign;
              addGroundUnit(offset[1] < 0 ? "VespeneGeyser" : "MineralField", 0, { x, y });
            }
        } else {
          const g=surface.defense?.bases.find(b=>b.id===start)?.gates[0];
          roster.push(addGroundUnit("Marine",i+1,g?.top ?? p));
        }
      }
      const miningOrders: ReturnType<typeof assignMinerals> = [];
      const defenseReserved: { x: number; y: number; radius: number; passage?: true }[] = [];
      if (surface.redstoneCauseway) {
        const { approach } = surface.redstoneCauseway;
        for (const [i, b] of approach.slice(1).entries()) {
          const a = approach[i];
          const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
          for (let step = 0; step <= steps; step++) {
            const t = step / steps;
            defenseReserved.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
              radius: 1.6, passage: true });
          }
        }
      }
      for (const arm of surface.redstoneLavaArms?.arms ?? []) {
        defenseReserved.push(...arm.crossing.deck.map(p => ({ ...p, radius: 1.8, passage: true as const })));
      }
      const captureSites = new Set(layout.campaignRelays?.filter(relay => relay.captureGarrison).map(relay => relay.id));
      const garrisonDefenders = new Map<string, { objectId: number; catalogId: string; position: Point2 }[]>();
      let regionalHeadquarters: number | undefined;
      const regionalMission = !!surface.defense && spec.zones[0].tileSet !== "MarSara";
      for (const b of surface.defense?.bases ?? []) {
        const terran = b.faction === "terran";
        const owner = terran ? Math.max(1, spec.starts.indexOf(b.id) + 1) :
          regionalMission ? 15 : starts.length + 1;
        const townHall = addGroundUnit(b.townHall, owner, b.center);
        if (terran && owner === 1 && spec.zones[0].tileSet !== "MarSara") regionalHeadquarters = townHall;
        defenseReserved.push({...b.center,radius:4.2});
        const fields = b.minerals.map(p => ({ ...p, id: addGroundUnit("MineralField", 0, p) }));
        for (const p of fields) {
          defenseReserved.push({...p,radius:1.6},{x:(p.x+b.center.x)/2,y:(p.y+b.center.y)/2,radius:2.0});
        }
        for (const gate of b.gates) defenseReserved.push(
          { ...gate.center, radius: 4, passage: true },
          { ...gate.landing, radius: 3, passage: true },
          { ...gate.top, radius: 3, passage: true },
        );
        const guards: { objectId: number; catalogId: string; position: Point2 }[] = [];
        for (const s of b.support) {
          const objectId = addGroundUnit(s.id, s.neutral ? 0 : owner, s.position);
          if (captureSites.has(b.id) && (s.id === "SpineCrawler" || s.id === "SporeCrawler"))
            guards.push({ objectId, catalogId: s.id, position: s.position });
          defenseReserved.push({...s.position,radius:2.5});
          if (s.id === "VespeneGeyser") {
            defenseReserved.push({ x: (s.position.x + b.center.x) / 2, y: (s.position.y + b.center.y) / 2,
              radius: 1.5, passage: true });
          }
        }
        for (const unit of b.garrison ?? []) {
          const objectId = addGroundUnit(unit.id, owner, unit.position);
          if (captureSites.has(b.id)) guards.push({ objectId, catalogId: unit.id, position: unit.position });
          defenseReserved.push({ ...unit.position, radius: unit.radius + .6 });
        }
        if (guards.length) garrisonDefenders.set(b.id, guards);
        const workers = b.workers.map(p => ({ ...p, id: addGroundUnit(terran ? "SCV" : "Drone", owner, p) }));
        if (terran || spec.zones[0].tileSet !== "MarSara")
          miningOrders.push(...assignMinerals(workers, fields));
      }
      const measurements = new ModelMeasurements(copy, providers.casc);
      const palette = new DecorPalette(browse, measurements, undefined, true);
      const access = surface.defense?.access;
      const rescueUnits = access?.rescue.map(({ catalogId, position }) => {
        defenseReserved.push({ ...position, radius: 2 });
        return addGroundUnit(catalogId, 0, position);
      });
      const outposts: { zone: string; position: { x: number; y: number } }[] = [];
      const { assembled, decoration, gates, relays, baseScenes, baseYards, yardMarkings, routeYard, canyonLava } = await browse.withSnapshot(async () => {
        const assembled = await structureObjects(
          structures,
          palette,
          pointOnGround,
          traceFacilityFloorJoints(structures, state),
        );
        if (access) {
          for (const prop of access.props) {
            await palette.resolve({ id: prop.catalogId, variation: 0, preview: false });
            const { position, rotation, scale, catalogId } = prop;
            assembled.objects.push({ kind: "Doodad", catalogId,
              position: pointOnGround(position), rotation, scale: { x: scale, y: scale, z: scale }, variation: 0 });
            defenseReserved.push({ ...position, radius: 1.5 });
          }
        }
        const tileSet = spec.zones[0].tileSet;
        if (surface.defense && (tileSet === "Agria" || tileSet === "Redstone")) {
          for (const prop of regionalBaseProps(tileSet, surface.defense.bases)) {
            const { position, catalogId, rotation, scale } = prop;
            const cell = state.heights.sample(position);
            if (!cell.mask || cell.slope > .32 ||
                layout.routes.some(route => routeEdgeDistance(position, route) < 1.1)) continue;
            const actor = await palette.resolve({ id: catalogId, variation: 0, preview: false });
            const { width, depth } = actor.measured.measurement.dimensions;
            const radius = Math.max(.55, Math.hypot(width, depth) * scale * .38);
            if ([...assembled.reserved, ...defenseReserved].some(p =>
              Math.hypot(position.x - p.x, position.y - p.y) < radius + p.radius)) continue;
            assembled.objects.push({ kind: "Doodad", catalogId, position: pointOnGround(position),
              rotation, scale: { x: scale, y: scale, z: scale }, variation: 0 });
            defenseReserved.push({ ...position, radius });
          }
        }
        for (const zone of layout.zones.filter(zone => zone.defensePost)) {
          const candidates = [5.75, 7.75, 9.75].flatMap(distance => Array.from({ length: 16 }, (_, i) => {
            const angle = i * Math.PI / 8;
            const snap = (v: number) => Math.floor(v) + .5;
            return { x: snap(zone.center.x + Math.cos(angle) * distance),
              y: snap(zone.center.y + Math.sin(angle) * distance) };
          }));
          const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
          const occupied = [...assembled.reserved, ...defenseReserved];
          const position = candidates.find(p => {
            if (p.x < bounds.left + 4 || p.x > bounds.right - 4 || p.y < bounds.bottom + 4 || p.y > bounds.top - 4)
              return false;
            const cell = state.heights.sample(p);
            return cell.mask && cell.slope < .23 && riverDepth(p.x, p.y, structures) < .1 &&
              layout.routes.every(route => routeEdgeDistance(p, route) > 2.4) &&
              occupied.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= q.radius + 2.5);
          });
          if (!position) throw Error("WORLD_DEFENSE_POST_NO_FOOTING: " + zone.id);
          addGroundUnit("Bunker", 1, position);
          defenseReserved.push({ ...position, radius: 2.7 });
          outposts.push({ zone: zone.id, position });
        }
        const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
        const startCenter = layout.zones.find(zone => zone.id === spec.starts[0])!.center;
        const relays = layout.campaignRelays?.map(relay => {
          const { x, y } = relay.position;
          const facing = Math.atan2(startCenter.y - y, startCenter.x - x);
          const candidates = [4.5, 6, 7.5].flatMap(distance => Array.from({ length: 16 }, (_, i) => {
            const side = i % 2 ? -(i + 1) / 2 : i / 2;
            const angle = facing + side * Math.PI / 8;
            return { x: x + distance * Math.cos(angle), y: y + distance * Math.sin(angle) };
          }));
          const placeRoster = (roster: string[] | undefined, player: number) => roster?.map(catalogId => {
            const position = candidates.find(point => {
              if (point.x < bounds.left + 1 || point.x > bounds.right - 1 ||
                point.y < bounds.bottom + 1 || point.y > bounds.top - 1) return false;
              const cell = state.heights.sample(point);
              const flags = state.visibility?.raw(Math.floor(point.x), Math.floor(point.y)) ?? 0;
              return cell.mask && !(flags & 5) && cell.slope <= .34 &&
                riverDepth(point.x, point.y, structures) < .1 &&
                [...assembled.reserved, ...defenseReserved].every(other =>
                  Math.hypot(point.x - other.x, point.y - other.y) >= other.radius + 1.1);
            });
            if (!position) throw Error("WORLD_RELAY_UNIT_NO_FOOTING: " + relay.id + "/" + catalogId);
            defenseReserved.push({ ...position, radius: 1.1 });
            return { objectId: addGroundUnit(catalogId, player, position), catalogId, position };
          });
          const guards = relay.captureGarrison ? garrisonDefenders.get(relay.id) : placeRoster(relay.defenders, 15);
          const reinforcementUnits = placeRoster(relay.reinforcements, 0);
          return { ...relay, ...(guards ? { guards } : {}), ...(reinforcementUnits ? { reinforcementUnits } : {}) };
        });
        const baseScenes = resources.campaign && surface.defense
          ? await placeRegionalBaseScenes(surface.defense.bases, spec, layout, state, structures,
            palette, [...assembled.reserved, ...defenseReserved, ...redstoneWaysideAisles(surface.redstoneWaysides),
              ...roadsideAisles(surface.roadsideYards, surface.redstoneDrainage).map(p => ({ ...p, passage: true as const }))], true)
          : undefined;
        if (baseScenes) {
          const objective = baseScenes.objective;
          for (const scene of [...baseScenes.scenes,
            objective?.status === "placed" ? objective : undefined, baseScenes.routeLandmark]) {
            if (!scene) continue;
            for (const { catalogId, position, rotation, scale, variation } of scene.members)
              assembled.objects.push({ kind: "Doodad", catalogId, position: pointOnGround(position), rotation,
                scale: { x: scale, y: scale, z: scale }, variation, flags: { HeightAbsolute: "1" } });
          }
          defenseReserved.push(...baseScenes.reservations);
        }
        const baseYards = resources.campaign && surface.defense
          ? paintRegionalBaseYards(surface.defense.bases, baseScenes?.scenes ?? [], spec, layout, state,
            structures, surface.textureBanks)
          : [];
        const yardMarkings = await placeRegionalYardMarkings(baseYards, state, palette,
          [...assembled.reserved, ...defenseReserved]);
        const routeYard = baseScenes?.routeLandmark
          ? paintRegionalRouteYard(baseScenes.routeLandmark, spec, layout, state, structures, surface.textureBanks)
          : undefined;
        if (baseYards.length || routeYard) {
          for (const key of ["t3TextureMasks", "t3SyncTextureInfo"])
            await fs.writeFile(path.join(dir, key), state.sources.get(key)!);
        }
        assembled.objects.push(...yardMarkings.map(mark => mark.object));
        objects.addMany(assembled.objects);
        const gates = assembled.doors.map((p) => ({
          position: p,
          id: addGroundUnit("SupplyDepot", 1, p),
        }));
        const arms = surface.redstoneLavaArms;
        const canyonLava = planCanyonLava(spec, layout, state, structures, surface.redstoneWaysides, arms?.covers);
        const liquid = arms || canyonLava
          ? (x: number, y: number) => arms?.contains(x, y) === true || canyonLava?.contains(x, y) === true
          : undefined;
        await fs.writeFile(path.join(dir, "CellAttribute_Pnp"), worldPathing(spec, structures, liquid));
        const water = [...waterOperations(spec, structures), ...(arms?.operations ?? []), ...(canyonLava?.operations ?? [])];
        if (water.length || lighting) {
          const terrain = new TerrainWorkspace(copy, browse);
          const planned = await terrain.plan({ operations: [
            ...water,
            ...(lighting ? [lighting, { op: "lighting.assign" as const, id: lighting.id }] : []),
          ] });
          if (!planned.valid) throw Error((lighting ? "WORLD_LANDSCAPE_INVALID: " : "WORLD_WATER_INVALID: ") + JSON.stringify(planned.issues));
          const result = await terrain.apply(planned.id, {
            dryRun: false,
            stage: false,
            backup: false,
          });
          if (!result.accepted) throw Error(lighting ? "WORLD_LANDSCAPE_APPLY_FAILED" : "WORLD_WATER_APPLY_FAILED");
          if (depthFog) {
            const terrainData = path.join(dir, "Base.SC2Data/GameData/TerrainData.xml");
            const catalog = new LightingCatalog(await fs.readFile(terrainData, "utf8"), "CTerrain");
            await fs.writeFile(terrainData, catalog.depthFog(spec.zones[0].tileSet, depthFog), "utf8");
          }
        }
        finishStage("structuresAndWater");
        const decoration = await worldDecor(
          spec,
          layout,
          structures,
          palette,
          state,
          resources.campaign,
          assembled.objects.map((o) => o.catalogId),
          [...assembled.reserved,...defenseReserved],
          resources.coverage,
          surface.ridges,
          baseYards.length > 0,
          surface.redstoneTalus,
          surface.redstoneCanyons,
          surface.agriaForestCrests,
          surface.redstoneWaysides,
          surface.ruralWoodland,
          surface.roadsideYards,
          surface.redstoneDrainage,
          liquid,
          arms?.shoreline,
        );
        return { assembled, decoration, gates, relays, baseScenes, baseYards, yardMarkings, routeYard, canyonLava };
      });
      const decor = decoration.placements;
      objects.addMany(decor);
      const scenicTypes = new Set(decoration.scenicTypes);
      if (resources.coverage) {
        const placed = decoration.qualifyingTypes.length;
        if (placed < resources.coverage.minimum)
          throw Error(
            "WORLD_DECOR_REFERENCE_SHORTFALL: " +
              JSON.stringify({
                ...summarizeCoverage(resources.coverage),
                placed,
              }),
          );
      } else if (resources.campaign) {
        const { min, max } = resources.campaign.decorBudget;
        if (scenicTypes.size < min || scenicTypes.size > max)
          throw Error(
            "WORLD_CAMPAIGN_DECOR_BUDGET: " + scenicTypes.size + " expected " + min + ".." + max,
          );
      }
      await fs.writeFile(path.join(dir, "Objects"), objects.source);
      const manifest = path.join(dir, "ComponentList.SC2Components");
      await fs.writeFile(manifest, componentListWithObjects(await fs.readFile(manifest, "utf8")));
      finishStage("decoration");
      const settings = new SettingsWorkspace(copy);
      const operations: SettingsOperation[] = [
        { op: "player.slots", count: starts.length + (surface.defense && !regionalMission ? 1 : 0), disableComputerPlayers: false },
        { op: "starts.register", objectIds: starts },
        ...(surface.defense && !regionalMission ? [{op:"player.set" as const,playerId:starts.length+1,patch:{control:"Computer" as const}}] : []),
        ...starts.map((id, i) => ({
          op: "player.set" as const,
          playerId: i + 1,
          patch: { startLocation: id },
        })),
      ];
      const settingsPlan = await settings.plan({ operations });
      await settings.apply(settingsPlan.id, { dryRun: false, stage: false, backup: false });
      const triggers = new TriggerWorkspace(copy, undefined, browse.data, providers.casc);
      const stages = spec.stages?.map((stage) => ({
        ...spec.missionPack!.mechanics.find((m) => m.id === stage.mechanic)!,
        ...stage,
        point: layout.zones.find((z) => z.id === stage.zone)!.center,
      }));
      const gui = await triggers.planBatch([
        ...(stages
          ? stageTriggers(roster[0], stages)
          : regionalHeadquarters && goal
            ? campaignSiteObjective(1, goal, regionalHeadquarters, relays)
            : worldTriggers(spec.mode, roster, goal)),
        ...miningInitialization(miningOrders),
        ...(access && rescueUnits ? rescueMission(1, access.rescuePoint, rescueUnits) : []),
        ...gateRequests(gates, roster),
      ]);
      await triggers.applyPlan(gui.planId, false, true);
      await triggers.generateRuntime(false, true);
      await copy.save("Triggers", { backup: false });
      if (spec.playableBounds) {
        const file = path.join(dir, "MapInfo");
        const metadata = new MapInfoDocument(await fs.readFile(file));
        await fs.writeFile(file, metadata.patch({ playableBounds: spec.playableBounds }));
      }
      finishStage("settingsAndTriggers");
      const previews: Record<string, string> = {};
      const previewTerrain = new TerrainWorkspace(copy, browse);
      for (const mode of ["height", "texture"] as const) {
        const image = await previewTerrain.preview(undefined, "", mode, 256);
        const target = path.join(attempt, mode + ".png");
        await fs.writeFile(target, Buffer.from(image.imageBase64, "base64"));
        previews[mode] = this.key(target);
      }
      finishStage("preview");
      signal?.throwIfAborted();
      const minimapSize = 256;
      const minimapFile = path.join(dir, "Minimap.tga");
      const minimapBytes = nativeMinimap
        ? await nativeMinimap.renderFinished(this.key(dir), minimapSize, signal)
        : worldTerrainMinimap(state, structures, spec.zones[0].tileSet === "Redstone", minimapSize);
      await fs.writeFile(minimapFile, minimapBytes);
      const minimap = { backend: minimapMode, width: minimapSize, height: minimapSize,
        sha256: digest(await fs.readFile(minimapFile)) };
      finishStage("minimap");
      signal?.throwIfAborted();
      const packed = await providers.map.export(this.key(dir), this.key(archive), false, false);
      finishStage("packAndReopen");
      if (
        JSON.stringify(await this.resources(spec, layout, structures)) !== JSON.stringify(resources)
      )
        throw Error("WORLD_PLAN_INPUTS_CHANGED");
      if (!("verification" in packed) || !packed.verification.reopened)
        throw Error("WORLD_PACK_VERIFICATION_FAILED");
      const revision = digest(await fs.readFile(archive));
      finishStage("revalidate");
      const receipt = {
        planId,
        revision,
        archive: this.key(archive),
        mode: spec.mode,
        minimap,
        paintedTextures: baseYards.length || routeYard ? [...new Set(surface.textureBanks.flatMap(bank =>
          bank.layers.filter(layer => layer.maskWeight > 0).map(layer => layer.id)))].sort() : surface.paintedTextures,
        ...(stages ? { missionStages: stages } : {}),
        geometrySha256: geometrySha(surface.files),
        ...(surface.reliefSelection ? { reliefSelection: surface.reliefSelection } : {}),
        ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
        ...(surface.regionalMassif ? { regionalMassif: surface.regionalMassif } : {}),
        ...(surface.valleyWall ? { valleyWall: surface.valleyWall } : {}),
        ...(surface.naturalEscarpments ? { naturalEscarpments: surface.naturalEscarpments } : {}),
        ...(surface.regionalDryFloors.length ? { regionalDryFloors: surface.regionalDryFloors } : {}),
        ...(surface.volcanicLowlands ? { volcanicLowlands: surface.volcanicLowlands } : {}),
        ...(surface.volcanicRims ? { volcanicRims: surface.volcanicRims } : {}),
        ...(surface.redstoneTalus.length ? { redstoneTalus: surface.redstoneTalus } : {}),
        ...(surface.redstoneCliffFinish ? { redstoneCliffFinish: surface.redstoneCliffFinish } : {}),
        ...(surface.redstoneWaysides.length ? { redstoneWaysides: surface.redstoneWaysides,
          redstoneWaysideDecor: decoration.redstoneWaysideDecor } : {}),
        ...(surface.redstoneCanyons.length ? { redstoneCanyons: surface.redstoneCanyons } : {}),
        ...(surface.agriaForestCrests.length ? { agriaForestCrests: surface.agriaForestCrests } : {}),
        ...(surface.ruralWoodland.length ? { ruralWoodland: surface.ruralWoodland, woodlandDecor: decoration.woodlandDecor,
          ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: surface.ruralWoodland } : {}),
        } : {}),
        ...(surface.roadsideYards.length ? { roadsideYards: surface.roadsideYards } : {}),
        ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
        ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
        ...(surface.redstoneCauseway ? { redstoneCauseway: surface.redstoneCauseway } : {}),
        ...(surface.redstoneLavaArms ? { redstoneLavaArms: {
          arms: surface.redstoneLavaArms.arms, centralCells: surface.redstoneLavaArms.centralCells,
          islands: surface.redstoneLavaArms.shoreline.islands,
          bankVertices: surface.redstoneLavaArms.shoreline.bankVertices,
          sharpBanks: surface.redstoneLavaArms.sharpBanks,
        } } : {}),
        ...(surface.redstoneDrainage ? { redstoneDrainage: surface.redstoneDrainage } : {}),
        ...(canyonLava ? { redstoneCanyonLava: {
          blocks: canyonLava.blocks, level: canyonLava.level, floodedCells: canyonLava.floodedCells,
          centralCells: canyonLava.centralCells,
        } } : {}),
        ...(decoration.roadsideDecor.length ? { roadsideDecor: decoration.roadsideDecor } : {}),
        ...(surface.regionalBaseContours.length ? { regionalBaseContours: surface.regionalBaseContours } : {}),
        textureBanks: surface.textureBanks,
        ...(lighting ? { terrainLighting: { preset: lighting.id, parent: lighting.parent,
          ...(depthFog ? { depthFog } : {}) } } : {}),
        ...(outposts.length ? { outposts } : {}),
        ...(baseScenes?.scenes.length ? { regionalBaseScenes: baseScenes.scenes } : {}),
        ...(baseScenes?.objective ? { regionalObjectiveLandmark: baseScenes.objective } : {}),
        ...(baseScenes?.routeLandmark ? { regionalRouteLandmark: baseScenes.routeLandmark } : {}),
        ...(routeYard ? { regionalRouteYard: routeYard } : {}),
        ...(surface.objectivePad ? { regionalObjectivePad: surface.objectivePad } : {}),
        ...(baseYards.length ? { regionalBaseYards: baseYards.map(yard => ({
          ...yard, markings: yardMarkings.filter(mark => mark.base === yard.base).map(mark => mark.object),
        })) } : {}),
        ...(relays ? { campaignRelays: relays } : {}),
        ...(surface.defense ? { fortifiedBases: surface.defense.bases.map(
          ({ id, townHall, zergBase, zergGarrison, center, gates, minerals, support, garrison }) =>
            ({ id, townHall, zergBase, center, gates, minerals, support,
              ...(zergGarrison ? { zergGarrison, garrison } : {}) })),
          canyonSpurs: surface.defense.spurs.length } : {}),
        ...(surface.ridges.length ? { regionalRidges: surface.ridges.map(({ rows, ...ridge }) => ridge) } : {}),
        ...(surface.regionalRanges.length ? { regionalRanges: surface.regionalRanges.map(({ rows, ...range }) => range) } : {}),
        ...(surface.regionalUplands.length ? { regionalUplands: surface.regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) } : {}),
        ...(surface.regionalOutcrops.length ? { regionalOutcrops: surface.regionalOutcrops.map(({ rows, ...form }) => form) } : {}),
        ...(surface.regionalHills?.length ? { regionalHills: surface.regionalHills, hillTerraces: surface.hillTerraces } : {}),
        ...(surface.transitionTexels !== undefined ? { transitionTexels: surface.transitionTexels } : {}),
        ...(surface.agriaGroundTexels !== undefined ? { agriaGroundTexels: surface.agriaGroundTexels } : {}),
        ...(surface.redstoneGroundTexels !== undefined ? { redstoneGroundTexels: surface.redstoneGroundTexels } : {}),
        ...(assembled.edgeObjects.length ? { edgeObjects: assembled.edgeObjects } : {}),
        ...(assembled.floorJointObjects.length
          ? { facilityFloorJoints: assembled.floorJointObjects }
          : {}),
        ...(assembled.facilityObjects.length ? { facilityObjects: assembled.facilityObjects } : {}),
        ...(assembled.roomCompositions.length
          ? { roomCompositions: assembled.roomCompositions }
          : {}),
        ...(assembled.perimeterObjects.length
          ? { facilityPerimeter: assembled.perimeterObjects }
          : {}),
        ...(structures.facility.terraces.length
          ? {
              facilityTerraces: structures.facility.terraces.map((t) => ({
                id: t.id,
                stairs: t.stairs.length,
              })),
            }
          : {}),
        previews,
        elapsedMs,
        zones: layout.zones.map((zone, i) => {
          const placed = decor.filter(d =>
            layout.blocks[
              (Math.floor(d.position.y / 8) * spec.width) / 8 + Math.floor(d.position.x / 8)
            ] === i,
          );
          return {
            id: zone.id,
            distinctActors: new Set(placed.map(d => d.catalogId)).size,
            ...(zone.decorTints ? {
              decorTintCounts: Object.fromEntries(Object.keys(zone.decorTints).map(actor => [
                actor, placed.filter(d => d.catalogId === actor && d.tint !== undefined).length,
              ])),
            } : {}),
          };
        }),
        decorTypes: [...new Set(decor.map((d) => d.catalogId))],
        ...(Object.keys(decoration.marsaraDetails).length ? { marsaraDetails: decoration.marsaraDetails } : {}),
        ...(Object.keys(decoration.agriaDetails).length ? { agriaDetails: decoration.agriaDetails } : {}),
        ...(decoration.farmPlots ? { farmPlots: decoration.farmPlots } : {}),
        ...(Object.keys(decoration.redstoneDetails).length ? { redstoneDetails: decoration.redstoneDetails } : {}),
        ...(Object.keys(decoration.landscapeVariants).length ? { landscapeVariants: decoration.landscapeVariants } : {}),
        ...(spec.decorTarget === undefined ? {} : { decorTarget: spec.decorTarget,
          doodads: objects.list().filter(row => row.kind === "ObjectDoodad").length }),
        ...(decoration.markings.length ? { markings: decoration.markings } : {}),
        ...(decoration.decorGroups.length ? { decorGroups: decoration.decorGroups } : {}),
        ...(resources.coverage
          ? {
              decorCoverage: {
                ...summarizeCoverage(resources.coverage),
                placedTypes: decoration.qualifyingTypes.length,
                placedByRole: decoration.qualifyingByRole,
                types: decoration.qualifyingTypes,
              },
            }
          : {}),
        ...(resources.campaign
          ? {
              landscape: {
                distinctScenicTypes: scenicTypes.size,
                ...(resources.coverage ? {} : { decorBudget: resources.campaign.decorBudget }),
                requiredDecor: decoration.requiredDecor,
                nativeCliffCells: state.descriptor.parsed.nodes.filter((n) => n.tag === "cc")
                  .length,
                nativeCliffFeatures: resources.campaign.features.filter(f => f.strokes.length)
                  .map(({ strokes, peak, rotation, ...feature }) => feature),
              },
            }
          : {}),
        objects: objects.list().length,
        archiveReopened: true,
        editorVerification: "not_run",
        gameVerification: "not_run",
      };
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
    for (const entry of plans) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      signal?.throwIfAborted();
      const receipt = await this.verify(entry.name, sourceRevision).catch((error) => {
        if (error.message === "WORLD_REVISION_NOT_FOUND") return undefined;
        throw error;
      });
      if (!receipt || receipt.rebuild) continue;
      planId = entry.name;
      break;
    }
    if (!planId) throw Error("WORLD_REPLAY_GENERATOR_RECEIPT_NOT_FOUND");
    const built = await this.build(planId, "terrain", signal);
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

  async verify(planId: string, revision: string) {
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
      if (digest(await fs.readFile(path.join(dir, "world.SC2Map"))) !== revision)
        throw Error("WORLD_REVISION_CHANGED");
      return {
        ...receipt,
        archive: this.key(path.join(dir, "world.SC2Map")),
        verifiedArchiveHash: true,
      };
    }
    throw Error("WORLD_REVISION_NOT_FOUND");
  }
}
