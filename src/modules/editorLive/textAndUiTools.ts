// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { EditorLiveWorkspace } from "./workspace.js";
import { uiReadSchema, uiAuthorSchema, uiRemoveSchema, uiRenameSchema } from "./ui.js";
import {
  textReadSchema,
  textAuthorSchema,
  textCreateSchema,
  textLocaleSchema,
  textRemoveSchema,
  textSetSchema,
  textStyleSchema,
  textStyleCreateSchema,
  textVerifySchema,
} from "./text.js";
import { result } from "./toolResult.js";
export function registerTextAndUiTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.text.locale",
    {
      description:
        "Read the active and registered locales of the current open document from the native Text Editor. To switch the active locale, pass select={locale,expectedActive} from that read. Selection requires a clean map and uses the original Map > Locale command, with the same archive and window verified afterwards. No Save or reopen.",
      inputSchema: textLocaleSchema,
    },
    async (a) => result(await live.text.locale(a)),
  );
  server.registerTool(
    "live.text.read",
    {
      description:
        "Export one existing locale's current local text tables through the original Text window, including unsaved exportable text, GUI names and hotkeys. keys= returns bounded exact-key values. Returns a ten-minute snapshot, without map copy/save/reopen. Unreferenced strings absent from native export are outside this snapshot.",
      inputSchema: textReadSchema,
    },
    async (a) => result(await live.text.read(a)),
  );
  server.registerTool(
    "live.text.create",
    {
      description:
        "Create a map-local text entry with the original Text Editor's Add Text and Change Text ID controls. Use the clean current archive hash from live.document.status, the active locale, a new name such as Mission/Arrival without the DOCSTR_ prefix, and a single-line value. Returns the exact key and pendingId. With groupedHistory=true in the result, the current Text list supports one Ctrl+Z and Ctrl+Y for this creation while the row and editor context are retained. Request native File > Save and then live.text.verify. An uncertain submission never replays.",
      inputSchema: textCreateSchema,
    },
    async (a) => result(await live.text.create(a)),
  );
  server.registerTool(
    "live.text.set",
    {
      description:
        "Set one exact existing map-owned DOCSTR_ key in the active locale through the original Text Entry control. Provide the current clean archive hash and a single-line literal value. Native Undo and Redo remain available in the Text list. Use original Save followed by live.text.verify with the pendingId to confirm the new value and preservation of other locale files.",
      inputSchema: textSetSchema,
    },
    async (a) => result(await live.text.set(a)),
  );
  server.registerTool(
    "live.text.remove",
    {
      description:
        "Remove one existing exact map-owned DOCSTR_ value in the active locale with the original Text Editor's Remove Text command. Pass the clean current archive hash from live.document.status and the active locale. Other locales keep their values. Request native File > Save, then use live.text.verify with the pendingId to check the edited locale and compare saved text files in the other locales. Never replay an uncertain submission.",
      inputSchema: textRemoveSchema,
    },
    async (a) => result(await live.text.remove(a)),
  );
  server.registerTool(
    "live.text.style",
    {
      description:
        "Read or change one property of an existing map-local Font Style through the original Text Editor. Use a clean saved map and the exact style ID. Read the font and alignment choices, style flags, numeric fields and RGB swatches. Pass change={property,value,expectedSha256,expectedStyleHash}. Use an exact option for font or alignment, a boolean for a flag, and six hex digits for a color. Native Save is separate. Unknown writes never replay.",
      inputSchema: textStyleSchema,
    },
    async (a) => result(await live.text.style(a)),
  );
  server.registerTool(
    "live.text.style_create",
    {
      description:
        "Create one local Font Style in the open map through the original Text Editor's Add Style dialog. Pass a new exact id and expectedSha256 for a clean map. Omit template for the stock (None) selection or pass an exact template ID from the dialog. Native Undo and Save are separate. Inspect an unknown result before continuing.",
      inputSchema: textStyleCreateSchema,
    },
    async (a) => result(await live.text.createStyle(a)),
  );
  server.registerTool(
    "live.text.author",
    {
      description:
        "Reuse existing Text operations on live.text.read. Compact text set key=... value=... [table=GameStrings] defaults to the captured locale. apply=false prepares; apply=true imports once in the current document. Native exports stay stale until Save: import_submitted returns pendingId and a cross-session guard. Use native same-file live.document.save, then live.text.verify; never replay import. Removal, styles/assets and other locales refuse. No map copy/reopen/automatic save.",
      inputSchema: textAuthorSchema,
    },
    async (a) => result(await live.text.author(a)),
  );
  server.registerTool(
    "live.text.verify",
    {
      description:
        "Verify a previously submitted Text import after native same-file Save. Requires its pendingId and exact current Text window/locale. Re-exports the saved current model, compares expected text and releases the shared pending guard, retaining mismatches. No write/import/reopen/copy; never replays the mutation.",
      inputSchema: textVerifySchema,
    },
    async (a) => result(await live.text.verify(a)),
  );
  server.registerTool(
    "live.text.release",
    {
      description: "Release an unused current localized Text snapshot without changing the map.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.text.release(a.snapshotId)),
  );
  server.registerTool(
    "live.ui.create",
    {
      description:
        "Add one new map-local layout through original Add Layout in the current UI window, protecting deferred filename dialogs and pending manual XML. Unique ASCII name, original root readback; no map copy/reopen/save. Unknown creation never replays.",
      inputSchema: uiReadSchema,
    },
    async (a) => result(await live.ui.create(a)),
  );
  server.registerTool(
    "live.ui.remove",
    {
      description:
        "Remove one saved map-local layout through original Remove Layout in the current UI module. Requires a clean document and current archive SHA-256. Verifies the remaining layout roots. Save is separate. This original command has no native Undo/Redo; a later verified save revision supports same-file recovery.",
      inputSchema: uiRemoveSchema,
      annotations: { destructiveHint: true },
    },
    async (a) => result(await live.ui.remove(a)),
  );
  server.registerTool(
    "live.ui.rename",
    {
      description:
        "Rename one saved map-local layout through original Data > Rename Layout. Pass the current archive SHA-256, exact layout and unused name. Requires a clean document. Verifies the renamed native root and its XML. Save is separate. Whole-layout rename uses saved revision history for Undo and Redo.",
      inputSchema: uiRenameSchema,
    },
    async (a) => result(await live.ui.rename(a)),
  );
  server.registerTool(
    "live.ui.read",
    {
      description:
        "Snapshot one current map-local UI XML buffer including pending typed content. Selects the native map source/layout only when that preserves manual XML. Requires the exact UI window, archive and layout name. Returns a bounded 10-minute snapshot token; no map copy/save/reopen.",
      inputSchema: uiReadSchema,
    },
    async (a) => result(await live.ui.read(a)),
  );
  server.registerTool(
    "live.ui.author",
    {
      description:
        "Run existing compact typed UI operations on a live.ui.read snapshot. Commands ui frame/property/anchor/remove/template omit file=. Adjacent compatible operations group into one UI transaction. apply=false prepares; apply=true writes the current original XML buffer once with full stale guards and readback. One layout only; additional Text/import/style files refuse. Buffer acceptance is distinct from native model, same-file persistence and rendered/gameplay checks. No map copy/reopen/save.",
      inputSchema: uiAuthorSchema,
    },
    async (a) => result(await live.ui.author(a)),
  );
  server.registerTool(
    "live.ui.release",
    {
      description: "Release an unused current UI snapshot without changing the map.",
      inputSchema: z.object({ snapshotId: z.string().uuid() }).strict(),
    },
    async (a) => result(live.ui.release(a.snapshotId)),
  );
}
