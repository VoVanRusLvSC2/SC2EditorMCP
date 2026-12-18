import { LightingWorkspace } from "../modules/lighting/workspace.js";
import { NativeEditorBridge } from "../integrations/native/bridge.js";
import { NativeGameBridge } from "../integrations/game/bridge.js";
import { ProjectTestWorkspace } from "../modules/testing/workspace.js";
import { NativeWorkflowGate } from "../modules/testing/gate.js";
import { CutscenePreviewWorkspace } from "../modules/cutscenePreview/workspace.js";
import { DialogPreviewWorkspace } from "../modules/uiPreview/dialogWorkspace.js";
import { UiPreviewWorkspace } from "../modules/uiPreview/workspace.js";
import { AssetWorkspace } from "../modules/assets/workspace.js";
import { catalogProviders, type CatalogServices } from "./catalogProviders.js";
import { MapPreviewWorkspace } from "../modules/map/preview.js";
import { NativeMinimapWorkspace } from "../modules/map/nativeMinimap.js";
import { ModkitTerrainWorkspace } from "../modules/terrain/modkitWorkspace.js";
import { DocumentWorkspace } from "../modules/document/workspace.js";
import type { WorldWorkspace } from "../modules/world/workspace.js";
import { MissionWorkspace } from "../modules/mission/workspace.js";
import { SettingsWorkspace } from "../modules/settings/workspace.js";
import { ScriptWorkspace } from "../modules/script/workspace.js";
import { galaxyDependencySources } from "../modules/script/dependencySources.js";
import { GalaxyToolkitRuntime } from "../integrations/galaxyToolkit/runtime.js";
import { TriggerWorkspace } from "../modules/trigger/workspace.js";
import { Workspace } from "../core/workspace.js";
import { SchemaRegistry } from "../schema/schemaRegistry.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneAssetIndex } from "../modules/cutscene/assets.js";
import { TextSchemaRegistry } from "../modules/text/schemaRegistry.js";
import { TextWorkspace } from "../modules/text/workspace.js";
import { PlacementWorkspace } from "../modules/placement/workspace.js";
import { TerrainWorkspace } from "../modules/terrain/workspace.js";
import { MapWorkspace } from "../modules/map/workspace.js";
import { AiSchemaRegistry } from "../modules/ai/schemaRegistry.js";
import { AiWorkspace } from "../modules/ai/workspace.js";

import { ResourceScope } from "../core/resourceScope.js";
import { ModuleContainer } from "./moduleContainer.js";
import { LiveWorkspace } from "../modules/live/workspace.js";
import { resolveModuleSelection, type ModuleSelection } from "./moduleSelection.js";

interface ProjectServices extends CatalogServices {
  galaxyToolkit: GalaxyToolkitRuntime;
  live: LiveWorkspace;
  nativeGate: NativeWorkflowGate;
  testing: ProjectTestWorkspace;
  nativeGame: NativeGameBridge;
  nativeEditor: NativeEditorBridge;
  lighting: LightingWorkspace;
  placement: PlacementWorkspace;
  terrain: TerrainWorkspace;
  map: MapWorkspace;
  mapPreview: MapPreviewWorkspace;
  modkitTerrain: ModkitTerrainWorkspace;
  settings: SettingsWorkspace;
  document: DocumentWorkspace;
  mission: MissionWorkspace;
  world: Promise<WorldWorkspace>;
  ai: AiWorkspace;
  text: TextWorkspace;
  cutscene: CutsceneWorkspace;
  cutsceneAssets: CutsceneAssetIndex;
  script: ScriptWorkspace;
  trigger: TriggerWorkspace;
  assets: AssetWorkspace;
  uiPreview: UiPreviewWorkspace;
  dialogPreview: DialogPreviewWorkspace;
  cutscenePreview: CutscenePreviewWorkspace;
}

/** Shared composition; providers are initialized by actual consumers, not hidden tool count. */
export async function createProject(
  root: string,
  options: {
    loadUiSchema?: boolean;
    workspace?: Workspace;
    /** Borrowed from a current-document session. That session owns its lifetime. */
    externalLive?: LiveWorkspace;
    catalog?: CatalogServices;
    selection?: ModuleSelection;
    cascCacheRoot?: string;
  } = {},
) {
  if (options.externalLive && options.externalLive.workspace !== options.workspace)
    throw Error("LIVE_PROJECT_WORKSPACE_MISMATCH");
  const selection = options.selection ?? resolveModuleSelection();
  const [schema, cutsceneSchema, textSchema, aiSchema] = await Promise.all([
    options.loadUiSchema === false
      ? Promise.resolve(new SchemaRegistry())
      : (options.externalLive?.workspace.schema ?? SchemaRegistry.loadBundled()),
    CutsceneSchemaRegistry.load(),
    TextSchemaRegistry.load(),
    AiSchemaRegistry.load(),
  ]);
  const workspace = options.workspace ?? new Workspace(root, schema),
    scope = new ResourceScope();
  if (!options.workspace) await workspace.recover();
  const container: ModuleContainer<ProjectServices> = new ModuleContainer<ProjectServices>({
    live: () =>
      options.externalLive ?? scope.own("live collaboration", new LiveWorkspace(workspace)),
    nativeGate: () => new NativeWorkflowGate(),
    nativeEditor: () => scope.own("Editor bridge", new NativeEditorBridge(workspace)),
    nativeGame: () => scope.own("Game bridge", new NativeGameBridge(workspace)),
    testing: () =>
      scope.own(
        "test workflows",
        new ProjectTestWorkspace(workspace, {
          runtime: { game: services.nativeGame, editor: services.nativeEditor },
          gate: services.nativeGate,
        }),
      ),
    ...catalogProviders(
      workspace,
      scope,
      () => services,
      (resources, sources) => services.assets.modelAnimationInventory(resources, sources),
      options.cascCacheRoot,
      options.catalog,
    ),
    lighting: () => new LightingWorkspace(workspace, services.casc),
    placement: () => {
      const placement = new PlacementWorkspace(workspace, services.browse);
      placement.terrain = {
        sample: (...args) => services.terrain.sample(...args),
        surface: (...args) => services.terrain.surface(...args),
        state: (...args) => services.terrain.state(...args),
        createLocation: (...args) => services.terrain.createLocation(...args),
      };
      return placement;
    },
    terrain: () =>
      new TerrainWorkspace(workspace, services.browse, services.placement, services.lighting),
    map: () => new MapWorkspace(workspace, services.terrain),
    mapPreview: () =>
      new MapPreviewWorkspace(
        services.modkit,
        new NativeMinimapWorkspace(
          services.modkit,
          services.map,
          services.nativeGate.protect(services.nativeEditor),
        ),
      ),
    modkitTerrain: () => new ModkitTerrainWorkspace(services.modkit),
    settings: () => new SettingsWorkspace(workspace),
    document: () => new DocumentWorkspace(workspace, services.casc),
    mission: () => new MissionWorkspace(workspace, worldProviders),
    world: async () => {
      const { WorldWorkspace } = await import("../modules/world/workspace.js");
      return new WorldWorkspace(workspace, worldProviders, () => services.mapPreview.nativeMinimap);
    },
    ai: () => new AiWorkspace(workspace, aiSchema, services.data, services.browse),
    text: () => new TextWorkspace(workspace, textSchema),
    cutscene: () => new CutsceneWorkspace(workspace, cutsceneSchema),
    cutsceneAssets: () => new CutsceneAssetIndex(workspace.root),
    galaxyToolkit: () => new GalaxyToolkitRuntime(),
    script: () =>
      new ScriptWorkspace(workspace, undefined, services.galaxyToolkit, (sources, entry) =>
        galaxyDependencySources(workspace, services.casc, sources, entry),
      ),
    trigger: () => {
      const trigger = new TriggerWorkspace(
        workspace,
        undefined,
        services.data,
        services.casc,
        services.script,
      );
      trigger.nativeGuiArtifact = (id) =>
        services.nativeGate.protect(services.nativeEditor).guiArtifact(id);
      return trigger;
    },
    assets: () => new AssetWorkspace(workspace, services.casc),
    uiPreview: () => new UiPreviewWorkspace(workspace, services.casc, textSchema),
    dialogPreview: () => new DialogPreviewWorkspace(services.uiPreview, services.trigger),
    cutscenePreview: () => new CutscenePreviewWorkspace(workspace, services.casc),
  });
  function worldProviders() {
    return {
      document: services.document,
      casc: services.casc,
      map: services.map,
      catalogFiles: async () => {
        await services.data.dependencyRefresh?.();
        return services.data.nativeCatalogFiles;
      },
    };
  }
  const services: ProjectServices = container.services;
  return Object.assign(services, {
    workspace,
    schema,
    cutsceneSchema,
    selection,
    initializedModules: () => container.initialized(),
    close: () => {
      container.seal();
      return scope.close();
    },
  });
}
export type Project = Awaited<ReturnType<typeof createProject>>;
