// Read and edit the map-local XML held by the Data Editor. Archive bytes are used for saved
// verification, while the open buffer supplies the current values.

import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import type { ParsedXml, XmlNode } from "../../core/types.js";
import { scanXml } from "../../core/xmlScanner.js";
import { dataDomainFromType } from "../../core/formats/catalogDomains.js";
import type { GuiCatalogReference } from "../trigger/catalogContext.js";
import { liveCreateUnitData } from "./componentTransfer.js";
import {
  liveDataAnchorId as anchorId,
  dataGroupSide,
  liveDataAnchorDomain,
  liveDataFirstEntryDomain,
  liveDataGroupCatalogLimit,
  timelineCatalogs,
  type DataGroup,
  type DataGroupEntry,
  type DataGroupSide,
  type DataGroupTimeline,
} from "./dataGroupJournal.js";
import { type EditorWindow } from "./desktop.js";

export const file = "Base.SC2Data/GameData/LiveData.xml";
export const limit = 1024 * 1024;
export const digest = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
export const resultSchema = z.record(z.string(), z.unknown());
export const dataTarget = z
  .object({
    archive: z.string().min(1).max(4096),
    windowId: z.string().regex(/^\d+$/),
  })
  .strict();
export const readTarget = dataTarget.extend({
  fields: z.array(z.string().min(1).max(256)).min(1).max(12).optional(),
  dataspace: liveDataAnchorDomain.optional(),
});
export const dataListSchema = dataTarget
  .extend({
    domain: liveDataAnchorDomain,
    text: z.string().trim().min(1).max(256).optional(),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(32),
    expectedRevision: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict()
  .refine(
    (value) => !value.offset || value.expectedRevision !== undefined,
    "Continuation pages require the catalogRevision from the previous page",
  );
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
export const expectedFingerprint = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .optional();
export const groupAnchor = z
  .object({
    domain: liveDataAnchorDomain,
    object: anchorId,
    dataspace: liveDataAnchorDomain.optional(),
    catalog: z.literal(true).optional(),
    expectedFingerprint,
  })
  .strict();
export const emptyCatalogEdit = z
  .object({
    domain: liveDataFirstEntryDomain,
    catalog: z.literal(true),
    xml: dataAppendXmlSchema.shape.xml,
    expectedFingerprint,
  })
  .strict();
export const dataGroupSchema = dataTarget
  .extend({
    edits: z
      .array(
        z.union([
          groupAnchor.extend({ script: dataAuthorSchema.shape.script }),
          groupAnchor.extend({ xml: dataAppendXmlSchema.shape.xml }),
          emptyCatalogEdit,
        ]),
      )
      .min(1)
      .max(liveDataGroupCatalogLimit),
    unitAbility: z.object({ unit: anchorId, ability: anchorId }).strict().optional(),
    createUnit: liveCreateUnitData.optional(),
    apply: z.boolean().default(false),
  })
  .strict()
  .refine(
    (value) => !value.createUnit || value.unitAbility?.unit === value.createUnit.id,
    "createUnit requires unitAbility with the same Unit ID",
  );
export const dataGroupRecoverSchema = dataTarget
  .extend({ groupId: z.uuid(), restore: dataGroupSide })
  .strict();
export const dataGroupStepSchema = dataTarget.extend({ historyId: z.uuid() }).strict();
export type GroupEdit = z.infer<typeof dataGroupSchema>["edits"][number];

// Preserve first-use file order and the request order within each named dataspace.
// Legacy row anchors are resolved independently because their physical file can differ.
export function editsByDataspace(edits: GroupEdit[]) {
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

export type Target = z.infer<typeof dataTarget> & {
  object: string;
  domain: z.infer<typeof liveDataAnchorDomain>;
  catalog?: true;
};
export type CatalogTarget = Pick<Target, "archive" | "windowId" | "domain"> & { catalog: true };
export interface Snapshot {
  target: Target;
  catalogRecord?: Pick<Target, "domain" | "object">;
  window: EditorWindow;
  archiveSha256: string;
  source: string;
  fingerprint: string;
  expires: number;
}
export type DataModelChange = GuiCatalogReference & { operation: "create" | "update" | "remove" };
export const groupScope = {
  mode: "data_group",
  copiesCreated: 0,
  reopensMap: false,
  saved: false,
  retryMutation: false,
};
export type DataGroupContext = DataGroup &
  Pick<DataGroupTimeline, "archive" | "windowId" | "sha256">;
export type GroupUnitAbilitySide = DataGroupSide | "created";
export const unitAbilityIdsOnSide = (
  link: NonNullable<DataGroup["unitAbility"]>,
  side: DataGroupSide,
) => (side === "before" ? link.before : [...link.before, link.ability]);
export const groupTarget = (
  group: Pick<DataGroupTimeline, "archive" | "windowId">,
  entry: DataGroupEntry,
): Target => ({
  archive: group.archive,
  windowId: group.windowId,
  domain: entry.domain,
  object: entry.object,
  ...(entry.catalog && { catalog: entry.catalog }),
});
export const nativeXmlTarget = (target: Target | CatalogTarget) =>
  target.catalog
    ? { unit: path.basename(target.archive), value: target.domain, field: "local_catalog" }
    : { unit: target.object, value: target.domain };
export const newDataTimeline = (
  w: EditorWindow,
  archive: string,
  sha256: string,
): DataGroupTimeline => ({
  id: randomUUID(),
  archive,
  sha256,
  processId: w.processId,
  processStart: w.processStart,
  windowId: w.windowId,
  revision: randomUUID(),
  groups: [],
  cursor: 0,
  pending: null,
});
export const includesAnchor = (
  source: string,
  anchor: Pick<Target, "domain" | "object">,
  type?: string,
) =>
  catalogEntries(source).some(
    (entry) =>
      entry.domain === anchor.domain &&
      entry.object === anchor.object &&
      (type === undefined || entry.type === type),
  );

export function requireCatalogRecord(
  declarations: readonly XmlNode[],
  requested: Pick<Target, "domain" | "object">,
) {
  const matches = declarations.filter(
    (node) =>
      node.attrs.id === requested.object && dataDomainFromType(node.tag) === requested.domain,
  );
  if (!matches.length) throw Error("LIVE_DATA_LOCAL_ANCHOR_MISSING");
  if (matches.length > 1) throw Error("LIVE_DATA_LOCAL_ANCHOR_AMBIGUOUS");
}

export function retainedCatalogOwner(
  catalogs: ReturnType<typeof timelineCatalogs> | undefined,
  requested: Target,
) {
  const owners = [...(catalogs?.values() ?? [])].filter(({ source }) =>
    includesAnchor(source, requested),
  );
  if (owners.length > 1)
    throw Error(`LIVE_DATA_GROUP_ANCHOR_AMBIGUOUS: ${requested.domain}:${requested.object}`);
  return owners.at(0);
}

export interface PreparedGroupCatalog {
  entry: DataGroupEntry;
  anchors: Array<Pick<Target, "domain" | "object">>;
  fingerprint: string;
}

export function checkDistinctGroupCatalogs(prepared: PreparedGroupCatalog[]) {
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

export function catalogEntries(source: string) {
  const parsed = scanXml(source);
  return parsed.nodes[parsed.rootIds[0]].childIds.map((id) => {
    const node = parsed.nodes[id];
    return { domain: dataDomainFromType(node.tag), object: node.attrs.id, type: node.tag };
  });
}

export function stockGroupedUnitSide(
  source: string,
  unit: NonNullable<DataGroup["createUnit"]>,
  ability: string,
) {
  const parsed = scanXml(source);
  const units = parsed.nodes[parsed.rootIds[0]].childIds
    .map((id) => parsed.nodes[id])
    .filter((node) => node.tag === "CUnit" && node.attrs.id === unit.id);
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
    if (
      source.slice(cursor, node.start).trim() ||
      !node.selfClosing ||
      Object.keys(node.attrs).length !== 1
    )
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

export const unitFileIdentityError = "LIVE_DATA_UNIT_FILE_IDENTITY_CHANGE_UNAVAILABLE";
export const unitFileAbilityError = "LIVE_DATA_UNIT_FILE_ABILITY_CHANGE_UNAVAILABLE";
export function unitXmlTransitionError(domain: Target["domain"], before: string, after: string) {
  if (domain !== "Unit") return;
  const units = (source: string) =>
    new Set(
      catalogEntries(source)
        .filter((entry) => entry.domain === "Unit" && entry.object)
        .map((entry) => entry.object),
    );
  const previous = units(before),
    candidate = units(after);
  if (previous.size !== candidate.size || [...previous].some((unit) => !candidate.has(unit)))
    return unitFileIdentityError;
  // The original UnitData.xml reload ended the editor session when a Unit
  // gained a linked ability, both before and after the stock Unit was saved.
  const abilities = (source: string) => {
    const parsed = scanXml(source);
    const byUnit = new Map<string, string>();
    for (const id of parsed.nodes[parsed.rootIds[0]].childIds) {
      const unit = parsed.nodes[id];
      if (dataDomainFromType(unit.tag) !== "Unit" || !unit.attrs.id) continue;
      const rows = unit.childIds
        .map((child) => parsed.nodes[child])
        .filter((field) => field.tag === "AbilArray");
      if (rows.length)
        byUnit.set(
          unit.attrs.id,
          dataXmlSignature(
            "<Catalog>" +
              rows.map((row) => source.slice(row.start, row.end)).join("") +
              "</Catalog>",
          ),
        );
    }
    return byUnit;
  };
  const beforeAbilities = abilities(before),
    afterAbilities = abilities(after);
  if (
    beforeAbilities.size !== afterAbilities.size ||
    [...beforeAbilities].some(([id, signature]) => afterAbilities.get(id) !== signature)
  )
    return unitFileAbilityError;
}

export function uniformActorScale(value: string) {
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
    ? canonical[0]
    : value;
}

export function parseDataCatalog(source: string) {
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
    const omitIndex =
      implicitCommandCardIndex &&
      node.attrs.index === "0" &&
      layout?.tag === "CardLayouts" &&
      unit?.tag === "CUnit" &&
      unit.parentId === root.id &&
      unit.childIds.filter((id) => parsed.nodes[id].tag === "CardLayouts").length === 1 &&
      (layout.attrs.index === undefined || layout.attrs.index === "0") &&
      layout.childIds.length === 1 &&
      parsed.nodes[layout.childIds[0]].tag === "LayoutButtons" &&
      (node === layout || (node.tag === "LayoutButtons" && node.attrs.Type === "AbilCmd"));
    const attrs = Object.entries(node.attrs)
      .filter(([name]) => !omitIndex || name !== "index")
      .sort(([a], [b]) => a.localeCompare(b));
    // The original archive serializer writes a uniform Actor scale as a
    // scalar, even when the XML buffer uses all three equal coordinates.
    if (
      node.tag === "Scale" &&
      parent?.parentId === root.id &&
      dataDomainFromType(parent.tag) === "Actor" &&
      content.length === 0 &&
      attrs.length === 1 &&
      attrs[0][0] === "value"
    )
      attrs[0][1] = uniformActorScale(attrs[0][1]);
    return [node.tag, attrs, content];
  };
  return digest(JSON.stringify(render(root)));
}

export const isEmptyDataCatalog = (source: string) =>
  dataXmlSignature(source) === dataXmlSignature("<Catalog/>");

/** Build 98745 clamps literal fog blend speeds on Save, after the XML commit succeeds. */
export function outOfRangeFogSpeeds(source: string) {
  const invalid = new Map<string, { id: string; literal: string; count: number }>();
  if (!source.includes("<CFoW") || !source.includes("BlendSpeed")) return invalid;
  const { parsed, root } = parseDataCatalog(source);
  for (const index of root.childIds) {
    const row = parsed.nodes[index];
    if (row.tag !== "CFoW") continue;
    const id = row.attrs.id ?? "(default)";
    const fields = row.childIds
      .map((child) => parsed.nodes[child])
      .filter((child) => child.tag === "BlendSpeed");
    for (const value of [row.attrs.BlendSpeed, ...fields.map((child) => child.attrs.value)]) {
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

export function checkFogSpeedChanges(source: string, candidate: string) {
  const invalid = outOfRangeFogSpeeds(candidate);
  if (!invalid.size) return;
  const previous = outOfRangeFogSpeeds(source);
  for (const [key, { id, literal, count }] of invalid) {
    if (count > (previous.get(key)?.count ?? 0))
      throw Error(`LIVE_DATA_FIELD_OUT_OF_RANGE: CFoW:${id} BlendSpeed=${literal} (expected 0..3)`);
  }
}

export type SavedXmlEdit = Pick<XmlNode, "start" | "end"> & { text: string };

/** Recognize the original serializer's dense form for one sparse command-card entry. */
export function savedCommandCardEdit(
  layout: XmlNode,
  button: XmlNode | undefined,
  savedLayouts: XmlNode[],
  actual: ParsedXml,
  saved: string,
): SavedXmlEdit | undefined {
  if (
    layout.tag !== "CardLayouts" ||
    layout.attrs.index !== "0" ||
    layout.childIds.length !== 1 ||
    button?.tag !== "LayoutButtons" ||
    !button.selfClosing ||
    button.attrs.Type !== "AbilCmd" ||
    !button.attrs.AbilCmd ||
    !button.attrs.Face ||
    !/^[1-9]\d*$/.test(button.attrs.index ?? "")
  )
    return;
  const { index, ...command } = button.attrs;
  const slot = Number(index);
  if (
    !Number.isSafeInteger(slot) ||
    Object.keys(command).length !== 5 ||
    !/^[0-2]$/.test(command.Row ?? "") ||
    !/^[0-4]$/.test(command.Column ?? "")
  )
    return;
  const matches = savedLayouts.filter(
    (node) => node.tag === layout.tag && node.attrs.index === layout.attrs.index,
  );
  if (matches.length !== 1) return;
  const buttons = matches[0].childIds.map((id) => actual.nodes[id]);
  if (buttons.length < 2 || buttons.length - 1 > slot) return;
  const last = buttons.at(-1)!;
  if (
    Object.keys(last.attrs).length !== Object.keys(command).length ||
    Object.entries(command).some(([field, value]) => last.attrs[field] !== value)
  )
    return;
  for (const [i, node] of buttons.entries()) {
    if (node.tag !== button.tag || !node.selfClosing) return;
    if (i > 0 && saved.slice(buttons[i - 1].end, node.start).trim()) return;
    if (
      node !== last &&
      (Object.keys(node.attrs).length !== 2 || node.attrs.Row !== "0" || node.attrs.Column !== "0")
    )
      return;
  }
  return { start: button.start, end: button.end, text: saved.slice(buttons[0].start, last.end) };
}

/** Recognize the original serializer's attribute form of a single Mover phase or Footprint shape. */
export function savedPackedFieldEdit(
  entry: XmlNode,
  field: XmlNode,
  savedFields: XmlNode[],
  expected: ParsedXml,
  source: string,
  saved: string,
): SavedXmlEdit | undefined {
  const phase = entry.tag === "CMoverMissile" && field.tag === "MotionPhases";
  const shape = entry.tag === "CFootprint" && field.tag === "Shape";
  if (
    (!phase && !shape) ||
    field.childIds.length === 0 ||
    Object.entries(field.attrs).some(([key, value]) => !(phase && key === "index" && value === "0"))
  )
    return;
  const matches = savedFields.filter((candidate) => candidate.tag === field.tag);
  if (matches.length !== 1) return;
  const [packed] = matches;
  if (!packed.selfClosing || Object.keys(packed.attrs).length !== field.childIds.length) return;
  const permitted = phase ? ["Driver", "Gravity", "FlightTime"] : ["Radius"];
  const seen = new Set<string>();
  let cursor = field.startTagEnd;
  for (const id of field.childIds) {
    const child = expected.nodes[id];
    if (
      !child.selfClosing ||
      !permitted.includes(child.tag) ||
      seen.has(child.tag) ||
      Object.keys(child.attrs).length !== 1 ||
      child.attrs.value === undefined ||
      packed.attrs[child.tag] !== child.attrs.value ||
      source.slice(cursor, child.start).trim()
    )
      return;
    seen.add(child.tag);
    cursor = child.end;
  }
  if (source.slice(cursor, field.endTagStart).trim()) return;
  return { start: field.start, end: field.end, text: saved.slice(packed.start, packed.end) };
}

/** Recognize 98745's fixed-angle Save output for whole-degree Turret yaw rates. */
export function savedTurretYawRateEdit(
  entry: XmlNode,
  field: XmlNode,
  savedFields: XmlNode[],
  saved: string,
): SavedXmlEdit | undefined {
  if (
    entry.tag !== "CTurret" ||
    field.tag !== "YawRate" ||
    !field.selfClosing ||
    Object.keys(field.attrs).length !== 1 ||
    !/^\d{1,3}$/.test(field.attrs.value ?? "")
  )
    return;
  const requested = Number(field.attrs.value);
  if (requested >= 360) return;
  const matches = savedFields.filter((candidate) => candidate.tag === "YawRate");
  if (matches.length !== 1) return;
  const [stored] = matches;
  if (
    !stored.selfClosing ||
    Object.keys(stored.attrs).length !== 1 ||
    !/^\d{1,3}(?:\.\d{1,4})?$/.test(stored.attrs.value ?? "")
  )
    return;

  // The archived decimal must describe the same 1/2048-turn step, to the
  // native display precision. Adjacent angular steps cannot satisfy this check.
  const angleSteps = Math.floor((requested * 2048) / 360);
  const reported = Math.round(Number(stored.attrs.value) * 10_000);
  if (Math.abs(reported * 2048 - angleSteps * 360 * 10_000) >= 2048) return;
  if (Number(stored.attrs.value) === requested) return;
  return { start: field.start, end: field.end, text: saved.slice(stored.start, stored.end) };
}

/** Scalar fields confirmed to use six fractional digits in the original Editor's saved XML. */
export const sixDecimalFields = new Set([
  "CAlert.Fade",
  "CPhysicsMaterial.Friction",
  "CTerrainTex.HeightMapScale",
  "CCamera.DistanceMax",
]);
export function savedSixDecimalEdit(
  entry: XmlNode,
  field: XmlNode,
  savedFields: XmlNode[],
  saved: string,
): SavedXmlEdit | undefined {
  if (
    !sixDecimalFields.has(`${entry.tag}.${field.tag}`) ||
    !field.selfClosing ||
    Object.keys(field.attrs).length !== 1
  )
    return;
  const requested = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(field.attrs.value ?? "");
  const matches = savedFields.filter((candidate) => candidate.tag === field.tag);
  if (!requested || matches.length !== 1) return;
  const [stored] = matches;
  const fixed = requested[1] + "." + (requested[2] ?? "").padEnd(6, "0");
  if (
    !stored.selfClosing ||
    Object.keys(stored.attrs).length !== 1 ||
    stored.attrs.value !== fixed ||
    fixed === field.attrs.value
  )
    return;
  return { start: field.start, end: field.end, text: saved.slice(stored.start, stored.end) };
}

/** Identify supported original Save rewrites while keeping the live XML comparison exact. */
export function savedCatalogNormalization(source: string, saved: string, savedSignature: string) {
  const options = { implicitCommandCardIndex: true };
  if (dataXmlSignature(source, options) === dataXmlSignature(saved, options))
    return { scalarOmissions: false, commandCardLayout: true, catalogFields: false };
  const expected = scanXml(source),
    actual = scanXml(saved);
  const entries = (catalog: typeof expected) =>
    catalog.nodes[catalog.rootIds[0]].childIds.map((id) => catalog.nodes[id]);
  const savedFields = new Map<string, XmlNode[]>();
  for (const node of entries(actual)) {
    if (!node.attrs.id) continue;
    const key = `${node.tag}:${node.attrs.id}`;
    if (savedFields.has(key)) return;
    savedFields.set(
      key,
      node.childIds.map((id) => actual.nodes[id]),
    );
  }
  const edits: SavedXmlEdit[] = [];
  let scalarOmissions = false,
    commandCardLayout = false,
    catalogFields = false;
  for (const node of entries(expected)) {
    const fields = savedFields.get(`${node.tag}:${node.attrs.id}`);
    if (!node.attrs.id || !fields) continue;
    const children = node.childIds.map((id) => expected.nodes[id]);
    const savedNames = new Set(fields.map((field) => field.tag));
    const names = new Set<string>(),
      repeated = new Set<string>();
    for (const field of children) {
      if (names.has(field.tag)) repeated.add(field.tag);
      names.add(field.tag);
    }
    for (const field of children) {
      if (node.tag === "CUnit" && !repeated.has(field.tag) && field.tag === "CardLayouts") {
        const edit = savedCommandCardEdit(
          field,
          expected.nodes[field.childIds[0]],
          fields,
          actual,
          saved,
        );
        if (edit) {
          edits.push(edit);
          commandCardLayout = true;
        }
      }
      if (!repeated.has(field.tag)) {
        const edit =
          savedPackedFieldEdit(node, field, fields, expected, source, saved) ??
          savedTurretYawRateEdit(node, field, fields, saved) ??
          savedSixDecimalEdit(node, field, fields, saved);
        if (edit) {
          edits.push(edit);
          catalogFields = true;
        }
      }
      // 98745 drops this explicit default from the saved Validator catalog.
      const defaultValidatorTarget =
        node.tag === "CValidatorUnitCompareBehaviorCount" &&
        field.tag === "WhichUnit" &&
        field.attrs.Value === "Target";
      if (
        savedNames.has(field.tag) ||
        repeated.has(field.tag) ||
        !field.selfClosing ||
        (field.attrs.value === undefined && !defaultValidatorTarget) ||
        Object.keys(field.attrs).length !== 1
      )
        continue;
      edits.push({ start: field.start, end: field.end, text: "" });
      scalarOmissions = true;
    }
  }
  if (!edits.length) return;
  let retained = "",
    cursor = 0;
  for (const edit of edits) {
    retained += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  if (dataXmlSignature(retained + source.slice(cursor)) === savedSignature)
    return { scalarOmissions, commandCardLayout, catalogFields };
}

export function matchesSavedCatalogFieldRewrites(source: string, saved: string) {
  const changes = savedCatalogNormalization(source, saved, dataXmlSignature(saved));
  return changes?.catalogFields === true && !changes.scalarOmissions && !changes.commandCardLayout;
}

export function dataModelChanges(before: string, after: string): DataModelChange[] {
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
    else if (
      record.xml !== current.xml &&
      dataXmlSignature("<Catalog>" + record.xml + "</Catalog>") !==
        dataXmlSignature("<Catalog>" + current.xml + "</Catalog>")
    )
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
