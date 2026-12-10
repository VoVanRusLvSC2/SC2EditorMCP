// Interpret native Map Initialization and Run Trigger captions. Report ambiguous references
// and distinguish row enablement from conditions evaluated in game.

import type { Graph } from "./triggerPatchGraph.js";
import { conditionalBranches, type TriggerTreeItem } from "./triggerPaths.js";
import { qualifiedTriggerPaths } from "./triggerTreePages.js";

export const mapInit = /^Game\s*-\s*Map initialization$/i;
export const runTrigger = /^Trigger\s*-\s*Run (.+?)\s+\((Check|Ignore) Conditions,\s*(Don't )?Wait until it finishes\)$/i;

export function sectionRows(body: Graph["bodies"][number], section: string) {
  const { items } = body;
  const groups = items.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.parent === 0 && item.text === section);
  if (items[0]?.parent !== -1 || groups.length !== 1)
    throw Error("LIVE_TRIGGER_STARTUP_TRIGGER_REQUIRED: " + body.path);
  return items.filter(item => item.parent === groups[0].index);
}

export function startupMapResolver(items: readonly TriggerTreeItem[]) {
  const { labels, paths } = qualifiedTriggerPaths(items);
  const byName = new Map<string, string | null>();
  for (const [i, label] of labels.entries()) {
    const name = label.toLowerCase();
    byName.set(name, byName.has(name) ? null : paths[i]);
  }
  return (name: string) => {
    const path = byName.get(name.toLowerCase());
    if (path === undefined) return { resolution: "no_map_match" as const, path: null };
    if (path === null) return { resolution: "ambiguous" as const, path: null };
    return { resolution: "unique_map_name" as const, path };
  };
}

type StartupBody = Graph["bodies"][number];
type MapResolver = ReturnType<typeof startupMapResolver>;
function startupCall(row: StartupBody["items"][number], index: number, resolve: MapResolver) {
  const call = runTrigger.exec(row.text);
  if (call) return { index, name: call[1], enabled: row.enabled, checkConditions: call[2].toLowerCase() === "check",
    wait: !call[3], mapTarget: resolve(call[1]) };
}

function conditionalStartupCalls({ items }: StartupBody, resolve: MapResolver) {
  const children: number[][] = items.map(() => []);
  items.forEach((row, i) => { if (row.parent >= 0) children[row.parent].push(i); });
  type Branch = { branch: "Then" | "Else"; conditionalEnabled: boolean; conditions: { text: string; enabled: boolean }[] };
  type Call = NonNullable<ReturnType<typeof startupCall>>;
  const result: (Call & { groupPath: number[]; branches: Branch[]; enabledByRows: boolean })[] = [];
  function enabled(index: number) {
    const value = items[index].enabled;
    if (value === undefined) throw Error("LIVE_TRIGGER_STARTUP_ROW_STATE_UNAVAILABLE");
    return value;
  }
  function visit(group: number, groupPath: number[], branches: Branch[]) {
    for (const [offset, index] of children[group].entries()) {
      const position = offset + 1;
      if (branches.length) {
        const call = startupCall(items[index], position, resolve);
        if (call) result.push({ ...call, groupPath, branches,
          enabledByRows: enabled(index) && branches.every(branch => branch.conditionalEnabled) });
      }
      const parts = conditionalBranches(items, children[index]);
      if (!parts) continue;
      const [ifGroup, thenGroup, elseGroup] = parts;
      const conditions = children[ifGroup].map(i => ({ text: items[i].text, enabled: enabled(i) }));
      const conditionalEnabled = enabled(index);
      visit(thenGroup, [...groupPath, position, 2], [...branches, { branch: "Then", conditionalEnabled, conditions }]);
      visit(elseGroup, [...groupPath, position, 3], [...branches, { branch: "Else", conditionalEnabled, conditions }]);
    }
  }
  visit(items.findIndex(row => row.parent === 0 && row.text === "Actions"), [], []);
  return result;
}

export function startupBody(body: StartupBody, resolve: MapResolver, includeNested = false) {
  const events = sectionRows(body, "Events");
  const actions = sectionRows(body, "Actions");
  return {
    mapInitializationEvents: events.flatMap((row, i) => mapInit.test(row.text) ? [{ index: i + 1, enabled: row.enabled }] : []),
    conditionCount: sectionRows(body, "Conditions").length,
    actionCount: actions.length,
    directCalls: actions.flatMap((row, i) => {
      const call = startupCall(row, i + 1, resolve);
      return call ? [call] : [];
    }),
    ...(includeNested && { nestedCalls: conditionalStartupCalls(body, resolve) }),
  };
}
