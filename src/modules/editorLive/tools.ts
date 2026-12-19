// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import { registerMemoryTools } from "./memoryTools.js";
import { dataAppendXmlSchema } from "./dataXml.js";
import { result } from "./toolResult.js";
import { registerTriggerAuthoringTools } from "./triggerAuthoringTools.js";
import { registerTriggerBindingsTools } from "./triggerBindingsTools.js";
import { registerTriggerValuesTools } from "./triggerValuesTools.js";
import { registerTerrainTools } from "./terrainTools.js";
import { registerRefreshTools } from "./refreshTools.js";
import { registerComponentTools } from "./componentTools.js";
import { registerTextAndUiTools } from "./textAndUiTools.js";
import { registerObjectTools } from "./objectTools.js";
import { registerDocumentTools } from "./documentTools.js";
import { registerSequenceTools } from "./sequenceTools.js";
export function registerEditorLiveTools(
  server: McpServer,
  live: EditorLiveWorkspace,
  capabilities: () => unknown = () => live.capabilities(),
) {
  registerSequenceTools(server, live);
  registerMemoryTools(server, live.memory);
  server.registerTool(
    "live.data.append_xml",
    {
      description:
        "Add 1–64 new Catalog XML entries to one live.data.read snapshot and optionally make one native XML commit. On Editor 98745, verifyModel=true checks native IDs before commit and reads back every new local object. Snapshots read by dataspace enable this check by default. A confirmed catalog file joins MCP Data history together with author and author_group. Uncommitted manual XML is preserved. Supports entries across catalogs, including Ability, Effect and Actor. Save separately. Native checks do not establish gameplay or visual playback.",
      inputSchema: dataAppendXmlSchema,
    },
    async (a) => result(await live.data.appendXml(a)),
  );
  registerTriggerAuthoringTools(server, live);
  registerTriggerBindingsTools(server, live);
  registerTriggerValuesTools(server, live);
  registerTerrainTools(server, live);
  registerRefreshTools(server, live);
  registerComponentTools(server, live);
  registerTextAndUiTools(server, live);
  registerObjectTools(server, live);
  registerDocumentTools(server, live, capabilities);
}
