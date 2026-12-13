// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod/v4";
import {
  directoryManifest,
  inspectArchive,
  readArchiveEntry,
} from "../../archive/archiveAdapter.js";
import { Workspace } from "../../core/workspace.js";
import { DataDocument } from "../data/document.js";
import { dataDomainFromType, isDataObjectType } from "../../core/formats/catalogDomains.js";
import type { GuiCatalogIdentity, GuiCatalogReference } from "../trigger/catalogContext.js";
import {
  appendDataXml,
  catalogEntries,
  CatalogTarget,
  checkFogSpeedChanges,
  dataAppendXmlSchema,
  dataAuthorSchema,
  DataGroupContext,
  dataGroupRecoverSchema,
  dataGroupSchema,
  dataGroupStepSchema,
  dataListSchema,
  DataModelChange,
  dataModelChanges,
  dataReadSchema,
  dataTarget,
  dataXmlSignature,
  digest,
  file,
  GroupEdit,
  GroupUnitAbilitySide,
  includesAnchor,
  limit,
  nativeXmlTarget,
  parseDataCatalog,
  requireCatalogRecord,
  resultSchema,
  retainedCatalogOwner,
  Snapshot,
  Target,
} from "./dataContracts.js";
import {
  liveDataAnchorId as anchorId,
  dataComponent,
  dataGroupJournal,
  liveDataAnchorDomain,
  liveDataFirstEntryDomain,
  timelineCatalogs,
  type DataGroupEntry,
  type DataGroupSide,
  type DataGroupTimeline,
  type DataGroupTransition,
} from "./dataGroupJournal.js";
import { type EditorWindow } from "./desktop.js";
import { currentDocumentMatches } from "./documentIdentity.js";
import { withEditorLease } from "./editorLease.js";
import { liveFileDigest } from "./identity.js";
import { WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import type { LiveRuntime, LiveRuntimeFactory } from "./runtime.js";
import { transferDirectory } from "./transferDirectory.js";
import {
  findLiveCatalogEntry,
  liveCatalogReferenceLimit,
  liveCatalogReferences,
} from "./triggerCatalog.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
export {
  appendDataXml,
  dataAppendXmlSchema,
  dataAuthorSchema,
  dataGroupRecoverSchema,
  dataGroupSchema,
  dataListSchema,
  dataReadSchema,
  dataXmlSignature,
  isEmptyDataCatalog,
  matchesSavedCatalogFieldRewrites,
  stockGroupedUnitSide,
} from "./dataContracts.js";

export { liveDataAnchorDomain } from "./dataGroupJournal.js";

/** One native XML dataspace; existing MCP Data recipes prepare the candidate. */
import type * as dataCommit from "./dataCommit.js";
import type * as dataGroupEdits from "./dataGroupEdits.js";
import * as dataHistory from "./dataHistory.js";
export class LiveDataXml {
  private dataGroupEditsContext(): dataGroupEdits.DataGroupEditsContext {
    return {
      archive: this.archive.bind(this),
      currentTimeline: this.currentTimeline.bind(this),
      desktop: this.desktop,
      groupFrame: this.groupFrame.bind(this),
      groupSnapshot: this.groupSnapshot.bind(this),
      groupStates: this.groupStates.bind(this),
      groupTickets: this.groupTickets,
      groupUnitAbilityContext: this.groupUnitAbilityContext.bind(this),
      groupUnitAbilitySide: this.groupUnitAbilitySide.bind(this),
      moveGroup: this.moveGroup.bind(this),
      pause: this.pause,
      prepareAuthor: this.prepareAuthor.bind(this),
      prepareGroupCatalog: this.prepareGroupCatalog.bind(this),
      run: this.run.bind(this),
      savedCatalog: this.savedCatalog.bind(this),
      savedDataspaceAnchor: this.savedDataspaceAnchor.bind(this),
      window: this.window.bind(this),
    };
  }
  private dataCommitContext(): dataCommit.DataCommitContext {
    return {
      archive: this.archive.bind(this),
      beginDataGroup: this.beginDataGroup.bind(this),
      checkSnapshot: this.checkSnapshot.bind(this),
      command: this.command.bind(this),
      currentTimeline: this.currentTimeline.bind(this),
      desktop: this.desktop,
      groupTickets: this.groupTickets,
      observeCommittedBuffer: this.observeCommittedBuffer.bind(this),
      ownsNativeXml: this.ownsNativeXml.bind(this),
      pause: this.pause,
      preflightCandidate: this.preflightCandidate.bind(this),
      savedCatalog: this.savedCatalog.bind(this),
      selectAnchorXml: this.selectAnchorXml.bind(this),
      snapshotTimeline: this.snapshotTimeline.bind(this),
      snapshots: this.snapshots,
      transfer: this.transfer.bind(this),
      window: this.window.bind(this),
    };
  }
  private dataHistoryContext(): dataHistory.DataHistoryContext {
    return {
      applyCandidate: this.applyCandidate.bind(this),
      archive: this.archive.bind(this),
      beginDataGroup: this.beginDataGroup.bind(this),
      desktop: this.desktop,
      groupSnapshot: this.groupSnapshot.bind(this),
      groupStates: this.groupStates.bind(this),
      groupTickets: this.groupTickets,
      groupUnitAbilityContext: this.groupUnitAbilityContext.bind(this),
      groupUnitAbilitySide: this.groupUnitAbilitySide.bind(this),
      observeCommittedBuffer: this.observeCommittedBuffer.bind(this),
      ownsNativeXml: this.ownsNativeXml.bind(this),
      pause: this.pause,
      preflightCandidate: this.preflightCandidate.bind(this),
      savedCatalog: this.savedCatalog.bind(this),
      selectAnchorWithRetry: this.selectAnchorWithRetry.bind(this),
      window: this.window.bind(this),
      workspace: this.workspace,
    };
  }

  busy = false;
  private closed = false;
  private pending?: Promise<unknown>;
  private snapshots = new Map<string, Snapshot>();
  private groupTickets = new Map<string, { id: string; revision: string; sha256: string }>();
  constructor(
    private readonly workspace: Workspace,
    private readonly factory: () => LiveRuntimeFactory | undefined,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}
  capabilities() {
    return {
      backend: "original_data_xml_commit",
      scope: "Current map-local XML and groups across distinct supported XML dataspaces",
      anchorCatalogs: liveDataAnchorDomain.options,
      firstEntryCatalogs: liveDataFirstEntryDomain.options,
      unitAbilityGroup: {
        field: "unitAbility",
        source: "Ability created in the group",
        target: dataComponent("Unit"),
      },
      createUnitInGroup: {
        field: "createUnit",
        provider: "original Add and Remove Unit",
        requires: "unitAbility",
      },
      tools: [
        "live.data.list",
        "live.data.read",
        "live.data.author",
        "live.data.append_xml",
        "live.data.author_group",
        "live.data.group_recover",
        "live.data.release",
      ],
      nativeCommit: true,
      archiveCopiesCreated: 0,
      reopensMap: false,
      savesMap: false,
      limits:
        "1 MiB per XML buffer; 4 single-buffer snapshots; 10-minute snapshots; up to 32 retained Data groups on 98745",
      requires:
        "Original English x64 Data window. Unit on 5.0.17.98310 or 5.0.17.98745. Other catalog anchors use 5.0.17.98745. Inherited recipes use verified installed metadata.",
      unsupported: [
        "First-entry XML creation in other catalog domains",
        "Direct UnitData.xml commits that change Unit IDs or AbilArray",
        "Localized text/import changes",
        "Terrain",
        "GUI triggers",
        "Unit placements",
      ],
      acceptance: "Native XML and model readback are separate from animation, visuals and gameplay",
    };
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_DATA_WORKFLOW_BUSY");
    this.busy = true;
    const task = work();
    this.pending = task;
    try {
      return await task;
    } finally {
      this.pending = undefined;
      this.busy = false;
    }
  }
  private async archive(input: string) {
    const archive = path.resolve(this.workspace.root, input),
      stat = await fs.lstat(archive);
    const normalize = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s);
    if (
      !/\.(SC2Map|SC2Mod)$/i.test(archive) ||
      archive.startsWith("\\\\") ||
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > 1024 ** 3 ||
      normalize(await fs.realpath(archive)) !== normalize(archive)
    )
      throw Error("LIVE_DATA_LOCAL_ARCHIVE_REQUIRED");
    return { archive, sha256: await liveFileDigest(archive) };
  }
  private async window(
    target: Pick<Target, "archive" | "windowId">,
    previous?: EditorWindow,
    allowOwnedDialog = false,
  ) {
    const w = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((w) => w.windowId === target.windowId);
    if (
      !w ||
      (!w.enabled && !allowOwnedDialog) ||
      !w.title.startsWith("Data - [") ||
      !(await currentDocumentMatches(this.desktop, w, target.archive)) ||
      (previous && (w.processId !== previous.processId || w.processStart !== previous.processStart))
    )
      throw Error("LIVE_DATA_EXACT_DATA_WINDOW_REQUIRED");
    return w;
  }
  private async command(
    w: EditorWindow,
    op: number,
    args: Parameters<MemoryDesktop["command"]>[2] = {},
  ) {
    const value = resultSchema.parse(await this.desktop.command(w, op, args));
    if (value.error || value.status === "unknown")
      throw Error(String(value.error ?? "LIVE_DATA_NATIVE_UNKNOWN"));
    return value;
  }
  private async transfer(w: EditorWindow, id: string, candidate = false) {
    if (!z.string().uuid().safeParse(id).success) throw Error("LIVE_DATA_TRANSFER_ID_INVALID");
    return path.join(
      await transferDirectory(this.desktop, w, "data"),
      id + (candidate ? ".candidate.xml" : ".xml"),
    );
  }
  private async capture(w: EditorWindow, target: Target | CatalogTarget) {
    const id = randomUUID();
    const result = await this.command(w, 40, { ...nativeXmlTarget(target), token: id });
    if (result.snapshotExported !== true || typeof result.fingerprint !== "string")
      throw Error("LIVE_DATA_SNAPSHOT_UNCONFIRMED");
    const location = await this.transfer(w, id),
      stat = await fs.lstat(location);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit || stat.size !== result.bytes)
      throw Error("LIVE_DATA_SNAPSHOT_INVALID");
    const source = await fs.readFile(location, "utf8").finally(() => fs.unlink(location));
    const { parsed, root } = parseDataCatalog(source);
    const declarations = root.childIds
      .map((id) => parsed.nodes[id])
      .filter((node) => isDataObjectType(node.tag));
    if (
      !target.catalog &&
      !declarations.some(
        (node) => node.attrs.id === target.object && dataDomainFromType(node.tag) === target.domain,
      )
    )
      throw Error("LIVE_DATA_LOCAL_ANCHOR_MISSING");
    return {
      source,
      declarations,
      fingerprint: result.fingerprint,
      bufferModified: result.bufferModified,
    };
  }
  private async observeCommittedBuffer(window: EditorWindow, target: Target | CatalogTarget) {
    for (let attempt = 0; ; ++attempt) {
      try {
        return await this.capture(await this.window(target, window), target);
      } catch (error) {
        const message = String(error);
        const frameUnavailable = /LIVE_(DATA|MEMORY)_EXACT_DATA_WINDOW_REQUIRED/.test(message);
        const transient =
          frameUnavailable ||
          /LIVE_(DATA_XML_CONTEXT_CHANGED|MEMORY_NATIVE_TIMEOUT)/.test(message) ||
          (target.catalog && message.includes("LIVE_DATA_XML_COMMITTED_LOCAL_SOURCE_REQUIRED"));
        if (attempt >= (frameUnavailable ? 32 : 7) || !transient) throw error;
        // The original Activity dialog can outlast the other readback retries,
        // particularly after removing the last record from a local catalog.
        await this.pause(120);
      }
    }
  }
  private async checkSnapshot(s: Snapshot, w: EditorWindow) {
    if ((await this.archive(s.target.archive)).sha256 !== s.archiveSha256)
      throw Error("LIVE_DATA_ARCHIVE_CHANGED");
    const current = await this.capture(await this.window(s.target, w), s.target);
    if (current.fingerprint !== s.fingerprint || current.source !== s.source)
      throw Error("LIVE_DATA_STALE_BUFFER");
    return current;
  }
  private async readAuthoringReferences(s: Snapshot, refs: readonly GuiCatalogReference[]) {
    for (const ref of refs) {
      if (!liveCatalogReferences.element.shape.domain.safeParse(ref.domain).success)
        throw Error("LIVE_DATA_REFERENCE_OUTSIDE_CATALOGS: " + ref.domain + ":" + ref.id);
    }
    const requested = liveCatalogReferences.parse(refs);
    const w = await this.window(s.target, s.window);
    return withEditorLease(w, async () => {
      if ((await this.checkSnapshot(s, w)).bufferModified)
        throw Error("LIVE_DATA_REFERENCE_LOOKUP_REQUIRES_CLEAN_XML");
      const verified: GuiCatalogIdentity[] = [];
      for (const ref of requested) {
        const found = await findLiveCatalogEntry(
          this.desktop,
          await this.window(s.target, w),
          ref,
          this.pause,
        );
        if (found) verified.push(found);
      }
      await this.selectAnchorXml(await this.window(s.target, w), s.target);
      if ((await this.checkSnapshot(s, w)).bufferModified)
        throw Error("LIVE_DATA_REFERENCE_LOOKUP_REQUIRES_CLEAN_XML");
      return verified;
    });
  }
  private async ownsNativeXml(w: EditorWindow, target: Target) {
    const owner = await this.command(await this.window(target, w), 40, {
      field: "history_ownership",
    });
    return (
      (owner.side === "after" || owner.side === "before") && z.uuid().safeParse(owner.token).success
    );
  }
  private async selectAnchorXml(w: EditorWindow, target: Target, allowCommittedSwitch = false) {
    const nativeAnchor = nativeXmlTarget(target);
    if (target.catalog) {
      await this.command(w, 42, nativeAnchor);
      return;
    }
    const preserveManualXml = async (state: Record<string, unknown>) => {
      if (state.modified === 1 && (!allowCommittedSwitch || !(await this.ownsNativeXml(w, target))))
        throw Error("LIVE_DATA_PRESERVE_UNSELECTED_XML_BUFFER");
    };
    const state = await this.command(w, 40, { ...nativeAnchor, field: "status" });
    if (!(state.xmlControl && state.selected && state.mapLocal)) {
      await preserveManualXml(state);
      await this.command(w, 1, {
        ...nativeAnchor,
        ...(target.domain === "Unit" ? { field: "LifeMax" } : {}),
      });
      let ready = false;
      for (let i = 0; i < 20; i++) {
        if ((await this.command(w, 0, nativeAnchor)).unitReady === true) {
          ready = true;
          break;
        }
        await this.pause(150);
      }
      if (!ready) throw Error("LIVE_DATA_ANCHOR_NOT_READY");
      const selected = await this.command(w, 2, nativeAnchor);
      if (selected.source !== path.basename(target.archive))
        throw Error("LIVE_DATA_LOCAL_ANCHOR_REQUIRED");
      // Selection is posted to the original control. Observe completion
      // before changing view; a fixed delay can lose that queued selection.
      let selectionReady = false;
      for (let i = 0; i < 20; i++) {
        const current = await this.command(w, 40, { ...nativeAnchor, field: "status" });
        await preserveManualXml(current);
        if (current.selected && current.mapLocal) {
          selectionReady = true;
          break;
        }
        await this.pause(100);
      }
      if (!selectionReady) throw Error("LIVE_DATA_SELECTION_NOT_READY");
      await this.command(w, 42);
      let xmlReady = false,
        reselected = false;
      for (let i = 0; i < 30; i++) {
        const current = await this.command(w, 40, { ...nativeAnchor, field: "status" });
        if (current.xmlControl && current.selected && current.mapLocal && current.readOnly !== 1) {
          xmlReady = true;
          break;
        }
        await preserveManualXml(current);
        // Original XML View can clear the list selection. Re-select only
        // the same local anchor, once, after proving no manual buffer exists.
        if (current.xmlControl && current.mapLocal && !current.selected && !reselected) {
          await this.command(w, 2, nativeAnchor);
          reselected = true;
        }
        await this.pause(100);
      }
      if (!xmlReady) throw Error("LIVE_DATA_XML_VIEW_NOT_READY");
    }
  }
  private async selectAnchorWithRetry(
    w: EditorWindow,
    target: Target,
    sha256: string,
    allowCommittedSwitch = false,
  ) {
    try {
      await this.selectAnchorXml(await this.window(target, w), target, allowCommittedSwitch);
    } catch (error) {
      if (!/LIVE_DATA_SELECTION_NOT_READY|LIVE_MEMORY_NATIVE_TIMEOUT/.test(String(error)))
        throw error;
      // Only view selection is retried. The archive and process must still match.
      if ((await this.archive(target.archive)).sha256 !== sha256)
        throw Error("LIVE_DATA_ARCHIVE_CHANGED", { cause: error });
      await this.selectAnchorXml(await this.window(target, w), target, allowCommittedSwitch);
    }
  }
  private async savedCatalog(
    archive: string,
    domain: Target["domain"],
    manifest: Awaited<ReturnType<typeof inspectArchive>>,
    refuseOversized = false,
  ) {
    const expected = dataComponent(domain).toLowerCase();
    const component = manifest.entries.find(
      (entry) =>
        !entry.internal &&
        entry.locale === 0 &&
        entry.name.replaceAll("\\", "/").toLowerCase() === expected,
    );
    if (!component) return undefined;
    if (component.size > limit) {
      if (refuseOversized) throw Error("LIVE_DATA_XML_BUFFER_BOUND");
      return undefined;
    }
    const source = (await readArchiveEntry(archive, component.name)).toString("utf8");
    dataXmlSignature(source);
    return source;
  }
  private async savedDataspaceAnchor(
    target: Target,
    knownManifest?: Awaited<ReturnType<typeof inspectArchive>>,
  ): Promise<Target | undefined> {
    // The archive can guide selection after a Save. The original XML control
    // still has to return the requested record and the selected local anchor.
    const manifest = knownManifest ?? (await inspectArchive(target.archive).catch(() => undefined));
    if (!manifest) return undefined;
    const owners: Array<Target | undefined> = [];
    for (const domain of liveDataAnchorDomain.options) {
      if (domain === target.domain) continue;
      const source = await this.savedCatalog(target.archive, domain, manifest);
      if (!source) continue;
      const entries = catalogEntries(source);
      if (
        !entries.some((entry) => entry.domain === target.domain && entry.object === target.object)
      )
        continue;
      const anchor = entries.find(
        (entry) => entry.domain === domain && anchorId.safeParse(entry.object).success,
      );
      owners.push(anchor?.object ? { ...target, domain, object: anchor.object } : undefined);
    }
    return owners.length === 1 ? owners[0] : undefined;
  }
  private async captureCatalog(w: EditorWindow, target: CatalogTarget) {
    return this.capture(await this.window(target, w), target).catch(async (error: unknown) => {
      // The Windows bridge can wrap a native rejection in a JSON error envelope.
      const required = "LIVE_DATA_XML_COMMITTED_LOCAL_SOURCE_REQUIRED";
      if (
        !(error instanceof Error) ||
        (error.message !== required && error.message !== JSON.stringify({ error: required }))
      )
        throw error;
      await this.command(await this.window(target, w), 42, nativeXmlTarget(target));
      return this.observeCommittedBuffer(w, target);
    });
  }
  async list(input: z.input<typeof dataListSchema>) {
    return this.run(async () => {
      const args = dataListSchema.parse(input);
      const archive = await this.archive(args.archive);
      const w = await resolveEditorModuleContext(
        this.desktop,
        { ...args, archive: archive.archive },
        this.pause,
        "Data",
      );
      const target: CatalogTarget = {
        archive: archive.archive,
        windowId: w.windowId,
        domain: args.domain,
        catalog: true,
      };
      return withEditorLease(w, async () => {
        const captured = await this.captureCatalog(w, target);
        await this.window(target, w);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_DATA_ARCHIVE_CHANGED");
        const query = args.text?.toLowerCase() ?? "";
        const catalogRevision = digest(
          JSON.stringify([
            target.archive,
            w.processStart,
            w.windowId,
            target.domain,
            query,
            captured.source,
          ]),
        );
        if (args.expectedRevision && args.expectedRevision !== catalogRevision)
          throw Error("LIVE_DATA_CATALOG_REVISION_CHANGED");
        const records = captured.declarations.filter(
          (node) =>
            !query ||
            [node.tag, node.attrs.id, node.attrs.parent].some((value) =>
              value?.toLowerCase().includes(query),
            ),
        );
        const items = records.slice(args.offset, args.offset + args.limit).map((node) => ({
          id: node.attrs.id ?? null,
          type: node.tag,
          domain: dataDomainFromType(node.tag) ?? null,
          ...(node.attrs.parent !== undefined && { parent: node.attrs.parent }),
        }));
        const end = args.offset + items.length;
        return {
          mode: "local_data_catalog",
          windowId: w.windowId,
          dataspace: args.domain,
          component: dataComponent(args.domain),
          fingerprint: digest(captured.source),
          catalogRevision,
          total: records.length,
          offset: args.offset,
          nextOffset: end < records.length ? end : null,
          items,
          mapMutation: false,
          saved: false,
        };
      });
    });
  }
  private async captureRecord(
    w: EditorWindow,
    requested: Target,
    sha256: string,
    allowCommittedSwitch: boolean,
    dataspace?: Target["domain"],
  ) {
    if (dataspace) {
      const target = { ...requested, domain: dataspace, catalog: true as const };
      const captured = await this.captureCatalog(w, target);
      requireCatalogRecord(captured.declarations, requested);
      return { target, captured };
    }
    await this.selectAnchorWithRetry(w, requested, sha256, allowCommittedSwitch);
    const fresh = await this.window(requested, w);
    try {
      return { target: requested, captured: await this.capture(fresh, requested) };
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "LIVE_DATA_LOCAL_ANCHOR_MISSING")
        throw error;
      const owner = await this.savedDataspaceAnchor(requested);
      if (!owner || (await this.archive(requested.archive)).sha256 !== sha256) throw error;
      await this.selectAnchorWithRetry(fresh, owner, sha256, allowCommittedSwitch);
      const captured = await this.capture(await this.window(owner, w), owner);
      if (!includesAnchor(captured.source, requested)) throw error;
      return { target: owner, captured };
    }
  }
  async read(input: z.input<typeof dataReadSchema>) {
    return this.run(async () => {
      if (this.snapshots.size >= 4)
        throw Error("LIVE_DATA_SNAPSHOT_LIMIT: release completed snapshots");
      const request = dataReadSchema.parse(input);
      const archive = await this.archive(request.archive);
      const requestedAnchor =
        "unit" in request
          ? { object: request.unit, domain: "Unit" as const }
          : { object: request.object, domain: request.domain };
      const source = { archive: archive.archive, windowId: request.windowId };
      const w = await resolveEditorModuleContext(this.desktop, source, this.pause, "Data");
      const requested: Target = {
        archive: archive.archive,
        windowId: w.windowId,
        ...requestedAnchor,
      };
      return withEditorLease(w, async () => {
        const history = await dataGroupJournal.read(w, archive.archive);
        const allowCommittedSwitch = history?.windowId === w.windowId && !history.pending;
        const retained =
          !request.dataspace && allowCommittedSwitch && history.sha256 === archive.sha256
            ? retainedCatalogOwner(timelineCatalogs(history), requested)
            : undefined;
        const dataspace =
          request.dataspace ??
          (retained && retained.entry.domain !== requested.domain
            ? retained.entry.domain
            : undefined);
        const { target, captured } = await this.captureRecord(
          w,
          requested,
          archive.sha256,
          allowCommittedSwitch,
          dataspace,
        );
        const fresh = await this.window(target, w);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_DATA_ARCHIVE_CHANGED");
        let declaredFields: { path: string; xml: string | null }[] | undefined;
        if (request.fields) {
          const document = new DataDocument(captured.source);
          const record = document.resolve({
            domain: requestedAnchor.domain,
            id: requestedAnchor.object,
          });
          let bytes = 0;
          declaredFields = request.fields.map((path) => {
            const field = document.fieldNode(record, path);
            const xml = field ? captured.source.slice(field.start, field.end) : null;
            bytes += Buffer.byteLength(xml ?? "");
            if (bytes > 16384)
              throw Error("LIVE_DATA_FIELD_OUTPUT_BOUND: request fewer or narrower field paths");
            return { path, xml };
          });
        }
        const id = randomUUID();
        this.snapshots.set(id, {
          target,
          ...(dataspace && { catalogRecord: requestedAnchor }),
          window: fresh,
          archiveSha256: archive.sha256,
          source: captured.source,
          fingerprint: captured.fingerprint,
          expires: Date.now() + 600000,
        });
        return {
          snapshotId: id,
          fingerprint: digest(captured.source),
          bytes: Buffer.byteLength(captured.source),
          bufferModified: captured.bufferModified,
          archive: target.archive,
          windowId: w.windowId,
          sourceWindowId: request.windowId,
          anchor: dataspace ? requestedAnchor : { domain: target.domain, object: target.object },
          ...(dataspace && { dataspace, component: dataComponent(dataspace) }),
          ...(declaredFields && { declaredFields }),
          ...(!dataspace && target.domain !== requestedAnchor.domain && { requestedAnchor }),
          file,
          application: "current_document",
          copiesCreated: 0,
          reopensMap: false,
          scope: dataspace
            ? "Committed map-local XML dataspace"
            : "Current XML dataspace only; pending typed XML is included in the snapshot",
        };
      });
    });
  }
  async author(input: z.input<typeof dataAuthorSchema>) {
    return this.run(async () => {
      const args = dataAuthorSchema.parse(input),
        s = this.snapshots.get(args.snapshotId);
      if (!s || s.expires < Date.now()) throw Error("LIVE_DATA_SNAPSHOT_EXPIRED");
      const prepared = await this.prepareAuthor(
        s,
        args.script,
        args.verifyModel ?? !!s.catalogRecord,
      );
      if (prepared.status === "preparation_failed") return prepared;
      const { candidate, signature, receipt, changes, catalogReferences } = prepared;
      checkFogSpeedChanges(s.source, candidate);
      if (!args.apply) return { status: "prepared", ...receipt, nativeMutationAttempted: false };
      return this.applyCandidate(
        args.snapshotId,
        s,
        candidate,
        signature,
        receipt,
        changes,
        catalogReferences,
      );
    });
  }
  private async prepareAuthor(
    s: Snapshot,
    script: string,
    verifyModel: boolean,
    source = s.source,
  ) {
    const factory = this.factory();
    if (!factory) throw Error("LIVE_DATA_AUTHORING_RUNTIME_UNAVAILABLE");
    const root = this.workspace.resolveUserPath(
      path.join(".sc2mcp-output", "live-data", randomUUID()),
    );
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), source, { flag: "wx" });
    await fs.writeFile(
      path.join(root, "Base.SC2Data/GameData.xml"),
      '<Includes><Catalog path="GameData/LiveData.xml"/></Includes>',
    );
    await fs.writeFile(
      path.join(root, "ComponentList.SC2Components"),
      '<Components><DataComponent Type="gada">GameData</DataComponent></Components>',
    );
    const before = await directoryManifest(root);
    let runtime: LiveRuntime | undefined;
    try {
      runtime = await factory(root);
      if (!runtime.authorData) throw Error("LIVE_DATA_AUTHORING_COMPILER_UNAVAILABLE");
      const references = new Map<string, GuiCatalogIdentity>();
      const result = resultSchema.parse(
        await runtime.authorData(script, file, async (requested) => {
          const verified = await this.readAuthoringReferences(s, requested);
          for (const ref of verified) {
            const key = JSON.stringify([ref.domain, ref.id]);
            const prior = references.get(key);
            if (prior && prior.source !== ref.source)
              throw Error("LIVE_DATA_REFERENCE_SOURCE_CHANGED: " + ref.domain + ":" + ref.id);
            references.set(key, ref);
          }
          if (references.size > liveCatalogReferenceLimit)
            throw Error("LIVE_DATA_REFERENCE_LOOKUP_BOUND");
          return verified;
        }),
      );
      if (result.ok !== true)
        return {
          status: "preparation_failed" as const,
          result,
          nativeMutationAttempted: false,
          root,
        };
      if (runtime.workspace.draftFiles().length || runtime.workspace.binary.draftFiles().length)
        throw Error("LIVE_DATA_INCOMPLETE_TRANSACTION_GROUP");
      const after = await directoryManifest(root);
      const other = before.filter((x) => x.file !== file);
      const otherAfter = after.filter((x) => x.file !== file);
      if (JSON.stringify(other) !== JSON.stringify(otherAfter))
        throw Error("LIVE_DATA_MULTI_COMPONENT_BATCH_UNSUPPORTED");
      const candidate = await fs.readFile(path.join(root, file), "utf8"),
        signature = dataXmlSignature(candidate);
      if (!includesAnchor(candidate, s.catalogRecord ?? s.target))
        throw Error("LIVE_DATA_ANCHOR_REMOVAL_UNSUPPORTED");
      const changes = verifyModel ? dataModelChanges(source, candidate) : undefined;
      const catalogReferences = [...references.values()];
      const receipt = {
        root,
        file,
        result,
        candidateSha256: digest(candidate),
        copiesCreated: 0,
        reopensMap: false,
        saved: false,
        ...(changes ? { changes } : {}),
        ...(catalogReferences.length ? { catalogReferences } : {}),
      };
      return {
        status: "prepared" as const,
        candidate,
        signature,
        receipt,
        changes,
        catalogReferences,
      };
    } finally {
      await runtime?.close();
    }
  }
  private async groupSnapshot(
    w: EditorWindow,
    target: Target,
    sha256: string,
    record?: Snapshot["catalogRecord"],
  ): Promise<Snapshot> {
    return dataHistory.groupSnapshot(this.dataHistoryContext(), w, target, sha256, record);
  }
  private async groupFrame(input: z.infer<typeof dataTarget>) {
    return dataHistory.groupFrame(this.dataHistoryContext(), input);
  }
  private async groupStates(w: EditorWindow, group: DataGroupContext, desired: DataGroupSide) {
    return dataHistory.groupStates(this.dataHistoryContext(), w, group, desired);
  }
  private groupUnitAbilityContext(
    w: EditorWindow,
    group: Pick<DataGroupContext, "archive" | "windowId" | "sha256">,
    unit: string,
    allowOwnedDialog = false,
  ) {
    return dataHistory.groupUnitAbilityContext(
      this.dataHistoryContext(),
      w,
      group,
      unit,
      allowOwnedDialog,
    );
  }
  private async groupUnitAbilitySide(
    w: EditorWindow,
    group: DataGroupContext,
  ): Promise<GroupUnitAbilitySide | undefined> {
    return dataHistory.groupUnitAbilitySide(this.dataHistoryContext(), w, group);
  }
  private async currentTimeline(w: EditorWindow, archive: string, sha256: string) {
    return dataHistory.currentTimeline(this.dataHistoryContext(), w, archive, sha256);
  }
  private async beginDataGroup(
    w: EditorWindow,
    history: DataGroupTimeline,
    movement: DataGroupTransition,
  ) {
    return dataHistory.beginDataGroup(this.dataHistoryContext(), w, history, movement);
  }
  private async moveGroup(
    w: EditorWindow,
    history: DataGroupTimeline,
    movement: DataGroupTransition,
    states: ReadonlyMap<DataGroupEntry, DataGroupSide>,
    status: "applied" | "undone" | "redone" | "recovered",
  ) {
    return dataHistory.moveGroup(this.dataHistoryContext(), w, history, movement, states, status);
  }
  private async prepareGroupCatalog(
    snapshot: Snapshot,
    batch: GroupEdit[],
    initialCandidate?: string,
  ) {
    return (await import("./dataGroupEdits.js")).prepareGroupCatalog(
      this.dataGroupEditsContext(),
      snapshot,
      batch,
      initialCandidate,
    );
  }
  async authorGroup(input: z.input<typeof dataGroupSchema>) {
    return (await import("./dataGroupEdits.js")).authorGroup(this.dataGroupEditsContext(), input);
  }
  async groupHistory(input: z.infer<typeof dataTarget>) {
    return (await import("./dataGroupEdits.js")).groupHistory(this.dataGroupEditsContext(), input);
  }
  async groupStep(direction: "undo" | "redo", input: z.infer<typeof dataGroupStepSchema>) {
    return (await import("./dataGroupEdits.js")).groupStep(this.dataGroupEditsContext(), direction, input);
  }
  async groupRecover(input: z.infer<typeof dataGroupRecoverSchema>) {
    return (await import("./dataGroupEdits.js")).groupRecover(this.dataGroupEditsContext(), input);
  }
  /** Apply one add-only XML patch through the same guarded native buffer path. */
  async appendXml(input: z.input<typeof dataAppendXmlSchema>) {
    return this.run(async () => {
      const args = dataAppendXmlSchema.parse(input),
        snapshot = this.snapshots.get(args.snapshotId);
      if (!snapshot || snapshot.expires < Date.now()) throw Error("LIVE_DATA_SNAPSHOT_EXPIRED");
      const { candidate, entries } = appendDataXml(snapshot.source, args.xml);
      checkFogSpeedChanges(snapshot.source, candidate);
      const signature = dataXmlSignature(candidate);
      const receipt = {
        candidateSha256: digest(candidate),
        entries,
        copiesCreated: 0,
        reopensMap: false,
        saved: false,
      };
      if (!args.apply) return { status: "prepared", ...receipt, nativeMutationAttempted: false };
      const verifyModel = args.verifyModel ?? !!snapshot.catalogRecord;
      return this.applyCandidate(
        args.snapshotId,
        snapshot,
        candidate,
        signature,
        receipt,
        verifyModel
          ? entries.map(({ domain, id }) => ({ domain, id, operation: "create" }))
          : undefined,
      );
    });
  }
  private async preflightCandidate(
    s: Snapshot,
    w: EditorWindow,
    modelChanges: readonly DataModelChange[] | undefined,
    catalogReferences: readonly GuiCatalogIdentity[],
    allowCommittedXml = false,
  ) {
    return (await import("./dataCommit.js")).preflightCandidate(
      this.dataCommitContext(),
      s,
      w,
      modelChanges,
      catalogReferences,
      allowCommittedXml,
    );
  }
  private async snapshotTimeline(
    w: EditorWindow,
    s: Snapshot,
    previous: DataGroupTimeline | undefined,
  ) {
    return (await import("./dataCommit.js")).snapshotTimeline(this.dataCommitContext(), w, s, previous);
  }
  private async applyCandidate<T extends object>(
    id: string | undefined,
    s: Snapshot,
    candidate: string,
    signature: string,
    receipt: T,
    modelChanges?: readonly DataModelChange[],
    catalogReferences: readonly GuiCatalogIdentity[] = [],
    groupId?: string,
  ) {
    return (await import("./dataCommit.js")).applyCandidate(
      this.dataCommitContext(),
      id,
      s,
      candidate,
      signature,
      receipt,
      modelChanges,
      catalogReferences,
      groupId,
    );
  }
  release(id: string) {
    this.snapshots.delete(z.string().uuid().parse(id));
    return { released: true, mapMutation: false };
  }
  async close() {
    this.closed = true;
    await this.pending;
    this.snapshots.clear();
    this.groupTickets.clear();
    await this.desktop.close?.();
  }
}
