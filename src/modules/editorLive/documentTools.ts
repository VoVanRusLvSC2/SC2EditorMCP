// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { EditorLiveWorkspace } from "./workspace.js";
import {
  documentHistoryActionSchema,
  documentLightingAmbientSchema,
  documentLightingPresetsSchema,
  documentMapOptionsSchema,
  documentMapPlayerSchema,
  documentMapVariantsSchema,
  documentTargetSchema,
  documentSaveRecoverySchema,
  documentSaveSchema,
} from "./document.js";
import { refreshHistoryActionSchema, refreshHistoryTargetSchema } from "./refreshHistory.js";
import { result } from "./toolResult.js";
export function registerDocumentTools(
  server: McpServer,
  live: EditorLiveWorkspace,
  capabilities: () => unknown,
) {
  const historyMode = { mode: z.enum(["native", "data_group"]).optional() };
  const historyAction = z.union([
    documentHistoryActionSchema.extend(historyMode),
    refreshHistoryActionSchema,
  ]);
  const stepHistory = async (direction: "undo" | "redo", a: z.infer<typeof historyAction>) => {
    if ("revisionId" in a) return live.refresh.stepHistory(direction, a);
    const { mode, ...target } = a;
    if (mode === "native") return live.document.stepHistory(direction, target);
    const group = await live.data.groupStep(direction, target);
    if (!group && mode === "data_group") throw Error("LIVE_DATA_GROUP_HISTORY_UNAVAILABLE");
    return group ?? (await live.document.stepHistory(direction, target));
  };
  server.registerTool(
    "live.history",
    {
      description:
        "Inspect Undo and Redo for the current document on Editor 5.0.17.98745. The default prefers MCP Data groups when available. Use mode=data_group for MCP Data history only or mode=native for the original Edit menu. Pass the fresh historyId and mode to live.undo or live.redo.",
      inputSchema: documentTargetSchema.extend(historyMode),
      annotations: { readOnlyHint: true },
    },
    async ({ mode, ...target }) => {
      if (mode === "native") return result(await live.document.history(target));
      const group = await live.data.groupHistory(target);
      if (!group && mode === "data_group") throw Error("LIVE_DATA_GROUP_HISTORY_UNAVAILABLE");
      return result(group ?? (await live.document.history(target)));
    },
  );
  server.registerTool(
    "live.refresh.history",
    {
      description:
        "Inspect a confirmed same-file revisionId, or omit it to discover every retained revision matching the current saved archive. Reports which exact revisions can be undone or redone on the clean open map. Read-only.",
      inputSchema: refreshHistoryTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.refresh.history(a)),
  );
  server.registerTool(
    "live.undo",
    {
      description:
        "Undo one change with a fresh historyId from live.history. Pass mode=data_group for MCP Data history or mode=native for the original Edit menu. The native stack can include the user's own edits. For a confirmed same-file publication, supply mode=same_file_refresh and its revisionId to restore the earlier archive and reopen its path in the same Editor.",
      inputSchema: historyAction,
    },
    async (a) => result(await stepHistory("undo", a)),
  );
  server.registerTool(
    "live.redo",
    {
      description:
        "Redo one change with a fresh historyId from live.history. Pass mode=data_group for MCP Data history or mode=native for the original Edit menu. Save stays separate. For a confirmed same-file publication, supply mode=same_file_refresh and its revisionId to restore the published archive and reopen its path in the same Editor.",
      inputSchema: historyAction,
    },
    async (a) => result(await stepHistory("redo", a)),
  );
  server.registerTool(
    "live.document.status",
    {
      description:
        "Read the selected current Terrain document identity, dirty/dialog flags, stateComplete and saved archive SHA-256. No map copy, save, DLL load or checkpoint import. Use the returned hash for live.document.save.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.status(a)),
  );
  server.registerTool(
    "live.settings.options",
    {
      description:
        "Read or apply the original Game Options in the current 98745 map's Map Properties dialog. Omit patch to inspect. Apply a supported boolean patch with the current archive SHA-256 and a clean map. The original options model supplies the readback. Save by separate request.",
      inputSchema: documentMapOptionsSchema,
    },
    async (a) => result(await live.document.mapOptions(a)),
  );
  server.registerTool(
    "live.settings.player",
    {
      description:
        "Read a slot and its native choices in the original 98745 Player Properties. Patch control (User or Computer), color, race or startLocation for slots 1 through 14 with the current archive SHA-256 and a clean map. Use the exact labels returned in choices. Verifies the complete player table before committing. Save separately.",
      inputSchema: documentMapPlayerSchema,
    },
    async (a) => result(await live.document.mapPlayer(a)),
  );
  server.registerTool(
    "live.settings.variants",
    {
      description:
        "Read original Game Variants from the current 98745 map. Omit patch to inspect. With patch.addCustom=true, add the first stock Other - Custom variant with the original defaults when the map has no custom variants and uses the Other genre with default variants disabled. Use the clean current archive SHA-256 and Save separately.",
      inputSchema: documentMapVariantsSchema,
    },
    async (a) => result(await live.document.mapVariants(a)),
  );
  server.registerTool(
    "live.lighting.presets",
    {
      description:
        "List map-local presets and their available times from the original 98745 Lighting tool. Page with nextOffset and use the exact returned ID and time in live.lighting.ambient.",
      inputSchema: documentLightingPresetsSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.lightingPresets(a)),
  );
  server.registerTool(
    "live.lighting.ambient",
    {
      description:
        "Read or update one existing map-local Lighting preset and time of day through the original 98745 Lighting tool. Select the current Terrain frame and exact preset ID. Patch rgb uses original 0–255 channels. Use includeMultipliers to read specularMultiplier and emissiveMultiplier, or include them in the patch at 0.01 increments from 0 to 32. Apply with the current archive SHA-256 and a clean map. Save separately.",
      inputSchema: documentLightingAmbientSchema,
    },
    async (a) => result(await live.document.lightingAmbient(a)),
  );
  server.registerTool(
    "live.document.save",
    {
      description:
        "Save the selected open map through native File > Save. Requires the current SHA-256 from live.document.status and includes all pending edits. A verified changed archive returns a durable revisionId usable with live.refresh.history and live.undo/live.redo in same_file_refresh mode. The save keeps the same working map open. After a verified live.ui.rename or live.ui.remove, pass its expectedLayoutChange for exact layout and index verification. After live.import.remove returns remove_submitted, pass its pendingId as pendingImportRemovalId and then call live.import.verify. For new native trigger libraries, triggerArtifacts reports whether the saved Galaxy initializer and enUS library name are present.",
      inputSchema: documentSaveSchema,
    },
    async (a) => result(await live.document.save(a)),
  );
  server.registerTool(
    "live.document.history_pending",
    {
      description:
        "Find interrupted native Save revisions for this current map and Editor process after reconnecting without a Save reply. Reports the current archive hash and pending IDs. Read-only.",
      inputSchema: documentTargetSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.document.historyPending(a)),
  );
  server.registerTool(
    "live.document.history_recover",
    {
      description:
        "Confirm the retained revision for an interrupted native Save. Supply its pendingRevisionId as revisionId and the inspected SHA-256 of the current clean archive. The operation reads the original process, frame and saved archive to recover the undo/redo revision.",
      inputSchema: documentSaveRecoverySchema,
    },
    async (a) => result(await live.document.recoverHistory(a)),
  );
  server.registerTool(
    "live.capabilities",
    {
      description:
        "Read-only API/version and application-route discovery; no save or live.connect required. Direct providers edit current placement/Data/UI/GUI/Text/import content within their declared bounds. Accepted same_file_refresh reuses existing component generators, then reloads the same file in the same Editor; requires clean buffers and resets Undo. No checkpoint substitution. Native, rendered and gameplay proof remain separate.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    async () => result(capabilities()),
  );
  server.registerTool(
    "live.windows",
    {
      description:
        "Read-only connectivity/window inspection, including unsaved documents; no save or live.connect required. Lists existing Editor window/process identities, titles and file-drop availability. For live.memory edits select the matching Data window, even if the panel belongs to Terrain. Does not start or inject Editor.",
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true },
    },
    async () => result(await live.windows()),
  );
}
