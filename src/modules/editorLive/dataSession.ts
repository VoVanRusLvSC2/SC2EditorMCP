import type { XmlNode } from "../../core/types.js";
import type { ComponentTransfer } from "./componentTransfer.js";
import type * as z from "zod/v4";
import type { inspectArchive } from "../../archive/archiveAdapter.js";
import type { Workspace } from "../../core/workspace.js";

import type { GuiCatalogIdentity } from "../trigger/catalogContext.js";
import type {
  CatalogTarget,
  DataGroupContext,
  DataModelChange,
  dataTarget,
  GroupEdit,
  GroupUnitAbilitySide,
  Snapshot,
  Target,
} from "./dataContracts.js";
import type {
  DataGroupEntry,
  DataGroupSide,
  DataGroupTimeline,
  DataGroupTransition,
} from "./dataGroupJournal.js";
import type { EditorWindow } from "./desktop.js";

import type { MemoryDesktop } from "./memoryDesktop.js";

export interface DataSession {
  readonly snapshots: Map<string, Snapshot>;
  readonly groupTickets: Map<string, { id: string; revision: string; sha256: string }>;
  readonly workspace: Workspace;
  readonly desktop: MemoryDesktop;
  readonly pause: (ms: number) => Promise<void>;
  readonly run: <T>(work: () => Promise<T>) => Promise<T>;
  readonly archive: (input: string) => Promise<{ archive: string; sha256: string }>;
  readonly window: (
    target: Pick<Target, "archive" | "windowId">,
    previous?: EditorWindow,
    allowOwnedDialog?: boolean,
  ) => Promise<EditorWindow>;
  readonly command: (
    w: EditorWindow,
    op: number,
    args?: Parameters<MemoryDesktop["command"]>[2],
  ) => Promise<Record<string, unknown>>;
  readonly transfer: (w: EditorWindow, id: string, candidate?: boolean) => Promise<string>;
  readonly observeCommittedBuffer: (
    window: EditorWindow,
    target: Target | CatalogTarget,
  ) => Promise<{
    source: string;
    declarations: XmlNode[];
    fingerprint: string;
    bufferModified: unknown;
  }>;
  readonly checkSnapshot: (
    s: Snapshot,
    w: EditorWindow,
  ) => Promise<{
    source: string;
    declarations: XmlNode[];
    fingerprint: string;
    bufferModified: unknown;
  }>;
  readonly ownsNativeXml: (w: EditorWindow, target: Target) => Promise<boolean>;
  readonly selectAnchorXml: (
    w: EditorWindow,
    target: Target,
    allowCommittedSwitch?: boolean,
  ) => Promise<void>;
  readonly selectAnchorWithRetry: (
    w: EditorWindow,
    target: Target,
    sha256: string,
    allowCommittedSwitch?: boolean,
  ) => Promise<void>;
  readonly savedCatalog: (
    archive: string,
    domain: Target["domain"],
    manifest: Awaited<ReturnType<typeof inspectArchive>>,
    refuseOversized?: boolean,
  ) => Promise<string | undefined>;
  readonly savedDataspaceAnchor: (
    target: Target,
    sha256: string,
    knownManifest?: Awaited<ReturnType<typeof inspectArchive>>,
  ) => Promise<Target | undefined>;
  readonly prepareAuthor: (
    s: Snapshot,
    script: string,
    verifyModel: boolean,
    source?: string,
  ) => Promise<
    | {
        status: "preparation_failed";
        result: Record<string, unknown>;
        nativeMutationAttempted: boolean;
        root: string;
        candidate?: undefined;
        signature?: undefined;
        receipt?: undefined;
        changes?: undefined;
        catalogReferences?: undefined;
      }
    | {
        status: "prepared";
        candidate: string;
        signature: string;
        receipt: {
          catalogReferences?: GuiCatalogIdentity[] | undefined;
          changes?: DataModelChange[] | undefined;
          root: string;
          file: string;
          result: Record<string, unknown>;
          candidateSha256: string;
          copiesCreated: number;
          reopensMap: boolean;
          saved: boolean;
        };
        changes: DataModelChange[] | undefined;
        catalogReferences: GuiCatalogIdentity[];
        result?: undefined;
        nativeMutationAttempted?: undefined;
        root?: undefined;
      }
  >;
  readonly groupSnapshot: (
    w: EditorWindow,
    target: Target,
    sha256: string,
    record?: Snapshot["catalogRecord"],
  ) => Promise<Snapshot>;
  readonly groupFrame: (
    input: z.infer<typeof dataTarget>,
  ) => Promise<{ archive: string; sha256: string; w: EditorWindow } | undefined>;
  readonly groupStates: (
    w: EditorWindow,
    group: DataGroupContext,
    desired: DataGroupSide,
  ) => Promise<Map<DataGroupEntry, DataGroupSide>>;
  readonly groupUnitAbilityContext: (
    w: EditorWindow,
    group: Pick<DataGroupContext, "archive" | "windowId" | "sha256">,
    unit: string,
    allowOwnedDialog?: boolean,
  ) => { transfer: ComponentTransfer; source: string; guard: () => Promise<void> };
  readonly groupUnitAbilitySide: (
    w: EditorWindow,
    group: DataGroupContext,
  ) => Promise<GroupUnitAbilitySide | undefined>;
  readonly currentTimeline: (
    w: EditorWindow,
    archive: string,
    sha256: string,
  ) => Promise<DataGroupTimeline | undefined>;
  readonly beginDataGroup: (
    w: EditorWindow,
    history: DataGroupTimeline,
    movement: DataGroupTransition,
  ) => Promise<DataGroupTimeline & { pending: DataGroupTransition }>;
  readonly moveGroup: (
    w: EditorWindow,
    history: DataGroupTimeline,
    movement: DataGroupTransition,
    states: ReadonlyMap<DataGroupEntry, DataGroupSide>,
    status: "applied" | "undone" | "redone" | "recovered",
  ) => Promise<
    | {
        mode: string;
        copiesCreated: number;
        reopensMap: boolean;
        saved: boolean;
        retryMutation: boolean;
        nativeMutationAttempted: boolean;
        undoDepth: number;
        redoDepth: number;
        createUnit?:
          | {
              present: boolean;
              id: string;
              name: string;
              race: "Terran" | "Protoss" | "Zerg" | "Neutral";
            }
          | undefined;
        unitAbility?: { unit: string; ability: string; abilities: string[] } | undefined;
        status: "applied" | "undone" | "redone" | "recovered";
        groupId: string;
        archive: string;
        windowId: string;
        sha256: string;
        components: string[];
        receipts: { component: string; status: string; phase?: string }[];
        nativeXmlVerified: boolean;
        nativeModelVerified: boolean;
      }
    | {
        nativeTimeout:
          { nativeState: number; field?: string | undefined; operation: number } | undefined;
        failureComponent?: string | undefined;
        failurePhase: string;
        mode: string;
        copiesCreated: number;
        reopensMap: boolean;
        saved: boolean;
        retryMutation: boolean;
        status: string;
        pendingId: string;
        groupId: string;
        archive: string;
        windowId: string;
        receipts: { component: string; status: string; phase?: string }[];
        error: string;
        restore: "after" | "before";
      }
  >;
  readonly prepareGroupCatalog: (
    snapshot: Snapshot,
    batch: GroupEdit[],
    initialCandidate?: string,
  ) => Promise<
    | {
        status: "preparation_failed";
        result: Record<string, unknown>;
        nativeMutationAttempted: boolean;
        root: string;
        candidate?: undefined;
        signature?: undefined;
        receipt?: undefined;
        changes?: undefined;
        catalogReferences?: undefined;
      }
    | { status: "prepared"; candidate: string; catalogReferences: GuiCatalogIdentity[] }
  >;
  readonly preflightCandidate: (
    s: Snapshot,
    w: EditorWindow,
    modelChanges: readonly DataModelChange[] | undefined,
    catalogReferences: readonly GuiCatalogIdentity[],
    allowCommittedXml?: boolean,
  ) => Promise<void>;
  readonly snapshotTimeline: (
    w: EditorWindow,
    s: Snapshot,
    previous: DataGroupTimeline | undefined,
  ) => Promise<{ component: string; history: DataGroupTimeline } | undefined>;
  readonly applyCandidate: <T extends object>(
    id: string | undefined,
    s: Snapshot,
    candidate: string,
    signature: string,
    receipt: T,
    modelChanges?: readonly DataModelChange[],
    catalogReferences?: readonly GuiCatalogIdentity[],
    groupId?: string,
  ) => Promise<
    | ({ status: string } & T & {
          pendingId?: string | undefined;
          restore?: string | undefined;
          undoDepth?: number | undefined;
          redoDepth?: number | undefined;
          mode?: string | undefined;
          groupId?: string | undefined;
          visualVerified: boolean;
          retryMutation: boolean;
          nativeGroupedHistory?: boolean | undefined;
          native: Record<string, unknown>;
          nativeXmlVerified: boolean;
          archiveUnchanged: boolean;
          diagnostics: Record<string, unknown>;
          nativeModelVerified: boolean;
        })
    | ({ status: string } & T & {
          recovery: string;
          pendingId?: string | undefined;
          restore?: string | undefined;
          mode?: string | undefined;
          groupId?: string | undefined;
          retryMutation: boolean;
          nativeTimeout?:
            { nativeState: number; field?: string | undefined; operation: number } | undefined;
          phase: string;
          error: string;
        })
  >;
}
