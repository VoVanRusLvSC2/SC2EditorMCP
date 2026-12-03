import * as z from "zod/v4";
import { triggerAncestors, triggerItemAtPath, triggerSectionLabel, verifyTriggerInsertion, type TriggerTreeItem } from "./triggerPaths.js";
import { commands, section, type Step, type Args } from "./triggerPatchPlan.js";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const graphRow = z.object({
  parent: z.number().int().min(-1).max(8191),
  depth: z.number().int().min(0).max(16),
  text: z.string().max(512),
  stateImage: z.number().int().min(0).max(15),
});
export const graphSchema = z.object({
  root: z.array(graphRow).max(8192),
  bodies: z.array(z.object({ path: z.string(), items: z.array(graphRow).max(8192) })).max(16),
  missing: z.array(z.string()).max(16),
});
export type Graph = z.infer<typeof graphSchema>;
export function changedOwnerDirtyRoot(before: Graph, after: Graph, path: unknown) {
  if (typeof path !== "string") return;
  const name = path.split("/", 1)[0];
  const candidates = (graph: Graph) => graph.root.filter(row => row.parent === -1 &&
    (row.text === name || row.text === name + "*"));
  const old = candidates(before), current = candidates(after);
  if (old.length === 1 && current.length === 1 && old[0].text === name && current[0].text === name + "*" &&
      same(old[0], { ...current[0], text: name })) return name;
}

export function projectDirtyRoots(graph: Graph, roots: ReadonlySet<string>): Graph {
  if (!roots.size) return graph;
  return { ...graph, root: graph.root.map(row => {
    if (row.parent >= 0 || !row.text.endsWith("*")) return row;
    const name = row.text.slice(0, -1);
    return roots.has(name) ? { ...row, text: name } : row;
  }) };
}

function sameOwnerRoot(before: Graph, after: Graph, path: unknown) {
  if (same(before.root, after.root)) return true;
  const dirtyRoot = changedOwnerDirtyRoot(before, after, path);
  return dirtyRoot !== undefined && same(before.root, projectDirtyRoots(after, new Set([dirtyRoot])).root);
}

export function verifyUnrelated(before: Graph, after: Graph, s: Step) {
  const declaration = commands[s.command].declaration;
  const signature =
    (declaration && !["local"].includes(String(s.args.view))) ||
    (s.command === "member_create" && s.args.kind === "parameter");
  const rootChange =
    s.command === "new_declaration" || s.command === "declaration_delete" || s.command === "state_set" ||
    (declaration && !["local", "parameter", "preset_value", "record_field"].includes(String(s.args.view)));
  if (!rootChange && !sameOwnerRoot(before, after, s.args.path))
    throw Error("LIVE_TRIGGER_PATCH_UNRELATED_ROOT_CHANGED");
  if (
    before.bodies.some((x) => x.path === s.args.path) &&
    !after.bodies.some((x) => x.path === s.args.path) &&
    s.command !== "declaration_delete" &&
    !(s.command === "declaration_rename" && (s.args.view === "return_type" || s.args.view === "preset_type"))
  )
    throw Error("LIVE_TRIGGER_PATCH_OWNER_CHANGED");
  if (!signature) {
    for (const body of before.bodies)
      if (body.path !== s.args.path) {
        const current = after.bodies.find((x) => x.path === body.path);
        if (current && s.command === "grammar_set") {
          const structure = (items: typeof body.items) => items.map(({ parent, depth, stateImage }) => ({ parent, depth, stateImage }));
          if (same(structure(body.items), structure(current.items))) continue;
        }
        if (!current || !same(body, current))
          throw Error("LIVE_TRIGGER_PATCH_UNRELATED_BODY_CHANGED");
      }
  }
}
export const receiptIndex = (r: Args) =>
  [r.itemIndex, r.actionIndex, r.eventIndex, r.conditionIndex].find(
    (v): v is number => typeof v === "number" && Number.isInteger(v) && v > 0,
  );

const rows = (items: Graph["root"]): TriggerTreeItem[] =>
  items.map((item, index) => ({
    ...item,
    handle: String(index + 1),
    parent: item.parent < 0 ? "0" : String(item.parent + 1),
  }));

/** Adopt an acknowledged insertion only when the complete observed graph proves that exact append. */
export function observeAcknowledgedInsertion(
  before: Graph,
  after: Graph,
  s: Step,
  args: Args,
  result: Args,
) {
  if (
    !commands[s.command].append ||
    result.nativeTreeVerified !== true ||
    !["applied", "needs_parameters"].includes(String(result.status))
  )
    return;
  if (
    !sameOwnerRoot(before, after, args.path) ||
    !same(before.missing, after.missing) ||
    before.bodies.length !== after.bodies.length
  )
    return;
  for (const body of before.bodies)
    if (
      body.path !== args.path &&
      !same(
        body,
        after.bodies.find((x) => x.path === body.path),
      )
    )
      return;
  const old = before.bodies.find((x) => x.path === args.path),
    fresh = after.bodies.find((x) => x.path === args.path);
  if (!old || !fresh) return;
  const a = rows(old.items),
    b = rows(fresh.items),
    roots = a.filter((x) => x.parent === "0"),
    label =
      section(s) === "events" ? "Events" : section(s) === "conditions" ? "Conditions" : "Actions";
  const groups = a.filter(
    (x) => roots.length === 1 && x.parent === roots[0].handle && x.text === label,
  );
  if (groups.length !== 1) return;
  const group = triggerItemAtPath(a, groups[0], (args.groupPath ?? []) as number[]),
    added = verifyTriggerInsertion(a, b, group.handle);
  if (!added) return;
  const index = b.filter((x) => x.parent === added.parent).length,
    reported = receiptIndex(result);
  if (reported !== undefined && reported !== index) return;
  if (typeof result.nativeLabel === "string") {
    if (added.text !== result.nativeLabel) return;
  } else if (args.action === "wait" || args.event === "periodic") {
    const match = added.text.match(
      args.action === "wait"
        ? /^General\s*-\s*Wait\s+(\d+(?:\.\d+)?)\s+Game Time seconds$/
        : /^Timer\s*-\s*Every\s+(\d+(?:\.\d+)?)\s+seconds of Game Time$/,
    );
    if (
      result.parameterVerified !== true ||
      !match ||
      !Number.isFinite(Number(match[1])) ||
      !Number.isFinite(Number(args.seconds)) ||
      Number(match[1]) !== Number(args.seconds)
    )
      return;
  } else return;
  return { index, label: added.text };
}

/** A literal can update its owning row and ancestor captions while preserving topology. */
export function preservesBindingScope(before: Graph, after: Graph, args: Args) {
  if (
    !sameOwnerRoot(before, after, args.path) ||
    !same(before.missing, after.missing) ||
    before.bodies.length !== after.bodies.length
  )
    return false;
  const old = before.bodies.find(body => body.path === args.path);
  const current = after.bodies.find(body => body.path === args.path);
  if (!old || !current || old.items.length !== current.items.length) return false;
  if (before.bodies.some(body => body !== old && !same(body, after.bodies.find(other => other.path === body.path))))
    return false;

  const items = rows(old.items);
  const roots = items.filter(item => item.parent === "0");
  if (roots.length !== 1) return false;
  const sectionName = triggerSectionLabel[args.section as keyof typeof triggerSectionLabel];
  const groups = items.filter(item => item.parent === roots[0].handle && item.text === sectionName);
  if (groups.length !== 1) return false;
  const group = triggerItemAtPath(items, groups[0], args.groupPath as number[] | undefined);
  const target = items.filter(item => item.parent === group.handle)[Number(args.itemIndex) - 1];
  if (!target) return false;
  const ancestors = triggerAncestors(items, target.handle);
  return old.items.every((item, index) => {
    const next = current.items[index];
    return item.parent === next.parent && item.depth === next.depth && item.stateImage === next.stateImage &&
      ((item.parent >= 0 && ancestors.has(items[index].handle)) || item.text === next.text);
  });
}
