// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { currentDocumentMatches } from "./documentIdentity.js";
import { liveFileDigest } from "./identity.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { transferDirectory } from "./transferDirectory.js";
import { createHash, randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { Workspace } from "../../core/workspace.js";
import { scanXml } from "../../core/xmlScanner.js";
import type { ParsedXml, XmlNode } from "../../core/types.js";
import { dataDomainFromType, isDataObjectType } from "../data/domains.js";
import { DataDocument } from "../data/document.js";
import { directoryManifest, inspectArchive, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease, withEditorSequenceLease } from "./editorLease.js";
import { NativeMemoryTimeout, WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import type { LiveRuntime, LiveRuntimeFactory } from "./runtime.js";
import { resolveEditorModuleContext } from "./triggerContext.js";
import { confirmedNativeSave } from "./refreshHistory.js";
import { ComponentTransfer, liveCreateUnitData } from "./componentTransfer.js";
import { findLiveCatalogEntry, findLiveCatalogRow, liveCatalogReferenceLimit, liveCatalogReferences } from "./triggerCatalog.js";
import type { GuiCatalogIdentity, GuiCatalogReference } from "../trigger/catalogContext.js";
import {
  dataComponent, dataGroupJournal, dataGroupSide, liveDataAnchorDomain, liveDataFirstEntryDomain, liveDataGroupCatalogLimit,
  liveDataAnchorId as anchorId, finishDataGroup, nativeDataAnchorType, rememberNativeDataAnchor, timelineCatalogs, transitionGroup,
  type DataGroup, type DataGroupEntry, type DataGroupSide, type DataGroupTimeline, type DataGroupTransition,
} from "./dataGroupJournal.js";
export { liveDataAnchorDomain } from "./dataGroupJournal.js";

const file = "Base.SC2Data/GameData/LiveData.xml";
const limit = 1024 * 1024;
const digest = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const resultSchema = z.record(z.string(), z.unknown());
const dataTarget = z
  .object({
    archive: z.string().min(1).max(4096),
    windowId: z.string().regex(/^\d+$/),
  })
  .strict();
const readTarget = dataTarget.extend({
  fields: z.array(z.string().min(1).max(256)).min(1).max(12).optional(),
  dataspace: liveDataAnchorDomain.optional(),
});
export const dataListSchema = dataTarget.extend({
  domain: liveDataAnchorDomain,
  text: z.string().trim().min(1).max(256).optional(),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(100).default(32),
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict().refine(value => !value.offset || value.expectedRevision !== undefined,
  "Continuation pages require the catalogRevision from the previous page");
export const dataReadSchema = z.union([
  readTarget.extend({ unit: anchorId }).strict(),
  readTarget.extend({ object: anchorId, domain: liveDataAnchorDomain }).strict(),
]);
export const dataAuthorSchema = z
  .object({
    snapshotId: z.string().uuid(),
    script: z.string().min(1).max(65536),
    apply: z.boolean().default(false),
    verifyModel: z.boolean().optional(),
  })
  .strict();
export const dataAppendXmlSchema = z
  .object({
    snapshotId: z.string().uuid(),
    xml: z.string().min(1).max(limit),
    apply: z.boolean().default(false),
    verifyModel: z.boolean().optional(),
  })
  .strict();
const expectedFingerprint = z.string().regex(/^[0-9a-f]{64}$/).optional();
const groupAnchor = z.object({
  domain: liveDataAnchorDomain, object: anchorId, dataspace: liveDataAnchorDomain.optional(),
  catalog: z.literal(true).optional(), expectedFingerprint,
}).strict();
const emptyCatalogEdit = z.object({
  domain: liveDataFirstEntryDomain, catalog: z.literal(true), xml: dataAppendXmlSchema.shape.xml, expectedFingerprint,
}).strict();
export const dataGroupSchema = dataTarget.extend({
  edits: z.array(z.union([
    groupAnchor.extend({ script: dataAuthorSchema.shape.script }),
    groupAnchor.extend({ xml: dataAppendXmlSchema.shape.xml }),
    emptyCatalogEdit,
  ])).min(1).max(liveDataGroupCatalogLimit),
  unitAbility: z.object({ unit: anchorId, ability: anchorId }).strict().optional(),
  createUnit: liveCreateUnitData.optional(),
  apply: z.boolean().default(false),
}).strict().refine(value => !value.createUnit || value.unitAbility?.unit === value.createUnit.id,
  "createUnit requires unitAbility with the same Unit ID");
export const dataGroupRecoverSchema = dataTarget.extend({ groupId: z.uuid(), restore: dataGroupSide }).strict();
const dataGroupStepSchema = dataTarget.extend({ historyId: z.uuid() }).strict();
type GroupEdit = z.infer<typeof dataGroupSchema>["edits"][number];

// Preserve first-use file order and the request order within each named dataspace.
// Legacy row anchors are resolved independently because their physical file can differ.
function editsByDataspace(edits: GroupEdit[]) {
  const batches: GroupEdit[][] = [];
  const named = new Map<string, GroupEdit[]>();
  for (const edit of edits) {
    const domain = "object" in edit ? edit.dataspace : edit.domain;
    const batch = domain && named.get(domain);
    if (batch) batch.push(edit);
    else {
      const first = [edit];
      batches.push(first);
      if (domain) named.set(domain, first);
    }
  }
  return batches;
}

type Target = z.infer<typeof dataTarget> & { object: string; domain: z.infer<typeof liveDataAnchorDomain>; catalog?: true };
type CatalogTarget = Pick<Target, "archive" | "windowId" | "domain"> & { catalog: true };
interface Snapshot {
  target: Target;
  catalogRecord?: Pick<Target, "domain" | "object">;
  window: EditorWindow;
  archiveSha256: string;
  source: string;
  fingerprint: string;
  expires: number;
}
type DataModelChange = GuiCatalogReference & { operation: "create" | "update" | "remove" };
const groupScope = { mode: "data_group", copiesCreated: 0, reopensMap: false, saved: false, retryMutation: false };
type DataGroupContext = DataGroup & Pick<DataGroupTimeline, "archive" | "windowId" | "sha256">;
type GroupUnitAbilitySide = DataGroupSide | "created";
const unitAbilityIdsOnSide = (link: NonNullable<DataGroup["unitAbility"]>, side: DataGroupSide) =>
  side === "before" ? link.before : [...link.before, link.ability];
const groupTarget = (group: Pick<DataGroupTimeline, "archive" | "windowId">, entry: DataGroupEntry): Target => ({
  archive: group.archive, windowId: group.windowId, domain: entry.domain, object: entry.object,
  ...(entry.catalog && { catalog: entry.catalog }),
});
const nativeXmlTarget = (target: Target | CatalogTarget) => target.catalog
  ? { unit: path.basename(target.archive), value: target.domain, field: "local_catalog" }
  : { unit: target.object, value: target.domain };
const newDataTimeline = (w: EditorWindow, archive: string, sha256: string): DataGroupTimeline => ({
  id: randomUUID(), archive, sha256, processId: w.processId, processStart: w.processStart,
  windowId: w.windowId, revision: randomUUID(), groups: [], cursor: 0, pending: null,
});
const includesAnchor = (source: string, anchor: Pick<Target, "domain" | "object">, type?: string) =>
  catalogEntries(source).some((entry) => entry.domain === anchor.domain && entry.object === anchor.object &&
    (type === undefined || entry.type === type));

function requireCatalogRecord(declarations: readonly XmlNode[], requested: Pick<Target, "domain" | "object">) {
  const matches = declarations.filter(node => node.attrs.id === requested.object && dataDomainFromType(node.tag) === requested.domain);
  if (!matches.length) throw Error("LIVE_DATA_LOCAL_ANCHOR_MISSING");
  if (matches.length > 1) throw Error("LIVE_DATA_LOCAL_ANCHOR_AMBIGUOUS");
}

function retainedCatalogOwner(catalogs: ReturnType<typeof timelineCatalogs> | undefined, requested: Target) {
  const owners = [...(catalogs?.values() ?? [])].filter(({ source }) => includesAnchor(source, requested));
  if (owners.length > 1) throw Error(`LIVE_DATA_GROUP_ANCHOR_AMBIGUOUS: ${requested.domain}:${requested.object}`);
  return owners.at(0);
}

interface PreparedGroupCatalog {
  entry: DataGroupEntry;
  anchors: Array<Pick<Target, "domain" | "object">>;
  fingerprint: string;
}

function checkDistinctGroupCatalogs(prepared: PreparedGroupCatalog[]) {
  if (prepared.length < 2) return;
  const components = new Set<string>();
  const anchorOwners = new Map<string, string>();
  for (const { entry, anchors } of prepared) {
    if (components.has(entry.component)) throw Error("LIVE_DATA_GROUP_DUPLICATE_DATASPACE");
    components.add(entry.component);
    for (const anchor of anchors) {
      const key = anchor.domain + ":" + anchor.object;
      if (anchorOwners.has(key) && anchorOwners.get(key) !== entry.component)
        throw Error("LIVE_DATA_GROUP_DUPLICATE_DATASPACE");
      anchorOwners.set(key, entry.component);
    }
  }
  for (const { entry } of prepared) {
    for (const source of [entry.before, entry.after]) {
      for (const row of catalogEntries(source)) {
        const owner = anchorOwners.get(row.domain + ":" + row.object);
        if (owner && owner !== entry.component) throw Error("LIVE_DATA_GROUP_DUPLICATE_DATASPACE");
      }
    }
  }
}

function catalogEntries(source: string) {
  const parsed = scanXml(source);
  return parsed.nodes[parsed.rootIds[0]].childIds.map((id) => {
    const node = parsed.nodes[id];
    return { domain: dataDomainFromType(node.tag), object: node.attrs.id, type: node.tag };
  });
}

export function stockGroupedUnitSide(source: string, unit: NonNullable<DataGroup["createUnit"]>, ability: string) {
  const parsed = scanXml(source);
  const units = parsed.nodes[parsed.rootIds[0]].childIds.map(id => parsed.nodes[id])
    .filter(node => node.tag === "CUnit" && node.attrs.id === unit.id);
  const changed = () => Error("LIVE_DATA_GROUP_CREATED_UNIT_CHANGED: " + unit.id);
  const record = units[0];
  if (units.length !== 1 || Object.keys(record.attrs).length !== 1) throw changed();
  const race = { Terran: "Terr", Protoss: "Prot", Zerg: "Zerg", Neutral: undefined }[unit.race];
  const required = new Map([["EditorCategories", ""]]);
  if (race) required.set("Race", race);
  let attached = false;
  let cursor = record.startTagEnd;
  for (const id of record.childIds) {
    const node = parsed.nodes[id];
    if (source.slice(cursor, node.start).trim() || !node.selfClosing || Object.keys(node.attrs).length !== 1)
      throw changed();
    cursor = node.end;
    if (node.tag === "AbilArray" && node.attrs.Link === ability && !attached) {
      attached = true;
    } else if (required.has(node.tag) && node.attrs.value === required.get(node.tag)) {
      required.delete(node.tag);
    } else throw changed();
  }
  if (required.size || source.slice(cursor, record.endTagStart).trim()) throw changed();
  return attached ? "after" : "created";
}

const unitFileIdentityError = "LIVE_DATA_UNIT_FILE_IDENTITY_CHANGE_UNAVAILABLE";
const unitFileAbilityError = "LIVE_DATA_UNIT_FILE_ABILITY_CHANGE_UNAVAILABLE";
function unitXmlTransitionError(domain: Target["domain"], before: string, after: string) {
  if (domain !== "Unit") return;
  const units = (source: string) => new Set(catalogEntries(source)
    .filter(entry => entry.domain === "Unit" && entry.object).map(entry => entry.object));
  const previous = units(before), candidate = units(after);
  if (previous.size !== candidate.size || [...previous].some(unit => !candidate.has(unit)))
    return unitFileIdentityError;
  // The original UnitData.xml reload ended the editor session when a Unit
  // gained a linked ability, both before and after the stock Unit was saved.
  const abilities = (source: string) => {
    const parsed = scanXml(source);
    const byUnit = new Map<string, string>();
    for (const id of parsed.nodes[parsed.rootIds[0]].childIds) {
      const unit = parsed.nodes[id];
      if (dataDomainFromType(unit.tag) !== "Unit" || !unit.attrs.id) continue;
      const rows = unit.childIds.map(child => parsed.nodes[child]).filter(field => field.tag === "AbilArray");
      if (rows.length) byUnit.set(unit.attrs.id, dataXmlSignature("<Catalog>" +
        rows.map(row => source.slice(row.start, row.end)).join("") + "</Catalog>"));
    }
    return byUnit;
  };
  const beforeAbilities = abilities(before), afterAbilities = abilities(after);
  if (beforeAbilities.size !== afterAbilities.size ||
    [...beforeAbilities].some(([id, signature]) => afterAbilities.get(id) !== signature))
    return unitFileAbilityError;
}

function uniformActorScale(value: string) {
  const parts = value.split(",");
  if (parts.length !== 1 && parts.length !== 3) return value;
  const canonical = parts.map((part) => {
    const decimal = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(part.trim());
    if (!decimal) return undefined;
    const integer = decimal[2].replace(/^0+(?=\d)/, "");
    const fraction = (decimal[3] ?? "").replace(/0+$/, "");
    const sign = decimal[1] === "-" && (integer !== "0" || fraction) ? "-" : "";
    return sign + integer + (fraction ? "." + fraction : "");
  });
  return canonical[0] !== undefined && canonical.every((part) => part === canonical[0])
    ? canonical[0] : value;
}

function parseDataCatalog(source: string) {
  if (Buffer.byteLength(source) > limit) throw Error("LIVE_DATA_XML_BUFFER_BOUND");
  const parsed = scanXml(source);
  const root = parsed.nodes[parsed.rootIds[0]];
  if (
    parsed.rootIds.length !== 1 ||
    root?.tag !== "Catalog" ||
    parsed.diagnostics.some((d) => d.severity === "error")
  )
    throw Error("LIVE_DATA_XML_INVALID_CATALOG");
  return { parsed, root };
}

/** Conservative full-buffer comparison, including Actor token processing instructions.
 * Field/array order and non-whitespace content remain significant. The native
 * serializer may regroup uniquely identified catalog entries by domain. */
export function dataXmlSignature(source: string, { implicitCommandCardIndex = false } = {}) {
  const { parsed, root } = parseDataCatalog(source);
  const render = (node: XmlNode): unknown => {
    const content: unknown[] = [];
    let cursor = node.startTagEnd;
    for (const id of node.childIds) {
      const child = parsed.nodes[id];
      const gap = source.slice(cursor, child.start).replaceAll("\r\n", "\n").trim();
      if (gap) content.push(gap);
      content.push(render(child));
      cursor = child.end;
    }
    if (!node.selfClosing) {
      const tail = source.slice(cursor, node.endTagStart).replaceAll("\r\n", "\n").trim();
      if (tail) content.push(tail);
    }
    if (node === root) {
      const identities = node.childIds.map((id) => {
        const child = parsed.nodes[id];
        return child.attrs.id
          ? (dataDomainFromType(child.tag) ?? child.tag) + ":" + child.attrs.id
          : undefined;
      });
      if (identities.every(Boolean) && new Set(identities).size === identities.length) {
        const metadata = content.filter((value) => typeof value === "string");
        const entries = content.filter((value) => typeof value !== "string");
        entries.sort((a, b) =>
          JSON.stringify((a as unknown[]).slice(0, 2)).localeCompare(
            JSON.stringify((b as unknown[]).slice(0, 2)),
          ),
        );
        content.splice(0, content.length, ...metadata, ...entries);
      }
    }
    const parent = node.parentId === null ? undefined : parsed.nodes[node.parentId];
    const layout = node.tag === "CardLayouts" ? node : parent;
    const unit = layout?.parentId == null ? undefined : parsed.nodes[layout.parentId];
    // The original Save can omit both explicit zero indices in a single-slot Unit card.
    const omitIndex = implicitCommandCardIndex && node.attrs.index === "0" &&
      layout?.tag === "CardLayouts" && unit?.tag === "CUnit" && unit.parentId === root.id &&
      unit.childIds.filter(id => parsed.nodes[id].tag === "CardLayouts").length === 1 &&
      (layout.attrs.index === undefined || layout.attrs.index === "0") &&
      layout.childIds.length === 1 && parsed.nodes[layout.childIds[0]].tag === "LayoutButtons" &&
      (node === layout || (node.tag === "LayoutButtons" && node.attrs.Type === "AbilCmd"));
    const attrs = Object.entries(node.attrs).filter(([name]) => !omitIndex || name !== "index")
      .sort(([a], [b]) => a.localeCompare(b));
    // The original archive serializer writes a uniform Actor scale as a
    // scalar, even when the XML buffer uses all three equal coordinates.
    if (node.tag === "Scale" && parent?.parentId === root.id &&
        dataDomainFromType(parent.tag) === "Actor" && content.length === 0 &&
        attrs.length === 1 && attrs[0][0] === "value")
      attrs[0][1] = uniformActorScale(attrs[0][1]);
    return [node.tag, attrs, content];
  };
  return digest(JSON.stringify(render(root)));
}

export const isEmptyDataCatalog = (source: string) => dataXmlSignature(source) === dataXmlSignature("<Catalog/>");

/** Build 98745 clamps literal fog blend speeds on Save, after the XML commit succeeds. */
function outOfRangeFogSpeeds(source: string) {
  const invalid = new Map<string, { id: string; literal: string; count: number }>();
  if (!source.includes("<CFoW") || !source.includes("BlendSpeed")) return invalid;
  const { parsed, root } = parseDataCatalog(source);
  for (const index of root.childIds) {
    const row = parsed.nodes[index];
    if (row.tag !== "CFoW") continue;
    const id = row.attrs.id ?? "(default)";
    const fields = row.childIds.map(child => parsed.nodes[child]).filter(child => child.tag === "BlendSpeed");
    for (const value of [row.attrs.BlendSpeed, ...fields.map(child => child.attrs.value)]) {
      const literal = value?.trim();
      if (!literal || !/^[+-]?\d+$/.test(literal)) continue;
      const speed = Number(literal);
      if (speed >= 0 && speed <= 3) continue;
      const key = JSON.stringify([id, literal]);
      invalid.set(key, { id, literal, count: (invalid.get(key)?.count ?? 0) + 1 });
    }
  }
  return invalid;
}

function checkFogSpeedChanges(source: string, candidate: string) {
  const invalid = outOfRangeFogSpeeds(candidate);
  if (!invalid.size) return;
  const previous = outOfRangeFogSpeeds(source);
  for (const [key, { id, literal, count }] of invalid) {
    if (count > (previous.get(key)?.count ?? 0))
      throw Error(`LIVE_DATA_FIELD_OUT_OF_RANGE: CFoW:${id} BlendSpeed=${literal} (expected 0..3)`);
  }
}

type SavedXmlEdit = Pick<XmlNode, "start" | "end"> & { text: string };

/** Recognize the original serializer's dense form for one sparse command-card entry. */
function savedCommandCardEdit(layout: XmlNode, button: XmlNode | undefined, savedLayouts: XmlNode[],
  actual: ParsedXml, saved: string): SavedXmlEdit | undefined {
  if (layout.tag !== "CardLayouts" || layout.attrs.index !== "0" || layout.childIds.length !== 1 ||
      button?.tag !== "LayoutButtons" || !button.selfClosing || button.attrs.Type !== "AbilCmd" ||
      !button.attrs.AbilCmd || !button.attrs.Face || !/^[1-9]\d*$/.test(button.attrs.index ?? "")) return;
  const { index, ...command } = button.attrs;
  const slot = Number(index);
  if (!Number.isSafeInteger(slot) || Object.keys(command).length !== 5 ||
      !/^[0-2]$/.test(command.Row ?? "") || !/^[0-4]$/.test(command.Column ?? "")) return;
  const matches = savedLayouts.filter(node => node.tag === layout.tag && node.attrs.index === layout.attrs.index);
  if (matches.length !== 1) return;
  const buttons = matches[0].childIds.map(id => actual.nodes[id]);
  if (buttons.length < 2 || buttons.length - 1 > slot) return;
  const last = buttons.at(-1)!;
  if (Object.keys(last.attrs).length !== Object.keys(command).length ||
      Object.entries(command).some(([field, value]) => last.attrs[field] !== value)) return;
  for (const [i, node] of buttons.entries()) {
    if (node.tag !== button.tag || !node.selfClosing) return;
    if (i > 0 && saved.slice(buttons[i - 1].end, node.start).trim()) return;
    if (node !== last && (Object.keys(node.attrs).length !== 2 || node.attrs.Row !== "0" || node.attrs.Column !== "0")) return;
  }
  return { start: button.start, end: button.end, text: saved.slice(buttons[0].start, last.end) };
}

/** Recognize the original serializer's attribute form of a single Mover phase or Footprint shape. */
function savedPackedFieldEdit(entry: XmlNode, field: XmlNode, savedFields: XmlNode[],
  expected: ParsedXml, source: string, saved: string): SavedXmlEdit | undefined {
  const phase = entry.tag === "CMoverMissile" && field.tag === "MotionPhases";
  const shape = entry.tag === "CFootprint" && field.tag === "Shape";
  if ((!phase && !shape) || field.childIds.length === 0 ||
      Object.entries(field.attrs).some(([key, value]) => !(phase && key === "index" && value === "0"))) return;
  const matches = savedFields.filter(candidate => candidate.tag === field.tag);
  if (matches.length !== 1) return;
  const [packed] = matches;
  if (!packed.selfClosing || Object.keys(packed.attrs).length !== field.childIds.length) return;
  const permitted = phase ? ["Driver", "Gravity", "FlightTime"] : ["Radius"];
  const seen = new Set<string>();
  let cursor = field.startTagEnd;
  for (const id of field.childIds) {
    const child = expected.nodes[id];
    if (!child.selfClosing || !permitted.includes(child.tag) || seen.has(child.tag) ||
        Object.keys(child.attrs).length !== 1 || child.attrs.value === undefined ||
        packed.attrs[child.tag] !== child.attrs.value || source.slice(cursor, child.start).trim()) return;
    seen.add(child.tag);
    cursor = child.end;
  }
  if (source.slice(cursor, field.endTagStart).trim()) return;
  return { start: field.start, end: field.end, text: saved.slice(packed.start, packed.end) };
}

/** Recognize 98745's fixed-angle Save output for whole-degree Turret yaw rates. */
function savedTurretYawRateEdit(entry: XmlNode, field: XmlNode, savedFields: XmlNode[], saved: string): SavedXmlEdit | undefined {
  if (entry.tag !== "CTurret" || field.tag !== "YawRate" || !field.selfClosing ||
      Object.keys(field.attrs).length !== 1 || !/^\d{1,3}$/.test(field.attrs.value ?? "")) return;
  const requested = Number(field.attrs.value);
  if (requested >= 360) return;
  const matches = savedFields.filter(candidate => candidate.tag === "YawRate");
  if (matches.length !== 1) return;
  const [stored] = matches;
  if (!stored.selfClosing || Object.keys(stored.attrs).length !== 1 ||
      !/^\d{1,3}(?:\.\d{1,4})?$/.test(stored.attrs.value ?? "")) return;

  // The archived decimal must describe the same 1/2048-turn step, to the
  // native display precision. Adjacent angular steps cannot satisfy this check.
  const angleSteps = Math.floor(requested * 2048 / 360);
  const reported = Math.round(Number(stored.attrs.value) * 10_000);
  if (Math.abs(reported * 2048 - angleSteps * 360 * 10_000) >= 2048) return;
  if (Number(stored.attrs.value) === requested) return;
  return { start: field.start, end: field.end, text: saved.slice(stored.start, stored.end) };
}

/** Scalar fields confirmed to use six fractional digits in the original Editor's saved XML. */
const sixDecimalFields = new Set(["CAlert.Fade", "CPhysicsMaterial.Friction", "CTerrainTex.HeightMapScale", "CCamera.DistanceMax"]);
function savedSixDecimalEdit(entry: XmlNode, field: XmlNode, savedFields: XmlNode[], saved: string): SavedXmlEdit | undefined {
  if (!sixDecimalFields.has(`${entry.tag}.${field.tag}`) || !field.selfClosing || Object.keys(field.attrs).length !== 1)
    return;
  const requested = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(field.attrs.value ?? "");
  const matches = savedFields.filter(candidate => candidate.tag === field.tag);
  if (!requested || matches.length !== 1) return;
  const [stored] = matches;
  const fixed = requested[1] + "." + (requested[2] ?? "").padEnd(6, "0");
  if (!stored.selfClosing || Object.keys(stored.attrs).length !== 1 || stored.attrs.value !== fixed || fixed === field.attrs.value)
    return;
  return { start: field.start, end: field.end, text: saved.slice(stored.start, stored.end) };
}

/** Identify supported original Save rewrites while keeping the live XML comparison exact. */
function savedCatalogNormalization(source: string, saved: string, savedSignature: string) {
  const options = { implicitCommandCardIndex: true };
  if (dataXmlSignature(source, options) === dataXmlSignature(saved, options))
    return { scalarOmissions: false, commandCardLayout: true, catalogFields: false };
  const expected = scanXml(source), actual = scanXml(saved);
  const entries = (catalog: typeof expected) => catalog.nodes[catalog.rootIds[0]].childIds.map(id => catalog.nodes[id]);
  const savedFields = new Map<string, XmlNode[]>();
  for (const node of entries(actual)) {
    if (!node.attrs.id) continue;
    const key = `${node.tag}:${node.attrs.id}`;
    if (savedFields.has(key)) return;
    savedFields.set(key, node.childIds.map(id => actual.nodes[id]));
  }
  const edits: SavedXmlEdit[] = [];
  let scalarOmissions = false, commandCardLayout = false, catalogFields = false;
  for (const node of entries(expected)) {
    const fields = savedFields.get(`${node.tag}:${node.attrs.id}`);
    if (!node.attrs.id || !fields) continue;
    const children = node.childIds.map(id => expected.nodes[id]);
    const savedNames = new Set(fields.map(field => field.tag));
    const names = new Set<string>(), repeated = new Set<string>();
    for (const field of children) {
      if (names.has(field.tag)) repeated.add(field.tag);
      names.add(field.tag);
    }
    for (const field of children) {
      if (node.tag === "CUnit" && !repeated.has(field.tag) && field.tag === "CardLayouts") {
        const edit = savedCommandCardEdit(field, expected.nodes[field.childIds[0]], fields, actual, saved);
        if (edit) { edits.push(edit); commandCardLayout = true; }
      }
      if (!repeated.has(field.tag)) {
        const edit = savedPackedFieldEdit(node, field, fields, expected, source, saved) ??
          savedTurretYawRateEdit(node, field, fields, saved) ?? savedSixDecimalEdit(node, field, fields, saved);
        if (edit) { edits.push(edit); catalogFields = true; }
      }
      // 98745 drops this explicit default from the saved Validator catalog.
      const defaultValidatorTarget = node.tag === "CValidatorUnitCompareBehaviorCount" &&
        field.tag === "WhichUnit" && field.attrs.Value === "Target";
      if (savedNames.has(field.tag) || repeated.has(field.tag) || !field.selfClosing ||
          (field.attrs.value === undefined && !defaultValidatorTarget) || Object.keys(field.attrs).length !== 1) continue;
      edits.push({ start: field.start, end: field.end, text: "" });
      scalarOmissions = true;
    }
  }
  if (!edits.length) return;
  let retained = "", cursor = 0;
  for (const edit of edits) {
    retained += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  if (dataXmlSignature(retained + source.slice(cursor)) === savedSignature) return { scalarOmissions, commandCardLayout, catalogFields };
}

export function matchesSavedCatalogFieldRewrites(source: string, saved: string) {
  const changes = savedCatalogNormalization(source, saved, dataXmlSignature(saved));
  return changes?.catalogFields === true && !changes.scalarOmissions && !changes.commandCardLayout;
}

function dataModelChanges(before: string, after: string): DataModelChange[] {
  const index = (source: string) => {
    const parsed = scanXml(source);
    const records = new Map<string, { ref: GuiCatalogReference; xml: string }>();
    const untracked: string[] = [];
    for (const id of parsed.nodes[parsed.rootIds[0]].childIds) {
      const node = parsed.nodes[id];
      const domain = dataDomainFromType(node.tag);
      const xml = source.slice(node.start, node.end);
      if (!domain || !anchorId.safeParse(node.attrs.id).success) {
        untracked.push(xml);
        continue;
      }
      const key = domain + ":" + node.attrs.id;
      if (records.has(key)) throw Error("LIVE_DATA_BUNDLE_AMBIGUOUS_ID: " + key);
      records.set(key, { ref: { domain, id: node.attrs.id }, xml });
    }
    return { records, untracked };
  };
  const previous = index(before);
  const next = index(after);
  if (JSON.stringify(previous.untracked) !== JSON.stringify(next.untracked))
    throw Error("LIVE_DATA_BUNDLE_UNIDENTIFIED_ENTRY_CHANGED");
  const changes: DataModelChange[] = [];
  for (const [key, record] of previous.records) {
    const current = next.records.get(key);
    if (!current) changes.push({ ...record.ref, operation: "remove" });
    else if (record.xml !== current.xml &&
      dataXmlSignature("<Catalog>" + record.xml + "</Catalog>") !==
      dataXmlSignature("<Catalog>" + current.xml + "</Catalog>"))
      changes.push({ ...record.ref, operation: "update" });
  }
  for (const [key, record] of next.records) {
    if (!previous.records.has(key)) changes.push({ ...record.ref, operation: "create" });
  }
  if (!changes.length || changes.length > 64) throw Error("LIVE_DATA_BUNDLE_CHANGE_BOUND");
  return changes;
}

/** Add complete catalog entries without replacing or rewriting existing XML. */
export function appendDataXml(source: string, addition: string) {
  dataXmlSignature(source);
  const wrapped = addition.trim();
  dataXmlSignature(wrapped);
  const before = scanXml(source),
    incoming = scanXml(wrapped);
  const originalRoot = before.nodes[before.rootIds[0]],
    inputRoot = incoming.nodes[incoming.rootIds[0]];
  if (originalRoot.selfClosing || !inputRoot.childIds.length || inputRoot.childIds.length > 64)
    throw Error("LIVE_DATA_XML_APPEND_ENTRY_BOUND");
  const identities = new Set<string>();
  for (const id of originalRoot.childIds) {
    const node = before.nodes[id],
      domain = dataDomainFromType(node.tag);
    if (domain && node.attrs.id) identities.add(domain + ":" + node.attrs.id);
  }
  const entries: Array<{ domain: string; id: string; type: string }> = [];
  const pieces: string[] = [];
  for (const childId of inputRoot.childIds) {
    const node = incoming.nodes[childId],
      domain = dataDomainFromType(node.tag),
      id = node.attrs.id;
    if (!domain || !id || !/^[A-Za-z_][A-Za-z0-9_]{0,126}$/.test(id))
      throw Error("LIVE_DATA_XML_APPEND_ENTRY_INVALID");
    const key = domain + ":" + id;
    if (identities.has(key)) throw Error("LIVE_DATA_XML_APPEND_DUPLICATE_ID");
    identities.add(key);
    entries.push({ domain, id, type: node.tag });
    pieces.push(wrapped.slice(node.start, node.end));
  }
  const candidate =
    source.slice(0, originalRoot.endTagStart) +
    "\n" +
    pieces.join("\n") +
    "\n" +
    source.slice(originalRoot.endTagStart);
  dataXmlSignature(candidate);
  return { candidate, entries };
}

/** One native XML dataspace; existing MCP Data recipes prepare the candidate. */
export class LiveDataXml {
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
      unitAbilityGroup: { field: "unitAbility", source: "Ability created in the group", target: dataComponent("Unit") },
      createUnitInGroup: { field: "createUnit", provider: "original Add and Remove Unit", requires: "unitAbility" },
      tools: ["live.data.list", "live.data.read", "live.data.author", "live.data.append_xml", "live.data.author_group", "live.data.group_recover", "live.data.release"],
      nativeCommit: true,
      archiveCopiesCreated: 0,
      reopensMap: false,
      savesMap: false,
      limits: "1 MiB per XML buffer; 4 single-buffer snapshots; 10-minute snapshots; up to 32 retained Data groups on 98745",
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
  private async window(target: Pick<Target, "archive" | "windowId">, previous?: EditorWindow, allowOwnedDialog = false) {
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
    const declarations = root.childIds.map(id => parsed.nodes[id]).filter(node => isDataObjectType(node.tag));
    if (!target.catalog && !declarations.some(node =>
      node.attrs.id === target.object && dataDomainFromType(node.tag) === target.domain))
      throw Error("LIVE_DATA_LOCAL_ANCHOR_MISSING");
    return { source, declarations, fingerprint: result.fingerprint, bufferModified: result.bufferModified };
  }
  private async observeCommittedBuffer(window: EditorWindow, target: Target | CatalogTarget) {
    for (let attempt = 0; ; ++attempt) {
      try {
        return await this.capture(await this.window(target, window), target);
      } catch (error) {
        const message = String(error);
        const frameUnavailable = /LIVE_(DATA|MEMORY)_EXACT_DATA_WINDOW_REQUIRED/.test(message);
        const transient = frameUnavailable || /LIVE_(DATA_XML_CONTEXT_CHANGED|MEMORY_NATIVE_TIMEOUT)/.test(message) ||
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
        const found = await findLiveCatalogEntry(this.desktop, await this.window(s.target, w), ref, this.pause);
        if (found) verified.push(found);
      }
      await this.selectAnchorXml(await this.window(s.target, w), s.target);
      if ((await this.checkSnapshot(s, w)).bufferModified)
        throw Error("LIVE_DATA_REFERENCE_LOOKUP_REQUIRES_CLEAN_XML");
      return verified;
    });
  }
  private async ownsNativeXml(w: EditorWindow, target: Target) {
    const owner = await this.command(await this.window(target, w), 40, { field: "history_ownership" });
    return (owner.side === "after" || owner.side === "before") && z.uuid().safeParse(owner.token).success;
  }
  private async selectAnchorXml(w: EditorWindow, target: Target, allowCommittedSwitch = false) {
    const nativeAnchor = nativeXmlTarget(target);
    if (target.catalog) {
      await this.command(w, 42, nativeAnchor);
      return;
    }
    const preserveManualXml = async (state: Record<string, unknown>) => {
      if (state.modified === 1 && (!allowCommittedSwitch || !await this.ownsNativeXml(w, target)))
        throw Error("LIVE_DATA_PRESERVE_UNSELECTED_XML_BUFFER");
    };
    const state = await this.command(w, 40, { ...nativeAnchor, field: "status" });
    if (!(state.xmlControl && state.selected && state.mapLocal)) {
      await preserveManualXml(state);
      await this.command(w, 1, { ...nativeAnchor, ...(target.domain === "Unit" ? { field: "LifeMax" } : {}) });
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
        if (
          current.xmlControl &&
          current.selected &&
          current.mapLocal &&
          current.readOnly !== 1
        ) {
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
  private async selectAnchorWithRetry(w: EditorWindow, target: Target, sha256: string, allowCommittedSwitch = false) {
    try {
      await this.selectAnchorXml(await this.window(target, w), target, allowCommittedSwitch);
    } catch (error) {
      if (!/LIVE_DATA_SELECTION_NOT_READY|LIVE_MEMORY_NATIVE_TIMEOUT/.test(String(error))) throw error;
      // Only view selection is retried. The archive and process must still match.
      if ((await this.archive(target.archive)).sha256 !== sha256) throw Error("LIVE_DATA_ARCHIVE_CHANGED", { cause: error });
      await this.selectAnchorXml(await this.window(target, w), target, allowCommittedSwitch);
    }
  }
  private async savedCatalog(archive: string, domain: Target["domain"], manifest: Awaited<ReturnType<typeof inspectArchive>>, refuseOversized = false) {
    const expected = dataComponent(domain).toLowerCase();
    const component = manifest.entries.find((entry) =>
      !entry.internal && entry.locale === 0 &&
      entry.name.replaceAll("\\", "/").toLowerCase() === expected);
    if (!component) return undefined;
    if (component.size > limit) {
      if (refuseOversized) throw Error("LIVE_DATA_XML_BUFFER_BOUND");
      return undefined;
    }
    const source = (await readArchiveEntry(archive, component.name)).toString("utf8");
    dataXmlSignature(source);
    return source;
  }
  private async savedDataspaceAnchor(target: Target, knownManifest?: Awaited<ReturnType<typeof inspectArchive>>): Promise<Target | undefined> {
    // The archive can guide selection after a Save. The original XML control
    // still has to return the requested record and the selected local anchor.
    const manifest = knownManifest ?? await inspectArchive(target.archive).catch(() => undefined);
    if (!manifest) return undefined;
    const owners: Array<Target | undefined> = [];
    for (const domain of liveDataAnchorDomain.options) {
      if (domain === target.domain) continue;
      const source = await this.savedCatalog(target.archive, domain, manifest);
      if (!source) continue;
      const entries = catalogEntries(source);
      if (!entries.some((entry) => entry.domain === target.domain && entry.object === target.object))
        continue;
      const anchor = entries.find((entry) => entry.domain === domain && anchorId.safeParse(entry.object).success);
      owners.push(anchor?.object ? { ...target, domain, object: anchor.object } : undefined);
    }
    return owners.length === 1 ? owners[0] : undefined;
  }
  private async captureCatalog(w: EditorWindow, target: CatalogTarget) {
    return this.capture(await this.window(target, w), target).catch(async (error: unknown) => {
      // The Windows bridge can wrap a native rejection in a JSON error envelope.
      const required = "LIVE_DATA_XML_COMMITTED_LOCAL_SOURCE_REQUIRED";
      if (!(error instanceof Error) || (error.message !== required && error.message !== JSON.stringify({ error: required }))) throw error;
      await this.command(await this.window(target, w), 42, nativeXmlTarget(target));
      return this.observeCommittedBuffer(w, target);
    });
  }
  async list(input: z.input<typeof dataListSchema>) {
    return this.run(async () => {
      const args = dataListSchema.parse(input);
      const archive = await this.archive(args.archive);
      const w = await resolveEditorModuleContext(this.desktop, { ...args, archive: archive.archive }, this.pause, "Data");
      const target: CatalogTarget = { archive: archive.archive, windowId: w.windowId, domain: args.domain, catalog: true };
      return withEditorLease(w, async () => {
        const captured = await this.captureCatalog(w, target);
        await this.window(target, w);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_DATA_ARCHIVE_CHANGED");
        const query = args.text?.toLowerCase() ?? "";
        const catalogRevision = digest(JSON.stringify([target.archive, w.processStart, w.windowId, target.domain, query, captured.source]));
        if (args.expectedRevision && args.expectedRevision !== catalogRevision) throw Error("LIVE_DATA_CATALOG_REVISION_CHANGED");
        const records = captured.declarations.filter(node => !query ||
          [node.tag, node.attrs.id, node.attrs.parent].some(value => value?.toLowerCase().includes(query)));
        const items = records.slice(args.offset, args.offset + args.limit).map(node => ({
          id: node.attrs.id ?? null, type: node.tag, domain: dataDomainFromType(node.tag) ?? null,
          ...(node.attrs.parent !== undefined && { parent: node.attrs.parent }),
        }));
        const end = args.offset + items.length;
        return { mode: "local_data_catalog", windowId: w.windowId, dataspace: args.domain, component: dataComponent(args.domain),
          fingerprint: digest(captured.source), catalogRevision, total: records.length, offset: args.offset, nextOffset: end < records.length ? end : null,
          items, mapMutation: false, saved: false };
      });
    });
  }
  private async captureRecord(w: EditorWindow, requested: Target, sha256: string,
    allowCommittedSwitch: boolean, dataspace?: Target["domain"]) {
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
      if (!(error instanceof Error) || error.message !== "LIVE_DATA_LOCAL_ANCHOR_MISSING") throw error;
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
      const requestedAnchor = "unit" in request ? { object: request.unit, domain: "Unit" as const }
        : { object: request.object, domain: request.domain };
      const source = { archive: archive.archive, windowId: request.windowId };
      const w = await resolveEditorModuleContext(this.desktop, source, this.pause, "Data");
      const requested: Target = { archive: archive.archive, windowId: w.windowId, ...requestedAnchor };
      return withEditorLease(w, async () => {
        const history = await dataGroupJournal.read(w, archive.archive);
        const allowCommittedSwitch = history?.windowId === w.windowId && !history.pending;
        const retained = !request.dataspace && allowCommittedSwitch && history.sha256 === archive.sha256
          ? retainedCatalogOwner(timelineCatalogs(history), requested) : undefined;
        const dataspace = request.dataspace ?? (retained && retained.entry.domain !== requested.domain ? retained.entry.domain : undefined);
        const { target, captured } = await this.captureRecord(w, requested, archive.sha256, allowCommittedSwitch, dataspace);
        const fresh = await this.window(target, w);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_DATA_ARCHIVE_CHANGED");
        let declaredFields: { path: string; xml: string | null }[] | undefined;
        if (request.fields) {
          const document = new DataDocument(captured.source);
          const record = document.resolve({ domain: requestedAnchor.domain, id: requestedAnchor.object });
          let bytes = 0;
          declaredFields = request.fields.map(path => {
            const field = document.fieldNode(record, path);
            const xml = field ? captured.source.slice(field.start, field.end) : null;
            bytes += Buffer.byteLength(xml ?? "");
            if (bytes > 16384) throw Error("LIVE_DATA_FIELD_OUTPUT_BOUND: request fewer or narrower field paths");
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
          scope: dataspace ? "Committed map-local XML dataspace" : "Current XML dataspace only; pending typed XML is included in the snapshot",
        };
      });
    });
  }
  async author(input: z.input<typeof dataAuthorSchema>) {
    return this.run(async () => {
      const args = dataAuthorSchema.parse(input),
        s = this.snapshots.get(args.snapshotId);
      if (!s || s.expires < Date.now()) throw Error("LIVE_DATA_SNAPSHOT_EXPIRED");
      const prepared = await this.prepareAuthor(s, args.script, args.verifyModel ?? !!s.catalogRecord);
      if (prepared.status === "preparation_failed") return prepared;
      const { candidate, signature, receipt, changes, catalogReferences } = prepared;
      checkFogSpeedChanges(s.source, candidate);
      if (!args.apply) return { status: "prepared", ...receipt, nativeMutationAttempted: false };
      return this.applyCandidate(args.snapshotId, s, candidate, signature, receipt, changes, catalogReferences);
    });
  }
  private async prepareAuthor(s: Snapshot, script: string, verifyModel: boolean, source = s.source) {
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
      const result = resultSchema.parse(await runtime.authorData(script, file, async (requested) => {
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
      }));
      if (result.ok !== true)
        return { status: "preparation_failed" as const, result, nativeMutationAttempted: false, root };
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
      return { status: "prepared" as const, candidate, signature, receipt, changes, catalogReferences };
    } finally {
      await runtime?.close();
    }
  }
  private async groupSnapshot(w: EditorWindow, target: Target, sha256: string, record?: Snapshot["catalogRecord"]): Promise<Snapshot> {
    await this.selectAnchorWithRetry(w, target, sha256, true);
    const captured = await this.observeCommittedBuffer(w, target);
    if (record) requireCatalogRecord(captured.declarations, record);
    if (captured.bufferModified && !await this.ownsNativeXml(w, target))
      throw Error("LIVE_DATA_GROUP_REQUIRES_COMMITTED_XML");
    if ((await this.archive(target.archive)).sha256 !== sha256) throw Error("LIVE_DATA_ARCHIVE_CHANGED");
    return { target, window: w, archiveSha256: sha256, source: captured.source, fingerprint: captured.fingerprint, expires: 0 };
  }
  private async groupFrame(input: z.infer<typeof dataTarget>) {
    const w = this.desktop.window
      ? await this.desktop.window(input.windowId)
      : (await this.desktop.windows()).find((window) => window.windowId === input.windowId);
    if (!w?.enabled || !w.title.startsWith("Data - [")) return undefined;
    const archive = await this.archive(input.archive);
    if (!(await currentDocumentMatches(this.desktop, w, archive.archive))) return undefined;
    return { w, ...archive };
  }
  private async groupStates(w: EditorWindow, group: DataGroupContext, desired: DataGroupSide) {
    const order = desired === "before" ? group.entries : [...group.entries].reverse();
    const states = new Map<DataGroupEntry, DataGroupSide>();
    for (const entry of order) {
      const target = groupTarget(group, entry);
      const s = await this.groupSnapshot(w, target, group.sha256);
      const signature = dataXmlSignature(s.source);
      if (signature === dataXmlSignature(entry.before)) states.set(entry, "before");
      else if (signature === dataXmlSignature(entry.after)) states.set(entry, "after");
      else throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
    }
    return states;
  }
  private groupUnitAbilityContext(w: EditorWindow, group: Pick<DataGroupContext, "archive" | "windowId" | "sha256">,
    unit: string, allowOwnedDialog = false) {
    const target: Target = { archive: group.archive, windowId: group.windowId, domain: "Unit", object: unit };
    const guard = async () => {
      await this.window(target, w, allowOwnedDialog);
      if ((await this.archive(group.archive)).sha256 !== group.sha256) throw Error("LIVE_DATA_ARCHIVE_CHANGED");
    };
    return { transfer: new ComponentTransfer(this.desktop, this.pause), source: path.basename(group.archive), guard };
  }
  private async groupUnitAbilitySide(w: EditorWindow, group: DataGroupContext): Promise<GroupUnitAbilitySide | undefined> {
    const link = group.unitAbility;
    if (!link) return undefined;
    const { transfer, source, guard } = this.groupUnitAbilityContext(w, group, link.unit);
    const created = group.createUnit;
    if (created) {
      const current = await findLiveCatalogRow(this.desktop, w, { domain: "Unit", id: created.id }, this.pause);
      if (!current) return "before";
      const label = created.id + " (" + created.name + ")";
      if (current.source !== source || (current.label !== label && (created.id !== created.name || current.label !== created.id)))
        throw Error("LIVE_DATA_GROUP_CREATED_UNIT_IDENTITY_CHANGED: " + created.id);
      const target: Target = { archive: group.archive, windowId: group.windowId, domain: "Unit", object: created.id };
      const local = await this.groupSnapshot(w, target, group.sha256);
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
  private async currentTimeline(w: EditorWindow, archive: string, sha256: string) {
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
      const saved = entry.catalog && isEmptyDataCatalog(source)
        ? await this.savedCatalog(archive, entry.domain, await inspectArchive(archive), true) ?? "<Catalog/>"
        : (await readArchiveEntry(archive, entry.component)).toString("utf8");
      const savedSignature = dataXmlSignature(saved);
      if (savedSignature !== signature) {
        const differences = savedCatalogNormalization(source, saved, savedSignature);
        if (!differences) throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED: " + entry.component);
        if (differences.scalarOmissions) savedCatalogOmissions.push(entry.component);
        if (differences.commandCardLayout) savedCommandCardNormalizations.push(entry.component);
        if (differences.catalogFields) savedCatalogFieldNormalizations.push(entry.component);
      }
      const current = await this.groupSnapshot(w, groupTarget(history, entry), sha256);
      if (dataXmlSignature(current.source) !== signature)
        throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
    }
    if ((savedCatalogOmissions.length || savedCommandCardNormalizations.length || savedCatalogFieldNormalizations.length) &&
        !await confirmedNativeSave(this.workspace.root, archive, history.sha256, sha256, w))
      throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED");
    if ((await this.archive(archive)).sha256 !== sha256) throw Error("LIVE_DATA_GROUP_ARCHIVE_CHANGED");
    const rebound = { ...history, sha256, revision: randomUUID(),
      savedCatalogOmissions, savedCommandCardNormalizations, savedCatalogFieldNormalizations };
    await dataGroupJournal.update(w, rebound);
    return rebound;
  }
  private async beginDataGroup(w: EditorWindow, history: DataGroupTimeline, movement: DataGroupTransition) {
    const pending = { ...history, pending: movement, revision: randomUUID() };
    if (await dataGroupJournal.read(w, history.archive)) await dataGroupJournal.update(w, pending);
    else await dataGroupJournal.reserve(w, pending);
    this.groupTickets.delete(w.windowId);
    return pending;
  }
  private async moveGroup(
    w: EditorWindow, history: DataGroupTimeline, movement: DataGroupTransition,
    states: ReadonlyMap<DataGroupEntry, DataGroupSide>, status: "applied" | "undone" | "redone" | "recovered",
  ) {
    const group = { ...history, ...transitionGroup(history, movement) };
    const { desired } = movement;
    for (const entry of group.entries) {
      const from = states.get(entry)!;
      const error = unitXmlTransitionError(entry.domain, entry[from], entry[desired]);
      if (error) throw Error(error);
    }
    let abilitySide = await this.groupUnitAbilitySide(w, group);
    if (status !== "recovered" && (abilitySide === desired || abilitySide === "created"))
      throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED");
    const entries = desired === "before" ? [...group.entries].reverse() : group.entries;
    // The sequence lease covers these read-only checks. Reserve the transition
    // after they pass so a rejected duplicate leaves the current history usable.
    for (const entry of [...entries].reverse()) {
      const from = states.get(entry)!;
      if (from === desired) continue;
      const target = groupTarget(group, entry);
      const s = await this.groupSnapshot(w, target, group.sha256);
      if (dataXmlSignature(s.source) !== dataXmlSignature(entry[from]))
        throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
      await this.preflightCandidate(s, w, dataModelChanges(s.source, entry[desired]),
        desired === "after" ? entry.references : [], true);
    }
    const pending = await this.beginDataGroup(w, history, movement);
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
      if (await this.groupUnitAbilitySide(w, group) !== from)
        throw Error("LIVE_DATA_GROUP_CREATED_UNIT_CHANGED: " + unit.id);
      // The original Add temporarily disables its owning Data frame. The
      // component provider separately checks its token-bound modal dialog.
      const { transfer, source, guard } = this.groupUnitAbilityContext(w, group, unit.id, direction === "add");
      const result = direction === "add" ? await transfer.addDataUnit(w, source, guard, unit)
        : await transfer.removeDataUnit(w, source, guard, unit.id);
      receipts.push({ component: failureComponent, status: result.status, phase: failurePhase });
      const to = direction === "add" ? "created" : "before";
      if (result.status !== "applied" || await this.groupUnitAbilitySide(w, group) !== to)
        throw Error("LIVE_DATA_GROUP_CREATED_UNIT_UNCONFIRMED" + ("error" in result ? ": " + result.error : ""));
      abilitySide = to;
    };
    const moveUnitAbility = async () => {
      const link = group.unitAbility;
      if (!link || !abilitySide || abilitySide === desired || (desired === "before" && abilitySide === "created")) return;
      failureComponent = dataComponent("Unit");
      failurePhase = "native_unit_ability";
      const { transfer, source, guard } = this.groupUnitAbilityContext(w, group, link.unit);
      const result = await transfer.changeUnitAbility(w, source, guard, link.unit, link.ability,
        desired === "after" ? "attach" : "detach", unitAbilityIdsOnSide(link, abilitySide === "after" ? "after" : "before"));
      receipts.push({ component: failureComponent, status: result.status, phase: failurePhase });
      if (result.status !== "applied" || result.abilities.join("|") !== unitAbilityIdsOnSide(link, desired).join("|"))
        throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_UNCONFIRMED" + ("error" in result ? ": " + result.error : ""));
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
        const s = await this.groupSnapshot(w, target, group.sha256);
        const signature = dataXmlSignature(entry[desired]);
        if (dataXmlSignature(s.source) !== dataXmlSignature(entry[from]))
          throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + entry.component);
        const result = await this.applyCandidate(undefined, s, entry[desired], signature, {},
          dataModelChanges(s.source, entry[desired]), desired === "after" ? entry.references : [], history.id);
        receipts.push({ component: entry.component, status: result.status, ...("phase" in result && { phase: result.phase }) });
        if (result.status !== "applied" || !("nativeModelVerified" in result && result.nativeModelVerified)) {
          failurePhase = "phase" in result ? result.phase : "verification";
          nativeTimeout = "nativeTimeout" in result ? result.nativeTimeout : undefined;
          throw Error("LIVE_DATA_GROUP_COMMIT_UNCONFIRMED: " + entry.component +
            ("error" in result ? " " + result.error : ""));
        }
      }
      if (desired === "after") await moveUnitAbility();
      else await moveCreatedUnit("remove");
      failureComponent = undefined;
      failurePhase = "group_readback";
      const updated = await this.groupStates(w, group, desired);
      if ([...updated.values()].some((side) => side !== desired)) throw Error("LIVE_DATA_GROUP_READBACK_MISMATCH");
      if (group.unitAbility && await this.groupUnitAbilitySide(w, group) !== desired)
        throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_READBACK_MISMATCH");
      failurePhase = "history_registration";
      if (group.createUnit && desired === "after")
        await rememberNativeDataAnchor(w, group.archive, group.sha256, { object: group.createUnit.id, type: "CUnit" });
      const completed = finishDataGroup(pending, movement, randomUUID());
      if (completed.groups.length) await dataGroupJournal.update(w, completed);
      else await dataGroupJournal.release(w, completed.archive, completed.id);
      return { status, groupId: group.id, archive: group.archive, windowId: group.windowId, sha256: group.sha256,
        components: entries.map((entry) => entry.component), receipts, nativeXmlVerified: true, nativeModelVerified: true,
        ...(group.unitAbility && { unitAbility: { unit: group.unitAbility.unit, ability: group.unitAbility.ability,
          abilities: unitAbilityIdsOnSide(group.unitAbility, desired) } }),
        ...(group.createUnit && { createUnit: { ...group.createUnit, present: desired === "after" } }),
        nativeMutationAttempted: receipts.length > 0, undoDepth: completed.cursor,
        redoDepth: completed.groups.length - completed.cursor, ...groupScope };
    } catch (error) {
      return { status: "unknown", pendingId: group.id, groupId: group.id, archive: group.archive,
        windowId: group.windowId, receipts, error: String(error), restore: desired, ...groupScope,
        failurePhase, ...(failureComponent && { failureComponent }),
        nativeTimeout: error instanceof NativeMemoryTimeout ? error.diagnostic : nativeTimeout };
    }
  }
  private async prepareGroupCatalog(snapshot: Snapshot, batch: GroupEdit[], initialCandidate?: string) {
    let candidate = snapshot.source;
    const references = new Map<string, GuiCatalogIdentity>();
    for (const [index, edit] of batch.entries()) {
      // Later anchors may have been introduced by an earlier add in this batch.
      if (index) {
        if (!("object" in edit)) throw Error("LIVE_DATA_GROUP_CATALOG_NOT_EMPTY: " + dataComponent(edit.domain));
        const { parsed, root } = parseDataCatalog(candidate);
        requireCatalogRecord(root.childIds.map(id => parsed.nodes[id]), edit);
      }
      if ("xml" in edit) {
        candidate = index === 0 && initialCandidate !== undefined
          ? initialCandidate : appendDataXml(candidate, edit.xml).candidate;
        continue;
      }
      const anchored = snapshot.target.catalog ? { ...snapshot, catalogRecord: edit } : snapshot;
      // Native reference lookups remain pinned to the original snapshot while
      // the compact recipe operates on the accumulated candidate XML.
      const plan = await this.prepareAuthor(anchored, edit.script, false, candidate);
      if (plan.status === "preparation_failed") return plan;
      candidate = plan.candidate;
      for (const ref of plan.catalogReferences) {
        const key = ref.domain + ":" + ref.id;
        const prior = references.get(key);
        if (prior && prior.source !== ref.source) throw Error("LIVE_DATA_REFERENCE_SOURCE_CHANGED: " + key);
        references.set(key, ref);
      }
      if (references.size > liveCatalogReferenceLimit) throw Error("LIVE_DATA_REFERENCE_LOOKUP_BOUND");
    }
    return { status: "prepared" as const, candidate, catalogReferences: [...references.values()] };
  }
  async authorGroup(input: z.input<typeof dataGroupSchema>) {
    return this.run(async () => {
      const args = dataGroupSchema.parse(input);
      const archive = await this.archive(args.archive);
      const w = await resolveEditorModuleContext(this.desktop, { windowId: args.windowId, archive: archive.archive }, this.pause, "Data");
      return withEditorSequenceLease(w, async () => {
        const previous = await this.currentTimeline(w, archive.archive, archive.sha256);
        if (previous?.pending)
          throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED: " + transitionGroup(previous, previous.pending).id);
        const expected = previous ? timelineCatalogs(previous) : undefined;
        const prepared: PreparedGroupCatalog[] = [];
        const changedIds = new Set<string>();
        let createsLinkedAbility = false;
        let manifest: Awaited<ReturnType<typeof inspectArchive>> | undefined;
        const savedManifest = async () => manifest ??= await inspectArchive(archive.archive);
        for (const batch of editsByDataspace(args.edits)) {
          const edit = batch[0];
          const domain = edit.domain;
          const first = "object" in edit ? undefined : appendDataXml("<Catalog></Catalog>", edit.xml);
          if (first?.entries.some(entry => entry.domain !== domain)) throw Error("LIVE_DATA_GROUP_CATALOG_DOMAIN_MISMATCH");
          const object = "object" in edit ? edit.object : first!.entries[0].id;
          const requested: Target = { archive: archive.archive, windowId: w.windowId, domain, object,
            ...(edit.catalog && { catalog: edit.catalog }) };
          const dataspace = "object" in edit ? edit.dataspace : undefined;
          const currentOwner = dataspace ? undefined : retainedCatalogOwner(expected, requested);
          if (requested.catalog && currentOwner && currentOwner.entry.component !== dataComponent(domain))
            throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + dataComponent(domain));
          let target: Target | undefined = dataspace ? { ...requested, domain: dataspace, catalog: true }
            : requested.catalog ? requested : currentOwner && groupTarget(requested, currentOwner.entry);
          let unsavedType: string | undefined;
          if (!target) {
            const saved = await this.savedCatalog(archive.archive, domain, await savedManifest());
            target = saved && includesAnchor(saved, requested) ? requested
              : await this.savedDataspaceAnchor(requested, await savedManifest());
          }
          if (!target) {
            unsavedType = await nativeDataAnchorType(w, archive.archive, archive.sha256, domain, object);
            if (unsavedType) target = requested;
          }
          if (!target) throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + dataComponent(domain));
          const snapshot = await this.groupSnapshot(w, target, archive.sha256, dataspace ? requested : undefined);
          const component = dataComponent(target.domain);
          const fingerprint = digest(snapshot.source);
          if (batch.some(part => part.expectedFingerprint && part.expectedFingerprint !== fingerprint))
            throw Error("LIVE_DATA_GROUP_STALE_FINGERPRINT: " + component);
          const retained = expected?.get(component);
          if (first) {
            const saved = await this.savedCatalog(archive.archive, domain, await savedManifest(), true);
            if (!isEmptyDataCatalog(snapshot.source) || (saved && !isEmptyDataCatalog(saved)))
              throw Error("LIVE_DATA_GROUP_CATALOG_NOT_EMPTY: " + component);
          } else if (!dataspace) {
            if (!includesAnchor(snapshot.source, requested, unsavedType))
              throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
            if (requested.catalog && !retained) {
              const saved = await this.savedCatalog(archive.archive, domain, await savedManifest(), true);
              if (!saved || dataXmlSignature(saved) !== dataXmlSignature(snapshot.source))
                throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
            }
          }
          if (retained && dataXmlSignature(retained.source) !== dataXmlSignature(snapshot.source))
            throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
          const plan = await this.prepareGroupCatalog(snapshot, batch, first?.candidate);
          if (plan.status === "preparation_failed") return { ...plan, component, ...groupScope };
          checkFogSpeedChanges(snapshot.source, plan.candidate);
          const unitError = unitXmlTransitionError(target.domain, snapshot.source, plan.candidate);
          if (unitError) throw Error(unitError);
          for (const change of dataModelChanges(snapshot.source, plan.candidate)) {
            const key = change.domain + ":" + change.id;
            if (changedIds.has(key)) throw Error("LIVE_DATA_GROUP_DUPLICATE_ID: " + key);
            changedIds.add(key);
            if (change.operation === "create" && change.domain === "Abil" && change.id === args.unitAbility?.ability)
              createsLinkedAbility = true;
          }
          const entry = { domain: target.domain, object: target.object, component, before: snapshot.source,
            after: plan.candidate, references: plan.catalogReferences, ...(target.catalog && { catalog: target.catalog }) };
          const anchors = target.catalog ? batch.map(part => "object" in part ? part : requested) : [target];
          prepared.push({ entry, anchors, fingerprint });
        }
        checkDistinctGroupCatalogs(prepared);
        const entries = prepared.map(item => item.entry);
        const history = previous ?? newDataTimeline(w, archive.archive, archive.sha256);
        let unitAbility: DataGroup["unitAbility"];
        if (args.unitAbility) {
          const { unit, ability } = args.unitAbility;
          if (!createsLinkedAbility) throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_CREATION_REQUIRED: " + ability);
          if (entries.some(entry => entry.domain === "Unit")) throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_DATASPACE_OVERLAP");
          if (args.createUnit) {
            if (changedIds.has("Unit:" + unit) || await findLiveCatalogEntry(this.desktop, w, { domain: "Unit", id: unit }, this.pause))
              throw Error("LIVE_DATA_GROUP_CREATED_UNIT_ALREADY_EXISTS: " + unit);
            unitAbility = { unit, ability, before: [] };
          } else {
            const target: Target = { archive: archive.archive, windowId: w.windowId, domain: "Unit", object: unit, catalog: true };
            const local = await this.groupSnapshot(w, target, archive.sha256);
            if (!includesAnchor(local.source, target)) throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LOCAL_UNIT_REQUIRED: " + unit);
            const { transfer, source, guard } = this.groupUnitAbilityContext(w, { ...archive, windowId: w.windowId }, unit);
            const before = await transfer.inspectUnitAbilities(w, source, guard, unit);
            if (before.includes(ability)) throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_ALREADY_ATTACHED: " + ability);
            unitAbility = { unit, ability, before };
          }
        }
        const createdGroup = { id: randomUUID(), entries, unitAbility, createUnit: args.createUnit };
        const group = { ...history, ...createdGroup };
        const states = await this.groupStates(w, group, "after");
        if ([...states.values()].some((side) => side !== "before")) throw Error("LIVE_DATA_GROUP_STALE");
        if (!args.apply)
          return { status: "prepared", archive: group.archive, windowId: w.windowId,
            components: entries.map(({ component }) => component),
            dataspaces: prepared.map(({ entry, fingerprint }) => ({ domain: entry.domain, component: entry.component, fingerprint })),
            ...(unitAbility && { unitAbility }),
            ...(group.createUnit && { createUnit: group.createUnit }),
            nativeMutationAttempted: false, ...groupScope };
        return this.moveGroup(w, history, { kind: "new", group: createdGroup, desired: "after" }, states, "applied");
      });
    });
  }
  async groupHistory(input: z.infer<typeof dataTarget>) {
    const frame = await this.groupFrame(input);
    if (!frame) return undefined;
    return this.run(async () => withEditorSequenceLease(frame.w, async () => {
      const raw = await dataGroupJournal.read(frame.w, frame.archive);
      if (!raw || raw.windowId !== frame.w.windowId) return undefined;
      const boundary = { mode: groupScope.mode, archive: frame.archive, windowId: frame.w.windowId,
        processId: frame.w.processId, processStart: frame.w.processStart, sha256: frame.sha256, mutation: false };
      const pending = raw.pending ? transitionGroup(raw, raw.pending) : undefined;
      try {
        const history = (await this.currentTimeline(frame.w, frame.archive, frame.sha256))!;
        if (history.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED");
        const undo = history.groups[history.cursor - 1], redo = history.groups[history.cursor];
        const visible = new Set([...(undo?.entries ?? []), ...(redo?.entries ?? [])].map((entry) => entry.component));
        for (const [component, { entry, source }] of timelineCatalogs(history)) {
          if (!visible.has(component)) continue;
          const current = await this.groupSnapshot(frame.w, groupTarget(history, entry), history.sha256);
          if (dataXmlSignature(current.source) !== dataXmlSignature(source))
            throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
        }
        for (const [item, side] of [[undo, "after"], [redo, "before"]] as const) {
          if (item?.unitAbility && await this.groupUnitAbilitySide(frame.w, { ...history, ...item }) !== side)
            throw Error("LIVE_DATA_GROUP_UNIT_ABILITY_LIST_CHANGED: " + item.unitAbility.unit);
        }
        const historyId = randomUUID();
        const historyAction = (entry: DataGroup | undefined, direction: "undo" | "redo") => {
          const unit = entry?.entries.find(item => item.domain === "Unit");
          const error = unit && unitXmlTransitionError(unit.domain, unit.before, unit.after);
          return { label: direction === "undo" ? "Undo Data group" : "Redo Data group", enabled: !!entry && !error,
            ...(entry && { groupId: entry.id }), ...(error && { error }) };
        };
        if (this.groupTickets.size >= 32 && !this.groupTickets.has(frame.w.windowId)) {
          const oldest = this.groupTickets.keys().next().value;
          if (oldest !== undefined) this.groupTickets.delete(oldest);
        }
        this.groupTickets.set(frame.w.windowId, { id: historyId, revision: history.revision, sha256: frame.sha256 });
        return { status: "inspected" as const, ...boundary, groupId: (undo ?? redo)?.id, historyId, blocked: false,
          ...(history.savedCatalogOmissions?.length && { savedCatalogOmissions: history.savedCatalogOmissions }),
          ...(history.savedCommandCardNormalizations?.length && { savedCommandCardNormalizations: history.savedCommandCardNormalizations }),
          ...(history.savedCatalogFieldNormalizations?.length && { savedCatalogFieldNormalizations: history.savedCatalogFieldNormalizations }),
          undoDepth: history.cursor, redoDepth: history.groups.length - history.cursor,
          undo: historyAction(undo, "undo"), redo: historyAction(redo, "redo") };
      } catch (error) {
        this.groupTickets.delete(frame.w.windowId);
        return { status: "blocked" as const, ...boundary, blocked: true, error: String(error),
          ...(pending ? { groupId: pending.id, pendingId: pending.id, restore: raw.pending!.desired } : {}) };
      }
    }));
  }
  async groupStep(direction: "undo" | "redo", input: z.infer<typeof dataGroupStepSchema>) {
    const args = dataGroupStepSchema.parse(input);
    const frame = await this.groupFrame(args);
    if (!frame) return undefined;
    return this.run(async () => withEditorSequenceLease(frame.w, async () => {
      const history = await this.currentTimeline(frame.w, frame.archive, frame.sha256);
      if (!history) return undefined;
      const ticket = this.groupTickets.get(args.windowId);
      if (!ticket || ticket.id !== args.historyId || ticket.revision !== history.revision ||
          ticket.sha256 !== frame.sha256) throw Error("LIVE_DATA_GROUP_INSPECT_REQUIRED");
      if (history.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED");
      const desired = direction === "undo" ? "before" : "after";
      const index = direction === "undo" ? history.cursor - 1 : history.cursor;
      const item = history.groups[index];
      if (!item) throw Error("LIVE_DATA_GROUP_ACTION_UNAVAILABLE");
      const group = { ...history, ...item };
      const states = await this.groupStates(frame.w, group, desired);
      if ([...states.values()].some((side) => side === desired)) throw Error("LIVE_DATA_GROUP_XML_CHANGED");
      return this.moveGroup(frame.w, history, { kind: "step", index, desired }, states, direction === "undo" ? "undone" : "redone");
    }));
  }
  async groupRecover(input: z.infer<typeof dataGroupRecoverSchema>) {
    return this.run(async () => {
      const args = dataGroupRecoverSchema.parse(input);
      const frame = await this.groupFrame(args);
      if (!frame) throw Error("LIVE_DATA_GROUP_WINDOW_REQUIRED");
      return withEditorSequenceLease(frame.w, async () => {
        const history = await this.currentTimeline(frame.w, frame.archive, frame.sha256);
        if (!history?.pending) throw Error("LIVE_DATA_GROUP_RECOVERY_NOT_FOUND");
        const group = { ...history, ...transitionGroup(history, history.pending) };
        if (group.id !== args.groupId) throw Error("LIVE_DATA_GROUP_RECOVERY_NOT_FOUND");
        const states = await this.groupStates(frame.w, group, args.restore);
        const source = path.basename(group.archive);
        for (const [entry, side] of states) {
          const target = groupTarget(group, entry);
          for (const ref of dataModelChanges(entry.before, entry.after)) {
            const found = await findLiveCatalogEntry(this.desktop, await this.window(target, frame.w), ref, this.pause);
            const expected = ref.operation !== (side === "before" ? "create" : "remove");
            if ((found?.source === source) !== expected)
              throw Error("LIVE_DATA_GROUP_MODEL_UNCONFIRMED: " + ref.domain + ":" + ref.id);
          }
        }
        return this.moveGroup(frame.w, history, { ...history.pending, desired: args.restore }, states, "recovered");
      });
    });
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
      return this.applyCandidate(args.snapshotId, snapshot, candidate, signature, receipt,
        verifyModel ? entries.map(({ domain, id }) => ({ domain, id, operation: "create" })) : undefined);
    });
  }
  private async preflightCandidate(s: Snapshot, w: EditorWindow, modelChanges: readonly DataModelChange[] | undefined,
    catalogReferences: readonly GuiCatalogIdentity[], allowCommittedXml = false) {
    const unsafeBuffer = async (modified: unknown) =>
      modified && (!allowCommittedXml || !await this.ownsNativeXml(w, s.target));
    const current = await this.checkSnapshot(s, w);
    if (modelChanges) {
      if (await unsafeBuffer(current.bufferModified)) throw Error("LIVE_DATA_BUNDLE_REQUIRES_CLEAN_XML");
      for (const ref of modelChanges) {
        const found = await findLiveCatalogEntry(this.desktop, await this.window(s.target, w), ref, this.pause);
        if (ref.operation === "create" && found)
          throw Error("LIVE_DATA_BUNDLE_DUPLICATE_ID: " + ref.domain + ":" + ref.id);
        if (ref.operation !== "create" && found?.source !== path.basename(s.target.archive))
          throw Error("LIVE_DATA_BUNDLE_LOCAL_ENTRY_UNCONFIRMED: " + ref.domain + ":" + ref.id);
      }
    }
    for (const ref of catalogReferences) {
      const found = await findLiveCatalogEntry(this.desktop, await this.window(s.target, w), ref, this.pause);
      if (found?.source !== ref.source)
        throw Error("LIVE_DATA_REFERENCE_SOURCE_CHANGED: " + ref.domain + ":" + ref.id);
    }
    if (modelChanges || catalogReferences.length) {
      await this.selectAnchorXml(await this.window(s.target, w), s.target, allowCommittedXml);
      if (await unsafeBuffer((await this.checkSnapshot(s, w)).bufferModified)) throw Error("LIVE_DATA_STALE_BUFFER");
    }
  }
  private async snapshotTimeline(w: EditorWindow, s: Snapshot, previous: DataGroupTimeline | undefined) {
    const { archive, domain } = s.target;
    const component = dataComponent(domain);
    if (previous && previous.windowId !== w.windowId) throw Error("LIVE_DATA_GROUP_WINDOW_REQUIRED");
    const history = previous && await this.currentTimeline(w, archive, s.archiveSha256);
    const retained = history && timelineCatalogs(history).get(component);
    if (retained) {
      if (dataXmlSignature(retained.source) !== dataXmlSignature(s.source))
        throw Error("LIVE_DATA_GROUP_XML_CHANGED: " + component);
    } else if (!s.target.catalog) {
      // Row selection may expose another dataspace. Explicit catalog selection
      // has already bound the original XML control to the exact map and domain.
      const manifest = await inspectArchive(archive).catch(() => undefined);
      const saved = manifest && await this.savedCatalog(archive, domain, manifest);
      if (!saved || !includesAnchor(saved, s.target)) {
        const type = await nativeDataAnchorType(w, archive, s.archiveSha256, domain, s.target.object);
        if (!type || !includesAnchor(s.source, s.target, type)) {
          if (history) throw Error("LIVE_DATA_GROUP_COMPONENT_UNCONFIRMED: " + component);
          return undefined;
        }
      }
    }
    if (history && history.sha256 !== previous?.sha256)
      await this.selectAnchorXml(await this.window(s.target, w), s.target, true);
    return { component, history: history ?? newDataTimeline(w, archive, s.archiveSha256) };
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
    const unitError = unitXmlTransitionError(s.target.domain, s.source, candidate);
    if (unitError) throw Error(unitError);
    // Consume before crossing the native mutation boundary; unknown commits are never replayed.
    if (id) this.snapshots.delete(id);
    const w = await this.window(s.target, s.window);
    return withEditorLease(w, async () => {
      const journal = await dataGroupJournal.read(w, s.target.archive);
      if (journal?.pending && journal.id !== groupId)
        throw Error("LIVE_DATA_GROUP_RECOVERY_REQUIRED: " + transitionGroup(journal, journal.pending).id);
      // Check the pinned snapshot before rebinding history can change the selection.
      if (journal && !groupId && modelChanges) await this.checkSnapshot(s, w);
      const timeline = !groupId && modelChanges ? await this.snapshotTimeline(w, s, journal) : undefined;
      const durable = !!(groupId || timeline);
      await this.preflightCandidate(s, w, modelChanges, catalogReferences, durable);
      const localSource = path.basename(s.target.archive);
      const token = randomUUID();
      const location = await this.transfer(w, token, true);
      await fs.writeFile(location, candidate, { flag: "wx" });
      const movement: DataGroupTransition | undefined = timeline && {
        kind: "new", desired: "after", group: { id: randomUUID(), entries: [{
          domain: s.target.domain, object: s.target.object, component: timeline.component,
          before: s.source, after: candidate, references: [...catalogReferences], ...(s.target.catalog && { catalog: true }),
        }] },
      };
      let pending: DataGroupTimeline | undefined;
      if (movement && timeline) {
        try { pending = await this.beginDataGroup(w, timeline.history, movement); }
        catch (error) { await fs.unlink(location).catch(() => {}); throw error; }
      } else if (journal && !groupId) {
        await dataGroupJournal.release(w, s.target.archive, journal.id);
        this.groupTickets.delete(w.windowId);
      }
      const historyReceipt = movement?.kind === "new" ? { mode: groupScope.mode, groupId: movement.group.id } : undefined;
      let phase = "commit";
      try {
        const native = await this.command(w, 41, {
          ...nativeXmlTarget(s.target),
          token,
          expected: s.fingerprint,
        });
        phase = "xml_readback";
        await this.pause(150);
        const readback = await this.observeCommittedBuffer(w, s.target);
        const verified = dataXmlSignature(readback.source) === signature;
        let nativeHistoryArmed = false;
        if (verified && modelChanges) {
          phase = "model_readback";
          for (const ref of modelChanges) {
            const found = await findLiveCatalogEntry(this.desktop, await this.window(s.target, w), ref, this.pause);
            const isLocal = found?.source === localSource;
            if (isLocal !== (ref.operation !== "remove"))
              throw Error("LIVE_DATA_BUNDLE_LOCAL_STATE_UNCONFIRMED: " + ref.domain + ":" + ref.id);
          }
          phase = "history_registration";
          try {
            z.object({ modelHistoryArmed: z.literal(true) }).parse(await this.command(await this.window(s.target, w), 40, {
              ...nativeXmlTarget(s.target),
              field: modelChanges.some((change) => change.operation !== "create")
                ? "arm_model_patch_history" : "arm_model_history",
              token, expected: readback.fingerprint,
            }));
            nativeHistoryArmed = true;
          } catch (error) {
            if (!durable || !String(error).includes("LIVE_DATA_MODEL_HISTORY_UNCONFIRMED")) throw error;
            // Some catalog commits close or clean their native typing buffer.
            // The multi-file group already owns durable history. Advance it
            // only when the exact original view presents clean committed XML.
            await this.selectAnchorXml(await this.window(s.target, w), s.target, true);
            const settled = await this.observeCommittedBuffer(w, s.target);
            if (settled.bufferModified || dataXmlSignature(settled.source) !== signature) throw error;
          }
        }
        phase = "diagnostics";
        const diagnostics = await this.command(await this.window(s.target, w), 40, { field: "messages" });
        const archiveUnchanged = (await this.archive(s.target.archive)).sha256 === s.archiveSha256;
        let depths: { undoDepth: number; redoDepth: number } | undefined;
        if (pending && movement && verified && archiveUnchanged) {
          phase = "history_registration";
          const completed = finishDataGroup(pending, movement, randomUUID());
          await dataGroupJournal.update(w, completed);
          depths = { undoDepth: completed.cursor, redoDepth: completed.groups.length - completed.cursor };
        }
        return {
          status: verified && archiveUnchanged ? "applied" : "verification_failed",
          ...receipt,
          native,
          nativeXmlVerified: verified,
          archiveUnchanged,
          diagnostics,
          nativeModelVerified: verified && archiveUnchanged && !!modelChanges,
          ...(modelChanges ? { nativeGroupedHistory: verified && archiveUnchanged && nativeHistoryArmed } : {}),
          visualVerified: false,
          retryMutation: false,
          ...historyReceipt,
          ...depths,
          ...(historyReceipt && !depths ? { pendingId: historyReceipt.groupId, restore: "after" } : {}),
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
