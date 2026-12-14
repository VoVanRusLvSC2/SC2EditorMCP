// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import { inspectArchive } from "../../archive/archiveAdapter.js";
import type { GuiCatalogIdentity } from "../trigger/catalogContext.js";
import {
  DataModelChange,
  dataXmlSignature,
  groupScope,
  includesAnchor,
  nativeXmlTarget,
  newDataTimeline,
  Snapshot,
  unitXmlTransitionError,
} from "./dataContracts.js";
import {
  dataComponent,
  dataGroupJournal,
  finishDataGroup,
  nativeDataAnchorType,
  timelineCatalogs,
  transitionGroup,
  type DataGroupTimeline,
  type DataGroupTransition,
} from "./dataGroupJournal.js";
import type { DataSession } from "./dataSession.js";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import { NativeMemoryTimeout } from "./memoryDesktop.js";
import { findLiveCatalogEntry } from "./triggerCatalog.js";
export type DataCommitContext = {
  readonly archive: DataSession["archive"];
  readonly beginDataGroup: DataSession["beginDataGroup"];
  readonly checkSnapshot: DataSession["checkSnapshot"];
  readonly command: DataSession["command"];
  readonly currentTimeline: DataSession["currentTimeline"];
  readonly desktop: DataSession["desktop"];
  readonly groupTickets: DataSession["groupTickets"];
  readonly observeCommittedBuffer: DataSession["observeCommittedBuffer"];
  readonly ownsNativeXml: DataSession["ownsNativeXml"];
  readonly pause: DataSession["pause"];
  readonly preflightCandidate: DataSession["preflightCandidate"];
  readonly savedCatalog: DataSession["savedCatalog"];
  readonly selectAnchorXml: DataSession["selectAnchorXml"];
  readonly snapshotTimeline: DataSession["snapshotTimeline"];
  readonly snapshots: DataSession["snapshots"];
  readonly transfer: DataSession["transfer"];
  readonly window: DataSession["window"];
};

export async function preflightCandidate(
  ctx: DataCommitContext,
  s: Snapshot,
  w: EditorWindow,
  modelChanges: readonly DataModelChange[] | undefined,
  catalogReferences: readonly GuiCatalogIdentity[],
  allowCommittedXml = false,
) {
  const unsafeBuffer = async (modified: unknown) =>
    modified && (!allowCommittedXml || !(await ctx.ownsNativeXml(w, s.target)));
  const current = await ctx.checkSnapshot(s, w);
  if (modelChanges) {
    if (await unsafeBuffer(current.bufferModified))
      throw Error("LIVE_DATA_BUNDLE_REQUIRES_CLEAN_XML");
    for (const ref of modelChanges) {
      const found = await findLiveCatalogEntry(
        ctx.desktop,
        await ctx.window(s.target, w),
        ref,
        ctx.pause,
      );
      if (ref.operation === "create" && found)
        throw Error("LIVE_DATA_BUNDLE_DUPLICATE_ID: " + ref.domain + ":" + ref.id);
      if (ref.operation !== "create" && found?.source !== path.basename(s.target.archive))
        throw Error("LIVE_DATA_BUNDLE_LOCAL_ENTRY_UNCONFIRMED: " + ref.domain + ":" + ref.id);
    }
  }
  for (const ref of catalogReferences) {
    const found = await findLiveCatalogEntry(
      ctx.desktop,
      await ctx.window(s.target, w),
      ref,
      ctx.pause,
    );
    if (found?.source !== ref.source)
      throw Error("LIVE_DATA_REFERENCE_SOURCE_CHANGED: " + ref.domain + ":" + ref.id);
  }
  if (modelChanges || catalogReferences.length) {
    await ctx.selectAnchorXml(await ctx.window(s.target, w), s.target, allowCommittedXml);
    if (await unsafeBuffer((await ctx.checkSnapshot(s, w)).bufferModified))
      throw Error("LIVE_DATA_STALE_BUFFER");
  }
}

export async function snapshotTimeline(
  ctx: DataCommitContext,
  w: EditorWindow,
  s: Snapshot,
  previous: DataGroupTimeline | undefined,
) {
  const { archive, domain } = s.target;
  const component = dataComponent(domain);
  if (previous && previous.windowId !== w.windowId) throw Error("LIVE_DATA_GROUP_WINDOW_REQUIRED");
  const history = previous && (await ctx.currentTimeline(w, archive, s.archiveSha256));
  const retained = history && timelineCatalogs(history).get(component);
  if (retained) {
    if (dataXmlSignature(retained.source) !== dataXmlSignature(s.source))
      throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
  } else if (!s.target.catalog) {
    // Row selection may expose another dataspace. Explicit catalog selection
    // has already bound the original XML control to the exact map and domain.
    const manifest = await inspectArchive(archive).catch(() => undefined);
    const saved = manifest && (await ctx.savedCatalog(archive, domain, manifest));
    if (!saved || !includesAnchor(saved, s.target)) {
      const type = await nativeDataAnchorType(w, archive, s.archiveSha256, domain, s.target.object);
      if (!type || !includesAnchor(s.source, s.target, type)) {
        if (history) throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
        return undefined;
      }
    }
  }
  if (history && history.sha256 !== previous?.sha256)
    await ctx.selectAnchorXml(await ctx.window(s.target, w), s.target, true);
  return { component, history: history ?? newDataTimeline(w, archive, s.archiveSha256) };
}

export async function applyCandidate<T extends object>(
  ctx: DataCommitContext,
  id: string | undefined,
  s: Snapshot,
  candidate: string,
  signature: string,
  receipt: T,
  modelChanges?: readonly DataModelChange[],
  catalogReferences: readonly GuiCatalogIdentity[] = [],
  groupId?: string,
) {
  const unitError = unitXmlTransitionError(s.target.domain, s.source, candidate);
  if (unitError) throw Error(unitError);
  // Consume before crossing the native mutation boundary; unknown commits are never replayed.
  if (id) ctx.snapshots.delete(id);
  const w = await ctx.window(s.target, s.window);
  return withEditorLease(w, async () => {
    const journal = await dataGroupJournal.read(w, s.target.archive);
    if (journal?.pending && journal.id !== groupId)
      throw Error(
        "LIVE_DATA_GROUP_RECOVERY_REQUIRED: " + transitionGroup(journal, journal.pending).id,
      );
    // Check the pinned snapshot before rebinding history can change the selection.
    if (journal && !groupId && modelChanges) await ctx.checkSnapshot(s, w);
    const timeline =
      !groupId && modelChanges ? await ctx.snapshotTimeline(w, s, journal) : undefined;
    const durable = !!(groupId || timeline);
    await ctx.preflightCandidate(s, w, modelChanges, catalogReferences, durable);
    const localSource = path.basename(s.target.archive);
    const token = randomUUID();
    const location = await ctx.transfer(w, token, true);
    await fs.writeFile(location, candidate, { flag: "wx" });
    const movement: DataGroupTransition | undefined = timeline && {
      kind: "new",
      desired: "after",
      group: {
        id: randomUUID(),
        entries: [
          {
            domain: s.target.domain,
            object: s.target.object,
            component: timeline.component,
            before: s.source,
            after: candidate,
            references: [...catalogReferences],
            ...(s.target.catalog && { catalog: true }),
          },
        ],
      },
    };
    let pending: DataGroupTimeline | undefined;
    if (movement && timeline) {
      try {
        pending = await ctx.beginDataGroup(w, timeline.history, movement);
      } catch (error) {
        await fs.unlink(location).catch(() => {});
        throw error;
      }
    } else if (journal && !groupId) {
      await dataGroupJournal.release(w, s.target.archive, journal.id);
      ctx.groupTickets.delete(w.windowId);
    }
    const historyReceipt =
      movement?.kind === "new" ? { mode: groupScope.mode, groupId: movement.group.id } : undefined;
    let phase = "commit";
    try {
      const native = await ctx.command(w, 41, {
        ...nativeXmlTarget(s.target),
        token,
        expected: s.fingerprint,
      });
      phase = "xml_readback";
      await ctx.pause(150);
      const readback = await ctx.observeCommittedBuffer(w, s.target);
      const verified = dataXmlSignature(readback.source) === signature;
      let nativeHistoryArmed = false;
      if (verified && modelChanges) {
        phase = "model_readback";
        for (const ref of modelChanges) {
          const found = await findLiveCatalogEntry(
            ctx.desktop,
            await ctx.window(s.target, w),
            ref,
            ctx.pause,
          );
          const isLocal = found?.source === localSource;
          if (isLocal !== (ref.operation !== "remove"))
            throw Error("LIVE_DATA_BUNDLE_LOCAL_STATE_UNCONFIRMED: " + ref.domain + ":" + ref.id);
        }
        phase = "history_registration";
        try {
          z.object({ modelHistoryArmed: z.literal(true) }).parse(
            await ctx.command(await ctx.window(s.target, w), 40, {
              ...nativeXmlTarget(s.target),
              field: modelChanges.some((change) => change.operation !== "create")
                ? "arm_model_patch_history"
                : "arm_model_history",
              token,
              expected: readback.fingerprint,
            }),
          );
          nativeHistoryArmed = true;
        } catch (error) {
          if (!durable || !String(error).includes("LIVE_DATA_MODEL_HISTORY_UNCONFIRMED"))
            throw error;
          // Some catalog commits close or clean their native typing buffer.
          // The multi-file group already owns durable history. Advance it
          // only when the exact original view presents clean committed XML.
          await ctx.selectAnchorXml(await ctx.window(s.target, w), s.target, true);
          const settled = await ctx.observeCommittedBuffer(w, s.target);
          if (settled.bufferModified || dataXmlSignature(settled.source) !== signature) throw error;
        }
      }
      phase = "diagnostics";
      const diagnostics = await ctx.command(await ctx.window(s.target, w), 40, {
        field: "messages",
      });
      const archiveUnchanged = (await ctx.archive(s.target.archive)).sha256 === s.archiveSha256;
      let depths: { undoDepth: number; redoDepth: number } | undefined;
      if (pending && movement && verified && archiveUnchanged) {
        phase = "history_registration";
        const completed = finishDataGroup(pending, movement, randomUUID());
        await dataGroupJournal.update(w, completed);
        depths = {
          undoDepth: completed.cursor,
          redoDepth: completed.groups.length - completed.cursor,
        };
      }
      return {
        status: verified && archiveUnchanged ? "applied" : "verification_failed",
        ...receipt,
        native,
        nativeXmlVerified: verified,
        archiveUnchanged,
        diagnostics,
        nativeModelVerified: verified && archiveUnchanged && !!modelChanges,
        ...(modelChanges
          ? { nativeGroupedHistory: verified && archiveUnchanged && nativeHistoryArmed }
          : {}),
        visualVerified: false,
        retryMutation: false,
        ...historyReceipt,
        ...depths,
        ...(historyReceipt && !depths
          ? { pendingId: historyReceipt.groupId, restore: "after" }
          : {}),
      };
    } catch (error) {
      return {
        status: "unknown",
        ...receipt,
        phase,
        error: String(error),
        ...(error instanceof NativeMemoryTimeout && { nativeTimeout: error.diagnostic }),
        retryMutation: false,
        ...historyReceipt,
        ...(historyReceipt ? { pendingId: historyReceipt.groupId, restore: "after" } : {}),
        recovery:
          "Inspect the same document and XML buffer; never repeat the native commit or overwrite the map archive",
      };
    }
  });
}
