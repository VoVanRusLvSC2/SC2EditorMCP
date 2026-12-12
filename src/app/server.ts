import { refreshAuthoringAllowed } from "../modules/editorLive/refreshPolicy.js";
import { registerLiveCompileTools } from "./liveCompileTools.js";
import { registerAuthoringTools } from "./authoringTools.js";
import { registerNativeEditorTools } from "../integrations/native/tools.js";
import { registerNativeGameTools } from "../integrations/game/tools.js";
import { registerProjectTestTools } from "../modules/testing/tools.js";
import { registerLightingTools } from "../modules/lighting/tools.js";
import { registerModkitIntegrationTools } from "../integrations/modkit/tools.js";
import { registerModkitTerrainTools } from "../modules/terrain/modkitTools.js";
import { registerCutscenePreviewTools } from "../modules/cutscenePreview/tools.js";
import { registerPreviewBatch } from "../modules/uiPreview/batchTools.js";
import { registerDialogPreviewTools } from "../modules/uiPreview/dialogTools.js";
import { registerUiPreviewTools } from "../modules/uiPreview/tools.js";
import { registerAssetTools } from "../modules/assets/tools.js";
import { registerDocumentTools } from "../modules/document/tools.js";
import { registerWorldTools } from "../modules/world/tools.js";
import { registerMissionTools } from "../modules/mission/tools.js";
import { registerSettingsTools } from "../modules/settings/tools.js";
import { registerCascTools } from "../modules/casc/tools.js";
import { projectPreflight } from "./preflight.js";
import { registerScriptTools } from "../modules/script/tools.js";
import { registerTriggerTools } from "../modules/trigger/tools.js";
import { registerRecoveryTools } from "../modules/triggerRecovery/tools.js";
import { createUiServer } from "../mcp/uiServer.js";
import { createProject, type Project } from "./project.js";
import { registerLiveTools } from "../modules/live/tools.js";
import { createToolServer, projectToolRegistry } from "./toolServer.js";
import { McpServer } from "@modelcontextprotocol/server";
import { Workspace } from "../core/workspace.js";
import { DataWorkspace } from "../modules/data/workspace.js";
import { TriggerWorkspace } from "../modules/trigger/workspace.js";
import type { LiveRuntime } from "../modules/editorLive/runtime.js";
import * as z from "zod/v4";
import { projectCoverage } from "./coverage.js";
import { registerMapTools } from "../modules/map/tools.js";
import { moduleProfiles, publicModules, resolveModuleSelection } from "./moduleSelection.js";
import { compileAuthorScript } from "./authoringScript.js";
import { runMcpBatch } from "./mcpBatch.js";

async function createTriggerLibraryRuntime(project: Project, root: string): Promise<LiveRuntime> {
  const workspace = new Workspace(root);
  await workspace.recover();
  const data = new DataWorkspace(workspace, project.data.schema, []);
  for (const dependency of project.data.extraRoots)
    data.addDependencyRoot(dependency, project.data.nativePackageProfile(dependency));
  const trigger = new TriggerWorkspace(workspace, undefined, data, project.casc);
  const selection = resolveModuleSelection({ SC2_MCP_PROFILE: "focused-script" });
  const server = createToolServer(
    new McpServer({ name: "live-trigger-library", version: "1" }),
    root,
    selection,
    false,
  );
  registerTriggerTools(server, trigger);
  const { batchTools } = projectToolRegistry(server);
  return {
    workspace,
    bindTriggerCatalog: (context) => {
      trigger.guiCatalogContext = context;
    },
    call: async (name, args, context) => {
      const tool = batchTools.get(name);
      if (!tool || name !== "trigger.author")
        throw Error("LIVE_AUTHORING_TOOL_UNAVAILABLE: " + name);
      return tool.invoke(tool.schema.parse(args), context ?? {});
    },
    export: async () => {
      throw Error("LIVE_TRIGGER_LIBRARY_MAP_EXPORT_UNSUPPORTED");
    },
    close: () => server.close(),
  };
}

export function createProjectServer(project: Project) {
  const selection = project.selection;
  const enabled = (name: (typeof publicModules)[number]) => selection.modules.has(name);
  const server = createUiServer(
    project.workspace,
    project.schema,
    enabled("cutscene")
      ? {
          workspace: project.cutscene,
          schema: project.cutsceneSchema,
          assets: project.cutsceneAssets,
        }
      : undefined,
    enabled("text") ? { workspace: project.text } : undefined,
    enabled("data") ? { workspace: project.data } : undefined,
    enabled("browse") ? { workspace: project.browse } : undefined,
    enabled("placement")
      ? { workspace: project.placement, data: enabled("data") ? project.data : undefined }
      : undefined,
    enabled("ai") ? { workspace: project.ai } : undefined,
    enabled("terrain") ? { workspace: project.terrain } : undefined,
    enabled("ui"),
    selection,
    enabled("ui") ? project.galaxyToolkit : undefined,
  );
  if (enabled("document")) registerDocumentTools(server, project.document);
  if (enabled("settings")) registerSettingsTools(server, project.settings);
  if (enabled("casc")) registerCascTools(server, project.casc);
  if (
    enabled("lighting") ||
    enabled("terrain") ||
    enabled("cutscene") ||
    enabled("cutscene-preview")
  )
    registerLightingTools(server, project.lighting);
  if (enabled("cutscene") || enabled("cutscene-preview"))
    registerCutscenePreviewTools(server, project.cutscenePreview);
  if (enabled("assets")) registerAssetTools(server, project.assets);
  if (enabled("ui")) {
    registerUiPreviewTools(server, project.uiPreview);
    registerDialogPreviewTools(server, project.dialogPreview);
    registerPreviewBatch(server, project.dialogPreview);
  }
  if (enabled("map")) registerMapTools(server, project.map);
  if (enabled("script")) registerRecoveryTools(server, project.workspace);
  if (enabled("mission")) {
    registerWorldTools(
      server,
      project.world,
      () => project.testing,
      () => project.terrain,
      () => project.trigger,
    );
    registerMissionTools(server, project.mission, {
      tests: () => project.testing,
      editor: () => project.nativeGate.protect(project.nativeEditor),
    });
  }
  if (enabled("live") || enabled("editor-live"))
    project.live.current.refresh.nativeCompiled = (id) =>
      project.nativeGate.protect(project.nativeEditor).compiledGalaxy(id);
  if (enabled("live") || enabled("editor-live"))
    registerLiveTools(
      server,
      project.live,
      async (root, scope) => {
        if (scope === "trigger-library") return createTriggerLibraryRuntime(project, root);
        const child = await createProject(root, {
          cascCacheRoot: project.casc.cacheRoot,
          selection: resolveModuleSelection({
            SC2_MCP_MODULES: publicModules
              .filter((name) => !["live", "editor-live", "editor", "game"].includes(name))
              .join(","),
          }),
        });
        try {
          for (const dependency of project.data.extraRoots) {
            child.data.addDependencyRoot(dependency, project.data.nativePackageProfile(dependency));
            child.browse.addDependencyRoot(dependency);
          }
          const childServer = createProjectServer(child),
            registry = projectToolRegistry(childServer);
          return {
            workspace: child.workspace,
            bindTriggerCatalog: (context) => {
              child.trigger.guiCatalogContext = context;
            },
            call: async (name, args, context) => {
              const tool = registry.batchTools.get(name);
              if (!tool) throw Error("LIVE_AUTHORING_TOOL_UNAVAILABLE: " + name);
              return tool.invoke(tool.schema.parse(args), context ?? {});
            },
            export: (archive) => child.map.export("", archive, false, true),
            author: async (script, mode = "save") => {
              const tools = new Map(
                [...registry.batchTools].filter(
                  ([name]) => refreshAuthoringAllowed(name) || name === "map.minimap.rebuild",
                ),
              );
              const steps = compileAuthorScript(script, mode, tools);
              for (const step of steps)
                if (!refreshAuthoringAllowed(step.tool, step.args))
                  throw Error("LIVE_REFRESH_AUTHORING_ONLY");
              return runMcpBatch(steps, tools, {});
            },
            authorData: async (script, file, resolveReferences) => {
              const tools = new Map(
                [...registry.batchTools].filter(
                  ([name]) => name.startsWith("data.") || name === "modkit.save",
                ),
              );
              const steps = compileAuthorScript(script, "save", tools, undefined, {
                dataFile: file,
              });
              for (const step of steps) {
                if (step.tool === "modkit.save" && step.args.file !== file)
                  throw Error("LIVE_DATA_SINGLE_DATASPACE_REQUIRED");
                if (step.args.file !== undefined && step.args.file !== file)
                  throw Error("LIVE_DATA_SINGLE_DATASPACE_REQUIRED");
              }
              child.data.authoringReferenceResolver = resolveReferences;
              try {
                return await runMcpBatch(steps, tools, {});
              } finally {
                child.data.authoringReferenceResolver = undefined;
              }
            },
            authorUi: async (script, file) => {
              const tools = new Map(
                [...registry.batchTools].filter(
                  ([name]) => name === "ui.apply" || name === "modkit.save",
                ),
              );
              const steps = compileAuthorScript(script, "save", tools, undefined, { uiFile: file });
              for (const step of steps)
                if (step.args.file !== file) throw Error("LIVE_UI_SINGLE_LAYOUT_REQUIRED");
              return runMcpBatch(steps, tools, {});
            },
            authorText: async (script, locale) => {
              const tools = new Map(
                [...registry.batchTools].filter(
                  ([name]) => name === "text.apply" || name === "modkit.save",
                ),
              );
              const steps = compileAuthorScript(script, "save", tools, undefined, {
                textLocale: locale,
              });
              const local = (file: unknown) =>
                typeof file === "string" &&
                new RegExp(`^${locale}\\.SC2Data/LocalizedData/[A-Za-z][A-Za-z0-9_]*\\.txt$`).test(
                  file,
                );
              for (const step of steps) {
                if (step.tool === "modkit.save") {
                  if (!local(step.args.file)) throw Error("LIVE_TEXT_COMPONENT_UNSUPPORTED");
                } else {
                  if (
                    step.args.styleFile !== undefined ||
                    !step.args.stringFiles ||
                    Object.entries(step.args.stringFiles as Record<string, unknown>).some(
                      ([key, file]) => key !== locale || !local(file),
                    ) ||
                    !(step.args.operations as Array<{ op: string; locale?: string }>).every(
                      (op) =>
                        /^(text\.|richText\.)/.test(op.op) &&
                        (op.locale === undefined || op.locale === locale) &&
                        op.op !== "text.setLocalized",
                    )
                  )
                    throw Error("LIVE_TEXT_COMPONENT_UNSUPPORTED");
                }
              }
              return runMcpBatch(steps, tools, {});
            },
            close: async () => {
              try {
                await childServer.close();
              } finally {
                await child.close();
              }
            },
          };
        } catch (error) {
          await child.close();
          throw error;
        }
      },
      enabled("live"),
    );
  if (enabled("live") || enabled("editor-live")) registerLiveCompileTools(server, project);
  if (enabled("editor"))
    registerNativeEditorTools(server, project.nativeGate.protect(project.nativeEditor));
  if (enabled("game"))
    registerNativeGameTools(server, project.nativeGate.protect(project.nativeGame));
  if (enabled("game") || enabled("editor")) registerProjectTestTools(server, project.testing);
  if (enabled("terrain"))
    registerModkitTerrainTools(server, project.modkitTerrain, project.placement);
  if (enabled("map") || enabled("data") || enabled("casc"))
    registerModkitIntegrationTools(
      server,
      project.modkit,
      { data: enabled("data"), map: enabled("map") },
      project.mapPreview,
    );
  if (enabled("script")) registerScriptTools(server, project.script, () => project.casc);
  if (enabled("script")) registerTriggerTools(server, project.trigger);
  registerAuthoringTools(server, project, {
    script: enabled("script"),
    terrain: enabled("terrain") && enabled("placement") && enabled("browse"),
  });
  server.registerTool(
    "modkit.save",
    {
      description:
        "Save complete staged text or binary transaction group containing a file, with stale guards and backup.",
      inputSchema: z
        .object({ file: z.string().min(1), backup: z.boolean().default(true) })
        .strict(),
    },
    async (args) => ({
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            await (project.workspace.binary.hasDraft(args.file)
              ? project.workspace.binary.saveContaining(args.file, {
                  dryRun: false,
                  backup: args.backup,
                })
              : project.workspace.save(args.file, { backup: args.backup })),
          ),
        },
      ],
    }),
  );
  server.registerTool(
    "modkit.discard",
    {
      description: "Discard complete staged group containing a file without disk writes.",
      inputSchema: z.object({ file: z.string().min(1) }).strict(),
    },
    async (args) => ({
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({ discarded: project.workspace.discard(args.file) }),
        },
      ],
    }),
  );
  server.registerTool(
    "modkit.capabilities",
    {
      description:
        "Compact public entry point: report enabled SC2 authoring modules and restart profiles before selecting module-specific tools.",
      inputSchema: z.object({}).strict(),
    },
    async () => ({
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              protocol: "public-mk3-compat-1",
              selection: {
                profile: selection.profile,
                source: selection.source,
                modules: [...selection.modules],
                unknown: selection.unknown,
              },
              availableModules: publicModules,
              profiles: moduleProfiles(),
              configure: {
                profile:
                  "Set SC2_MCP_PROFILE to workflow, map-builder, live, editor, game, minimal, focused-data, focused-script, focused-authoring, ui, cutscene, cutscene-preview, data, terrain, casc, assets, settings, landscape, document, script, authoring or all",
                custom:
                  "Set SC2_MCP_MODULES to a comma-separated module list; ui is always included",
              },
              dataSchema: project.data.schema.loadState(),
              modkitRuntime: project.modkit.status(),
              nativeEditor: project.nativeEditor.configuration(),
              nativeGame: project.nativeGame.configuration(),
              liveCollaboration:
                enabled("live") || enabled("editor-live")
                  ? project.live.current.capabilities()
                  : { enabled: false },
              projectTesting: {
                enabled: enabled("game") || enabled("editor"),
                entry: "project.test.plan",
                run: "project.test.run",
                report: "project.test.report",
                retainedBridges: true,
                activeLease: project.nativeGate.busy,
                scope: "Manifest-defined checks; per-check evidence, not universal certification",
              },
              casc: { enabled: enabled("casc"), ...project.casc.configuration() },
              authoring: {
                cutscenePreview:
                  enabled("cutscene") || enabled("cutscene-preview")
                    ? {
                        tool: "cutscene.preview",
                        renderTool: "cutscene.render",
                        webglCapture: {
                          browser: "installed Edge/Chrome",
                          background: true,
                          nativePixelValidated: false,
                        },
                        coverageTool: "cutscene.coverage",
                        facialInfoTool: "cutscene.facial_info",
                        audio: true,
                        facialFxa: {
                          format: "FACE/1731",
                          linearGraphs: true,
                          hermiteCurves: true,
                          auxiliaryBindings: false,
                        },
                        manualPages: 35,
                        allManualFeaturesSupported: false,
                        offline: true,
                        geometry: true,
                        skeletalM3M3A: true,
                        renderer: "WebGL2",
                        lighting:
                          "SC2 source-derived material/light equations; pass graph approximate",
                        materialAnimation: {
                          nativeIds: true,
                          typedChannelTypes: 13,
                          propertyScoped: true,
                          stcPriority: true,
                          sourceBundleIdentity: true,
                          nativeHeaderModeMerge: true,
                          weightsEngineValidated: false,
                        },
                        nativeShaderEquations: true,
                        directCameraClipNormalization: true,
                        defaultFogDensity: 0,
                        fog: true,
                        localLights: true,
                        rtt: true,
                        embeddedCameras: true,
                        persistentTimeline: true,
                        gpuSkinning: true,
                        materials: true,
                        particles: true,
                        ribbons: true,
                        weightedLayerBlending: true,
                        engineValidated: false,
                      }
                    : "DISABLED",
                settings: enabled("settings") ? project.settings.capabilities() : "DISABLED",
                gui: enabled("script")
                  ? {
                      tools: [
                        "trigger.describe_function",
                        "trigger.plan",
                        "trigger.author",
                        "trigger.validate",
                        "trigger.apply",
                      ],
                      verifiedFunctions: 9,
                      argumentSubset: [
                        "literal",
                        "variable",
                        "preset",
                        "gamelink",
                        "PlayerGroupAll",
                      ],
                      compiler: "NOT_EXECUTED",
                    }
                  : "DISABLED",
                labels: enabled("script")
                  ? {
                      tools: ["trigger.labels", "trigger.label_of"],
                      discovery: "READ_ONLY",
                      assignment: "UNSUPPORTED_EDITOR_FORMAT",
                    }
                  : "DISABLED",
                data: enabled("data")
                  ? { referenceCoverage: "PARTIAL", effective: "PARTIAL", unknownIsUnused: false }
                  : "DISABLED",
              },
              note: "Static validation is not SC2 Editor/runtime proof.",
            },
            null,
            2,
          ),
        },
      ],
    }),
  );
  if (enabled("ui")) {
    server.registerTool(
      "ui.project_status",
      {
        description:
          "Audit coverage and limitations of enabled modules; separate registry evidence from actual Editor/runtime validation. Read-only.",
        inputSchema: z.object({}).strict(),
      },
      async () => ({
        content: [
          { type: "text" as const, text: JSON.stringify(projectCoverage(project), null, 2) },
        ],
      }),
    );
    server.registerTool(
      "ui.test_readiness",
      {
        description:
          "Gather known offline map/terrain/UI/cutscene/text/data/placement/AI/script checks and pending drafts before Editor tests. PASS is not full standard-function or engine coverage.",
        inputSchema: z.object({}).strict(),
      },
      async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(await projectPreflight(project)) }],
      }),
    );
  }
  return server;
}
