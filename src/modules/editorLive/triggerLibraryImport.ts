// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import { directoryManifest } from "../../archive/archiveAdapter.js";
import { collectGuiValues } from "../trigger/authoring.js";
import { nativeGuiProfile } from "../trigger/nativeProfile.js";
import { triggerPlanSchema } from "../trigger/schemas.js";
import { ComponentTransfer } from "./componentTransfer.js";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import { captureTriggerCatalog } from "./triggerCatalog.js";
import { resolveTriggerContext } from "./triggerContext.js";
import {
  PreparedLibrary,
  Tree,
  TriggerLibraryHistoryCapture,
  digest,
  label,
  toolValue,
  triggerCatalogSchema,
  triggerCreateSchema,
  triggerPrepareSchema,
  triggerVerifySchema,
} from "./triggerContracts.js";
import { createTriggerLibrary, libraryLimit, triggerLibrarySignature } from "./triggerLibrary.js";
import type { TriggerSession } from "./triggerSession.js";
export type TriggerLibraryImportContext = {
  readonly applyImpl: TriggerSession["applyImpl"];
  readonly archive: TriggerSession["archive"];
  readonly desktop: TriggerSession["desktop"];
  readonly factory: TriggerSession["factory"];
  readonly nativeGraph: TriggerSession["nativeGraph"];
  readonly pause: TriggerSession["pause"];
  readonly plans: TriggerSession["plans"];
  readonly prepareImpl: TriggerSession["prepareImpl"];
  readonly readImportedLibrary: TriggerSession["readImportedLibrary"];
  readonly restoreImportedLibrary: TriggerSession["restoreImportedLibrary"];
  readonly roots: TriggerSession["roots"];
  readonly run: TriggerSession["run"];
  readonly window: TriggerSession["window"];
  readonly workspace: TriggerSession["workspace"];
};

export async function create(
  ctx: TriggerLibraryImportContext,
  input: z.input<typeof triggerCreateSchema>,
  captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
) {
  const args = triggerCreateSchema.parse(input);
  const plan =
    args.plan ??
    triggerPlanSchema.parse({
      ...(args.trigger && {
        create: { identifier: args.trigger.name, folder: args.trigger.folder },
        calls: [
          ...args.trigger.events.map((call) => ({ kind: "Event", ...call })),
          ...args.trigger.conditions.map((call) => ({ kind: "Condition", ...call })),
          ...args.trigger.actions.map((call) => ({ kind: "Action", ...call })),
        ],
      }),
      functions: args.definitions,
    });
  return ctx.run(async () => {
    const started = performance.now();
    const archive = await ctx.archive(args.archive);
    const window = await resolveTriggerContext(
      ctx.desktop,
      { archive: archive.archive, windowId: args.windowId },
      ctx.pause,
    );
    const contextReady = performance.now();
    const prepared = await ctx.prepareImpl(
      {
        archive: archive.archive,
        windowId: window.windowId,
        name: args.name,
        plan,
      },
      { archive, window },
    );
    const preparedAt = performance.now();
    const applied = await ctx.applyImpl(prepared.planId, captureHistory);
    const finished = performance.now();
    return {
      ...applied,
      timingMs: {
        context: Math.round(contextReady - started),
        prepare: Math.round(preparedAt - contextReady),
        apply: Math.round(finished - preparedAt),
        total: Math.round(finished - started),
      },
      planId: prepared.planId,
      sourceWindowId: args.windowId,
      windowId: window.windowId,
      archive: archive.archive,
    };
  });
}

export async function catalog(
  ctx: TriggerLibraryImportContext,
  input: z.input<typeof triggerCatalogSchema>,
) {
  const args = triggerCatalogSchema.parse(input);
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive);
    const captured = await captureTriggerCatalog(
      ctx.desktop,
      { archive: archive.archive, windowId: args.windowId },
      args.references,
      ctx.pause,
      args.includeMissing,
    );
    return {
      references: captured.identities,
      catalogRevision: captured.revision,
      catalogReferenceCount: captured.identities.length,
      nativeCatalogVerified: captured.missing.length === 0,
      ...(args.includeMissing && { missing: captured.missing }),
      scope: captured.scope,
      archive: archive.archive,
      windowId: captured.windowId,
      mapMutation: false,
      copiesCreated: 0,
      reopensMap: false,
    };
  });
}

export async function prepare(
  ctx: TriggerLibraryImportContext,
  input: z.input<typeof triggerPrepareSchema>,
) {
  return ctx.run(() => ctx.prepareImpl(input));
}

export async function prepareImpl(
  ctx: TriggerLibraryImportContext,
  input: z.input<typeof triggerPrepareSchema>,
  bound?: { archive: { archive: string; sha256: string }; window: EditorWindow },
) {
  const started = performance.now();
  for (const [id, plan] of ctx.plans) if (plan.expires <= Date.now()) ctx.plans.delete(id);
  if (ctx.plans.size >= 4) throw Error("LIVE_TRIGGER_PREPARED_LIMIT");
  const args = triggerPrepareSchema.parse(input),
    factory = ctx.factory();
  if (!factory) throw Error("LIVE_TRIGGER_GENERATOR_UNAVAILABLE");
  const archive = bound?.archive ?? (await ctx.archive(args.archive));
  const target = { archive: archive.archive, windowId: args.windowId };
  const w = bound?.window ?? (await ctx.window(target));
  const roots = await withEditorLease(w, () => ctx.roots(w));
  if (roots.items.some((n) => label(n.text) === args.name)) throw Error("LIVE_TRIGGER_NAME_EXISTS");
  let planText: string;
  if (args.planFile !== undefined) {
    const raw = await ctx.workspace.readRaw(args.planFile);
    if (!raw.exists || raw.staged) throw Error("LIVE_TRIGGER_SAVED_PLAN_REQUIRED");
    planText = raw.text;
  } else planText = JSON.stringify(args.plan);
  if (Buffer.byteLength(planText) > libraryLimit) throw Error("LIVE_TRIGGER_PLAN_BYTE_LIMIT");
  const parsed: unknown = JSON.parse(planText, (_key, value: unknown) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("kind" in value) ||
      value.kind !== "text" ||
      !("value" in value) ||
      typeof value.value !== "string" ||
      Object.keys(value).length !== 2
    )
      return value;
    // The native library can carry the string argument directly. A text key
    // would require a separate TriggerStrings resource at the destination.
    return {
      kind: "call",
      function: "StringToText",
      args: { val: { kind: "literal", type: "string", value: value.value } },
    };
  });
  const requests = z
    .array(triggerPlanSchema)
    .min(1)
    .max(100)
    .parse(Array.isArray(parsed) ? parsed : [parsed]);
  if (
    requests.some((r) => r.stringFiles?.length) ||
    /"translations"\s*:|"objectId"\s*:/.test(planText)
  )
    throw Error("LIVE_TRIGGER_EXTERNAL_CONTEXT_UNSUPPORTED");
  // Resolve only the referenced Game Links against this live document. The
  // generator must not mistake last-saved Data for unsaved Editor contents.
  const links = requests
    .flatMap((r) => collectGuiValues(r))
    .filter((v) => v.kind === "gamelink") as Array<{ domain: string; id: string }>;
  const uniqueLinks = [
    ...new Map(
      links.map((v) => [JSON.stringify([v.domain, v.id]), { domain: v.domain, id: v.id }]),
    ).values(),
  ];
  const catalog = uniqueLinks.length
    ? await captureTriggerCatalog(ctx.desktop, target, uniqueLinks, ctx.pause)
    : undefined;
  const validatedAt = performance.now();
  const id = randomUUID(),
    root = path.join(ctx.workspace.root, ".sc2mcp-output/editor-live/triggers", id, "Components");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "Triggers"), "<TriggerData><Root/></TriggerData>", {
    flag: "wx",
  });
  const stringsFile = "enUS.SC2Data/LocalizedData/TriggerStrings.txt";
  const libraryRequests = requests.map((request) => ({
    ...request,
    stringFiles: [stringsFile],
  }));
  // Stage the generated graph in the private workspace. The source and
  // readback libraries are the disk evidence for the original Editor import.
  const runtime = await factory(root, "trigger-library");
  const runtimeReadyAt = performance.now();
  try {
    if (catalog) {
      if (!runtime.bindTriggerCatalog) throw Error("LIVE_TRIGGER_CATALOG_BINDING_UNAVAILABLE");
      runtime.bindTriggerCatalog(catalog.context);
    }
    const generated = toolValue(
      await runtime.call("trigger.author", {
        request: libraryRequests.length === 1 ? libraryRequests[0] : libraryRequests,
        mode: "stage",
      }),
    );
    if (generated.accepted !== true) throw Error("LIVE_TRIGGER_GENERATOR_FAILED");
    const authoredAt = performance.now();
    const drafts = runtime.workspace.draftFiles();
    if (!drafts.includes("Triggers") || runtime.workspace.binary.draftFiles().length)
      throw Error("LIVE_TRIGGER_INCOMPLETE_GROUP");
    if (
      drafts.some((file) => file !== "Triggers" && file !== stringsFile) ||
      (await directoryManifest(root)).some((file) => file.file !== "Triggers")
    )
      throw Error("LIVE_TRIGGER_EXTRA_COMPONENT");
    const [graph, labels] = await Promise.all([
      runtime.workspace.readRaw("Triggers"),
      runtime.workspace.readRaw(stringsFile),
    ]);
    const xml = graph.text;
    const strings = labels.text;
    const source = createTriggerLibrary(xml, strings, args.name);
    const file = path.join(path.dirname(root), "Prepared.SC2Lib");
    await fs.writeFile(file, source, { flag: "wx" });
    const profile = nativeGuiProfile(xml);
    ctx.plans.set(id, {
      target,
      window: w,
      archiveSha256: archive.sha256,
      roots,
      source,
      name: args.name,
      root,
      expires: Date.now() + 600000,
      nativeProfile: profile,
      catalog: catalog ? { identities: catalog.identities, revision: catalog.revision } : undefined,
    });
    return {
      status: "prepared",
      timingMs: {
        validate: Math.round(validatedAt - started),
        setup: Math.round(runtimeReadyAt - validatedAt),
        author: Math.round(authoredAt - runtimeReadyAt),
        serialize: Math.round(performance.now() - authoredAt),
      },
      planId: id,
      name: args.name,
      file,
      bytes: Buffer.byteLength(source),
      sha256: digest(source),
      nativeProfile: profile,
      catalogReferenceCount: catalog?.identities.length ?? 0,
      catalogRevision: catalog?.revision,
      copiesCreated: 0,
      mapMutation: false,
      saved: false,
    };
  } finally {
    await runtime.close();
  }
}

export async function apply(ctx: TriggerLibraryImportContext, planId: string) {
  return ctx.run(() => ctx.applyImpl(planId));
}

export async function applyImpl(
  ctx: TriggerLibraryImportContext,
  planId: string,
  captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
) {
  const id = z.string().uuid().parse(planId),
    p = ctx.plans.get(id);
  if (!p || p.expires <= Date.now()) throw Error("LIVE_TRIGGER_PLAN_EXPIRED");
  const w = await ctx.window(p.target, p.window);
  if (p.catalog) {
    // Data can change after preparation without changing the archive or
    // trigger roots, so its identity snapshot needs a separate stale guard.
    const current = await captureTriggerCatalog(
      ctx.desktop,
      p.target,
      p.catalog.identities,
      ctx.pause,
    );
    if (current.revision !== p.catalog.revision) throw Error("LIVE_TRIGGER_CATALOG_STALE");
  }
  return withEditorLease(w, async () => {
    if (
      (await ctx.archive(p.target.archive)).sha256 !== p.archiveSha256 ||
      (await ctx.roots(w)).fingerprint !== p.roots.fingerprint
    )
      throw Error("LIVE_TRIGGER_PLAN_STALE");
    const before = captureHistory && (await ctx.nativeGraph(w, []));
    ctx.plans.delete(id); // Consume before native submission. Never replay import.
    const receipt = {
      name: p.name,
      root: p.root,
      copiesCreated: 0,
      reopensMap: false,
      saved: false,
      retryMutation: false,
      nativeProfile: p.nativeProfile,
      catalogReferenceCount: p.catalog?.identities.length ?? 0,
      nativeCatalogVerified: p.catalog ? true : undefined,
    };
    try {
      const transfer = new ComponentTransfer(ctx.desktop);
      await transfer.library(w, p.source);
      const readback = await ctx.readImportedLibrary(p, w, transfer);
      await fs.writeFile(path.join(path.dirname(p.root), "Native.SC2Lib"), readback.source, {
        flag: "wx",
      });
      const verified = readback.verified;
      const unchanged = (await ctx.archive(p.target.archive)).sha256 === p.archiveSha256;
      let historyError: string | undefined;
      if (captureHistory && before && verified && unchanged) {
        try {
          const after = await ctx.nativeGraph(readback.window, []);
          captureHistory({
            name: p.name,
            target: p.target,
            window: readback.window,
            sha256: p.archiveSha256,
            before,
            after,
            restore: (token) => ctx.restoreImportedLibrary(p, token),
          });
        } catch (error) {
          historyError = String(error);
        }
      }
      return {
        status: verified && unchanged ? "applied" : "verification_failed",
        ...(historyError && { groupedHistory: { status: "inactive", error: historyError } }),
        ...receipt,
        nativeLibraryVerified: verified,
        existingRootLabelsVerified: true,
        archiveUnchanged: unchanged,
        nativeCompileVerified: false,
        visualVerified: false,
      };
    } catch (error) {
      return {
        status: "unknown",
        ...receipt,
        error: String(error),
        recovery:
          "Inspect this same document/library/dialog; do not repeat import, replace the archive or reopen the map",
      };
    }
  });
}

export async function readImportedLibrary(
  ctx: TriggerLibraryImportContext,
  plan: PreparedLibrary,
  window: EditorWindow,
  transfer: ComponentTransfer,
  token?: string,
) {
  const fresh = await ctx.window(plan.target, window);
  const roots = await ctx.roots(fresh);
  const added = roots.items.filter((row) => label(row.text) === plan.name);
  const original = plan.roots.items.map((row) => label(row.text)).sort();
  const retained = roots.items
    .map((row) => label(row.text))
    .filter((name) => name !== plan.name)
    .sort();
  if (added.length !== 1 || JSON.stringify(original) !== JSON.stringify(retained))
    throw Error("LIVE_TRIGGER_ROOT_READBACK_FAILED");
  z.object({ selectionRequested: z.literal(true) }).parse(
    await ctx.desktop.command(fresh, 55, {
      unit: "28",
      field: added[0].handle,
      expected: roots.fingerprint,
      value: "roots",
    }),
  );
  const exported = await transfer.library(fresh, undefined, token);
  if (!exported.source) throw Error("LIVE_TRIGGER_REEXPORT_UNCONFIRMED");
  return {
    window: fresh,
    source: exported.source,
    verified: triggerLibrarySignature(exported.source) === triggerLibrarySignature(plan.source),
  };
}

export function restoreImportedLibrary(
  ctx: TriggerLibraryImportContext,
  plan: PreparedLibrary,
  token: string,
) {
  return ctx.run(async () => {
    const window = await ctx.window(plan.target, plan.window);
    if (plan.catalog) {
      const current = await captureTriggerCatalog(
        ctx.desktop,
        plan.target,
        plan.catalog.identities,
        ctx.pause,
      );
      if (current.revision !== plan.catalog.revision) throw Error("LIVE_TRIGGER_CATALOG_STALE");
    }
    await withEditorLease(window, async () => {
      const roots = await ctx.roots(window);
      const names = (tree: Tree) => tree.items.map((row) => label(row.text)).sort();
      if (
        (await ctx.archive(plan.target.archive)).sha256 !== plan.archiveSha256 ||
        JSON.stringify(names(roots)) !== JSON.stringify(names(plan.roots))
      )
        throw Error("LIVE_TRIGGER_LIBRARY_REPLAY_CONTEXT_CHANGED");
      z.object({ status: z.literal("submitted") }).parse(
        await ctx.desktop.command(window, 113, { field: "library_replay", token }),
      );
      const transfer = new ComponentTransfer(ctx.desktop);
      await transfer.library(window, plan.source, token);
      const result = await ctx.readImportedLibrary(plan, window, transfer, token);
      if (
        !result.verified ||
        (await ctx.archive(plan.target.archive)).sha256 !== plan.archiveSha256
      )
        throw Error("LIVE_TRIGGER_LIBRARY_REPLAY_UNVERIFIED");
    });
  });
}

export async function verify(
  ctx: TriggerLibraryImportContext,
  input: z.infer<typeof triggerVerifySchema>,
) {
  return ctx.run(async () => {
    const args = triggerVerifySchema.parse(input),
      archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    const expected = await ctx.workspace.readRaw(args.expectedFile);
    if (!expected.exists || expected.staged) throw Error("LIVE_TRIGGER_SAVED_LIBRARY_REQUIRED");
    const signature = triggerLibrarySignature(expected.text);
    return withEditorLease(w, async () => {
      const roots = await ctx.roots(w),
        candidates = roots.items.filter((n) => label(n.text) === args.name);
      if (candidates.length !== 1) throw Error("LIVE_TRIGGER_LIBRARY_AMBIGUOUS");
      z.object({ selectionRequested: z.literal(true) }).parse(
        await ctx.desktop.command(w, 55, {
          unit: "28",
          field: candidates[0].handle,
          expected: roots.fingerprint,
          value: "roots",
        }),
      );
      const exported = await new ComponentTransfer(ctx.desktop).library(w);
      if (!exported.source) throw Error("LIVE_TRIGGER_REEXPORT_UNCONFIRMED");
      const verified = triggerLibrarySignature(exported.source) === signature;
      return {
        status: verified ? "verified" : "verification_failed",
        nativeLibraryVerified: verified,
        file: exported.file,
        name: args.name,
        nativeCompileVerified: false,
        mapMutation: false,
        saved: false,
        copiesCreated: 0,
        retryMutation: false,
      };
    });
  });
}

export function release(ctx: TriggerLibraryImportContext, id: string) {
  ctx.plans.delete(z.string().uuid().parse(id));
  return { released: true, mapMutation: false };
}
