import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Project } from "./project.js";
import { moduleProfiles, publicModules } from "./moduleSelection.js";
const result = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
export function registerHistory(server: McpServer, project: Pick<Project, "workspace">) {
  server.registerTool(
    "project.history",
    {
      description:
        "List durable component revisions in this workspace. Use mode=draft to inspect the next Undo and Redo for unsaved text and binary groups in this MCP session. The revisionId identifies an entire group. Read-only.",
      inputSchema: z.union([
        z.object({ mode: z.literal("draft") }).strict(),
        z
          .object({
            mode: z.literal("saved").optional(),
            offset: z.number().int().nonnegative().default(0),
            limit: z.number().int().min(1).max(100).default(20),
          })
          .strict(),
      ]),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      result(
        args.mode === "draft"
          ? await project.workspace.draftHistory.inspect()
          : await project.workspace.history.list(args.offset, args.limit),
      ),
  );
  for (const direction of ["undo", "redo"] as const) {
    server.registerTool(
      `project.${direction}`,
      {
        description: `${direction === "undo" ? "Undo" : "Redo"} one complete workspace revision from project.history. The default restores committed component bytes. Use mode=draft with the current draft revisionId to restore staged content without writing files. Open SC2 archives use the live document workflow.`,
        inputSchema: z
          .object({ revisionId: z.uuid(), mode: z.enum(["saved", "draft"]).optional() })
          .strict(),
      },
      async ({ revisionId, mode }) =>
        result(
          mode === "draft"
            ? await project.workspace.draftHistory.step(direction, revisionId)
            : await project.workspace.history.step(direction, revisionId),
        ),
    );
  }
}
export function registerProjectCore(
  server: McpServer,
  project: Pick<Project, "workspace" | "selection">,
  load: () => Project | Promise<Project>,
  roots: () => string[] | undefined = () => undefined,
) {
  const { selection } = project;
  const enabled = (name: (typeof publicModules)[number]) => selection.modules.has(name);
  server.registerTool(
    "project.status",
    {
      description:
        "Inspect workspace, draft undo/redo, enabled modules and next steps. Pass saved for disk history, editor for explicit current-document readback, or task for a workflow. Never launches or saves.",
      annotations: { readOnlyHint: true },
      inputSchema: z
        .object({
          task: z.string().min(1).max(64).optional(),
          saved: z.boolean().optional(),
          editor: z
            .object({ archive: z.string().min(1).max(4096), windowId: z.string().regex(/^\d+$/) })
            .strict()
            .optional(),
        })
        .strict(),
    },
    async (args) => {
      const { sessionStatus } = await import("./sessionStatus.js");
      const registry = (await import("./toolServer.js")).projectToolRegistry(server);
      return result(
        await sessionStatus(
          project,
          args,
          roots,
          async (target) => (await load()).live.document.status(target),
          (name) => registry.access(name),
        ),
      );
    },
  );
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
    async () => {
      const project = await load();
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                statusTool: "project.status",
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
                    "Set SC2_MCP_PROFILE to workflow, map-builder, live, editor, game, minimal, focused-data, focused-script, focused-authoring, ui, cutscene, cutscene-preview, data, terrain, casc, assets, settings, landscape, document, script, recovery, authoring or all",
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
      };
    },
  );
}
