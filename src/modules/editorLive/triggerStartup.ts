import type * as z from "zod/v4";
import type { Graph } from "./triggerPatchGraph.js";
import { compilePatchCommands, type Args, type triggerStartupSchema } from "./triggerPatchPlan.js";

type Startup = z.output<typeof triggerStartupSchema>;
const mapInit = /^Game\s*-\s*Map initialization$/i;
const runTrigger = /^Trigger\s*-\s*Run (.+?)\s+\((Check|Ignore) Conditions,\s*(Don't )?Wait until it finishes\)$/i;

function sectionRows(body: Graph["bodies"][number], section: string) {
  const { items } = body;
  const groups = items.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.parent === 0 && item.text === section);
  if (items[0]?.parent !== -1 || groups.length !== 1)
    throw Error("LIVE_TRIGGER_STARTUP_TRIGGER_REQUIRED: " + body.path);
  return items.filter(item => item.parent === groups[0].index);
}

/** Keep a longest subsequence already in order so each remaining call moves at most once. */
function orderStartupCalls(current: string[], desired: string[], add: (name: string, args: Args) => void) {
  if (current.every((name, i) => name === desired[i])) return;
  const chains: string[][] = [];
  let longest: string[] = [];
  for (const name of current) {
    let prefix: string[] = [];
    const position = desired.indexOf(name);
    for (const chain of chains) {
      const last = chain[chain.length - 1];
      if (chain.length > prefix.length && desired.indexOf(last) < position) prefix = chain;
    }
    const chain = [...prefix, name];
    chains.push(chain);
    if (chain.length > longest.length) longest = chain;
  }
  for (const [i, name] of desired.entries()) {
    if (longest.includes(name)) continue;
    const from = current.indexOf(name);
    // The native move command addresses the predecessor before removing the source.
    const afterIndex = i === 0 ? 0 : current.indexOf(desired[i - 1]) + 1;
    const to = from < afterIndex ? afterIndex - 1 : afterIndex;
    if (from === to) continue;
    if (Math.abs(to - from) === 1)
      add("edit", { section: "actions", itemIndex: from + 1, operation: to < from ? "up" : "down" });
    else add("move", { section: "actions", itemIndex: from + 1, destinationSection: "actions", afterIndex });
    current.splice(from, 1);
    current.splice(to, 0, name);
  }
}

export type StartupTriggerFlags = { path: string; enabled: boolean; initiallyOn: boolean };
/** Reconcile only the explicitly selected native trigger bodies. */
export function planTriggerStartup(input: Startup, graph: Graph, states: readonly StartupTriggerFlags[]) {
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
  for (const owner of paths) {
    if (!rows.has(owner)) continue; // Newly created triggers use the Editor defaults.
    const state = states.find(item => item.path === owner);
    if (!state) throw Error("LIVE_TRIGGER_STARTUP_STATE_UNAVAILABLE: " + owner);
    // A worker can have other events deliberately turned off. Only the dispatcher needs
    // Initially On to receive the Map Initialization event.
    const activate = (field: "enabled" | "initially_on") => {
      if (!input.activateStartupTriggers)
        throw Error("LIVE_TRIGGER_STARTUP_INACTIVE: " + owner + " (" + field + "). Supply activateStartupTriggers=true to activate it.");
      add("state_set", { path: owner, field, value: true });
    };
    if (!state.enabled) activate("enabled");
    if (owner === path && !state.initiallyOn) activate("initially_on");
  }
  const events = dispatcher ? sectionRows(dispatcher, "Events") : [];
  if (events.some(event => !mapInit.test(event.text)) || (dispatcher && sectionRows(dispatcher, "Conditions").length))
    throw Error("LIVE_TRIGGER_STARTUP_DISPATCHER_HAS_OTHER_LOGIC: " + path);
  const ensureRowEnabled = (row: typeof events[number], section: "events" | "actions", itemIndex: number) => {
    if (row.enabled === undefined) throw Error("LIVE_TRIGGER_STARTUP_ROW_STATE_UNAVAILABLE: " + path);
    if (row.enabled) return;
    if (!input.activateStartupTriggers)
      throw Error(`LIVE_TRIGGER_STARTUP_ROW_INACTIVE: ${path} / ${section}[${itemIndex}] ${row.text}. Supply activateStartupTriggers=true to activate it.`);
    add("edit", { section, itemIndex, operation: "enable" });
  };
  if (!events.length) add("append_event", { event: "builtin_default", eventName: "Map Initialization", useDefaults: true });
  const keep = Math.max(0, events.findIndex(row => row.enabled === true));
  if (events.length) ensureRowEnabled(events[keep], "events", keep + 1);
  for (let index = events.length; index > 0; --index) {
    if (index !== keep + 1) add("edit", { section: "events", itemIndex: index, operation: "delete" });
  }
  const current: string[] = [];
  for (const row of dispatcher ? sectionRows(dispatcher, "Actions") : []) {
    const call = runTrigger.exec(row.text);
    if (!call || !names.includes(call[1]) || current.includes(call[1]))
      throw Error("LIVE_TRIGGER_STARTUP_CALL_ORDER_CONFLICT: " + path);
    ensureRowEnabled(row, "actions", current.length + 1);
    current.push(call[1]);
    if (call[2].toLowerCase() === "ignore")
      add("bind", { itemIndex: current.length, parameterIndex: 2, source: "preset", name: "Check Conditions" });
    if (call[3])
      add("bind", { itemIndex: current.length, parameterIndex: 3, source: "preset", name: "Wait" });
  }
  for (const [i, worker] of startupTriggers.entries()) {
    const body = rows.get(worker);
    if (!body) throw Error("LIVE_TRIGGER_STARTUP_TARGET_MISSING: " + worker);
    if (graph.root.filter(row => row.text.replace(/\*$/, "") === names[i]).length !== 1)
      throw Error("LIVE_TRIGGER_STARTUP_TARGET_AMBIGUOUS: " + worker);
    const workerEvents = sectionRows(body, "Events");
    if (!current.includes(names[i])) {
      add("append_action", { action: "builtin_default", actionName: "Run Trigger", useDefaults: true });
      add("set_trigger", { itemIndex: "last", parameterIndex: 1, triggerName: names[i] });
      current.push(names[i]);
      add("bind", { itemIndex: current.length, parameterIndex: 3, source: "preset", name: "Wait" });
    }
    for (let index = workerEvents.length; index > 0; --index) {
      if (mapInit.test(workerEvents[index - 1].text))
        add("edit", { path: worker, section: "events", itemIndex: index, operation: "delete" });
    }
  }
  orderStartupCalls(current, names, add);
  return commands.length ? { ...compilePatchCommands(input, commands), paths } : undefined;
}
