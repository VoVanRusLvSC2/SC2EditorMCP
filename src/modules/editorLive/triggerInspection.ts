// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import * as z from "zod/v4";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import {
  FullTree,
  Target,
  fullTreeSchema,
  label,
  rootsSchema,
  triggerDetailsSchema,
  triggerParametersSchema,
  triggerTargetSchema,
} from "./triggerContracts.js";
import type { Graph } from "./triggerPatchGraph.js";
import {
  structuralTree,
  triggerChildren,
  triggerFlagGroups,
  triggerItemAtPath,
  triggerNestedFields,
  triggerSectionLabel,
  type RowFlagScope,
} from "./triggerPaths.js";
import type { TriggerSession } from "./triggerSession.js";
import type { StartupTriggerFlags } from "./triggerStartup.js";
import { readTriggerTreePage, readTriggerTreePages, triggerTreeIds } from "./triggerTreePages.js";
export type TriggerInspectionContext = {
  readonly archive: TriggerSession["archive"];
  readonly dependencyTree: TriggerSession["dependencyTree"];
  readonly desktop: TriggerSession["desktop"];
  readonly fullTree: TriggerSession["fullTree"];
  readonly moduleTree: TriggerSession["moduleTree"];
  readonly nativeGraph: TriggerSession["nativeGraph"];
  readonly pause: TriggerSession["pause"];
  readonly run: TriggerSession["run"];
  readonly selectItemParameters: TriggerSession["selectItemParameters"];
  readonly selectTrigger: TriggerSession["selectTrigger"];
  readonly selectTriggerFromTree: TriggerSession["selectTriggerFromTree"];
  readonly selectedTriggerState: TriggerSession["selectedTriggerState"];
  readonly triggerRowsWithFlags: TriggerSession["triggerRowsWithFlags"];
  readonly window: TriggerSession["window"];
};

export async function roots(ctx: TriggerInspectionContext, w: EditorWindow) {
  const result = rootsSchema.parse(await ctx.desktop.command(w, 50, { field: "roots" }));
  const tree = result.trees.find((t) => t.id === 28);
  if (!tree || tree.truncated) throw Error("LIVE_TRIGGER_NATIVE_ROOTS_UNREADABLE");
  return tree;
}

export async function moduleTree(
  ctx: TriggerInspectionContext,
  w: EditorWindow,
  id: number,
  additionalIds: readonly number[] = [],
) {
  // Ordinary triggers have a known control. Declaration views can expose a different pane.
  if (!additionalIds.length && ctx.desktop.triggerTree) {
    try {
      return await ctx.desktop.triggerTree(w, id);
    } catch (error) {
      if (!String(error).includes("LIVE_MODULE_TREE_UNREADABLE")) throw error;
      throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE", { cause: error });
    }
  }
  let value: { trees: Array<z.infer<typeof fullTreeSchema>> };
  try {
    value = z
      .object({ trees: z.array(fullTreeSchema) })
      .parse(await ctx.desktop.command(w, 50, { field: "trees" }));
  } catch (error) {
    if (
      !String(error).includes("LIVE_MEMORY_RESULT_BOUND") &&
      !String(error).includes("LIVE_MODULE_TREE_UNREADABLE")
    )
      throw error;
    if (!additionalIds.length) return readTriggerTreePages(ctx.desktop, w, id);
    const candidates = [];
    for (const candidate of [id, ...additionalIds]) {
      try {
        candidates.push(await readTriggerTreePages(ctx.desktop, w, candidate));
      } catch (readError) {
        if (!String(readError).includes("LIVE_MODULE_TREE_UNREADABLE")) throw readError;
      }
    }
    if (candidates.length === 1) return candidates[0];
    throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE", { cause: error });
  }
  const ids = [...triggerTreeIds(id), ...additionalIds];
  const matches = value.trees.filter((t) => ids.includes(t.id));
  if (matches.length !== 1) throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE");
  const tree = matches[0];
  if (tree.truncated) return readTriggerTreePages(ctx.desktop, w, tree.id, tree.fingerprint);
  if (tree.count !== tree.items.length) throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE");
  return tree;
}

export function fullTree(ctx: TriggerInspectionContext, w: EditorWindow) {
  return ctx.moduleTree(w, 28);
}

export async function dependencyDefinitions(
  ctx: TriggerInspectionContext,
  window: EditorWindow,
  expected?: string,
) {
  const cached = ctx.dependencyTree.current;
  if (
    cached &&
    cached.window.windowId === window.windowId &&
    cached.window.processId === window.processId &&
    cached.window.processStart === window.processStart
  ) {
    const current = await readTriggerTreePage(ctx.desktop, window, 18, 0, expected);
    if (current.fingerprint === cached.tree.fingerprint && current.total === cached.tree.count)
      return cached.tree;
    expected = current.fingerprint;
  }
  const tree = await readTriggerTreePages(ctx.desktop, window, 18, expected);
  ctx.dependencyTree.current = { window, tree };
  return tree;
}

export async function triggerRowsWithFlags(
  ctx: TriggerInspectionContext,
  window: EditorWindow,
  detail: FullTree,
  nested = false,
  groupIndex?: number,
) {
  const items: Graph["bodies"][number]["items"] = structuralTree(detail.items);
  const groups = triggerFlagGroups(items, nested);
  if (groupIndex !== undefined && !groups.has(groupIndex))
    throw Error("LIVE_TRIGGER_FLAG_BRANCH_REQUIRED");
  const { rows } = z
    .object({
      rows: z
        .array(z.object({ index: z.number().int().nonnegative(), enabled: z.boolean() }))
        .max(64),
    })
    .parse(
      await ctx.desktop.command(window, 50, {
        field: nested ? "trigger_nested_row_flags" : "trigger_row_flags",
        expected: detail.fingerprint,
      }),
    );
  const required = items.flatMap((row, i) => (groups.has(row.parent) ? [i] : []));
  if (rows.length !== required.length || rows.some((row, i) => row.index !== required[i]))
    throw Error("LIVE_TRIGGER_ROW_STATE_UNCONFIRMED");
  for (const { index, enabled } of rows) items[index].enabled = enabled;
  return items;
}

export async function nativeGraph(
  ctx: TriggerInspectionContext,
  window: EditorWindow,
  paths: readonly string[],
  startupStates?: StartupTriggerFlags[],
  rowStatePaths: readonly RowFlagScope[] = [],
  detailHashes?: Map<string, string>,
): Promise<Graph> {
  const root = await ctx.fullTree(window);
  const bodies: Graph["bodies"] = [],
    missing: string[] = [];
  let count = root.items.length;
  for (const path of [...new Set(paths)].sort()) {
    try {
      const selected = await ctx.selectTriggerFromTree(
        window,
        root,
        path,
        startupStates ? "Actions" : null,
      );
      count += selected.detail.items.length;
      if (count > 32768) throw Error("LIVE_TRIGGER_SNAPSHOT_BOUND");
      const scope = rowStatePaths.find(
        (scope) => (typeof scope === "string" ? scope : scope.path) === path,
      );
      const items = scope
        ? await ctx.triggerRowsWithFlags(window, selected.detail, typeof scope !== "string")
        : structuralTree(selected.detail.items);
      bodies.push({ path, items });
      if (selected.detail.id === 134) detailHashes?.set(path, selected.detail.fingerprint);
      if (startupStates) {
        const { enabled, initiallyOn } = await ctx.selectedTriggerState(window, selected);
        startupStates.push({ path, enabled, initiallyOn });
      }
    } catch (error) {
      if (
        String(error).includes("PATH_NOT_UNIQUE_OR_MISSING") ||
        String(error).includes("PATH_NOT_FOUND")
      )
        missing.push(path);
      else throw error;
    }
  }
  const after = await ctx.fullTree(window);
  if (root.fingerprint !== after.fingerprint) throw Error("LIVE_TRIGGER_SNAPSHOT_CHANGED");
  return { root: structuralTree(root.items), bodies, missing };
}

export function snapshot(
  ctx: TriggerInspectionContext,
  input: Target & { paths: string[] },
  readStartupStates = false,
  rowStatePaths: readonly RowFlagScope[] = [],
  detailHashes?: Map<string, string>,
) {
  const a = triggerTargetSchema
    .extend({ paths: z.array(z.string().min(1).max(1024)).max(16) })
    .strict()
    .parse(input);
  return ctx.run(async () => {
    const archive = await ctx.archive(a.archive),
      target = { archive: archive.archive, windowId: a.windowId },
      window = await ctx.window(target);
    return withEditorLease(window, async () => {
      z.object({ ready: z.literal(true) }).parse(
        await ctx.desktop.command(window, 69, { field: "preflight" }),
      );
      const startupStates: StartupTriggerFlags[] = [];
      const graph = await ctx.nativeGraph(
        window,
        a.paths,
        readStartupStates ? startupStates : undefined,
        rowStatePaths,
        detailHashes,
      );
      if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
        throw Error("LIVE_TRIGGER_SNAPSHOT_CHANGED");
      return {
        archive: archive.archive,
        sha256: archive.sha256,
        window,
        graph,
        startupStates,
        mapMutation: false,
      };
    });
  });
}

export async function selectTrigger(
  ctx: TriggerInspectionContext,
  w: EditorWindow,
  path: string,
  groupName: "Actions" | "Events" | "Conditions" | null = "Actions",
  groupPath: readonly number[] = [],
  expectedDetailHash?: string,
) {
  return ctx.selectTriggerFromTree(
    w,
    await ctx.fullTree(w),
    path,
    groupName,
    groupPath,
    expectedDetailHash,
  );
}

export async function selectTriggerFromTree(
  ctx: TriggerInspectionContext,
  w: EditorWindow,
  left: FullTree,
  path: string,
  groupName: "Actions" | "Events" | "Conditions" | null,
  groupPath: readonly number[] = [],
  expectedDetailHash?: string,
) {
  let parent = "0",
    trigger: FullTree["items"][number] | undefined;
  for (const part of path.split("/")) {
    const matches = left.items.filter(
      (item) => item.parent === parent && label(item.text) === part,
    );
    if (matches.length !== 1) throw Error("LIVE_TRIGGER_PATH_NOT_UNIQUE_OR_MISSING");
    trigger = matches[0];
    parent = trigger.handle;
  }
  if (!trigger) throw Error("LIVE_TRIGGER_PATH_NOT_FOUND");
  const select = async (handle: string) => {
    z.object({ selectionRequested: z.literal(true) }).parse(
      await ctx.desktop.command(w, 55, {
        unit: "28",
        field: handle,
        expected: left.fingerprint,
      }),
    );
  };
  await select(trigger.handle);
  for (let i = 0; i < 30; i++) {
    try {
      const detail = await ctx.moduleTree(w, 134, groupName === null ? [234, 274] : []);
      const roots = detail.items.filter(
        (item) => item.depth === 0 && label(item.text) === label(trigger.text),
      );
      const groups =
        groupName === null
          ? roots
          : roots.length === 1
            ? detail.items.filter(
                (item) => item.parent === roots[0].handle && item.text === groupName,
              )
            : [];
      if (groups.length === 1) {
        if (expectedDetailHash && detail.fingerprint !== expectedDetailHash)
          throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
        const group = triggerItemAtPath(detail.items, groups[0], groupPath);
        return { left, trigger, detail, group };
      }
    } catch (error) {
      if (!String(error).includes("TREE_UNREADABLE_OR_TOO_LARGE")) throw error;
    }
    if (i === 5 && trigger.parent !== "0") {
      // Undoing a declaration can leave a retained caret and a blank detail pane.
      // Selecting its parent and then the original owner refreshes that native view.
      await select(trigger.parent);
      await select(trigger.handle);
    }
    await ctx.pause(100);
  }
  throw Error("LIVE_TRIGGER_ACTION_GROUP_NOT_FOUND");
}

export async function details(
  ctx: TriggerInspectionContext,
  input: z.input<typeof triggerDetailsSchema>,
) {
  return ctx.run(async () => {
    const args = triggerDetailsSchema.parse(input),
      archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectTrigger(
        w,
        args.path,
        triggerSectionLabel[args.section],
        args.groupPath,
        args.expectedDetailHash,
      );
      const allActions = triggerChildren(selected.detail.items, selected.group);
      const groupIndex = selected.detail.items.indexOf(selected.group);
      const flagRows = args.includeEnabled
        ? (
            await ctx.triggerRowsWithFlags(w, selected.detail, !!args.groupPath?.length, groupIndex)
          ).filter((row) => row.parent === groupIndex)
        : undefined;
      const actions = allActions
        .slice(args.offset, args.offset + args.limit)
        .map((row) => (flagRows ? { ...row, enabled: flagRows[row.index - 1].enabled } : row));
      return {
        path: args.path,
        section: args.section,
        ...triggerNestedFields(args),
        ...(args.section === "events"
          ? { events: actions, totalEvents: allActions.length }
          : args.section === "conditions"
            ? { conditions: actions, totalConditions: allActions.length }
            : { actions, totalActions: allActions.length }),
        items: actions,
        detailFingerprint: selected.detail.fingerprint,
        offset: args.offset,
        nextOffset:
          args.offset + actions.length < allActions.length ? args.offset + actions.length : null,
        ...(args.includeDetail ? { detail: selected.detail } : {}),
        archive: target.archive,
        windowId: w.windowId,
        copiesCreated: 0,
        mapMutation: false,
      };
    });
  });
}

export async function selectItemParameters(
  ctx: TriggerInspectionContext,
  w: EditorWindow,
  args: z.infer<typeof triggerParametersSchema>,
  selection?: Awaited<ReturnType<TriggerSession["selectTrigger"]>>,
) {
  // A caller may already hold this selection under the editor lease. The native
  // selection command still checks its fingerprint before changing the caret.
  const selected =
    selection ??
    (await ctx.selectTrigger(
      w,
      args.path,
      triggerSectionLabel[args.section],
      args.groupPath,
      args.expectedDetailHash,
    ));
  if (selected.detail.fingerprint !== args.expectedDetailHash)
    throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
  const items = selected.detail.items.filter((item) => item.parent === selected.group.handle);
  const item = items[args.itemIndex - 1];
  if (!item) throw Error("LIVE_TRIGGER_ITEM_INDEX_OUT_OF_RANGE");
  z.object({ selectionRequested: z.literal(true) }).parse(
    await ctx.desktop.command(w, 55, {
      unit: "134",
      field: item.handle,
      expected: selected.detail.fingerprint,
    }),
  );
  let parameters: Awaited<ReturnType<TriggerSession["moduleTree"]>> | undefined;
  let previous = "",
    stable = false;
  for (let i = 0; i < 30; i++) {
    await ctx.pause(100);
    try {
      parameters = await ctx.moduleTree(w, 468);
    } catch (error) {
      if (!String(error).includes("TREE_UNREADABLE_OR_TOO_LARGE")) throw error;
    }
    if (
      parameters &&
      parameters.items.some((row) => row.parent === "0") &&
      previous === parameters.fingerprint
    ) {
      stable = true;
      break;
    }
    previous = parameters?.fingerprint ?? "";
  }
  if (!parameters || !stable) throw Error("LIVE_TRIGGER_PARAMETERS_UNAVAILABLE");
  const roots = parameters.items.filter((row) => row.parent === "0");
  if (roots.length !== 1) throw Error("LIVE_TRIGGER_PARAMETERS_AMBIGUOUS");
  const parameterGroup = triggerItemAtPath(parameters.items, roots[0], args.parameterPath);
  return { ...selected, item, parameters, root: roots[0], parameterGroup };
}

export async function parameters(
  ctx: TriggerInspectionContext,
  input: z.input<typeof triggerParametersSchema>,
) {
  return ctx.run(async () => {
    const args = triggerParametersSchema.parse(input),
      archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectItemParameters(w, args);
      const allParameters = triggerChildren(selected.parameters.items, selected.parameterGroup);
      const parameters = allParameters.slice(args.offset, args.offset + args.limit);
      return {
        path: args.path,
        section: args.section,
        itemIndex: args.itemIndex,
        itemText: selected.item.text,
        parameterRoot: selected.root.text,
        parameterContainer: selected.parameterGroup.text,
        ...triggerNestedFields(args),
        parameters,
        totalParameters: allParameters.length,
        offset: args.offset,
        nextOffset:
          args.offset + parameters.length < allParameters.length
            ? args.offset + parameters.length
            : null,
        parameterFingerprint: selected.parameters.fingerprint,
        detailFingerprint: selected.detail.fingerprint,
        archive: target.archive,
        windowId: w.windowId,
        copiesCreated: 0,
        mapMutation: false,
      };
    });
  });
}
