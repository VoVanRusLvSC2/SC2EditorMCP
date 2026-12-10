import type { Graph } from "./triggerPatchGraph.js";
import type { TriggerTreeItem } from "./triggerPaths.js";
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

export function startupBody(body: Graph["bodies"][number], resolve: ReturnType<typeof startupMapResolver>) {
  const events = sectionRows(body, "Events");
  const actions = sectionRows(body, "Actions");
  return {
    mapInitializationEvents: events.flatMap((row, i) => mapInit.test(row.text) ? [{ index: i + 1, enabled: row.enabled }] : []),
    conditionCount: sectionRows(body, "Conditions").length,
    actionCount: actions.length,
    directCalls: actions.flatMap((row, i) => {
      const call = runTrigger.exec(row.text);
      return call ? [{ index: i + 1, name: call[1], enabled: row.enabled, checkConditions: call[2].toLowerCase() === "check",
        wait: !call[3], mapTarget: resolve(call[1]) }] : [];
    }),
  };
}
