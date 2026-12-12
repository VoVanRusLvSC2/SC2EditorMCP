// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import { documentTargetSchema } from "./document.js";
import {
  refreshPrepareSchema,
  refreshSessionSchema,
  refreshChangesSchema,
  refreshAdoptSchema,
  refreshAuthorSchema,
  refreshApplySchema,
  refreshCallSchema,
  refreshRecoverSchema,
  refreshResumeSchema,
} from "./refresh.js";
import { refreshResourcesSchema } from "./refreshResources.js";
import { refreshBeginSchema } from "./refreshBegin.js";
import { result, forwardedResult } from "./toolResult.js";
export function registerRefreshTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.refresh.begin",
    {
      description:
        "Begin explicitly accepted same_file_refresh for the current map. With saveIfDirty=true, use only when the user requested saving: native Save includes existing manual edits and runs once before preparation. Rechecks the same process, archive hash and clean related modules; pending dialogs/inline input and uncertain saves stop without replay. With saveIfDirty=false, dirty maps return save_required. A successful result has sessionId; prepare failures retain the Save receipt. Does not close or reopen the map yet.",
      inputSchema: refreshBeginSchema,
    },
    async (a) => result(await live.beginRefresh(a)),
  );
  server.registerTool(
    "live.refresh.resume",
    {
      description:
        "Resume preserved prepared components after an MCP reconnect or failed preparation. Requires their preparedDirectory, the same original source hash and a clean matching current Terrain document. A project-owner lease preserves another live MCP session's drafts. Does not repeat authoring, close, publication or opening. Pending native refreshes require recover instead.",
      inputSchema: refreshResumeSchema,
    },
    async (a) => result(await live.refresh.resume(a)),
  );
  server.registerTool(
    "live.refresh.prepare",
    {
      description:
        "Explicit same_file_refresh workflow: snapshot a clean current Terrain document into a component workspace for all existing authoring generators. Requires user acceptance of reloading the same file; no new working map. Pending native XML/inline edits refuse. Does not close/change the editor yet. Returns sessionId for repeated compact author or detailed call operations.",
      inputSchema: refreshPrepareSchema,
    },
    async (a) => result(await live.refresh.prepare(a)),
  );
  server.registerTool(
    "live.refresh.author",
    {
      description:
        "Run compact commands in the prepared same-file refresh workspace. Use mode=plan to preview or mode=save to commit private component groups. Use expectedPreparedSha256 to pin their starting state and includeChanges to return the resulting manifest digest and component changes. A separate refresh.apply updates the open document.",
      inputSchema: refreshAuthorSchema,
    },
    async (a) => result(await live.refresh.author(a)),
  );
  server.registerTool(
    "live.refresh.changes",
    {
      description:
        "Read the prepared component diff and staged groups while the current map stays open. Reports original archive drift and the committed preparedSha256 for a guarded refresh.apply.",
      inputSchema: refreshChangesSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.refresh.changes(a)),
  );
  server.registerTool(
    "live.refresh.call",
    {
      description:
        "Call an existing detailed component authoring/query tool in the prepared refresh workspace. No nested live/test workers or archive import/export. Save complete staged groups before live.refresh.apply. Does not modify the visible document yet.",
      inputSchema: refreshCallSchema,
    },
    async (a, context) => forwardedResult(await live.refresh.call(a, context)),
  );
  server.registerTool(
    "live.refresh.resources",
    {
      description:
        "Prepare one guarded group of up to 32 Assets resource additions, replacements or removals within an existing same-file refresh session. Supply each action, Assets/<folder>/path and workspace source for add/replace; optional expectedSha256 guards existing bytes. Up to 64 MiB per file and 128 MiB total input/original bytes. Resource source/executable exclusions apply. This changes prepared components only; references, editor rendering and gameplay still require separate validation. Apply the whole session once with live.refresh.apply.",
      inputSchema: refreshResourcesSchema,
    },
    async (a) => result(await live.refresh.resources(a)),
  );
  server.registerTool(
    "live.refresh.compile_snapshot",
    {
      description:
        "Create an internal, non-working test archive of the prepared session for native GUI compilation, including the exact changed Triggers and all other prepared components. This deliberately permits a stale MapScript only in the internal test snapshot; it does not close, publish to, or change the user's map. Requires a changed GUI graph and no unsaved component drafts. The snapshot hash and component manifest are retained for a later verified adoption step; compilation and adoption are separate operations.",
      inputSchema: refreshSessionSchema,
    },
    async (a) => result(await live.refresh.compileSnapshot(a)),
  );
  server.registerTool(
    "live.refresh.adopt_compiled",
    {
      description:
        "Adopt Galaxy from a successful unscoped editor.check compile job in this MCP process. Requires the exact current compile_snapshot archive and unchanged prepared component manifest; verifies source, job-owned artifact hash, size and encoding again before journalled workspace write. The visible map is unchanged until refresh.apply. Native compilation is not gameplay acceptance.",
      inputSchema: refreshAdoptSchema,
    },
    async (a) => result(await live.refresh.adoptCompiled(a)),
  );
  server.registerTool(
    "live.refresh.apply",
    {
      description:
        "Validate and pack prepared edits before native Close. Optionally pin the reviewed package with expectedPreparedSha256 from refresh.changes. Guard the source revision, process, clean buffers and frame. A changed GUI graph requires an updated runtime. Retain recovery and rollback, atomically publish to the same file, and reopen it in the same Editor. Resets native Undo. Recover an uncertain submission by pendingId. Native loading establishes persistence only.",
      inputSchema: refreshApplySchema,
    },
    async (a) => result(await live.refresh.apply(a)),
  );
  server.registerTool(
    "live.refresh.pending",
    {
      description:
        "Read the pending same-file recovery ID and archive revision for the exact original Terrain frame after an interrupted connection. Works while the frame is empty. Does not close, publish, open or clear the journal.",
      inputSchema: documentTargetSchema,
    },
    async (a) => result(await live.refresh.pendingStatus(a)),
  );
  server.registerTool(
    "live.refresh.recover",
    {
      description:
        "Inspect/recover a pending same-file refresh after a lost reply. Requires original Terrain frame/process, archive and pendingId. Never repeats close or publication. Opens the actual old/new archive only from its empty original frame and only once; subsequent calls observe the prior open. Conflicts/dialogs/manual drafts remain untouched. Preserves prepared components and internal rollback.",
      inputSchema: refreshRecoverSchema,
    },
    async (a) => result(await live.refresh.recover(a)),
  );
  server.registerTool(
    "live.refresh.release",
    {
      description:
        "Release an unused refresh session, retaining prepared component files. Does not modify the editor or clear a pending native recovery journal.",
      inputSchema: refreshSessionSchema,
    },
    async (a) => result(await live.refresh.release(a.sessionId)),
  );
}
