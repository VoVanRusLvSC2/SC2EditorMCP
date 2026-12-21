// Work with the open Text Editor and its active locale. Direct entries and font styles use
// native controls, and locale exports verify the current table contents.

import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { directoryManifest, inspectArchive, readArchiveGroup, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { scanXml } from "../../core/xmlScanner.js";
import { fontStyleFile } from "../../core/formats/fontStylePaths.js";
import { ComponentTransfer, ComponentTransferError } from "./componentTransfer.js";
import { currentArchive, currentModuleWindow, liveDigest } from "./identity.js";
import { NativeMemoryTimeout, WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";
import { documentDirty } from "./desktop.js";
import { PendingText, type PendingTextRecord } from "./pendingText.js";
import type { LiveRuntimeFactory } from "./runtime.js";
import { withEditorLease } from "./editorLease.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
import {
  parseNativeLocale,
  parseArchivedGameStrings,
  nativeLocaleEntriesSignature,
  type NativeLocaleEntry,
  nativeLocaleSignature,
  localeComponents,
  encodeNativeLocale,
} from "./nativeLocale.js";

const localeCode = z.string().regex(/^[a-z]{2}[A-Z]{2}$/);
const fontStyleId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/);
// eslint-disable-next-line no-control-regex -- reject control characters in native text
const textEntryValue = z.string().min(1).max(499).refine(value => !/[\x00-\x1F\x7F]/.test(value), "Use single-line text");
export const textReadSchema = z
  .object({
    archive: z.string().min(1).max(4096),
    windowId: z.string().regex(/^\d+$/),
    locale: localeCode,
    keys: z.array(z.string().min(1).max(512)).max(50).default([]),
  })
  .strict();
export const textAuthorSchema = z
  .object({
    snapshotId: z.string().uuid(),
    script: z.string().min(1).max(65536),
    apply: z.boolean().default(false),
  })
  .strict();
export const textVerifySchema = textReadSchema
  .omit({ keys: true })
  .extend({ pendingId: z.string().uuid() })
  .strict();
const fontNumberProperty = z.enum(["height", "shadowOffset", "outlineWidth"]);
const fontColorProperty = z.enum([
  "textColorStart", "textColorEnd", "disabledColorStart", "disabledColorEnd",
  "highlightColorStart", "highlightColorEnd", "hotkeyColorStart", "hotkeyColorEnd",
  "hyperlinkColorStart", "hyperlinkColorEnd", "glowColor",
]);
const fontChoiceProperty = z.enum(["font", "horizontalJustify", "verticalJustify"]);
const fontFlagProperty = z.enum([
  "bold", "glow", "hintStyleLcd", "hintStyleLcdVertical", "hintStyleLight", "hintStyleNormal",
  "hintingAuto", "hintingDefault", "hintingOff", "inlineJustification", "italic", "outline",
  "shadow", "tightGradient", "uppercase",
]);
const fontStyleGuards = z.object({
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  expectedStyleHash: z.string().regex(/^\d+$/),
}).strict();
const rgbHex = z.string().regex(/^[a-f0-9]{6}$/i);
export const textStyleSchema = textReadSchema.pick({ archive: true, windowId: true }).extend({
  id: fontStyleId,
  change: z.union([
    fontStyleGuards.extend({ property: fontNumberProperty, value: z.number().int().min(-256).max(2048) }),
    fontStyleGuards.extend({ property: fontColorProperty, value: rgbHex }),
    // eslint-disable-next-line no-control-regex -- reject control characters in font names
    fontStyleGuards.extend({ property: fontChoiceProperty, value: z.string().min(1).max(127).regex(/^[^\x00-\x1F\x7F]+$/) }),
    fontStyleGuards.extend({ property: fontFlagProperty, value: z.boolean() }),
  ]).optional(),
}).strict();
export const textStyleCreateSchema = textStyleSchema.omit({ change: true }).extend({
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
  template: fontStyleId.optional(),
}).strict();
export const textCreateSchema = textReadSchema.omit({ keys: true }).extend({
  name: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/).max(96)
    .refine(name => !/^DOCSTR_/i.test(name), "Supply the name without the DOCSTR_ prefix"),
  value: textEntryValue,
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const textRemoveSchema = textReadSchema.omit({ keys: true }).extend({
  key: z.string().regex(/^DOCSTR_[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/).max(103),
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const textSetSchema = textRemoveSchema.extend({ value: textEntryValue }).strict();
export const textLocaleSchema = textReadSchema.pick({ archive: true, windowId: true }).extend({
  select: z.object({ locale: localeCode, expectedActive: localeCode }).strict().optional(),
}).strict();
const nativeLocaleMenu = z.object({ active: localeCode, registered: z.array(localeCode).min(1).max(32) });
const createPreparation = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("ready"), guard: z.string().regex(/^\d+$/) }),
]);
const entryPreparation = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("ready"), guard: z.string().regex(/^\d+$/), value: z.string().optional() }),
]);
const createResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending"), phase: z.string().optional(), count: z.number().optional(), selected: z.number().optional() }),
  z.object({ status: z.literal("created"), id: z.string(), groupedHistory: z.boolean().default(false) }),
  z.object({ status: z.literal("not_submitted") }),
]);
const styleField = z.object({ value: z.string().max(16), enabled: z.boolean() });
const styleReadback = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({
    status: z.literal("read"), styleHash: z.string().regex(/^\d+$/),
    fields: z.object({ height: styleField, shadowOffset: styleField, outlineWidth: styleField }),
    colors: z.partialRecord(fontColorProperty, z.object({ value: rgbHex.nullable(), enabled: z.boolean() })).optional(),
    choices: z.partialRecord(fontChoiceProperty, z.object({
      value: z.string().max(511).nullable(), enabled: z.boolean(), options: z.array(z.string().max(511)).max(128),
    })).optional(),
    flags: z.partialRecord(fontFlagProperty, z.object({ value: z.boolean().nullable(), enabled: z.boolean() })).optional(),
  }),
]);
const styleCreation = z.object({ status: z.enum([
  "opening", "submitted", "not_submitted", "template_not_found", "id_exists", "unknown",
]) });
type Target = z.infer<typeof textReadSchema>;
type TextEntryArchive = NonNullable<PendingTextRecord["entryChange"]>;
interface Snapshot {
  target: Target;
  window: EditorWindow;
  archiveSha256: string;
  source: string;
  signature: string;
  expires: number;
}

async function savedFontStyleIds(archive: string) {
  const source = await readArchiveEntry(archive, fontStyleFile, { timeoutMs: 5000 });
  const { rootIds, nodes, diagnostics } = scanXml(source.toString("utf8"));
  const root = nodes[rootIds[0]];
  if (rootIds.length !== 1 || root?.tag !== "StyleFile" || diagnostics.some(d => d.severity === "error"))
    throw Error("LIVE_FONT_STYLE_COMPONENT_INVALID");
  return root.childIds.map(index => nodes[index]).filter(node => node.tag === "Style").map(node => node.attrs.name);
}

async function savedEntryLocales(archive: string, activeLocale: string, newKey?: string) {
  const activePrefix = activeLocale.toLowerCase() + ".sc2data/",
    activeGameStrings = activePrefix + "localizeddata/gamestrings.txt";
  const manifest = await inspectArchive(archive,{readCapabilities:true});
  const entries = manifest.entries
    .map(({ name, size }) => ({ name, size, path: name.replaceAll("\\", "/").toLowerCase() }))
    .filter(entry => entry.path === activeGameStrings ||
      (!entry.path.startsWith(activePrefix) && /^[a-z]{4}\.sc2data\/localizeddata\/[a-z][a-z0-9_]*\.txt$/.test(entry.path)))
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (entries.length > 97 || new Set(entries.map(entry => entry.path)).size !== entries.length)
    throw Error("LIVE_TEXT_REMOVE_ARCHIVE_LOCALE_BOUND");
  if (newKey && entries.filter(entry => entry.path.endsWith("/gamestrings.txt")).length > 32)
    throw Error("LIVE_TEXT_CREATE_LOCALE_BOUND");
  let gameStrings: NativeLocaleEntry[] = [];
  const otherLocaleFiles: TextEntryArchive["otherLocaleFiles"] = [];
  for await (const {entry,bytes} of readArchiveGroup(archive,entries,manifest,{timeoutMs:5000})) {
    if (newKey && entry.path.endsWith("/gamestrings.txt")) {
      const lines = bytes.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
      if (lines.some(line => line.includes("=") && line.slice(0, line.indexOf("=")).toLowerCase() === newKey))
        throw Error("LIVE_TEXT_CREATE_KEY_EXISTS");
    }
    if (entry.path === activeGameStrings) gameStrings = parseArchivedGameStrings(bytes.toString("utf8"));
    else otherLocaleFiles.push({ file: entry.path, sha256: liveDigest(bytes) });
  }
  return { gameStrings, otherLocaleFiles };
}

/** Existing Text generator + original locale export/import of the current open document. */
export class LiveText {
  busy = false;
  private closed = false;
  private pending?: Promise<unknown>;
  private snapshots = new Map<string, Snapshot>();
  private readonly imports = new PendingText();
  constructor(
    private readonly workspace: Workspace,
    private readonly factory: () => LiveRuntimeFactory | undefined,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}
  capabilities() {
    return {
      backend: "original_locale_transfer",
      tools: ["live.text.locale", "live.text.read", "live.text.author", "live.text.verify", "live.text.release", "live.text.style", "live.text.style_create", "live.text.create", "live.text.set", "live.text.remove"],
      scope:
        "One existing locale's exportable local text tables, including GUI names and hotkeys; existing Text generator and original import",
      copiesCreated: 0,
      reopensMap: false,
      savesMap: false,
      limits: "1 MiB/10000 entries; four snapshots for ten minutes; one locale per batch",
      unsupported: [
        "Deleting keys through a merge import",
        "Font/style/assets and other locales in the same batch",
        "Unreferenced strings absent from original export",
        "Rendered acceptance from text readback alone",
      ],
      verification:
        "Native locale exports stay stale until Save: retain shared pending guard, then live.text.verify; no import replay",
      nativeStyle: "Create a local style from the original dialog or edit its font, alignment, flags, numeric fields and RGB swatches",
      nativeCreate: "New DOCSTR_ key with a single-line value in the active locale",
      nativeSet: "Set one existing DOCSTR_ value through the original Text Entry control in the active locale",
      nativeRemove: "Exact existing DOCSTR_ value in the active locale, with saved text in other locales preserved",
      nativeLocale: "Read or select a registered locale through the original Map > Locale menu in the current Text window",
    };
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_TEXT_WORKFLOW_BUSY");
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
  private async window(target: Pick<Target, "archive" | "windowId">, previous?: EditorWindow) {
    if (!previous) {
      const current = await resolveEditorModuleContext(this.desktop, target, this.pause, "Text");
      target.windowId = current.windowId;
      return current;
    }
    return currentModuleWindow(this.desktop, target, "Text", previous);
  }
  private async capture(window: EditorWindow, locale: string) {
    const result = await new ComponentTransfer(this.desktop, this.pause).locale(window, locale);
    if (result.source === undefined) throw Error("LIVE_TEXT_EXPORT_UNCONFIRMED");
    return { source: result.source, signature: nativeLocaleSignature(result.source) };
  }
  private async reserveTextChange(
    window: EditorWindow, target: Pick<Target, "archive" | "locale">, archiveSha256: string,
    pendingId: string, expectedFile: string, candidate: string, signature: string,
    entryChange?: TextEntryArchive,
  ) {
    await fs.writeFile(expectedFile, candidate, { flag: "wx" });
    await this.imports.reserve(window, {
      id: pendingId, archive: target.archive, locale: target.locale,
      processId: window.processId, processStart: window.processStart,
      archiveSha256, expectedFile, expectedSha256: liveDigest(candidate), signature,
      ...(entryChange ? { entryChange } : {}),
    });
  }
  async locale(input: z.infer<typeof textLocaleSchema>) {
    return this.run(async () => {
      const { select, windowId, archive: file } = textLocaleSchema.parse(input);
      const { archive, sha256 } = await currentArchive(this.workspace.root, file);
      const target = { archive, windowId }, window = await this.window(target);
      return withEditorLease(window, async () => {
        const fresh = await this.window(target, window);
        const read = async (frame: EditorWindow) => nativeLocaleMenu.parse(await this.desktop.command(frame, 50, {
          field: "trigger_locale_menu",
        }));
        const before = await read(fresh);
        const receipt = { archive, windowId: target.windowId, sha256, copiesCreated: 0,
          reopensMap: false, retryMutation: false };
        const noMapChange = { mapMutation: false, saved: false };
        if (!select) return { ...receipt, ...noMapChange, ...before, status: "read" };
        if (select.expectedActive !== before.active) throw Error("LIVE_TEXT_LOCALE_ACTIVE_CHANGED");
        if (!before.registered.includes(select.locale)) throw Error("LIVE_TEXT_LOCALE_UNAVAILABLE");
        if (before.active === select.locale) return { ...receipt, ...noMapChange, ...before, status: "unchanged" };
        const pending = await this.imports.read(fresh, archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        if (documentDirty(fresh) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
          throw Error("LIVE_TEXT_LOCALE_CLEAN_DOCUMENT_REQUIRED");
        const unknown = (error: string) => ({ ...receipt, status: "unknown", previous: before.active,
          requested: select.locale, error });
        try {
          z.object({ status: z.literal("submitted") }).parse(await this.desktop.command(fresh, 50, {
            field: "text_locale_select", value: select.locale, expected: before.active,
          }));
        } catch (error) {
          if (!(error instanceof NativeMemoryTimeout) || error.field !== "text_locale_select" || error.nativeState !== 1)
            throw error;
          // The original locale command started. Observe its result without replaying it.
        }
        const deadline = performance.now() + 5000;
        do {
          try {
            const current = await this.window(target, fresh);
            const after = await read(current);
            if (after.active === select.locale && after.registered.length === before.registered.length &&
                after.registered.every(code => before.registered.includes(code))) {
              const verifiedWindow = await this.window(target, current);
              if (documentDirty(verifiedWindow) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
                return unknown("LIVE_TEXT_LOCALE_DOCUMENT_CHANGED_AFTER_SELECTION");
              return { ...receipt, ...noMapChange, ...after, previous: before.active, status: "selected" };
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!(error instanceof NativeMemoryTimeout) &&
                !["LIVE_CURRENT_MODULE_WINDOW_CHANGED", "LIVE_TRIGGER_LOCALE_MENU_UNAVAILABLE",
                  "LIVE_TRIGGER_LOCALE_MENU_UNCONFIRMED"].includes(message)) return unknown(message);
          }
          await this.pause(120);
        } while (performance.now() < deadline);
        return unknown("LIVE_TEXT_LOCALE_READBACK_UNCONFIRMED");
      });
    });
  }
  async create(input: z.infer<typeof textCreateSchema>) {
    return this.run(async () => {
      const { name, value, locale, expectedSha256, windowId, archive: file } = textCreateSchema.parse(input);
      const { archive, sha256 } = await currentArchive(this.workspace.root, file);
      if (expectedSha256 !== sha256) throw Error("LIVE_TEXT_ARCHIVE_CHANGED");
      const target = { archive, windowId, locale }, key = "DOCSTR_" + name;
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const pending = await this.imports.read(window, archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        if (documentDirty(window)) throw Error("LIVE_TEXT_CREATE_CLEAN_LOCALE_REQUIRED");
        const captured = await this.capture(window, locale);
        const normalized = key.toLowerCase();
        if (parseNativeLocale(captured.source).some(entry => entry.key.toLowerCase() === normalized))
          throw Error("LIVE_TEXT_CREATE_KEY_EXISTS");
        // A text ID is shared by the document even when a value exists only in
        // a different locale and is absent from the active locale's export.
        const { gameStrings, otherLocaleFiles } = await savedEntryLocales(archive, locale, normalized);
        const entryChange = {
          activeGameStringsSignature: nativeLocaleEntriesSignature([
            ...gameStrings, { file: "LocalizedData/GameStrings.txt", key, value },
          ]),
          otherLocaleFiles,
        };
        const candidate = captured.source.replace(/[\r\n]*$/, "") + "\r\n[LocalizedData/GameStrings.txt]" +
          key + "=" + value + "\r\n";
        const signature = nativeLocaleSignature(candidate);
        const selection = { field: "text_create_prepare", unit: name, value: locale };
        const deadline = performance.now() + 5000;
        let native = createPreparation.parse(await this.desktop.command(window, 50, selection));
        while (native.status === "pending" && performance.now() < deadline) {
          await this.pause(120);
          native = createPreparation.parse(await this.desktop.command(window, 50, selection));
        }
        if (native.status !== "ready") throw Error("LIVE_TEXT_CREATE_VIEW_UNCONFIRMED");
        const fresh = await this.window(target, window);
        if (documentDirty(fresh) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
          throw Error("LIVE_TEXT_CREATE_CLEAN_LOCALE_REQUIRED");
        const pendingId = randomUUID();
        const directory = path.join(this.workspace.root, ".sc2mcp-output/editor-live/text", pendingId);
        await fs.mkdir(directory, { recursive: true });
        await this.reserveTextChange(fresh, target, sha256, pendingId,
          path.join(directory, "ExpectedLocale.txt"), candidate, signature, entryChange);
        const receipt = { archive, windowId: target.windowId, locale, key, saved: false, copiesCreated: 0,
          reopensMap: false, retryMutation: false };
        try {
          let result = createResult.parse(await this.desktop.command(fresh, 69, {
            ...selection, field: "text_create", expected: native.guard, token: pendingId, payload: value,
          }));
          if (result.status === "not_submitted") {
            await this.imports.release(fresh, archive, pendingId);
            return { ...receipt, status: result.status };
          }
          const settleUntil = performance.now() + 12000;
          while (result.status === "pending" && performance.now() < settleUntil) {
            await this.pause(120);
            result = createResult.parse(await this.desktop.command(fresh, 69, {
              field: "text_create_continue", token: pendingId,
            }));
          }
          if (result.status === "pending") throw Error("LIVE_TEXT_CREATE_DID_NOT_SETTLE: " + JSON.stringify(result));
          if (result.status !== "created" || result.id !== key ||
              (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
            throw Error("LIVE_TEXT_CREATE_RESULT_CHANGED");
          return { ...receipt, status: "create_submitted", pendingId, nativeSaveRequired: true,
            groupedHistory: result.groupedHistory };
        } catch (error) {
          return { ...receipt, status: "unknown", pendingId, error: String(error) };
        }
      });
    });
  }
  async remove(input: z.infer<typeof textRemoveSchema>) {
    return this.changeEntry(textRemoveSchema.parse(input));
  }
  async set(input: z.infer<typeof textSetSchema>) {
    const { value, ...target } = textSetSchema.parse(input);
    return this.changeEntry(target, value);
  }
  private async changeEntry(input: z.infer<typeof textRemoveSchema>, value?: string) {
    return this.run(async () => {
      const { key, locale, expectedSha256, windowId, archive: file } = input;
      const editing = value !== undefined;
      const errorPrefix = editing ? "LIVE_TEXT_SET" : "LIVE_TEXT_REMOVE";
      const { archive, sha256 } = await currentArchive(this.workspace.root, file);
      if (expectedSha256 !== sha256) throw Error("LIVE_TEXT_ARCHIVE_CHANGED");
      const target = { archive, windowId, locale }, window = await this.window(target);
      return withEditorLease(window, async () => {
        const pending = await this.imports.read(window, archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        if (documentDirty(window)) throw Error(errorPrefix + "_CLEAN_LOCALE_REQUIRED");
        const { source } = await this.capture(window, locale);
        const entries = parseNativeLocale(source), normalized = key.toLowerCase();
        const matches = entries.filter(entry => entry.file === "LocalizedData/GameStrings.txt" && entry.key.toLowerCase() === normalized);
        if (matches.length !== 1 || matches[0].key !== key) throw Error(errorPrefix + "_EXACT_KEY_REQUIRED");
        const { gameStrings, otherLocaleFiles } = await savedEntryLocales(archive, locale);
        const savedMatches = gameStrings.filter(entry => entry.key.toLowerCase() === normalized);
        if (savedMatches.length !== 1 || savedMatches[0].key !== key)
          throw Error(errorPrefix + "_EXACT_SAVED_KEY_REQUIRED");
        const receipt = { archive, windowId: target.windowId, locale, key, saved: false, copiesCreated: 0,
          reopensMap: false, retryMutation: false, localeScope: "active_locale" };
        if (editing && matches[0].value === value && savedMatches[0].value === value) {
          const current = await this.window(target, window);
          const menu = nativeLocaleMenu.parse(await this.desktop.command(current, 50, { field: "trigger_locale_menu" }));
          if (menu.active !== locale) throw Error(errorPrefix + "_ACTIVE_LOCALE_REQUIRED");
          if (documentDirty(current) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
            throw Error(errorPrefix + "_CLEAN_LOCALE_REQUIRED");
          return { ...receipt, status: "unchanged", mapMutation: false, value };
        }
        const nextEntries = (list: NativeLocaleEntry[], target: NativeLocaleEntry) => value === undefined
          ? list.filter(entry => entry !== target)
          : list.map(entry => entry === target ? { ...entry, value } : entry);
        const entryChange = {
          activeGameStringsSignature: nativeLocaleEntriesSignature(nextEntries(gameStrings, savedMatches[0])),
          otherLocaleFiles,
        };
        const candidate = nextEntries(entries, matches[0])
          .map(entry => `[${entry.file}]${entry.key}=${entry.value}\r\n`).join("");
        const signature = nativeLocaleSignature(candidate), pendingId = randomUUID();
        const selection = { field: "text_remove_prepare", unit: key, value: locale, token: pendingId };
        const deadline = performance.now() + 5000;
        let native = entryPreparation.parse(await this.desktop.command(window, 50, selection));
        while (native.status === "pending" && performance.now() < deadline) {
          await this.pause(120);
          native = entryPreparation.parse(await this.desktop.command(window, 50, selection));
        }
        if (native.status !== "ready") throw Error(errorPrefix + "_VIEW_UNCONFIRMED");
        if (editing && (native.value !== matches[0].value || native.value !== savedMatches[0].value))
          throw Error("LIVE_TEXT_SET_VALUE_CHANGED");
        const fresh = await this.window(target, window);
        if (documentDirty(fresh) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
          throw Error(errorPrefix + "_CLEAN_LOCALE_REQUIRED");
        const directory = path.join(this.workspace.root, ".sc2mcp-output/editor-live/text", pendingId);
        await fs.mkdir(directory, { recursive: true });
        await this.reserveTextChange(fresh, target, sha256, pendingId,
          path.join(directory, "ExpectedLocale.txt"), candidate, signature, entryChange);
        try {
          const result = z.object({ status: z.enum(["submitted", "not_submitted"]) }).parse(
            await this.desktop.command(fresh, 69, { ...selection, field: editing ? "text_value_set" : "text_remove",
              expected: native.guard, ...(editing ? { payload: value } : {}) }),
          );
          if (result.status === "not_submitted") {
            await this.imports.release(fresh, archive, pendingId);
            return { ...receipt, status: result.status };
          }
          const observe = { ...selection, field: editing ? "text_value_observe" : "text_remove_observe" };
          const readback = z.object({
            status: z.enum([editing ? "edited" : "removed", "pending"]),
            waitingFor: z.enum(["document_dirty", "row_count", "selection", "row_id", "entry_value", "undo_action"]).optional(),
          });
          const settleUntil = performance.now() + 4000;
          let current = readback.parse(await this.desktop.command(fresh, 50, observe));
          while (current.status === "pending" && performance.now() < settleUntil) {
            await this.pause(120);
            current = readback.parse(await this.desktop.command(fresh, 50, observe));
          }
          const unchanged = (await currentArchive(this.workspace.root, archive)).sha256 === sha256;
          if (current.status === "pending" || !unchanged)
            return { ...receipt, status: "unknown", pendingId,
              error: String(Error(errorPrefix + "_READBACK_UNCONFIRMED")),
              waitingFor: unchanged ? current.waitingFor ?? "native_readback" : "archive_revision",
              safeToRetry: false };
          return { ...receipt, pendingId, nativeSaveRequired: true, ...(editing
            ? { status: "set_submitted", nativeValueVerified: true, value, previousValue: matches[0].value }
            : { status: "remove_submitted", nativeRowRemoved: true }) };
        } catch (error) {
          return { ...receipt, status: "unknown", pendingId, error: String(error) };
        }
      });
    });
  }
  async style(input: z.infer<typeof textStyleSchema>) {
    return this.run(async () => {
      const { id, change, ...args } = textStyleSchema.parse(input);
      const { archive, sha256 } = await currentArchive(this.workspace.root, args.archive);
      if (change && change.expectedSha256 !== sha256) throw Error("LIVE_FONT_STYLE_ARCHIVE_CHANGED");
      const target = { ...args, archive };
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const pending = await this.imports.read(window, archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        // The 98745 list view can return abbreviated labels. Pin the exact
        // map-local identifier and disambiguate substring search in saved XML.
        const matches = (await savedFontStyleIds(archive)).filter(name => name?.toLowerCase().includes(id.toLowerCase()));
        if (matches.length !== 1 || matches[0] !== id)
          throw Error("LIVE_FONT_STYLE_EXACT_UNAMBIGUOUS_ID_REQUIRED");
        const command = { unit: id, field: "font_style_read" };
        const deadline = performance.now() + 5000;
        let native = styleReadback.parse(await this.desktop.command(window, 50, command));
        while (native.status === "pending" && performance.now() < deadline) {
          await this.pause(120);
          native = styleReadback.parse(await this.desktop.command(window, 50, command));
        }
        if (native.status !== "read") throw Error("LIVE_FONT_STYLE_SELECTION_UNCONFIRMED");
        const fresh = await this.window(target, window);
        if (documentDirty(fresh) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
          throw Error("LIVE_FONT_STYLE_CLEAN_CONTEXT_REQUIRED");
        const receipt = { archive, id, windowId: target.windowId, sha256, saved: false, copiesCreated: 0, reopensMap: false };
        if (!change) return { ...receipt, ...native, mapMutation: false };
        const color = fontColorProperty.safeParse(change.property);
        const choice = fontChoiceProperty.safeParse(change.property);
        const flag = fontFlagProperty.safeParse(change.property);
        const enabled = color.success ? native.colors?.[color.data]?.enabled :
          choice.success ? native.choices?.[choice.data]?.enabled : flag.success ? native.flags?.[flag.data]?.enabled :
            native.fields[fontNumberProperty.parse(change.property)].enabled;
        if (change.expectedStyleHash !== native.styleHash || !enabled)
          throw Error("LIVE_FONT_STYLE_STALE_OR_READ_ONLY");
        const value = color.success ? String(change.value).toUpperCase() : change.value;
        try {
          const result = z.object({ status: z.enum(["applied", "unchanged"]) }).parse(
            await this.desktop.command(fresh, 69, {
              unit: id, field: "font_style_set", token: change.property,
              expected: native.styleHash, value: String(value),
            }),
          );
          return { ...receipt, ...result, property: change.property, value, retryMutation: false };
        } catch (error) {
          return { ...receipt, status: "unknown", error: String(error), retryMutation: false };
        }
      });
    });
  }
  async createStyle(input: z.infer<typeof textStyleCreateSchema>) {
    return this.run(async () => {
      const { id, template, expectedSha256, ...args } = textStyleCreateSchema.parse(input);
      const { archive, sha256 } = await currentArchive(this.workspace.root, args.archive);
      if (expectedSha256 !== sha256) throw Error("LIVE_FONT_STYLE_ARCHIVE_CHANGED");
      const target = { ...args, archive };
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const pending = await this.imports.read(window, archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        if (documentDirty(window)) throw Error("LIVE_FONT_STYLE_CLEAN_CONTEXT_REQUIRED");
        const component = (await inspectArchive(archive)).entries.some(({ name }) =>
          name.replaceAll("\\", "/").toLowerCase() === fontStyleFile.toLowerCase());
        const ids = component ? await savedFontStyleIds(archive) : [];
        if (ids.length >= 512) throw Error("LIVE_FONT_STYLE_LIST_AT_LIMIT");
        if (ids.some(name => name?.toLowerCase() === id.toLowerCase())) throw Error("LIVE_FONT_STYLE_ID_EXISTS");
        const prepare = { unit: id, field: "font_style_create_prepare", expected: String(ids.length) };
        const deadline = performance.now() + 5000;
        let context = createPreparation.parse(await this.desktop.command(window, 50, prepare));
        while (context.status === "pending" && performance.now() < deadline) {
          await this.pause(120);
          context = createPreparation.parse(await this.desktop.command(window, 50, prepare));
        }
        if (context.status !== "ready") throw Error("LIVE_FONT_STYLE_CREATE_CONTEXT_UNCONFIRMED");
        const fresh = await this.window(target, window);
        if (documentDirty(fresh) || (await currentArchive(this.workspace.root, archive)).sha256 !== sha256)
          throw Error("LIVE_FONT_STYLE_CLEAN_CONTEXT_REQUIRED");
        const receipt = { archive, id, template: template ?? null, sha256, windowId: fresh.windowId,
          saved: false, copiesCreated: 0, reopensMap: false, retryMutation: false };
        try {
          const field = "font_style_create";
          const token = randomUUID();
          let opening: z.infer<typeof styleCreation> | undefined;
          try {
            opening = styleCreation.parse(await this.desktop.command(fresh, 69, {
              field, unit: id, value: template, expected: context.guard, token,
            }));
          } catch (error) {
            if (!(error instanceof NativeMemoryTimeout) || error.field !== field || error.nativeState !== 1) throw error;
          }
          const formDeadline = performance.now() + 12000;
          while ((!opening || opening.status === "opening") && performance.now() < formDeadline) {
            await this.pause(140);
            const active = (await this.desktop.windows()).find(w => w.windowId === fresh.windowId && w.enabled &&
              w.processId === fresh.processId && w.processStart === fresh.processStart);
            if (active) opening = styleCreation.parse(await this.desktop.command(active, 50, {
              field: "font_style_create_status", unit: id, token,
            }));
          }
          if (opening?.status === "not_submitted" || opening?.status === "id_exists" || opening?.status === "template_not_found")
            return { ...receipt, ...opening, mapMutation: false };
          const observation = { unit: id, field: "font_style_create_verify", expected: String(ids.length + 1) };
          const limit = performance.now() + 5000;
          const verify = z.object({ status: z.enum(["pending", "created"]) });
          do {
            const active = await this.window(target, window);
            if (documentDirty(active) && verify.parse(await this.desktop.command(active, 50, observation)).status === "created" &&
                (await currentArchive(this.workspace.root, archive)).sha256 === sha256) {
              return { ...receipt, status: "created", mapMutation: true };
            }
            await this.pause(120);
          } while (performance.now() < limit);
          return { ...receipt, status: "unknown", mapMutation: null, submitted: opening?.status === "submitted" };
        } catch (error) {
          return { ...receipt, status: "unknown", mapMutation: null, error: String(error) };
        }
      });
    });
  }
  async read(input: Target) {
    return this.run(async () => {
      for (const [id, s] of this.snapshots) if (s.expires <= Date.now()) this.snapshots.delete(id);
      if (this.snapshots.size >= 4) throw Error("LIVE_TEXT_SNAPSHOT_LIMIT");
      const args = textReadSchema.parse(input),
        archive = await currentArchive(this.workspace.root, args.archive),
        target = { ...args, archive: archive.archive },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const pending = await this.imports.read(w, target.archive);
        if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
        const captured = await this.capture(w, target.locale),
          snapshotId = randomUUID(),
          entries = parseNativeLocale(captured.source);
        this.snapshots.set(snapshotId, {
          target,
          window: w,
          archiveSha256: archive.sha256,
          ...captured,
          expires: Date.now() + 600000,
        });
        return {
          snapshotId,
          locale: target.locale,
          entries: entries.length,
          sha256: captured.signature,
          values: entries.filter((e) => target.keys.includes(e.key)),
          copiesCreated: 0,
          mapMutation: false,
          saved: false,
        };
      });
    });
  }
  async author(input: z.infer<typeof textAuthorSchema>) {
    return this.run(async () => {
      const args = textAuthorSchema.parse(input),
        s = this.snapshots.get(args.snapshotId),
        factory = this.factory();
      if (!s || s.expires <= Date.now()) throw Error("LIVE_TEXT_SNAPSHOT_EXPIRED");
      if (!factory) throw Error("LIVE_TEXT_COMPILER_UNAVAILABLE");
      const root = path.join(
          this.workspace.root,
          ".sc2mcp-output/editor-live/text",
          randomUUID(),
          "Components",
        ),
        files = localeComponents(s.source, s.target.locale),
        defaultFile = `${s.target.locale}.SC2Data/LocalizedData/GameStrings.txt`;
      if (!files.has(defaultFile)) files.set(defaultFile, "");
      for (const [file, source] of files) {
        await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await fs.writeFile(path.join(root, file), source, { flag: "wx" });
      }
      const runtime = await factory(root);
      try {
        if (!runtime.authorText) throw Error("LIVE_TEXT_COMPILER_UNAVAILABLE");
        const result = z
          .record(z.string(), z.unknown())
          .parse(await runtime.authorText(args.script, s.target.locale));
        if (result.ok !== true)
          return { status: "preparation_failed", result, root, nativeMutationAttempted: false };
        if (runtime.workspace.draftFiles().length || runtime.workspace.binary.draftFiles().length)
          throw Error("LIVE_TEXT_INCOMPLETE_GROUP");
        const prefix = s.target.locale + ".SC2Data/",
          generated = new Map<string, string>();
        for (const { file } of await directoryManifest(root)) {
          if (
            !file.startsWith(prefix) ||
            !/^LocalizedData\/[A-Za-z][A-Za-z0-9_]*\.txt$/.test(file.slice(prefix.length))
          )
            throw Error("LIVE_TEXT_MULTI_COMPONENT_UNSUPPORTED");
          generated.set(file, await fs.readFile(path.join(root, file), "utf8"));
        }
        const candidate = encodeNativeLocale(generated, s.target.locale),
          signature = nativeLocaleSignature(candidate),
          proposed = parseNativeLocale(candidate),
          originals = parseNativeLocale(s.source),
          identity = (e: { file: string; key: string }) => e.file + "\0" + e.key,
          next = new Map(proposed.map((e) => [identity(e), e.value]));
        if (originals.some((e) => !next.has(identity(e))))
          throw Error("LIVE_TEXT_KEY_REMOVAL_UNSUPPORTED");
        const before = new Map(originals.map((e) => [identity(e), e.value])),
          changed = proposed.filter((e) => before.get(identity(e)) !== e.value);
        const receipt = {
          root,
          result,
          locale: s.target.locale,
          changed: changed.length,
          candidateSha256: liveDigest(candidate),
          copiesCreated: 0,
          reopensMap: false,
          saved: false,
        };
        if (!args.apply) return { status: "prepared", ...receipt, nativeMutationAttempted: false };
        if (!changed.length)
          return { status: "unchanged", ...receipt, nativeMutationAttempted: false };
        const w = await this.window(s.target, s.window);
        return withEditorLease(w, async () => {
          const pending = await this.imports.read(w, s.target.archive);
          if (pending) throw Error("LIVE_TEXT_PENDING_SAVE_OR_VERIFY: " + pending.id);
          if (
            (await currentArchive(this.workspace.root, s.target.archive)).sha256 !== s.archiveSha256
          )
            throw Error("LIVE_TEXT_ARCHIVE_CHANGED");
          const current = await this.capture(w, s.target.locale);
          if (current.signature !== s.signature) throw Error("LIVE_TEXT_STALE_COMPONENT");
          this.snapshots.delete(args.snapshotId);
          const pendingId = randomUUID(),
            expectedFile = path.join(path.dirname(root), "ExpectedLocale.txt");
          await this.reserveTextChange(w, s.target, s.archiveSha256, pendingId, expectedFile, candidate, signature);
          try {
            const native = await new ComponentTransfer(this.desktop, this.pause).locale(
                w,
                s.target.locale,
                candidate,
              ),
              fresh = await this.window(s.target, w),
              archiveUnchanged =
                (await currentArchive(this.workspace.root, s.target.archive)).sha256 ===
                s.archiveSha256;
            return {
              status: archiveUnchanged ? "import_submitted" : "verification_failed",
              ...receipt,
              pendingId,
              native,
              nativeTextVerified: false,
              nativeSaveRequired: true,
              documentDirty: documentDirty(fresh),
              archiveUnchanged,
              visualVerified: false,
              retryMutation: false,
            };
          } catch (error) {
            return {
              status: "unknown",
              ...receipt,
              pendingId,
              error: String(error),
              ...(error instanceof ComponentTransferError
                ? { recoveryContext: error.recoveryContext }
                : {}),
              retryMutation: false,
              recovery:
                "Inspect the same Text/dialog. The pending record blocks stale exports. After native same-file Save call live.text.verify; never replay import or replace/reopen the map",
            };
          }
        });
      } finally {
        await runtime.close();
      }
    });
  }
  async verify(input: z.infer<typeof textVerifySchema>) {
    return this.run(async () => {
      const args = textVerifySchema.parse(input),
        archive = await currentArchive(this.workspace.root, args.archive),
        target = { ...args, archive: archive.archive },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const pending = await this.imports.read(w, target.archive);
        if (!pending || pending.id !== args.pendingId || pending.locale !== args.locale)
          throw Error("LIVE_TEXT_PENDING_ID_CHANGED");
        if (documentDirty(w) || archive.sha256 === pending.archiveSha256)
          return {
            status: "pending_save",
            pendingId: pending.id,
            nativeTextVerified: false,
            saved: false,
            retryMutation: false,
          };
        const stat = await fs.lstat(pending.expectedFile);
        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          stat.size > 1024 * 1024 ||
          (await fs.realpath(pending.expectedFile)).toLowerCase() !==
            path.resolve(pending.expectedFile).toLowerCase()
        )
          throw Error("LIVE_TEXT_EXPECTED_COMPONENT_INVALID");
        const expected = await fs.readFile(pending.expectedFile, "utf8");
        if (
          liveDigest(expected) !== pending.expectedSha256 ||
          nativeLocaleSignature(expected) !== pending.signature
        )
          throw Error("LIVE_TEXT_EXPECTED_COMPONENT_CHANGED");
        const current = await this.capture(w, args.locale);
        const entryArchive = pending.entryChange ?? pending.removal;
        const packed = entryArchive ? await savedEntryLocales(target.archive, args.locale) : undefined;
        const fresh = await this.window(target, w),
          after = await currentArchive(this.workspace.root, target.archive);
        if (documentDirty(fresh) || after.sha256 !== archive.sha256)
          throw Error("LIVE_TEXT_VERIFICATION_CONTEXT_CHANGED");
        const archiveVerification = packed && entryArchive ? {
          activeGameStringsVerified: nativeLocaleEntriesSignature(packed.gameStrings) === entryArchive.activeGameStringsSignature,
          otherLocaleFilesPreserved: JSON.stringify(packed.otherLocaleFiles) === JSON.stringify(entryArchive.otherLocaleFiles),
        } : undefined;
        const nativeTextVerified = current.signature === pending.signature;
        const verified = nativeTextVerified &&
          (!archiveVerification || (archiveVerification.activeGameStringsVerified && archiveVerification.otherLocaleFilesPreserved));
        // A clean changed archive and fresh original export resolve the pending
        // import, including a conflicting manual result. Never replay it.
        await this.imports.release(w, target.archive, pending.id);
        return {
          status: verified ? "verified" : "verification_failed",
          pendingId: pending.id,
          nativeTextVerified,
          ...(archiveVerification ?? {}),
          saved: true,
          sha256: archive.sha256,
          copiesCreated: 0,
          reopensMap: false,
          retryMutation: false,
          visualVerified: false,
        };
      });
    });
  }
  release(id: string) {
    this.snapshots.delete(z.string().uuid().parse(id));
    return { released: true, mapMutation: false };
  }
  async close() {
    this.closed = true;
    await this.pending;
    this.snapshots.clear();
    await this.desktop.close?.();
  }
}
