// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
import {
  nativeLocalizedText,
  nativeScriptCode,
  nativeScriptMode,
  nativeTriggerGrammar,
  nativeTriggerHint,
  nativeTriggerState,
  nativeTriggerUsage,
  triggerCustomScriptSchema,
  triggerCustomScriptSetSchema,
  triggerDeclarationDeleteSchema,
  triggerGrammarSchema,
  triggerGrammarSetSchema,
  triggerHintSchema,
  triggerHintSetSchema,
  triggerLocalizedTextSchema,
  triggerLocalizedTextSetSchema,
  triggerStartupInspectSchema,
  triggerStateSchema,
  triggerStateSetSchema,
  triggerUsageLookupSchema,
  triggerUsageSchema,
} from "./triggerContracts.js";
import {
  declarationName,
  declarationPath,
  newDeclaration,
  readDeclaration,
  renameDeclaration,
  setDeclaration,
  triggerDeclarationRenameSchema,
  triggerDeclarationSchema,
  triggerDeclarationSetSchema,
  triggerNewDeclarationSchema,
  type DeclarationContext,
} from "./triggerDeclaration.js";
import {
  createTriggerMember,
  expectedMemberRemoval,
  listTriggerMembers,
  selectMemberGroup,
  triggerMemberCreateSchema,
  triggerMemberDeleteSchema,
  triggerMemberListSchema,
  triggerMemberVerifySchema,
  verifyTriggerMember,
} from "./triggerMembers.js";
import type { Graph } from "./triggerPatchGraph.js";
import { structuralTree, triggerAncestors, type RowFlagScope } from "./triggerPaths.js";
import type { TriggerSession } from "./triggerSession.js";
import type { StartupTriggerFlags } from "./triggerStartup.js";
import { startupBody, startupMapResolver } from "./triggerStartupInspection.js";
import {
  readTriggerTreePage,
  readTriggerTreePages,
  searchTriggerTree,
} from "./triggerTreePages.js";
export type TriggerDefinitionsContext = {
  readonly archive: TriggerSession["archive"];
  readonly declarationOperation: TriggerSession["declarationOperation"];
  readonly definitionField: TriggerSession["definitionField"];
  readonly dependencyDefinitions: TriggerSession["dependencyDefinitions"];
  readonly desktop: TriggerSession["desktop"];
  readonly fullTree: TriggerSession["fullTree"];
  readonly nativeGrammar: TriggerSession["nativeGrammar"];
  readonly nativeGraph: TriggerSession["nativeGraph"];
  readonly nativeHint: TriggerSession["nativeHint"];
  readonly nativeLocalizedTriggerText: TriggerSession["nativeLocalizedTriggerText"];
  readonly nativeUsage: TriggerSession["nativeUsage"];
  readonly pause: TriggerSession["pause"];
  readonly readScript: TriggerSession["readScript"];
  readonly readScriptCode: TriggerSession["readScriptCode"];
  readonly readScriptMode: TriggerSession["readScriptMode"];
  readonly readTriggerState: TriggerSession["readTriggerState"];
  readonly run: TriggerSession["run"];
  readonly selectTrigger: TriggerSession["selectTrigger"];
  readonly selectedTriggerState: TriggerSession["selectedTriggerState"];
  readonly window: TriggerSession["window"];
};

export async function nativeLocalizedTriggerText(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  args: z.infer<typeof triggerLocalizedTextSchema>,
  change?: { text: string; expectedLocalizedTextHash: string; token?: string },
) {
  const filter = { unit: args.key, value: args.locale, token: randomUUID() };
  let opened = false;
  try {
    const state = z.object({ status: z.enum(["pending", "ready"]) });
    for (let attempt = 0; attempt < 30; attempt++) {
      const { status } = state.parse(
        await ctx.desktop.command(window, 50, {
          ...filter,
          field: "trigger_localized_text_filter",
        }),
      );
      opened = true;
      if (status === "ready") {
        const result = nativeLocalizedText.parse(
          await ctx.desktop.command(window, change ? 69 : 50, {
            ...filter,
            field: change ? "trigger_localized_text_set" : "trigger_localized_text_read",
            ...(change && {
              expected: filter.token + ":" + change.expectedLocalizedTextHash,
              payload: change.text,
              token: change.token,
            }),
          }),
        );
        if (
          result.key !== args.key ||
          result.locale !== args.locale ||
          (change
            ? result.status === "read" || result.text !== change.text
            : result.status !== "read")
        )
          throw Error("LIVE_TRIGGER_TEXT_VALUE_UNVERIFIED");
        return result;
      }
      await ctx.pause(80);
    }
    throw Error("LIVE_TRIGGER_TEXT_KEY_FILTER_UNCONFIRMED");
  } finally {
    if (opened) {
      z.object({ status: z.literal("restored") }).parse(
        await ctx.desktop.command(window, 50, {
          ...filter,
          field: "trigger_localized_text_restore",
        }),
      );
    }
  }
}

export function prepareLocalizedTriggerText(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerLocalizedTextSchema>,
) {
  const args = triggerLocalizedTextSchema.parse(input);
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive);
    const target = { ...args, archive: archive.archive };
    const window = await ctx.window(target);
    await resolveEditorModuleContext(
      ctx.desktop,
      { ...target, windowId: window.windowId },
      ctx.pause,
      "Text",
    );
    return withEditorLease(window, async () => {
      const saved = await readArchiveEntry(
        target.archive,
        `${args.locale}.SC2Data/LocalizedData/GameStrings.txt`,
      );
      const entries = new TextDecoder("utf-8", { fatal: true }).decode(saved).split(/\r?\n/);
      if (entries.filter((line) => line.startsWith(args.key + "=")).length !== 1)
        throw Error("LIVE_TRIGGER_TEXT_EXISTING_LOCALIZED_KEY_REQUIRED");
      const selected = await ctx.selectTrigger(window, args.path, null);
      const ancestors = triggerAncestors(selected.left.items, selected.trigger.handle);
      const roots = selected.left.items.filter(
        (row) => row.parent === "0" && ancestors.has(row.handle),
      );
      if (roots.length !== 1) throw Error("LIVE_TRIGGER_TEXT_SOURCE_SELECTION_CHANGED");
      z.object({ selectionRequested: z.literal(true) }).parse(
        await ctx.desktop.command(window, 55, {
          unit: "28",
          field: roots[0].handle,
          expected: selected.left.fingerprint,
        }),
      );
      const proof = z
        .object({ keyPresent: z.literal(true), mapMutation: z.literal(false) })
        .safeParse(
          await ctx.desktop.command(window, 50, {
            field: "trigger_localized_text_source",
            unit: args.key,
            value: roots[0].handle,
            expected: selected.left.fingerprint,
          }),
        );
      if (!proof.success) throw Error("LIVE_TRIGGER_TEXT_KEY_NOT_IN_CURRENT_GALAXY");
      const value = await ctx.nativeLocalizedTriggerText(window, args);
      if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
        throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
      return value;
    });
  });
}

export function localizedTriggerText(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerLocalizedTextSchema>,
) {
  const args = triggerLocalizedTextSchema.parse(input);
  return ctx.declarationOperation(args, async ({ window, guardArchive }) => {
    const result = await ctx.nativeLocalizedTriggerText(window, args);
    await guardArchive();
    return result;
  });
}

export function localizedTriggerTextSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerLocalizedTextSetSchema>,
  token?: string,
) {
  const args = triggerLocalizedTextSetSchema.parse(input);
  return ctx.declarationOperation(args, async ({ window, guardArchive }) => {
    await guardArchive();
    const result = await ctx.nativeLocalizedTriggerText(window, args, { ...args, token });
    const confirmed =
      result.status === "submitted" ? await ctx.nativeLocalizedTriggerText(window, args) : result;
    await guardArchive();
    if (confirmed.text !== args.text || confirmed.textFingerprint !== result.textFingerprint)
      throw Error("LIVE_TRIGGER_TEXT_WRITE_UNCONFIRMED");
    return {
      ...result,
      status: result.status === "submitted" ? "applied" : "unchanged",
      path: args.path,
      nativeLocalizedTextVerified: true,
      retryMutation: false,
      saved: false,
    };
  });
}

export async function selectedTriggerState(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  selection: Awaited<ReturnType<TriggerSession["selectTrigger"]>>,
) {
  return nativeTriggerState.parse(
    await ctx.desktop.command(window, 50, {
      unit: selection.trigger.handle,
      field: "trigger_state_read",
      expected: `${selection.left.fingerprint}:${selection.detail.fingerprint}`,
    }),
  );
}

export async function readTriggerState(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const selection = await ctx.selectTrigger(window, path, null);
  return { selection, state: await ctx.selectedTriggerState(window, selection) };
}

export function triggerState(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerStateSchema>,
) {
  const args = triggerStateSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const { state } = await ctx.readTriggerState(context.window, args.path);
    await context.guardArchive();
    return { path: args.path, ...state, mapMutation: false as const };
  });
}

export function triggerStateSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerStateSetSchema>,
) {
  const args = triggerStateSetSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const before = await ctx.readTriggerState(context.window, args.path);
    if (before.state.stateFingerprint !== args.expectedStateHash)
      throw Error("LIVE_TRIGGER_STATE_CHANGED");
    const field = args.field === "enabled" ? "enabled" : "initiallyOn";
    const previousState = { enabled: before.state.enabled, initiallyOn: before.state.initiallyOn };
    const flags = {
      path: args.path,
      saved: false,
      copiesCreated: 0,
      reopensMap: false,
      retryMutation: false,
    };
    await context.guardArchive();
    if (before.state[field] === args.value)
      return { ...flags, ...before.state, status: "unchanged", mapMutation: false };
    if (!before.state[`${field}Available`]) throw Error("LIVE_TRIGGER_STATE_FIELD_DISABLED");
    try {
      z.object({ submitted: z.literal(true) }).parse(
        await ctx.desktop.command(context.window, 69, {
          unit: before.selection.trigger.handle,
          field: "trigger_state_set",
          expected: args.expectedStateHash,
          value: args.field,
          token: String(args.value),
        }),
      );
      const after = await ctx.readTriggerState(await context.currentWindow(), args.path);
      await context.guardArchive();
      const root = (selection: typeof before.selection) =>
        structuralTree(selection.left.items).map((row, i) =>
          selection.left.items[i].handle === selection.trigger.handle
            ? { ...row, stateImage: 0 }
            : row,
        );
      const expected = { ...previousState, [field]: args.value };
      const verified =
        after.state.enabled === expected.enabled &&
        after.state.initiallyOn === expected.initiallyOn &&
        JSON.stringify(root(before.selection)) === JSON.stringify(root(after.selection)) &&
        JSON.stringify(structuralTree(before.selection.detail.items)) ===
          JSON.stringify(structuralTree(after.selection.detail.items));
      return {
        ...flags,
        ...after.state,
        previousState,
        field: args.field,
        value: args.value,
        status: verified ? "needs_validation" : "verification_failed",
        nativeStateVerified: verified,
      };
    } catch (error) {
      return {
        ...flags,
        status: "unknown",
        error: String(error),
        recovery: "Read the same trigger's original state before any further edit.",
      };
    }
  });
}

export async function nativeUsage(
  ctx: TriggerDefinitionsContext,
  context: DeclarationContext,
  args: z.output<typeof triggerUsageSchema> & { source?: "map" | "dependencies" },
  leafOnly = false,
  historyToken?: string,
) {
  const { window } = context;
  const dependency = args.source === "dependencies";
  const select = async (checkExpected: boolean) => {
    const panel =
      args.member && (await selectMemberGroup(context, { ...args, kind: args.member.view }));
    const root =
      panel?.left ??
      (dependency
        ? await ctx.dependencyDefinitions(context.window, args.expectedTreeHash)
        : await ctx.fullTree(context.window));
    if (checkExpected && args.expectedTreeHash && args.expectedTreeHash !== root.fingerprint)
      throw Error("LIVE_TRIGGER_TREE_CHANGED");
    const owner = panel?.owner ?? declarationPath(root.items, args.path);
    const tree = panel?.detail ?? root;
    if (
      checkExpected &&
      args.member?.expectedDetailHash &&
      args.member.expectedDetailHash !== tree.fingerprint
    )
      throw Error("LIVE_TRIGGER_MEMBER_DETAIL_CHANGED");
    const matches = panel
      ? tree.items.filter(
          (row) =>
            row.parent === panel.group.handle && declarationName(row.text) === args.member?.name,
        )
      : [owner];
    if (matches.length !== 1) throw Error("LIVE_TRIGGER_DECLARATION_MEMBER_NOT_UNIQUE_OR_MISSING");
    const item = matches[0];
    if (leafOnly && (item.parent === "0" || tree.items.some((row) => row.parent === item.handle)))
      throw Error("LIVE_TRIGGER_DECLARATION_DELETE_LEAF_REQUIRED");
    await context.guardArchive();
    z.object({ selectionRequested: z.literal(true) }).parse(
      await ctx.desktop.command(context.window, 55, {
        unit: String(tree.id),
        field: item.handle,
        expected: tree.fingerprint,
      }),
    );
    return { root, owner, tree, item };
  };
  const before = await select(true);
  const identity = args.member
    ? {
        field: "trigger_member_usage",
        unit: `${before.owner.handle}:${before.item.handle}:${before.tree.id}`,
        expected: `${before.root.fingerprint}:${before.tree.fingerprint}`,
      }
    : {
        field: dependency ? "trigger_dependency_usage" : "trigger_usage",
        unit: before.item.handle,
        expected: before.tree.fingerprint,
      };
  const native = nativeTriggerUsage.parse(
    await ctx.desktop.command(window, 50, {
      ...identity,
      value: String(args.offset),
      ...(historyToken && { token: historyToken }),
    }),
  );
  let closed = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    ({ closed } = z.object({ closed: z.boolean() }).parse(
      await ctx.desktop.command(window, 50, {
        field: "trigger_usage_closed",
        unit: native.usageWindowId,
      }),
    ));
    if (closed) break;
    await ctx.pause(100);
  }
  if (!closed) throw Error("LIVE_TRIGGER_USAGE_CLOSE_UNCONFIRMED");
  const name = declarationName(before.item.text);
  const identityRow = native.selection.rows[0];
  const nativeKind =
    args.member &&
    {
      local: "Variable",
      parameter: "Parameter",
      preset_value: "Preset Value",
      record_field: "Variable",
    }[args.member.view];
  const identified = dependency
    ? native.selection.headers[1] === "Name" &&
      (identityRow?.[1] === name || identityRow?.[1] === before.item.text)
    : nativeKind
      ? native.selection.headers[1] === "Name" &&
        identityRow?.[0] === nativeKind &&
        (identityRow[1] === name || identityRow[1] === before.item.text)
      : identityRow?.some((cell) => cell === name || cell === before.item.text);
  if (
    native.selection.count !== 1 ||
    !identified ||
    native.uses.rows.length !== Math.max(0, Math.min(16, native.uses.count - args.offset))
  )
    throw Error("LIVE_TRIGGER_USAGE_RESULTS_UNCONFIRMED");
  context.window = await context.currentWindow();
  // The dependency lookup is read-only. Recheck the whole tree fingerprint
  // without downloading every page of the original library a second time.
  if (dependency)
    await readTriggerTreePage(ctx.desktop, context.window, 18, 0, before.tree.fingerprint);
  const after = dependency ? before : await select(false);
  if (
    !dependency &&
    JSON.stringify(structuralTree(before.root.items)) !==
      JSON.stringify(structuralTree(after.root.items))
  )
    throw Error("LIVE_TRIGGER_USAGE_ROOT_GRAPH_CHANGED");
  if (
    args.member &&
    JSON.stringify(structuralTree(before.tree.items)) !==
      JSON.stringify(structuralTree(after.tree.items))
  )
    throw Error("LIVE_TRIGGER_USAGE_MEMBER_GRAPH_CHANGED");
  await context.guardArchive();
  const next = args.offset + native.uses.rows.length;
  return {
    ...after,
    receipt: {
      kind: "trigger_usage",
      path: args.path,
      source: args.source ?? "map",
      element: native.selection,
      state: native.state,
      ...(args.member && {
        member: args.member.name,
        view: args.member.view,
        detailFingerprint: after.tree.fingerprint,
      }),
      headers: native.uses.headers,
      rows: native.uses.rows,
      total: native.uses.count,
      offset: args.offset,
      nextOffset: next < native.uses.count ? next : null,
      treeFingerprint: after.root.fingerprint,
      mapMutation: native.mapMutation,
    },
  };
}

export function usage(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerUsageLookupSchema>,
  historyToken?: string,
) {
  const args = triggerUsageLookupSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    if (args.path !== undefined)
      return (await ctx.nativeUsage(context, { ...args, path: args.path }, false, historyToken))
        .receipt;
    const query = args.query!;
    const tree =
      args.source === "dependencies"
        ? await ctx.dependencyDefinitions(context.window, args.expectedTreeHash)
        : await readTriggerTreePages(ctx.desktop, context.window, 28, args.expectedTreeHash);
    const hits = searchTriggerTree(tree.items, query, 0, 2);
    if (!hits.total) throw Error("LIVE_TRIGGER_USAGE_NAME_NOT_FOUND: " + query);
    const [first, second] = hits.items;
    const exact = (text: string) => text.replace(/\*$/, "").toLowerCase() === query.toLowerCase();
    if (!first.path || (second && (!exact(first.text) || exact(second.text))))
      throw Error(
        "LIVE_TRIGGER_USAGE_PATH_REQUIRED: inspect live.trigger.tree with the same query and source for matching paths.",
      );
    return (
      await ctx.nativeUsage(
        context,
        { ...args, path: first.path, expectedTreeHash: tree.fingerprint },
        false,
        historyToken,
      )
    ).receipt;
  });
}

export function startupInspect(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerStartupInspectSchema>,
) {
  const args = triggerStartupInspectSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const reference = {
      ...args,
      path: "Built-In/Game/Game Settings/Map Initialization",
      source: "dependencies" as const,
    };
    const { receipt } = await ctx.nativeUsage(context, reference);
    if (receipt.state !== "All" || receipt.headers.join("|") !== "Type|Name|Local|State|Count")
      throw Error("LIVE_TRIGGER_STARTUP_USAGE_FILTER_OR_COLUMNS_CHANGED");
    const tree = await ctx.fullTree(context.window);
    const resolve = startupMapResolver(tree.items);
    const references = receipt.rows.map(([kind, name, local, state, count]) => ({
      kind,
      name,
      local,
      state,
      count,
      mapOwner: kind === "Trigger" ? resolve(name) : null,
    }));
    const paths = [
      ...new Set(references.flatMap((row) => (row.mapOwner?.path ? [row.mapOwner.path] : []))),
    ];
    const flags: StartupTriggerFlags[] = [];
    const scopes: RowFlagScope[] = args.includeNested
      ? paths.map((path) => ({ path, nested: true }))
      : paths;
    const graph = await ctx.nativeGraph(context.window, paths, flags, scopes);
    if (graph.missing.length || flags.length !== paths.length)
      throw Error("LIVE_TRIGGER_STARTUP_OWNER_CHANGED");
    const localTriggers = graph.bodies.map((body, i) => ({
      ...flags[i],
      ...startupBody(body, resolve, args.includeNested),
    }));
    const { receipt: checked } = await ctx.nativeUsage(context, {
      ...reference,
      expectedTreeHash: receipt.treeFingerprint,
    });
    if (
      tree.fingerprint !== (await ctx.fullTree(context.window)).fingerprint ||
      checked.state !== receipt.state ||
      checked.total !== receipt.total ||
      JSON.stringify([checked.headers, checked.rows]) !==
        JSON.stringify([receipt.headers, receipt.rows])
    )
      throw Error("LIVE_TRIGGER_STARTUP_USAGE_CHANGED");
    return {
      kind: "trigger_startup_inspection",
      references,
      localTriggers,
      totalReferences: receipt.total,
      offset: args.offset,
      nextOffset: receipt.nextOffset,
      mapMutation: false,
      saved: false,
    };
  });
}

export function memberDelete(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerMemberDeleteSchema>,
) {
  const args = triggerMemberDeleteSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const {
      root,
      owner,
      tree,
      item,
      receipt: usage,
    } = await ctx.nativeUsage(
      context,
      {
        ...args,
        offset: 0,
        member: { view: args.kind, name: args.name, expectedDetailHash: args.expectedDetailHash },
      },
      true,
    );
    const base = {
      path: args.path,
      kind: args.kind,
      name: args.name,
      saved: false,
      retryMutation: false,
      copiesCreated: 0,
      reopensMap: false,
    };
    if (usage.state !== "All")
      throw Error("LIVE_TRIGGER_DECLARATION_DELETE_USAGE_FILTER_UNCONFIRMED");
    if (usage.total) return { ...base, status: "in_use", usage, mapMutation: false };
    const expected = expectedMemberRemoval(tree.items, item, args.kind);
    const window = await context.currentWindow();
    await context.guardArchive();
    try {
      z.object({ submitted: z.literal(true) }).parse(
        await ctx.desktop.command(window, 69, {
          field: "trigger_member_delete",
          unit: `${owner.handle}:${item.handle}:${tree.id}`,
          expected: `${root.fingerprint}:${tree.fingerprint}`,
        }),
      );
      context.window = await context.currentWindow();
      const after = await selectMemberGroup(context, args);
      await context.guardArchive();
      const verified =
        JSON.stringify(expected) === JSON.stringify(structuralTree(after.detail.items)) &&
        JSON.stringify(structuralTree(root.items)) ===
          JSON.stringify(structuralTree(after.left.items));
      return {
        ...base,
        status: verified ? "needs_validation" : "verification_failed",
        nativeDeclarationVerified: verified,
        dependentReferencesUnverified: true,
        nativeUseCount: usage.total,
        nativeLabel: item.text,
        detailFingerprint: after.detail.fingerprint,
        treeFingerprint: after.left.fingerprint,
      };
    } catch (error) {
      return {
        ...base,
        status: "unknown",
        error: String(error),
        recovery:
          "Inspect the same native member group and any original confirmation dialog before retrying.",
      };
    }
  });
}

export function declarationDelete(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerDeclarationDeleteSchema>,
) {
  const args = triggerDeclarationDeleteSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const {
      tree,
      item,
      receipt: usage,
    } = await ctx.nativeUsage(context, { ...args, offset: 0 }, true);
    const base = {
      path: args.path,
      saved: false,
      retryMutation: false,
      copiesCreated: 0,
      reopensMap: false,
    };
    if (usage.state !== "All")
      throw Error("LIVE_TRIGGER_DECLARATION_DELETE_USAGE_FILTER_UNCONFIRMED");
    if (usage.total) return { ...base, status: "in_use", usage, mapMutation: false };
    const expected = structuralTree(tree.items.filter((row) => row.handle !== item.handle));
    const window = await context.currentWindow();
    await context.guardArchive();
    try {
      z.object({ submitted: z.literal(true) }).parse(
        await ctx.desktop.command(window, 67, {
          unit: "28",
          field: item.handle,
          value: "delete_declaration",
          expected: tree.fingerprint,
        }),
      );
      const after = await ctx.fullTree(await context.currentWindow());
      await context.guardArchive();
      const verified = JSON.stringify(expected) === JSON.stringify(structuralTree(after.items));
      return {
        ...base,
        status: verified ? "needs_validation" : "verification_failed",
        nativeDeclarationVerified: verified,
        dependentReferencesUnverified: true,
        nativeUseCount: usage.total,
        treeFingerprint: after.fingerprint,
      };
    } catch (error) {
      return {
        ...base,
        status: "unknown",
        error: String(error),
        recovery:
          "Inspect the current Trigger Editor and any original confirmation dialog before retrying.",
      };
    }
  });
}

export async function definitionField(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
  field: "Hint Text" | "Grammar Text" | "Options" | "Custom Script Code",
) {
  const selection = await ctx.selectTrigger(window, path, null);
  const rows = selection.detail.items.filter(
    (item) =>
      item.depth === 1 &&
      (field === "Custom Script Code" ? item.text === field : item.text.startsWith(field + ":")),
  );
  if (rows.length !== 1)
    throw Error(
      field === "Hint Text"
        ? "LIVE_TRIGGER_HINT_REQUIRED"
        : field === "Grammar Text"
          ? "LIVE_TRIGGER_GRAMMAR_REQUIRED"
          : "LIVE_TRIGGER_SCRIPT_REQUIRED",
    );
  const row = rows[0];
  z.object({ selectionRequested: z.literal(true) }).parse(
    await ctx.desktop.command(window, 55, {
      unit: "134",
      field: row.handle,
      expected: selection.detail.fingerprint,
    }),
  );
  const identity = { unit: selection.trigger.handle, value: row.handle };
  const expected = selection.left.fingerprint + ":" + selection.detail.fingerprint;
  return { selection, row, identity, expected };
}

export async function nativeHint(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const pane = await ctx.definitionField(window, path, "Hint Text");
  const hint = nativeTriggerHint.parse(
    await ctx.desktop.command(window, 50, {
      ...pane.identity,
      field: "trigger_hint_read",
      expected: pane.expected,
    }),
  );
  if (hint.nativeLabel !== pane.row.text) throw Error("LIVE_TRIGGER_HINT_SELECTION_CHANGED");
  return { ...pane, hint };
}

export async function nativeGrammar(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const pane = await ctx.definitionField(window, path, "Grammar Text");
  const grammar = nativeTriggerGrammar.parse(
    await ctx.desktop.command(window, 50, {
      ...pane.identity,
      field: "trigger_grammar_read",
      expected: pane.expected,
    }),
  );
  if (grammar.nativeLabel !== pane.row.text) throw Error("LIVE_TRIGGER_GRAMMAR_SELECTION_CHANGED");
  return { ...pane, grammar };
}

export function hint(ctx: TriggerDefinitionsContext, input: z.input<typeof triggerHintSchema>) {
  const args = triggerHintSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const { hint } = await ctx.nativeHint(context.window, args.path);
    await context.guardArchive();
    return { path: args.path, ...hint, mapMutation: false as const };
  });
}

export function hintSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerHintSetSchema>,
  historyToken?: string,
) {
  const args = triggerHintSetSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const before = await ctx.nativeHint(context.window, args.path);
    if (before.hint.hintFingerprint !== args.expectedHintHash)
      throw Error("LIVE_TRIGGER_HINT_CHANGED");
    const base = {
      path: args.path,
      previousText: before.hint.text,
      saved: false,
      retryMutation: false,
    };
    await context.guardArchive();
    if (before.hint.text === args.text)
      return { ...base, ...before.hint, status: "unchanged", mapMutation: false as const };
    try {
      const mutation = z
        .object({
          status: z.literal("submitted"),
          nativeHistoryUnchanged: z.literal(true).optional(),
        })
        .parse(
          await ctx.desktop.command(context.window, 69, {
            ...before.identity,
            field: "trigger_hint_set",
            expected: before.hint.hintFingerprint,
            payload: args.text,
            token: historyToken,
          }),
        );
      const after = await ctx.nativeHint(await context.currentWindow(), args.path);
      await context.guardArchive();
      const withoutHint = (state: typeof before) =>
        structuralTree(state.selection.detail.items).map((row, index) =>
          state.selection.detail.items[index] === state.row ? { ...row, text: "" } : row,
        );
      const verified =
        (!historyToken || mutation.nativeHistoryUnchanged === true) &&
        after.hint.text === args.text &&
        after.hint.nativeLabel === `Hint Text: ${args.text || "(None)"}` &&
        JSON.stringify(withoutHint(before)) === JSON.stringify(withoutHint(after)) &&
        JSON.stringify(structuralTree(before.selection.left.items)) ===
          JSON.stringify(structuralTree(after.selection.left.items));
      return {
        ...base,
        ...after.hint,
        ...mutation,
        status: verified ? "applied" : "verification_failed",
        nativeHintVerified: verified,
      };
    } catch (error) {
      return {
        ...base,
        status: "unknown",
        error: String(error),
        recovery: "Read the same hint before any further edit.",
      };
    }
  });
}

export function grammar(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerGrammarSchema>,
) {
  const args = triggerGrammarSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const { grammar } = await ctx.nativeGrammar(context.window, args.path);
    await context.guardArchive();
    return { path: args.path, ...grammar, mapMutation: false as const };
  });
}

export function grammarSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerGrammarSetSchema>,
  history?: { token: string; paths?: readonly string[] },
) {
  const args = triggerGrammarSetSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const before = await ctx.nativeGrammar(context.window, args.path);
    if (before.grammar.grammarFingerprint !== args.expectedGrammarHash)
      throw Error("LIVE_TRIGGER_GRAMMAR_CHANGED");
    const base = {
      path: args.path,
      previousText: before.grammar.text,
      previousUseDefault: before.grammar.useDefault,
      saved: false,
      retryMutation: false,
    };
    await context.guardArchive();
    if (
      before.grammar.useDefault === args.useDefault &&
      (args.useDefault || before.grammar.text === args.text)
    )
      return { ...base, ...before.grammar, status: "unchanged", mapMutation: false as const };
    if (!args.useDefault) {
      const { items } = before.selection.detail;
      const parameters = items.filter((item) => item.depth === 1 && item.text === "Parameters");
      if (parameters.length !== 1) throw Error("LIVE_TRIGGER_GRAMMAR_PARAMETERS_UNCONFIRMED");
      const slots = (text: string) =>
        new Set([...text.matchAll(/~([^~\r\n]+)~/g)].map((match) => match[1]));
      const currentSlots = slots(before.grammar.text),
        requestedSlots = slots(args.text);
      const parameterCount = items.filter((item) => item.parent === parameters[0].handle).length;
      if (
        currentSlots.size !== parameterCount ||
        requestedSlots.size !== currentSlots.size ||
        [...currentSlots].some((slot) => !requestedSlots.has(slot)) ||
        args.text.replace(/~[^~\r\n]+~/g, "").includes("~")
      )
        throw Error("LIVE_TRIGGER_GRAMMAR_PARAMETERS_CHANGED");
    }
    try {
      let current = before;
      const update = async (
        field: "trigger_grammar_mode" | "trigger_grammar_text",
        payload: string,
      ) => {
        const window = await context.currentWindow();
        const token = field === "trigger_grammar_text" ? history?.token : undefined;
        const changed = z
          .object({
            status: z.literal("submitted"),
            nativeHistoryUnchanged: z.literal(true).optional(),
          })
          .parse(
            await ctx.desktop.command(window, 69, {
              ...current.identity,
              field,
              expected: current.grammar.grammarFingerprint,
              payload,
              token,
            }),
          );
        if (token && changed.nativeHistoryUnchanged !== true)
          throw Error("LIVE_TRIGGER_GRAMMAR_NATIVE_HISTORY_CHANGED");
        current = await ctx.nativeGrammar(await context.currentWindow(), args.path);
        await context.guardArchive();
      };
      const modeChanged = before.grammar.useDefault !== args.useDefault;
      const historyText = triggerHintSetSchema.shape.text.min(1);
      if (
        history &&
        !args.useDefault &&
        before.grammar.text !== args.text &&
        !historyText.safeParse(before.grammar.text).success
      )
        throw Error("LIVE_TRIGGER_GRAMMAR_HISTORY_VALUE_UNSUPPORTED");
      if (modeChanged) {
        await update("trigger_grammar_mode", args.useDefault ? "1" : "0");
        if (current.grammar.useDefault !== args.useDefault)
          throw Error("LIVE_TRIGGER_GRAMMAR_MODE_UNCONFIRMED");
      }
      const modeState = current.grammar;
      const textChanged = !args.useDefault && modeState.text !== args.text;
      let modeGraph: Graph | undefined;
      if (history?.paths && modeChanged && textChanged) {
        if (!historyText.safeParse(modeState.text).success)
          throw Error("LIVE_TRIGGER_GRAMMAR_HISTORY_VALUE_UNSUPPORTED");
        const window = await context.currentWindow();
        modeGraph = await ctx.nativeGraph(window, history.paths);
        current = await ctx.nativeGrammar(window, args.path);
        if (current.grammar.grammarFingerprint !== modeState.grammarFingerprint)
          throw Error("LIVE_TRIGGER_GRAMMAR_CHANGED");
      }
      if (!args.useDefault && textChanged) await update("trigger_grammar_text", args.text);
      const withoutGrammar = (state: typeof before) =>
        structuralTree(state.selection.detail.items).map((row, index) =>
          state.selection.detail.items[index] === state.row ? { ...row, text: "" } : row,
        );
      const verified =
        current.grammar.useDefault === args.useDefault &&
        (args.useDefault || current.grammar.text === args.text) &&
        JSON.stringify(withoutGrammar(before)) === JSON.stringify(withoutGrammar(current)) &&
        JSON.stringify(structuralTree(before.selection.left.items)) ===
          JSON.stringify(structuralTree(current.selection.left.items));
      return {
        ...base,
        ...current.grammar,
        status: verified ? "applied" : "verification_failed",
        nativeGrammarVerified: verified,
        ...(history && {
          grammarHistory: {
            modeChanged,
            textChanged,
            ...(modeGraph && {
              modeState: { text: modeState.text, useDefault: modeState.useDefault },
              modeGraph,
            }),
          },
        }),
      };
    } catch (error) {
      return {
        ...base,
        status: "unknown",
        error: String(error),
        recovery: "Read the same grammar before any further edit.",
      };
    }
  });
}

export async function readScriptMode(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const pane = await ctx.definitionField(window, path, "Options");
  const mode = nativeScriptMode.parse(
    await ctx.desktop.command(window, 50, {
      ...pane.identity,
      field: "trigger_script_mode_read",
      expected: pane.expected,
    }),
  );
  return { ...pane, mode };
}

export async function readScriptCode(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const pane = await ctx.definitionField(window, path, "Custom Script Code");
  const script = nativeScriptCode.parse(
    await ctx.desktop.command(window, 50, {
      ...pane.identity,
      field: "trigger_script_read",
      expected: pane.expected,
    }),
  );
  return { ...pane, script };
}

export async function readScript(
  ctx: TriggerDefinitionsContext,
  window: EditorWindow,
  path: string,
) {
  const { mode } = await ctx.readScriptMode(window, path);
  const pane = await ctx.readScriptCode(window, path);
  return {
    ...pane,
    enabled: mode.enabled,
    scriptFingerprint: mode.fingerprint + ":" + pane.script.fingerprint,
  };
}

export function customScript(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerCustomScriptSchema>,
) {
  const args = triggerCustomScriptSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    const current = await ctx.readScript(context.window, args.path);
    await context.guardArchive();
    return {
      path: args.path,
      code: current.script.code,
      enabled: current.enabled,
      scriptFingerprint: current.scriptFingerprint,
      pendingNativeBuffer: current.script.modified,
      mapMutation: false as const,
    };
  });
}

export function customScriptSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerCustomScriptSetSchema>,
  historyPaths?: readonly string[],
) {
  const args = triggerCustomScriptSetSchema.parse(input);
  return ctx.declarationOperation(args, async (context) => {
    let before = await ctx.readScript(context.window, args.path);
    if (before.scriptFingerprint !== args.expectedScriptHash)
      throw Error("LIVE_TRIGGER_SCRIPT_CHANGED");
    const code = args.code ?? before.script.code;
    const enabled = args.enabled ?? before.enabled;
    const codeChanged = code !== before.script.code,
      modeChanged = enabled !== before.enabled;
    const base = { path: args.path, saved: false, retryMutation: false };
    await context.guardArchive();
    if (!codeChanged && !modeChanged)
      return {
        ...base,
        status: "unchanged",
        code,
        enabled,
        scriptFingerprint: before.scriptFingerprint,
        mapMutation: false,
      };
    if (before.script.modified) throw Error("LIVE_TRIGGER_SCRIPT_MANUAL_BUFFER");
    if (historyPaths && codeChanged && !before.enabled)
      throw Error("LIVE_TRIGGER_SCRIPT_HISTORY_REQUIRES_ACTIVE_IMPLEMENTATION");
    const watchedOwners = new Set(
      historyPaths?.filter((path) => path !== args.path).map((path) => path.split("/").at(-1)),
    );
    const readCallers = async () => {
      try {
        const { receipt } = await ctx.nativeUsage(context, { ...args, offset: 0 });
        if (
          receipt.state !== "All" ||
          receipt.nextOffset !== null ||
          receipt.headers.join("|") !== "Type|Name|Local|State|Count"
        )
          return [];
        return receipt.rows
          .filter(
            ([kind, owner, , , count]) =>
              watchedOwners.has(owner) &&
              (kind === "Trigger" || kind === "Function") &&
              count === "1",
          )
          .map(([, owner, caption]) => ({ owner, caption }));
      } catch (error) {
        if (!String(error).includes('"LIVE_TRIGGER_USAGE_UNAVAILABLE"')) throw error;
        return [];
      }
    };
    try {
      const checkCallers = modeChanged && watchedOwners.size > 0;
      const previousCallers = checkCallers ? await readCallers() : [];
      if (checkCallers) {
        const current = await ctx.readScript(await context.currentWindow(), args.path);
        if (current.scriptFingerprint !== before.scriptFingerprint || current.script.modified)
          throw Error("LIVE_TRIGGER_SCRIPT_CHANGED");
        before = current;
      }
      if (codeChanged) {
        z.object({ status: z.literal("submitted"), originalDocumentDirty: z.literal(true) }).parse(
          await ctx.desktop.command(await context.currentWindow(), 69, {
            ...before.identity,
            field: "trigger_script_set",
            expected: before.script.fingerprint,
            payload: code,
          }),
        );
      }
      const codeGraph =
        historyPaths && codeChanged && modeChanged
          ? await ctx.nativeGraph(await context.currentWindow(), historyPaths)
          : undefined;
      if (modeChanged) {
        const window = await context.currentWindow();
        const current = await ctx.readScriptMode(window, args.path);
        if (current.mode.enabled !== before.enabled)
          throw Error("LIVE_TRIGGER_SCRIPT_MODE_CHANGED");
        z.object({ status: z.literal("submitted") }).parse(
          await ctx.desktop.command(window, 69, {
            ...current.identity,
            field: "trigger_script_mode",
            expected: current.mode.fingerprint,
            payload: enabled ? "1" : "0",
          }),
        );
      }
      const after = await ctx.readScript(await context.currentWindow(), args.path);
      await context.guardArchive();
      const metadata = (state: typeof before) =>
        state.selection.detail.items
          .filter(
            (row) =>
              row.depth === 1 &&
              !row.text.startsWith("Options:") &&
              !["Local Variables", "Actions"].includes(row.text),
          )
          .map((row) => row.text);
      const structure = (state: typeof before) => structuralTree(state.selection.detail.items);
      const verified =
        after.enabled === enabled &&
        after.script.code === code &&
        !after.script.modified &&
        JSON.stringify(structuralTree(before.selection.left.items)) ===
          JSON.stringify(structuralTree(after.selection.left.items)) &&
        (modeChanged
          ? JSON.stringify(metadata(before)) === JSON.stringify(metadata(after))
          : JSON.stringify(structure(before)) === JSON.stringify(structure(after)));
      const currentCallers = verified && previousCallers.length ? await readCallers() : [];
      return {
        ...base,
        status: verified ? "needs_validation" : "verification_failed",
        nativeScriptVerified: verified,
        code: after.script.code,
        enabled: after.enabled,
        scriptFingerprint: after.scriptFingerprint,
        compilationRequired: true,
        ...(historyPaths && {
          scriptHistory: {
            previousCode: before.script.code,
            previousEnabled: before.enabled,
            codeGraph,
            previousCallers,
            currentCallers,
          },
        }),
      };
    } catch (error) {
      return {
        ...base,
        status: "unknown",
        error: String(error),
        recovery:
          "Read the same custom script and current editor state before making another edit.",
      };
    }
  });
}

export function declaration(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerDeclarationSchema>,
) {
  const a = triggerDeclarationSchema.parse(input);
  return ctx.declarationOperation(a, (c) => readDeclaration(c, a));
}

export function declarationSet(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerDeclarationSetSchema>,
) {
  const a = triggerDeclarationSetSchema.parse(input);
  return ctx.declarationOperation(a, (c) => setDeclaration(c, a));
}

export function executeNewDeclaration(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerNewDeclarationSchema>,
) {
  const a = triggerNewDeclarationSchema.parse(input);
  return ctx.declarationOperation(a, (c) => newDeclaration(c, a));
}

export function memberCreate(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerMemberCreateSchema>,
) {
  const a = triggerMemberCreateSchema.parse(input);
  return ctx.declarationOperation(a, (c) => createTriggerMember(c, a));
}

export function memberList(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerMemberListSchema>,
) {
  const a = triggerMemberListSchema.parse(input);
  return ctx.declarationOperation(a, (c) => listTriggerMembers(c, a));
}

export function declarationRename(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerDeclarationRenameSchema>,
) {
  const a = triggerDeclarationRenameSchema.parse(input);
  return ctx.declarationOperation(a, (c) => renameDeclaration(c, a));
}

export function memberVerify(
  ctx: TriggerDefinitionsContext,
  input: z.input<typeof triggerMemberVerifySchema>,
) {
  const a = triggerMemberVerifySchema.parse(input);
  return ctx.declarationOperation(a, (c) => verifyTriggerMember(c, a));
}
