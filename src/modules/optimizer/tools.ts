import { helperAction, unusedSchema, collectionAddSchema } from "./helperActions.js";
import { exportFamilyLayout, familyLayoutSchema } from "./familyLayout.js";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Workspace } from "../../core/workspace.js";
import { z } from "zod/v4";
import { optimizerRuntime } from "./runtime.js";
import {
  mergeDuplicates,
  mergeDuplicatesSchema,
  mergeProject,
  mergeProjectSchema,
} from "./merge.js";

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}
export function registerOptimizerTools(server: McpServer, workspace: Workspace) {
  server.registerTool(
    "data.helper_unused",
    {
      description:
        "Preview Data Helper unused Catalog,ID candidates in the saved component map. Supply objects and dryRun=false to stage exactly those removals. dryRun=false with stage=false saves with backup.",
      inputSchema: unusedSchema,
    },
    async (args) => textResult(await helperAction(workspace, { ...args, action: "unused" })),
  );
  server.registerTool(
    "data.collection_add",
    {
      description:
        "Append exact active Catalog,ID objects to an existing local Data Collection by ID, preserving its mixed catalog file and existing entries. Preview by default. dryRun=false stages, dryRun=false with stage=false saves with backup.",
      inputSchema: collectionAddSchema,
    },
    async (args) => textResult(await helperAction(workspace, { ...args, action: "collectionAdd" })),
  );
  server.registerTool(
    "data.family_layout",
    {
      description:
        "Preview saved local GameData grouped into mixed unit, ability and weapon family XML. Set dryRun=false to export a new Base.SC2Data catalog tree under .sc2mcp-output. Installs or refreshes SC2 Data Helper on demand. Does not edit the map or include unsaved drafts.",
      inputSchema: familyLayoutSchema,
      annotations: { destructiveHint: false },
    },
    async (args) => textResult(await exportFamilyLayout(workspace, args)),
  );

  server.registerTool(
    "data.optimizer_status",
    {
      description:
        "Resolve the SC2 Data Helper runtime, install or check for a compatible update if due, and report its version and source. No map changes.",
      inputSchema: z.object({}).strict(),
      annotations: { destructiveHint: false },
    },
    async () => {
      const { probe: _path, ...result } = await optimizerRuntime();
      return textResult(result);
    },
  );
  server.registerTool(
    "data.merge_project",
    {
      description:
        "Preview an additive import of GameData from a second extracted project under the workspace or configured import root. Optional objects are Catalog,ID strings. Different definitions block the entire import. dryRun=false stages, dryRun=false with stage=false saves with backup.",
      inputSchema: mergeProjectSchema,
    },
    async (args) => textResult(await mergeProject(workspace, args)),
  );
  server.registerTool(
    "data.merge_duplicates",
    {
      description:
        "List exact local duplicate catalog bodies, or preview explicit keep and remove Catalog,ID entries and typed reference redirects. Collection members are protected. dryRun=false stages, dryRun=false with stage=false saves with backup.",
      inputSchema: mergeDuplicatesSchema,
    },
    async (args) => textResult(await mergeDuplicates(workspace, args)),
  );
}
