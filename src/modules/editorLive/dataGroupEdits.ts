// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { inspectArchive } from "../../archive/archiveAdapter.js";
import type { GuiCatalogIdentity } from "../trigger/catalogContext.js";
import {
  appendDataXml,
  checkDistinctGroupCatalogs,
  checkFogSpeedChanges,
  dataGroupRecoverSchema,
  dataGroupSchema,
  dataGroupStepSchema,
  dataModelChanges,
  dataTarget,
  dataXmlSignature,
  digest,
  editsByDataspace,
  GroupEdit,
  groupScope,
  groupTarget,
  includesAnchor,
  isEmptyDataCatalog,
  newDataTimeline,
  parseDataCatalog,
  PreparedGroupCatalog,
  requireCatalogRecord,
  retainedCatalogOwner,
  Snapshot,
  Target,
  unitXmlTransitionError,
} from "./dataContracts.js";
import {
  dataComponent,
  dataGroupJournal,
  nativeDataAnchorType,
  timelineCatalogs,
  transitionGroup,
  type DataGroup,
} from "./dataGroupJournal.js";
import type { DataSession } from "./dataSession.js";
import { withEditorSequenceLease } from "./editorLease.js";
import { findLiveCatalogEntry, liveCatalogReferenceLimit } from "./triggerCatalog.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
export type DataGroupEditsContext = {
  readonly archive: DataSession["archive"];
  readonly currentTimeline: DataSession["currentTimeline"];
  readonly desktop: DataSession["desktop"];
  readonly groupFrame: DataSession["groupFrame"];
  readonly groupSnapshot: DataSession["groupSnapshot"];
  readonly groupStates: DataSession["groupStates"];
  readonly groupTickets: DataSession["groupTickets"];
  readonly groupUnitAbilityContext: DataSession["groupUnitAbilityContext"];
  readonly groupUnitAbilitySide: DataSession["groupUnitAbilitySide"];
  readonly moveGroup: DataSession["moveGroup"];
  readonly pause: DataSession["pause"];
  readonly prepareAuthor: DataSession["prepareAuthor"];
  readonly prepareGroupCatalog: DataSession["prepareGroupCatalog"];
  readonly run: DataSession["run"];
  readonly savedCatalog: DataSession["savedCatalog"];
  readonly savedDataspaceAnchor: DataSession["savedDataspaceAnchor"];
  readonly window: DataSession["window"];
};

export async function prepareGroupCatalog(
  ctx: DataGroupEditsContext,
  snapshot: Snapshot,
  batch: GroupEdit[],
  initialCandidate?: string,
) {
  let candidate = snapshot.source;
  const references = new Map<string, GuiCatalogIdentity>();
  for (const [index, edit] of batch.entries()) {
    // Later anchors may have been introduced by an earlier add in this batch.
    if (index) {
      if (!("object" in edit))
        throw Error("LIVE_DATA_GROUP_CATALOG_NOT_EMPTY: " + dataComponent(edit.domain));
      const { parsed, root } = parseDataCatalog(candidate);
      requireCatalogRecord(
        root.childIds.map((id) => parsed.nodes[id]),
        edit,
      );
    }
    if ("xml" in edit) {
      candidate =
        index === 0 && initialCandidate !== undefined
          ? initialCandidate
          : appendDataXml(candidate, edit.xml).candidate;
      continue;
    }
    const anchored = snapshot.target.catalog ? { ...snapshot, catalogRecord: edit } : snapshot;
    // Native reference lookups remain pinned to the original snapshot while
    // the compact recipe operates on the accumulated candidate XML.
    const plan = await ctx.prepareAuthor(anchored, edit.script, false, candidate);
    if (plan.status === "preparation_failed") return plan;
    candidate = plan.candidate;
    for (const ref of plan.catalogReferences) {
      const key = ref.domain + ":" + ref.id;
      const prior = references.get(key);
      if (prior && prior.source !== ref.source)
        throw Error("LIVE_DATA_REFERENCE_SOURCE_CHANGED: " + key);
      references.set(key, ref);
    }
    if (references.size > liveCatalogReferenceLimit)
      throw Error("LIVE_DATA_REFERENCE_LOOKUP_BOUND");
  }
  return { status: "prepared" as const, candidate, catalogReferences: [...references.values()] };
}

export async function authorGroup(
  ctx: DataGroupEditsContext,
  input: z.input<typeof dataGroupSchema>,
  expectedSha256?: string,
  expectedComponents?: readonly string[],
) {
  return ctx.run(async () => {
    const args = dataGroupSchema.parse(input);
    const archive = await ctx.archive(args.archive);
    if (expectedSha256 && expectedSha256 !== archive.sha256) throw Error("LIVE_SEQUENCE_DOCUMENT_CHANGED");
    const w = await resolveEditorModuleContext(
      ctx.desktop,
      { windowId: args.windowId, archive: archive.archive },
      ctx.pause,
      "Data",
    );
    return withEditorSequenceLease(w, async () => {
      const previous = await ctx.currentTimeline(w, archive.archive, archive.sha256);
      if (previous?.pending)
        throw Error(
          "LIVE_DATA_GROUP_RECOVERY_REQUIRED: " + transitionGroup(previous, previous.pending).id,
        );
      const expected = previous ? timelineCatalogs(previous) : undefined;
      const prepared: PreparedGroupCatalog[] = [];
      const changedIds = new Set<string>();
      let createsLinkedAbility = false;
      let manifest: Awaited<ReturnType<typeof inspectArchive>> | undefined;
      const savedManifest = async () => (manifest ??= await inspectArchive(archive.archive,{readCapabilities:true}));
      for (const batch of editsByDataspace(args.edits)) {
        const edit = batch[0];
        const domain = edit.domain;
        const first = "object" in edit ? undefined : appendDataXml("<Catalog></Catalog>", edit.xml);
        if (first?.entries.some((entry) => entry.domain !== domain))
          throw Error("LIVE_DATA_GROUP_CATALOG_DOMAIN_MISMATCH");
        const object = "object" in edit ? edit.object : first!.entries[0].id;
        const requested: Target = {
          archive: archive.archive,
          windowId: w.windowId,
          domain,
          object,
          ...(edit.catalog && { catalog: edit.catalog }),
        };
        const dataspace = "object" in edit ? edit.dataspace : undefined;
        const currentOwner = dataspace ? undefined : retainedCatalogOwner(expected, requested);
        if (
          requested.catalog &&
          currentOwner &&
          currentOwner.entry.component !== dataComponent(domain)
        )
          throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + dataComponent(domain));
        let target: Target | undefined = dataspace
          ? { ...requested, domain: dataspace, catalog: true }
          : requested.catalog
            ? requested
            : currentOwner && groupTarget(requested, currentOwner.entry);
        let unsavedType: string | undefined;
        if (!target) {
          const saved = await ctx.savedCatalog(archive.archive, domain, await savedManifest());
          target =
            saved && includesAnchor(saved, requested)
              ? requested
              : await ctx.savedDataspaceAnchor(requested, archive.sha256, await savedManifest());
        }
        if (!target) {
          unsavedType = await nativeDataAnchorType(
            w,
            archive.archive,
            archive.sha256,
            domain,
            object,
          );
          if (unsavedType) target = requested;
        }
        if (!target) throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + dataComponent(domain));
        const snapshot = await ctx.groupSnapshot(
          w,
          target,
          archive.sha256,
          dataspace ? requested : undefined,
        );
        const component = dataComponent(target.domain);
        const fingerprint = digest(snapshot.source);
        if (
          batch.some((part) => part.expectedFingerprint && part.expectedFingerprint !== fingerprint)
        )
          throw Error("LIVE_DATA_GROUP_STALE_FINGERPRINT: " + component);
        const retained = expected?.get(component);
        if (first) {
          const saved = await ctx.savedCatalog(
            archive.archive,
            domain,
            await savedManifest(),
            true,
          );
          if (!isEmptyDataCatalog(snapshot.source) || (saved && !isEmptyDataCatalog(saved)))
            throw Error("LIVE_DATA_GROUP_CATALOG_NOT_EMPTY: " + component);
        } else if (!dataspace) {
          if (!includesAnchor(snapshot.source, requested, unsavedType))
            throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
          if (requested.catalog && !retained) {
            const saved = await ctx.savedCatalog(
              archive.archive,
              domain,
              await savedManifest(),
              true,
            );
            if (!saved || dataXmlSignature(saved) !== dataXmlSignature(snapshot.source))
              throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
          }
        }
        if (retained && dataXmlSignature(retained.source) !== dataXmlSignature(snapshot.source))
          throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
        const plan = await ctx.prepareGroupCatalog(snapshot, batch, first?.candidate);
        if (plan.status === "preparation_failed") return { ...plan, component, ...groupScope };
        checkFogSpeedChanges(snapshot.source, plan.candidate);
        const unitError = unitXmlTransitionError(target.domain, snapshot.source, plan.candidate);
        if (unitError) throw Error(unitError);
        for (const change of dataModelChanges(snapshot.source, plan.candidate)) {
          const key = change.domain + ":" + change.id;
          if (changedIds.has(key)) throw Error("LIVE_DATA_GROUP_DUPLICATE_ID: " + key);
          changedIds.add(key);
          if (
            change.operation === "create" &&
            change.domain === "Abil" &&
            change.id === args.unitAbility?.ability
          )
            createsLinkedAbility = true;
        }
        const entry = {
          domain: target.domain,
          object: target.object,
          component,
          before: snapshot.source,
          after: plan.candidate,
          references: plan.catalogReferences,
          ...(target.catalog && { catalog: target.catalog }),
        };
        const anchors = target.catalog
          ? batch.map((part) => ("object" in part ? part : requested))
          : [target];
        prepared.push({ entry, anchors, fingerprint });
      }
      checkDistinctGroupCatalogs(prepared);
      const entries = prepared.map((item) => item.entry);
      const history = previous ?? newDataTimeline(w, archive.archive, archive.sha256);
      let unitAbility: DataGroup["unitAbility"];
      if (args.unitAbility) {
        const { unit, ability } = args.unitAbility;
        if (!createsLinkedAbility)
          throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_CREATION_REQUIRED: " + ability);
        if (entries.some((entry) => entry.domain === "Unit"))
          throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_DATASPACE_OVERLAP");
        if (args.createUnit) {
          if (
            changedIds.has("Unit:" + unit) ||
            (await findLiveCatalogEntry(ctx.desktop, w, { domain: "Unit", id: unit }, ctx.pause))
          )
            throw Error("LIVE_DATA_GROUP_CREATED_UNIT_ALREADY_EXISTS: " + unit);
          unitAbility = { unit, ability, before: [] };
        } else {
          const target: Target = {
            archive: archive.archive,
            windowId: w.windowId,
            domain: "Unit",
            object: unit,
            catalog: true,
          };
          const local = await ctx.groupSnapshot(w, target, archive.sha256);
          if (!includesAnchor(local.source, target))
            throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LOCAL_UNIT_REQUIRED: " + unit);
          const { transfer, source, guard } = ctx.groupUnitAbilityContext(
            w,
            { ...archive, windowId: w.windowId },
            unit,
          );
          const before = await transfer.inspectUnitAbilities(w, source, guard, unit);
          if (before.includes(ability))
            throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_ALREADY_ATTACHED: " + ability);
          unitAbility = { unit, ability, before };
        }
      }
      if (expectedComponents && (expectedComponents.length !== entries.length ||
          entries.some((entry, i) => entry.component !== expectedComponents[i])))
        throw Error("LIVE_SEQUENCE_DATA_BINDING_CHANGED");
      const createdGroup = { id: randomUUID(), entries, unitAbility, createUnit: args.createUnit };
      const group = { ...history, ...createdGroup };
      const states = await ctx.groupStates(w, group, "after");
      if ([...states.values()].some((side) => side !== "before"))
        throw Error("LIVE_DATA_GROUP_STALE");
      if (!args.apply)
        return {
          status: "prepared",
          archive: group.archive,
          windowId: w.windowId,
          components: entries.map(({ component }) => component),
          dataspaces: prepared.map(({ entry, fingerprint }) => ({
            domain: entry.domain,
            component: entry.component,
            fingerprint,
          })),
          ...(unitAbility && { unitAbility }),
          ...(group.createUnit && { createUnit: group.createUnit }),
          nativeMutationAttempted: false,
          ...groupScope,
        };
      return ctx.moveGroup(
        w,
        history,
        { kind: "new", group: createdGroup, desired: "after" },
        states,
        "applied",
      );
    });
  });
}

export async function groupHistory(ctx: DataGroupEditsContext, input: z.infer<typeof dataTarget>) {
  const frame = await ctx.groupFrame(input);
  if (!frame) return undefined;
  return ctx.run(async () =>
    withEditorSequenceLease(frame.w, async () => {
      const raw = await dataGroupJournal.read(frame.w, frame.archive);
      if (!raw || raw.windowId !== frame.w.windowId) return undefined;
      const boundary = {
        mode: groupScope.mode,
        archive: frame.archive,
        windowId: frame.w.windowId,
        processId: frame.w.processId,
        processStart: frame.w.processStart,
        sha256: frame.sha256,
        mutation: false,
      };
      const pending = raw.pending ? transitionGroup(raw, raw.pending) : undefined;
      try {
        const history = (await ctx.currentTimeline(frame.w, frame.archive, frame.sha256))!;
        if (history.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED");
        const undo = history.groups[history.cursor - 1],
          redo = history.groups[history.cursor];
        const visible = new Set(
          [...(undo?.entries ?? []), ...(redo?.entries ?? [])].map((entry) => entry.component),
        );
        for (const [component, { entry, source }] of timelineCatalogs(history)) {
          if (!visible.has(component)) continue;
          const current = await ctx.groupSnapshot(
            frame.w,
            groupTarget(history, entry),
            history.sha256,
          );
          if (dataXmlSignature(current.source) !== dataXmlSignature(source))
            throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
        }
        for (const [item, side] of [
          [undo, "after"],
          [redo, "before"],
        ] as const) {
          if (
            item?.unitAbility &&
            (await ctx.groupUnitAbilitySide(frame.w, { ...history, ...item })) !== side
          )
            throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED: " + item.unitAbility.unit);
        }
        const historyId = randomUUID();
        const historyAction = (entry: DataGroup | undefined, direction: "undo" | "redo") => {
          const unit = entry?.entries.find((item) => item.domain === "Unit");
          const error = unit && unitXmlTransitionError(unit.domain, unit.before, unit.after);
          return {
            label: direction === "undo" ? "Undo Data group" : "Redo Data group",
            enabled: !!entry && !error,
            ...(entry && { groupId: entry.id }),
            ...(error && { error }),
          };
        };
        if (ctx.groupTickets.size >= 32 && !ctx.groupTickets.has(frame.w.windowId)) {
          const oldest = ctx.groupTickets.keys().next().value;
          if (oldest !== undefined) ctx.groupTickets.delete(oldest);
        }
        ctx.groupTickets.set(frame.w.windowId, {
          id: historyId,
          revision: history.revision,
          sha256: frame.sha256,
        });
        return {
          status: "inspected" as const,
          ...boundary,
          groupId: (undo ?? redo)?.id,
          historyId,
          blocked: false,
          ...(history.savedCatalogOmissions?.length && {
            savedCatalogOmissions: history.savedCatalogOmissions,
          }),
          ...(history.savedCommandCardNormalizations?.length && {
            savedCommandCardNormalizations: history.savedCommandCardNormalizations,
          }),
          ...(history.savedCatalogFieldNormalizations?.length && {
            savedCatalogFieldNormalizations: history.savedCatalogFieldNormalizations,
          }),
          undoDepth: history.cursor,
          redoDepth: history.groups.length - history.cursor,
          undo: historyAction(undo, "undo"),
          redo: historyAction(redo, "redo"),
        };
      } catch (error) {
        ctx.groupTickets.delete(frame.w.windowId);
        return {
          status: "blocked" as const,
          ...boundary,
          blocked: true,
          error: String(error),
          ...(pending
            ? { groupId: pending.id, pendingId: pending.id, restore: raw.pending!.desired }
            : {}),
        };
      }
    }),
  );
}

export async function groupStep(
  ctx: DataGroupEditsContext,
  direction: "undo" | "redo",
  input: z.infer<typeof dataGroupStepSchema>,
) {
  const args = dataGroupStepSchema.parse(input);
  const frame = await ctx.groupFrame(args);
  if (!frame) return undefined;
  return ctx.run(async () =>
    withEditorSequenceLease(frame.w, async () => {
      const history = await ctx.currentTimeline(frame.w, frame.archive, frame.sha256);
      if (!history) return undefined;
      const ticket = ctx.groupTickets.get(args.windowId);
      if (
        !ticket ||
        ticket.id !== args.historyId ||
        ticket.revision !== history.revision ||
        ticket.sha256 !== frame.sha256
      )
        throw Error("LIVE_DATA_GROUP_INSPECT_REQUIRED");
      if (history.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED");
      const desired = direction === "undo" ? "before" : "after";
      const index = direction === "undo" ? history.cursor - 1 : history.cursor;
      const item = history.groups[index];
      if (!item) throw Error("LIVE_DATA_GROUP_ACTION_UNAVAILABLE");
      const group = { ...history, ...item };
      const states = await ctx.groupStates(frame.w, group, desired);
      if ([...states.values()].some((side) => side === desired))
        throw Error("LIVE_DATA_GROUP_XML_CHANGED");
      return ctx.moveGroup(
        frame.w,
        history,
        { kind: "step", index, desired },
        states,
        direction === "undo" ? "undone" : "redone",
      );
    }),
  );
}

export async function groupRecover(
  ctx: DataGroupEditsContext,
  input: z.infer<typeof dataGroupRecoverSchema>,
) {
  return ctx.run(async () => {
    const args = dataGroupRecoverSchema.parse(input);
    const frame = await ctx.groupFrame(args);
    if (!frame) throw Error("LIVE_DATA_GROUP_WINDOW_REQUIRED");
    return withEditorSequenceLease(frame.w, async () => {
      const history = await ctx.currentTimeline(frame.w, frame.archive, frame.sha256);
      if (!history?.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_NOT_FOUND");
      const group = { ...history, ...transitionGroup(history, history.pending) };
      if (group.id !== args.groupId) throw Error("LIVE_DATA_GROUP_RECOVERY_NOT_FOUND");
      const states = await ctx.groupStates(frame.w, group, args.restore);
      const source = path.basename(group.archive);
      for (const [entry, side] of states) {
        const target = groupTarget(group, entry);
        for (const ref of dataModelChanges(entry.before, entry.after)) {
          const found = await findLiveCatalogEntry(
            ctx.desktop,
            await ctx.window(target, frame.w),
            ref,
            ctx.pause,
          );
          const expected = ref.operation !== (side === "before" ? "create" : "remove");
          if ((found?.source === source) !== expected)
            throw Error("LIVE_DATA_GROUP_MODEL_UNCONFIRMED: " + ref.domain + ":" + ref.id);
        }
      }
      return ctx.moveGroup(
        frame.w,
        history,
        { ...history.pending, desired: args.restore },
        states,
        "recovered",
      );
    });
  });
}
