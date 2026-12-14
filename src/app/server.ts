import { registerProjectCore } from "./projectCore.js";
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
import { publicModules, resolveModuleSelection } from "./moduleSelection.js";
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

import { deferredReceiver } from "./moduleContainer.js";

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
          assets: deferredReceiver(() => project.cutsceneAssets),
        }
      : undefined,
    enabled("text") ? { workspace: project.text } : undefined,
    enabled("data") ? { workspace: project.data } : undefined,
    enabled("browse") ? { workspace: project.browse } : undefined,
    enabled("placement")
      ? {
          workspace: deferredReceiver(() => project.placement),
          data: enabled("data") ? project.data : undefined,
        }
      : undefined,
    enabled("ai") ? { workspace: deferredReceiver(() => project.ai) } : undefined,
    enabled("terrain") ? { workspace: deferredReceiver(() => project.terrain) } : undefined,
    enabled("ui"),
    selection,
    enabled("ui") ? project.galaxyToolkit : undefined,
  );
  registerOfflineFeatures(server, project, enabled);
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
    registerNativeEditorTools(
      server,
      deferredReceiver(() => project.nativeGate.protect(project.nativeEditor)),
    );
  if (enabled("game"))
    registerNativeGameTools(
      server,
      deferredReceiver(() => project.nativeGate.protect(project.nativeGame)),
    );
  if (enabled("game") || enabled("editor"))
    registerProjectTestTools(
      server,
      deferredReceiver(() => project.testing),
    );
  if (enabled("terrain"))
    registerModkitTerrainTools(
      server,
      deferredReceiver(() => project.modkitTerrain),
      deferredReceiver(() => project.placement),
    );
  if (enabled("map") || enabled("data") || enabled("casc"))
    registerModkitIntegrationTools(
      server,
      project.modkit,
      { data: enabled("data"), map: enabled("map") },
      () => project.mapPreview,
    );
  if (enabled("script")) registerScriptTools(server, project.script, () => project.casc);
  if (enabled("script")) registerTriggerTools(server, project.trigger);
  registerAuthoringTools(server, project, {
    script: enabled("script"),
    terrain: enabled("terrain") && enabled("placement") && enabled("browse"),
  });
  registerProjectCore(
    server,
    project,
    () => project,
    () =>
      project.initializedModules().includes("data") ? [...project.data.extraRoots] : undefined,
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

function registerOfflineFeatures(
  server: McpServer,
  project: Project,
  enabled: (name: (typeof publicModules)[number]) => boolean,
) {
  if (enabled("document"))
    registerDocumentTools(
      server,
      deferredReceiver(() => project.document),
    );
  if (enabled("settings"))
    registerSettingsTools(
      server,
      deferredReceiver(() => project.settings),
    );
  if (enabled("casc")) registerCascTools(server, project.casc);
  if (
    enabled("lighting") ||
    enabled("terrain") ||
    enabled("cutscene") ||
    enabled("cutscene-preview")
  )
    registerLightingTools(
      server,
      deferredReceiver(() => project.lighting),
    );
  if (enabled("cutscene") || enabled("cutscene-preview"))
    registerCutscenePreviewTools(
      server,
      deferredReceiver(() => project.cutscenePreview),
    );
  if (enabled("assets"))
    registerAssetTools(
      server,
      deferredReceiver(() => project.assets),
      deferredReceiver(() => project.cutscenePreview),
    );
  if (enabled("ui")) {
    registerUiPreviewTools(
      server,
      deferredReceiver(() => project.uiPreview),
    );
    const dialogs = deferredReceiver(() => project.dialogPreview);
    registerDialogPreviewTools(server, dialogs);
    registerPreviewBatch(server, dialogs);
  }
  if (enabled("map"))
    registerMapTools(
      server,
      deferredReceiver(() => project.map),
    );
  if (enabled("script")) registerRecoveryTools(server, project.workspace);
  if (enabled("mission")) {
    registerWorldTools(
      server,
      () => project.world,
      () => project.testing,
      () => project.terrain,
      () => project.trigger,
    );
    registerMissionTools(
      server,
      deferredReceiver(() => project.mission),
      {
        tests: () => project.testing,
        editor: () => project.nativeGate.protect(project.nativeEditor),
      },
    );
  }
}
