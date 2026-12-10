import type * as z from "zod/v4";
import type { Graph } from "./triggerPatchGraph.js";
import { compilePatchCommands, type Args, type triggerStartupSchema } from "./triggerPatchPlan.js";

type Startup = z.output<typeof triggerStartupSchema>;
const mapInit = /^Game\s*-\s*Map initialization$/i;
const runTrigger = /^Trigger\s*-\s*Run (.+?)\s+\(Check Conditions,\s*(Don't )?Wait until it finishes\)$/i;

function sectionRows(body: Graph["bodies"][number], section: string) {
  const { items } = body;
  const groups = items.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.parent === 0 && item.text === section);
  if (items[0]?.parent !== -1 || groups.length !== 1)
    throw Error("LIVE_TRIGGER_STARTUP_TRIGGER_REQUIRED: " + body.path);
  return items.filter(item => item.parent === groups[0].index);
}

/** Reconcile only the explicitly selected native trigger bodies. */
export function planTriggerStartup(input: Startup, graph: Graph) {
  const { path, startupTriggers } = input;
  const paths = [path, ...startupTriggers];
  const names = startupTriggers.map(worker => worker.split("/").at(-1)!);
  if (new Set(paths).size !== paths.length || new Set(names).size !== names.length)
    throw Error("LIVE_TRIGGER_STARTUP_TARGETS_NOT_UNIQUE");
  const rows = new Map(graph.bodies.map(body => [body.path, body]));
  const commands: { tool: string; args: Args }[] = [];
  const add = (name: string, args: Args) => commands.push({ tool: "live.trigger." + name, args });
  const dispatcher = rows.get(path);
  if (!dispatcher) {
    const parts = path.split("/");
    const name = parts.pop()!;
    let parent = -1;
    for (const part of parts) {
      const matches = graph.root.flatMap((row, i) => row.parent === parent && row.text.replace(/\*$/, "") === part ? [i] : []);
      if (matches.length !== 1) throw Error("LIVE_TRIGGER_STARTUP_PARENT_NOT_UNIQUE_OR_MISSING: " + path);
      parent = matches[0];
    }
    if (!graph.missing.includes(path) || names.includes(name) ||
        graph.root.some(row => row.parent === parent && row.text.replace(/\*$/, "") === name))
      throw Error("LIVE_TRIGGER_STARTUP_DISPATCHER_AMBIGUOUS: " + path);
    add("new_declaration", { path: parts.join("/") || "/", kind: "trigger", name });
  }
  const events = dispatcher ? sectionRows(dispatcher, "Events") : [];
  if (events.some(event => !mapInit.test(event.text)) || (dispatcher && sectionRows(dispatcher, "Conditions").length))
    throw Error("LIVE_TRIGGER_STARTUP_DISPATCHER_HAS_OTHER_LOGIC: " + path);
  if (!events.length) add("append_event", { event: "builtin_default", eventName: "Map Initialization", useDefaults: true });
  for (let index = events.length; index > 1; --index)
    add("edit", { section: "events", itemIndex: index, operation: "delete" });
  const calls = dispatcher ? sectionRows(dispatcher, "Actions").map(row => runTrigger.exec(row.text)) : [];
  if (calls.some((call, i) => !names[i] || call?.[1] !== names[i]))
    throw Error("LIVE_TRIGGER_STARTUP_CALL_ORDER_CONFLICT: " + path);
  for (const [i, worker] of startupTriggers.entries()) {
    const body = rows.get(worker);
    if (!body) throw Error("LIVE_TRIGGER_STARTUP_TARGET_MISSING: " + worker);
    if (graph.root.filter(row => row.text.replace(/\*$/, "") === names[i]).length !== 1)
      throw Error("LIVE_TRIGGER_STARTUP_TARGET_AMBIGUOUS: " + worker);
    const workerEvents = sectionRows(body, "Events");
    if (i >= calls.length) {
      add("append_action", { action: "builtin_default", actionName: "Run Trigger", useDefaults: true });
      add("set_trigger", { itemIndex: "last", parameterIndex: 1, triggerName: names[i] });
    }
    if (i >= calls.length || calls[i]?.[2])
      add("bind", { itemIndex: i + 1, parameterIndex: 3, source: "preset", name: "Wait" });
    for (let index = workerEvents.length; index > 0; --index) {
      if (mapInit.test(workerEvents[index - 1].text))
        add("edit", { path: worker, section: "events", itemIndex: index, operation: "delete" });
    }
  }
  return commands.length ? { ...compilePatchCommands(input, commands), paths } : undefined;
}
