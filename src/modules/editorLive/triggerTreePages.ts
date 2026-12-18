// Read or search a single native tree at a time. Every page must carry the same fingerprint
// and control identity before rows can be combined.

import { liveCounters } from "../../core/livePerformance.js";
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { MemoryCommand } from "./memoryCommand.js";
import type { EditorWindow } from "./desktop.js";
import { structuralTree, type TriggerTreeItem } from "./triggerPaths.js";

/** Native custom definitions have different controls from ordinary triggers. */
export const triggerTreeIds = (id: number) =>
  id === 134 ? [134, 154] : id === 468 ? [468, 774] : [id];

const item = z.object({
  handle: z.string(),
  parent: z.string(),
  depth: z.number(),
  text: z.string(),
  stateImage: z.number().int().min(0).max(15).optional(),
});
const pageSchema = z.object({
  tree: z.object({
    id: z.number(),
    count: z.number().int().min(0).max(8192),
    total: z.number().int().min(0).max(8192),
    offset: z.number().int().min(0),
    fingerprint: z.string().min(1),
    truncated: z.boolean(),
    items: z.array(item).max(128),
  }),
});

/** A path is usable only if each ancestor can be addressed by the Editor's slash syntax. */
export function qualifiedTriggerPaths(items: readonly TriggerTreeItem[]) {
  const rows = structuralTree(items);
  const labels = rows.map(row => row.text.replace(/\*$/, ""));
  const siblingKeys = rows.map((row, i) => row.parent + ":" + labels[i]);
  const seen = new Set<string>(), ambiguous = new Set<string>();
  for (const key of siblingKeys) {
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
  }
  const paths: (string | null)[] = [];
  for (const [i, row] of rows.entries()) {
    const label = labels[i];
    const parent = row.parent < 0 ? "" : paths[row.parent];
    const path = parent ? parent + "/" + label : label;
    paths.push(parent !== null && label.trim() && !label.includes("/") && row.depth < 16 &&
      path.length <= 1024 && !ambiguous.has(siblingKeys[i]) ? path : null);
  }
  return { labels, paths };
}

export function searchTriggerTree(items: readonly TriggerTreeItem[], query: string, offset: number, limit: number) {
  const { labels, paths } = qualifiedTriggerPaths(items);
  const exact: number[] = [], partial: number[] = [];
  const needle = query.toLowerCase();
  for (const [i, label] of labels.entries()) {
    const name = label.toLowerCase();
    if (name === needle) exact.push(i);
    else if (name.includes(needle)) partial.push(i);
  }
  const matches = exact.concat(partial);
  if (offset > matches.length) throw Error("LIVE_TRIGGER_SEARCH_OFFSET_OUT_OF_RANGE");
  return { total: matches.length, items: matches.slice(offset, offset + limit).map(i => ({ ...items[i], path: paths[i] })) };
}

export async function readTriggerTreePage(
  desktop: MemoryCommand,
  window: EditorWindow,
  id: number,
  offset: number,
  expected = "",
  token?: string,
) {
  const page = pageSchema.parse(
    await desktop.command(window, 50, {
      field: "tree_page",
      unit: String(id),
      value: String(offset),
      expected,
      ...(token && { token }),
    }),
  ).tree;
  if (
    !triggerTreeIds(id).includes(page.id) ||
    page.offset !== offset ||
    page.truncated ||
    page.total !== page.count ||
    offset > page.total ||
    (expected && page.fingerprint !== expected) ||
    offset + page.items.length > page.total ||
    (offset < page.total && page.items.length === 0)
  )
    throw Error("LIVE_TRIGGER_TREE_PAGE_CHANGED");
  const metrics = liveCounters();
  if (metrics) {
    metrics.treePages++;
    metrics.treeItems += page.items.length;
  }
  return page;
}

/** Reassemble a single guarded native GUI snapshot without accepting mixed revisions. */
export async function readTriggerTreePages(
  desktop: MemoryCommand,
  window: EditorWindow,
  id: number,
  initialHash = "",
) {
  const token = randomUUID();
  let fingerprint = initialHash,
    actualId = id,
    expectedTotal: number | undefined,
    offset = 0;
  const items: z.infer<typeof item>[] = [],
    handles = new Set<string>();
  // Every page must belong to one fingerprint. UI handles are snapshot-local;
  // duplicate handles or a changed count would mix incompatible tree revisions.
  for (;;) {
    const page = await readTriggerTreePage(desktop, window, actualId, offset, fingerprint, token);
    if (offset && page.id !== actualId) throw Error("LIVE_TRIGGER_TREE_PAGE_CHANGED");
    actualId = page.id;
    if (expectedTotal !== undefined && page.total !== expectedTotal)
      throw Error("LIVE_TRIGGER_TREE_PAGE_CHANGED");
    fingerprint = page.fingerprint;
    expectedTotal = page.total;
    for (const row of page.items) {
      if (handles.has(row.handle)) throw Error("LIVE_TRIGGER_TREE_PAGE_DUPLICATE");
      handles.add(row.handle);
      items.push(row);
    }
    offset += page.items.length;
    if (offset === expectedTotal)
      return { id: actualId, count: expectedTotal, fingerprint, truncated: false, items };
    if (offset > expectedTotal || page.items.length === 0)
      throw Error("LIVE_TRIGGER_TREE_PAGE_INCOMPLETE");
  }
}
