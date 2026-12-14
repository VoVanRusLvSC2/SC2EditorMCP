// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { inspectArchive, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { ComponentTransfer } from "./componentTransfer.js";
import {
  DataGroupContext,
  dataModelChanges,
  dataTarget,
  dataXmlSignature,
  groupScope,
  groupTarget,
  GroupUnitAbilitySide,
  isEmptyDataCatalog,
  requireCatalogRecord,
  savedCatalogNormalization,
  Snapshot,
  stockGroupedUnitSide,
  Target,
  unitAbilityIdsOnSide,
  unitXmlTransitionError,
} from "./dataContracts.js";
import {
  dataComponent,
  dataGroupJournal,
  finishDataGroup,
  rememberNativeDataAnchor,
  timelineCatalogs,
  transitionGroup,
  type DataGroupEntry,
  type DataGroupSide,
  type DataGroupTimeline,
  type DataGroupTransition,
} from "./dataGroupJournal.js";
import type { DataSession } from "./dataSession.js";
import { type EditorWindow } from "./desktop.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { NativeMemoryTimeout } from "./memoryDesktop.js";
import { confirmedNativeSave } from "./refreshHistory.js";
import { findLiveCatalogRow } from "./triggerCatalog.js";
export type DataHistoryContext = {
  readonly applyCandidate: DataSession["applyCandidate"];
  readonly archive: DataSession["archive"];
  readonly beginDataGroup: DataSession["beginDataGroup"];
  readonly desktop: DataSession["desktop"];
  readonly groupSnapshot: DataSession["groupSnapshot"];
  readonly groupStates: DataSession["groupStates"];
  readonly groupTickets: DataSession["groupTickets"];
  readonly groupUnitAbilityContext: DataSession["groupUnitAbilityContext"];
  readonly groupUnitAbilitySide: DataSession["groupUnitAbilitySide"];
  readonly observeCommittedBuffer: DataSession["observeCommittedBuffer"];
  readonly ownsNativeXml: DataSession["ownsNativeXml"];
  readonly pause: DataSession["pause"];
  readonly preflightCandidate: DataSession["preflightCandidate"];
  readonly savedCatalog: DataSession["savedCatalog"];
  readonly selectAnchorWithRetry: DataSession["selectAnchorWithRetry"];
  readonly window: DataSession["window"];
  readonly workspace: DataSession["workspace"];
};

export async function groupSnapshot(
  ctx: DataHistoryContext,
  w: EditorWindow,
  target: Target,
  sha256: string,
  record?: Snapshot["catalogRecord"],
): Promise<Snapshot> {
  await ctx.selectAnchorWithRetry(w, target, sha256, true);
  const captured = await ctx.observeCommittedBuffer(w, target);
  if (record) requireCatalogRecord(captured.declarations, record);
  if (captured.bufferModified && !(await ctx.ownsNativeXml(w, target)))
    throw Error("LIVE_DATA_GROUP_REQUIRES_COMMITTED_XML");
  if ((await ctx.archive(target.archive)).sha256 !== sha256)
    throw Error("LIVE_DATA_ARCHIVE_CHANGED");
  return {
    target,
    window: w,
    archiveSha256: sha256,
    source: captured.source,
    fingerprint: captured.fingerprint,
    expires: 0,
  };
}

export async function groupFrame(ctx: DataHistoryContext, input: z.infer<typeof dataTarget>) {
  const w = ctx.desktop.window
    ? await ctx.desktop.window(input.windowId)
    : (await ctx.desktop.windows()).find((window) => window.windowId === input.windowId);
  if (!w?.enabled || !w.title.startsWith("Data - [")) return undefined;
  const archive = await ctx.archive(input.archive);
  if (!(await currentDocumentMatches(ctx.desktop, w, archive.archive))) return undefined;
  return { w, ...archive };
}

export async function groupStates(
  ctx: DataHistoryContext,
  w: EditorWindow,
  group: DataGroupContext,
  desired: DataGroupSide,
) {
  const order = desired === "before" ? group.entries : [...group.entries].reverse();
  const states = new Map<DataGroupEntry, DataGroupSide>();
  for (const entry of order) {
    const target = groupTarget(group, entry);
    const s = await ctx.groupSnapshot(w, target, group.sha256);
    const signature = dataXmlSignature(s.source);
    if (signature === dataXmlSignature(entry.before)) states.set(entry, "before");
    else if (signature === dataXmlSignature(entry.after)) states.set(entry, "after");
    else throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
  }
  return states;
}

export function groupUnitAbilityContext(
  ctx: DataHistoryContext,
  w: EditorWindow,
  group: Pick<DataGroupContext, "archive" | "windowId" | "sha256">,
  unit: string,
  allowOwnedDialog = false,
) {
  const target: Target = {
    archive: group.archive,
    windowId: group.windowId,
    domain: "Unit",
    object: unit,
  };
  const guard = async () => {
    await ctx.window(target, w, allowOwnedDialog);
    if ((await ctx.archive(group.archive)).sha256 !== group.sha256)
      throw Error("LIVE_DATA_ARCHIVE_CHANGED");
  };
  return {
    transfer: new ComponentTransfer(ctx.desktop, ctx.pause),
    source: path.basename(group.archive),
    guard,
  };
}

export async function groupUnitAbilitySide(
  ctx: DataHistoryContext,
  w: EditorWindow,
  group: DataGroupContext,
): Promise<GroupUnitAbilitySide | undefined> {
  const link = group.unitAbility;
  if (!link) return undefined;
  const { transfer, source, guard } = ctx.groupUnitAbilityContext(w, group, link.unit);
  const created = group.createUnit;
  if (created) {
    const current = await findLiveCatalogRow(
      ctx.desktop,
      w,
      { domain: "Unit", id: created.id },
      ctx.pause,
    );
    if (!current) return "before";
    const label = created.id + " (" + created.name + ")";
    if (
      current.source !== source ||
      (current.label !== label && (created.id !== created.name || current.label !== created.id))
    )
      throw Error("LIVE_DATA_GROUP_CREATED_UNIT_IDENTITY_CHANGED: " + created.id);
    const target: Target = {
      archive: group.archive,
      windowId: group.windowId,
      domain: "Unit",
      object: created.id,
    };
    const local = await ctx.groupSnapshot(w, target, group.sha256);
    const side = stockGroupedUnitSide(local.source, created, link.ability);
    const abilities = await transfer.inspectUnitAbilities(w, source, guard, link.unit);
    if (abilities.join("|") !== (side === "after" ? link.ability : ""))
      throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED: " + link.unit);
    return side;
  }
  const current = (await transfer.inspectUnitAbilities(w, source, guard, link.unit)).join("|");
  if (current === unitAbilityIdsOnSide(link, "before").join("|")) return "before";
  if (current === unitAbilityIdsOnSide(link, "after").join("|")) return "after";
  throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED: " + link.unit);
}

export async function currentTimeline(
  ctx: DataHistoryContext,
  w: EditorWindow,
  archive: string,
  sha256: string,
) {
  const history = await dataGroupJournal.read(w, archive);
  if (!history || history.windowId !== w.windowId) return undefined;
  if (history.sha256 === sha256) return history;
  if (history.pending) throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED");
  const savedCatalogOmissions: string[] = [];
  const savedCommandCardNormalizations: string[] = [];
  const savedCatalogFieldNormalizations: string[] = [];
  // At an intermediate cursor, the saved state can use different groups'
  // values across affected files. Check each file's actual side at that cursor.
  for (const { entry, source } of timelineCatalogs(history).values()) {
    const signature = dataXmlSignature(source);
    const saved =
      entry.catalog && isEmptyDataCatalog(source)
        ? ((await ctx.savedCatalog(archive, entry.domain, await inspectArchive(archive), true)) ??
          "<Catalog/>")
        : (await readArchiveEntry(archive, entry.component)).toString("utf8");
    const savedSignature = dataXmlSignature(saved);
    if (savedSignature !== signature) {
      const differences = savedCatalogNormalization(source, saved, savedSignature);
      if (!differences) throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED: " + entry.component);
      if (differences.scalarOmissions) savedCatalogOmissions.push(entry.component);
      if (differences.commandCardLayout) savedCommandCardNormalizations.push(entry.component);
      if (differences.catalogFields) savedCatalogFieldNormalizations.push(entry.component);
    }
    const current = await ctx.groupSnapshot(w, groupTarget(history, entry), sha256);
    if (dataXmlSignature(current.source) !== signature)
      throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
  }
  if (
    (savedCatalogOmissions.length ||
      savedCommandCardNormalizations.length ||
      savedCatalogFieldNormalizations.length) &&
    !(await confirmedNativeSave(ctx.workspace.root, archive, history.sha256, sha256, w))
  )
    throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED");
  if ((await ctx.archive(archive)).sha256 !== sha256)
    throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED");
  const rebound = {
    ...history,
    sha256,
    revision: randomUUID(),
    savedCatalogOmissions,
    savedCommandCardNormalizations,
    savedCatalogFieldNormalizations,
  };
  await dataGroupJournal.update(w, rebound);
  return rebound;
}

export async function beginDataGroup(
  ctx: DataHistoryContext,
  w: EditorWindow,
  history: DataGroupTimeline,
  movement: DataGroupTransition,
) {
  const pending = { ...history, pending: movement, revision: randomUUID() };
  if (await dataGroupJournal.read(w, history.archive)) await dataGroupJournal.update(w, pending);
  else await dataGroupJournal.reserve(w, pending);
  ctx.groupTickets.delete(w.windowId);
  return pending;
}

export async function moveGroup(
  ctx: DataHistoryContext,
  w: EditorWindow,
  history: DataGroupTimeline,
  movement: DataGroupTransition,
  states: ReadonlyMap<DataGroupEntry, DataGroupSide>,
  status: "applied" | "undone" | "redone" | "recovered",
) {
  const group = { ...history, ...transitionGroup(history, movement) };
  const { desired } = movement;
  for (const entry of group.entries) {
    const from = states.get(entry)!;
    const error = unitXmlTransitionError(entry.domain, entry[from], entry[desired]);
    if (error) throw Error(error);
  }
  let abilitySide = await ctx.groupUnitAbilitySide(w, group);
  if (status !== "recovered" && (abilitySide === desired || abilitySide === "created"))
    throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED");
  const entries = desired === "before" ? [...group.entries].reverse() : group.entries;
  // The sequence lease covers these read-only checks. Reserve the transition
  // after they pass so a rejected duplicate leaves the current history usable.
  for (const entry of [...entries].reverse()) {
    const from = states.get(entry)!;
    if (from === desired) continue;
    const target = groupTarget(group, entry);
    const s = await ctx.groupSnapshot(w, target, group.sha256);
    if (dataXmlSignature(s.source) !== dataXmlSignature(entry[from]))
      throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
    await ctx.preflightCandidate(
      s,
      w,
      dataModelChanges(s.source, entry[desired]),
      desired === "after" ? entry.references : [],
      true,
    );
  }
  const pending = await ctx.beginDataGroup(w, history, movement);
  const receipts: Array<{ component: string; status: string; phase?: string }> = [];
  let failureComponent: string | undefined;
  let failurePhase = "preflight";
  let nativeTimeout: NativeMemoryTimeout["diagnostic"] | undefined;
  const moveCreatedUnit = async (direction: "add" | "remove") => {
    const unit = group.createUnit;
    const from = direction === "add" ? "before" : "created";
    if (!unit || abilitySide !== from) return;
    failureComponent = dataComponent("Unit");
    failurePhase = direction === "add" ? "native_unit_create" : "native_unit_remove";
    if ((await ctx.groupUnitAbilitySide(w, group)) !== from)
      throw Error("LIVE_DATA_GROUP_CREATED_UNIT_CHANGED: " + unit.id);
    // The original Add temporarily disables its owning Data frame. The
    // component provider separately checks its token-bound modal dialog.
    const { transfer, source, guard } = ctx.groupUnitAbilityContext(
      w,
      group,
      unit.id,
      direction === "add",
    );
    const result =
      direction === "add"
        ? await transfer.addDataUnit(w, source, guard, unit)
        : await transfer.removeDataUnit(w, source, guard, unit.id);
    receipts.push({ component: failureComponent, status: result.status, phase: failurePhase });
    const to = direction === "add" ? "created" : "before";
    if (result.status !== "applied" || (await ctx.groupUnitAbilitySide(w, group)) !== to)
      throw Error(
        "LIVE_DATA_GROUP_CREATED_UNIT_UNCONFIRMED" + ("error" in result ? ": " + result.error : ""),
      );
    abilitySide = to;
  };
  const moveUnitAbility = async () => {
    const link = group.unitAbility;
    if (
      !link ||
      !abilitySide ||
      abilitySide === desired ||
      (desired === "before" && abilitySide === "created")
    )
      return;
    failureComponent = dataComponent("Unit");
    failurePhase = "native_unit_ability";
    const { transfer, source, guard } = ctx.groupUnitAbilityContext(w, group, link.unit);
    const result = await transfer.changeUnitAbility(
      w,
      source,
      guard,
      link.unit,
      link.ability,
      desired === "after" ? "attach" : "detach",
      unitAbilityIdsOnSide(link, abilitySide === "after" ? "after" : "before"),
    );
    receipts.push({ component: failureComponent, status: result.status, phase: failurePhase });
    if (
      result.status !== "applied" ||
      result.abilities.join("|") !== unitAbilityIdsOnSide(link, desired).join("|")
    )
      throw Error(
        "LIVE_DATA_GROUP_UNIT_ABILITY_UNCONFIRMED" + ("error" in result ? ": " + result.error : ""),
      );
    abilitySide = desired === "before" && group.createUnit ? "created" : desired;
  };
  try {
    if (desired === "before") await moveUnitAbility();
    else await moveCreatedUnit("add");
    for (const entry of entries) {
      const from = states.get(entry)!;
      if (from === desired) continue;
      failureComponent = entry.component;
      failurePhase = "before_commit";
      const target = groupTarget(group, entry);
      const s = await ctx.groupSnapshot(w, target, group.sha256);
      const signature = dataXmlSignature(entry[desired]);
      if (dataXmlSignature(s.source) !== dataXmlSignature(entry[from]))
        throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
      const result = await ctx.applyCandidate(
        undefined,
        s,
        entry[desired],
        signature,
        {},
        dataModelChanges(s.source, entry[desired]),
        desired === "after" ? entry.references : [],
        history.id,
      );
      receipts.push({
        component: entry.component,
        status: result.status,
        ...("phase" in result && { phase: result.phase }),
      });
      if (
        result.status !== "applied" ||
        !("nativeModelVerified" in result && result.nativeModelVerified)
      ) {
        failurePhase = "phase" in result ? result.phase : "verification";
        nativeTimeout = "nativeTimeout" in result ? result.nativeTimeout : undefined;
        throw Error(
          "LIVE_DATA_GROUP_COMMIT_UNCONFIRMED: " +
            entry.component +
            ("error" in result ? " " + result.error : ""),
        );
      }
    }
    if (desired === "after") await moveUnitAbility();
    else await moveCreatedUnit("remove");
    failureComponent = undefined;
    failurePhase = "group_readback";
    const updated = await ctx.groupStates(w, group, desired);
    if ([...updated.values()].some((side) => side !== desired))
      throw Error("LIVE_DATA_GROUP_READBACK_MISMATCH");
    if (group.unitAbility && (await ctx.groupUnitAbilitySide(w, group)) !== desired)
      throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_READBACK_MISMATCH");
    failurePhase = "history_registration";
    if (group.createUnit && desired === "after")
      await rememberNativeDataAnchor(w, group.archive, group.sha256, {
        object: group.createUnit.id,
        type: "CUnit",
      });
    const completed = finishDataGroup(pending, movement, randomUUID());
    if (completed.groups.length) await dataGroupJournal.update(w, completed);
    else await dataGroupJournal.release(w, completed.archive, completed.id);
    return {
      status,
      groupId: group.id,
      archive: group.archive,
      windowId: group.windowId,
      sha256: group.sha256,
      components: entries.map((entry) => entry.component),
      receipts,
      nativeXmlVerified: true,
      nativeModelVerified: true,
      ...(group.unitAbility && {
        unitAbility: {
          unit: group.unitAbility.unit,
          ability: group.unitAbility.ability,
          abilities: unitAbilityIdsOnSide(group.unitAbility, desired),
        },
      }),
      ...(group.createUnit && {
        createUnit: { ...group.createUnit, present: desired === "after" },
      }),
      nativeMutationAttempted: receipts.length > 0,
      undoDepth: completed.cursor,
      redoDepth: completed.groups.length - completed.cursor,
      ...groupScope,
    };
  } catch (error) {
    return {
      status: "unknown",
      pendingId: group.id,
      groupId: group.id,
      archive: group.archive,
      windowId: group.windowId,
      receipts,
      error: String(error),
      restore: desired,
      ...groupScope,
      failurePhase,
      ...(failureComponent && { failureComponent }),
      nativeTimeout: error instanceof NativeMemoryTimeout ? error.diagnostic : nativeTimeout,
    };
  }
}
