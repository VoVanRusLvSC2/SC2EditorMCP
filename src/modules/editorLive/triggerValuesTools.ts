// Register Live schemas and dispatch to the current workspace providers. Keep tool
// descriptions aligned with the checks enforced by the provider.

import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "./workspace.js";
import {
  triggerDetailsSchema,
  triggerSetWaitSchema,
  triggerSetPeriodicSchema,
  triggerLocalizedTextKeySchema,
  triggerParametersSchema,
  triggerSetRealSchema,
  triggerSetIntegerSchema,
  triggerSetUnitSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
} from "./triggers.js";
import { result } from "./toolResult.js";
function parameterEditResult(receipt: { parameterVerified: boolean }) {
  const response = result(receipt);
  return receipt.parameterVerified ? response : { ...response, isError: true };
}

export function registerTriggerValuesTools(server: McpServer, live: EditorLiveWorkspace) {
  server.registerTool(
    "live.trigger.details",
    {
      description:
        "Select a uniquely named existing trigger in the current Trigger Editor and page its actions, events or conditions with 1-based indices for editing. Optional groupPath=1/2 walks child indexes into a nested branch; item indexes are relative to that branch. expectedDetailHash rejects stale nested selection. includeDetail=true also returns the native Events, Conditions and Actions tree. Use includeEnabled=true to read the original Enabled checkboxes of direct rows or rows inside an If/Then/Else branch. A nested groupPath follows the action index and branch index at each level (1=If, 2=Then, 3=Else). One nested read watches up to 64 direct and conditional rows in that trigger. Selection changes only the editor view. At most 8192 tree nodes. No Save or map mutation.",
      inputSchema: triggerDetailsSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.details(a)),
  );
  server.registerTool(
    "live.trigger.parameters",
    {
      description:
        "Select an existing action, event or condition and page its visible native GUI parameters with 1-based indices and a parameterFingerprint. Supply the itemIndex and exact detailFingerprint from live.trigger.details as expectedDetailHash. Optional groupPath selects a nested branch and parameterPath walks into an existing function parameter container, e.g. 1/2; hasChildren marks further containers. Selection changes only the editor view; no map edit or save. Tree sizes are bounded to 8192 nodes.",
      inputSchema: triggerParametersSchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.parameters(a)),
  );
  server.registerTool(
    "live.trigger.localized_text_key",
    {
      description:
        "Read the external Param/Value key of an existing Text argument in the current Trigger Editor. Use the same path, section, item indexes and fingerprints as live.trigger.bind. groupPath and parameterPath reach nested branches and expression arguments. The original Raw Data view is restored before returning. A parameter without a direct external key returns null.",
      inputSchema: triggerLocalizedTextKeySchema,
      annotations: { readOnlyHint: true },
    },
    async (a) => result(await live.triggers.localizedTriggerTextKey(a)),
  );

  server.registerTool(
    "live.trigger.set_real",
    {
      description:
        "Set one existing literal Real parameter of an action, event or condition in the open Trigger Editor. Use live.trigger.details then live.trigger.parameters to obtain 1-based itemIndex/parameterIndex and detailFingerprint/parameterFingerprint; provide both as expectedDetailHash/expectedParameterHash. Requires an existing literal Real in its original Value dialog, including Any Compare when the selected type is Real. Accepts -3600–3600 with up to four decimal places. groupPath and parameterPath reach nested branches and existing expression leaves. Replacing expressions, variable references, Integer and other types refuses. Verifies the chosen value and other visible GUI nodes, not compilation or gameplay. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetRealSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setReal(a)),
  );
  server.registerTool(
    "live.trigger.set_integer",
    {
      description:
        "Set one existing literal Integer parameter of an action, event or condition in the open Trigger Editor. Use live.trigger.details and live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. Requires a signed 32-bit integer in its original Value dialog, including Any Compare when the selected type is Integer. groupPath and parameterPath reach nested branches and existing expression leaves. Real values and replacing expressions or variable references refuse. The visible GUI trees are checked after submission. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetIntegerSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setInteger(a)),
  );
  server.registerTool(
    "live.trigger.set_unit",
    {
      description:
        "Set one existing literal Unit Type parameter in an action, event or condition through the original Game Link - Unit dialog. Use live.trigger.details then live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. unitName is the exact display name in the Editor's current Unit Type list; missing or duplicate names refuse, and this does not verify a catalog ID. groupPath and parameterPath can select nested literal leaves; replacing variables/expressions and other dialog types refuses. Verifies the visible GUI tree only; no save, copy or reopen. Uncertain commits are never replayed.",
      inputSchema: triggerSetUnitSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setUnit(a)),
  );
  server.registerTool(
    "live.trigger.set_placed_unit",
    {
      description:
        "Set a Unit argument to an existing placed unit in the current open map. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. Supply the original unitType, numeric owner, and x/y at the precision displayed in the original Unit Value list. Pass the exact placedName for a named unit. The original picker confirms a unique placement row before committing and the Trigger tree confirms the resulting argument.",
      inputSchema: triggerSetPlacedUnitSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setPlacedUnit(a)),
  );
  server.registerTool(
    "live.trigger.set_point",
    {
      description:
        "Set one existing literal Point parameter in an action, event or condition to an existing uniquely named map point through the original Point dialog. Use live.trigger.details and live.trigger.parameters for itemIndex, parameterIndex and their expected fingerprints. pointName must exactly match one listed point; missing or duplicate names refuse. This does not create a point or accept arbitrary coordinates. groupPath and parameterPath can select nested literal leaves; replacing variables/expressions and other dialogs refuses. Verifies visible GUI readback; no save, copy or reopen. Uncertain commits are never replayed.",
      inputSchema: triggerSetPointSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setPoint(a)),
  );
  server.registerTool(
    "live.trigger.set_region",
    {
      description:
        "Set a Region parameter to an existing named map region in the original Trigger Editor. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. regionName must exactly match a unique native map region. The original Entire Map and Triggering Region defaults can switch to a literal region. Nested groupPath and parameterPath are supported. The operation changes the trigger argument and verifies GUI readback.",
      inputSchema: triggerSetRegionSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setRegion(a)),
  );
  server.registerTool(
    "live.trigger.set_trigger",
    {
      description:
        "Set a Trigger argument such as Run Trigger to an existing trigger selected by its exact unique native display name. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. Nested groupPath and parameterPath are supported. The operation changes and verifies the argument in the current open map.",
      inputSchema: triggerSetTriggerSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setTrigger(a)),
  );
  server.registerTool(
    "live.trigger.set_camera",
    {
      description:
        "Set a Camera Object argument to an existing uniquely named map camera through the original Trigger Editor dialog. Use live.trigger.details and live.trigger.parameters for indexes and their fingerprints. The original Default Game Camera can switch to a literal camera. The operation changes and verifies the trigger argument in the current open map.",
      inputSchema: triggerSetCameraSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setCamera(a)),
  );
  server.registerTool(
    "live.trigger.set_game_link",
    {
      description:
        "Set an existing literal argument that uses the original Game Link list in the current Trigger Editor. Use live.trigger.details and live.trigger.parameters for indexes and fingerprints. Pass the exact native domain label and a unique native gameLinkName. Nested groupPath and parameterPath are supported. The original picker verifies its domain, literal source, selected name and GUI readback. Missing, ambiguous or mismatched values stop before committing. The edit stays in the open Trigger document and leaves Data files intact.",
      inputSchema: triggerSetGameLinkSchema,
    },
    async (a) => parameterEditResult(await live.triggers.setGameLink(a)),
  );
  server.registerTool(
    "live.trigger.set_wait",
    {
      description:
        "Change the seconds of one existing literal Game Time Wait in the open Trigger Editor through the original Real parameter dialog. Use live.trigger.details first for the 1-based direct actionIndex and exact detailFingerprint as expectedDetailHash; stale trees refuse. Exact trigger path required. Supports 0–3600 with up to four decimal places. Checks native tree, parameter and other action preservation; variable/function or non-Game-Time waits refuse. No save, copy or reopen. Unknown commits are never replayed.",
      inputSchema: triggerSetWaitSchema,
    },
    async (a) => result(await live.triggers.setWait(a)),
  );
  server.registerTool(
    "live.trigger.set_periodic",
    {
      description:
        "Change one existing literal Game Time Periodic Event interval in the open Trigger Editor through the original Real dialog. Use live.trigger.details section=events first for the 1-based eventIndex and detailFingerprint as expectedDetailHash; stale trees refuse. Supports 0.01–3600 seconds with up to four decimal places. Preserves other nodes; variable/function or non-Game-Time intervals refuse. No save, copy or reopen; uncertain commits are never replayed.",
      inputSchema: triggerSetPeriodicSchema,
    },
    async (a) => result(await live.triggers.setPeriodic(a)),
  );
}
