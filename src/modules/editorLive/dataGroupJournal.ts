// Track grouped Data changes by physical dataspace. A record's catalog type alone does not
// identify which file the editor will save.

import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import { PendingComponent } from "./pendingComponent.js";
import type { EditorWindow } from "./desktop.js";
import { liveCreateUnitData } from "./componentTransfer.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const dataGroupSide = z.enum(["before", "after"]);
export type DataGroupSide = z.infer<typeof dataGroupSide>;
export const liveDataFirstEntryDomain = z.enum([
  "Weapon", "Effect", "Abil", "Actor", "Behavior", "Validator", "Upgrade", "Button", "Model",
  "Requirement", "RequirementNode", "Mover", "Footprint", "Sound", "Turret",
  "Item", "ItemClass", "ItemContainer", "Loot", "Kinetic", "TargetFind", "TargetSort", "Alert", "Race",
  "User", "Hero", "HeroAbil", "HeroStat", "Talent", "TalentProfile", "Accumulator", "PlayerResponse", "DataCollection",
  "ArmyCategory", "ArmyUnit", "ArmyUpgrade", "BankCondition", "Campaign", "Character",
  "Commander", "Conversation", "ConversationState", "Location", "Map", "Objective",
  "Light", "TerrainTex", "Texture", "TextureSheet", "PhysicsMaterial", "FoW", "Camera",
]);
export const liveDataAnchorDomain = z.enum(["Unit", ...liveDataFirstEntryDomain.options]);
export const liveDataGroupCatalogLimit = liveDataAnchorDomain.options.length;
export const liveDataAnchorId = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,126}$/);
export const dataComponent = (domain: z.infer<typeof liveDataAnchorDomain>) => `Base.SC2Data/GameData/${domain}Data.xml`;
const entry = z.object({
  domain: liveDataAnchorDomain,
  object: liveDataAnchorId,
  component: z.string(),
  catalog: z.literal(true).optional(),
  before: z.string().max(1024 * 1024),
  after: z.string().max(1024 * 1024),
  references: z.array(z.object({ domain: z.string(), id: z.string(), source: z.string() })).max(32),
}).strict().refine(({ domain, component }) => component === dataComponent(domain));
const identity = {
  archive: z.string(),
  sha256: hash,
  processId: z.number().int().positive(),
  processStart: z.string(),
  windowId: z.string().regex(/^\d+$/),
};
const groupRecord = z.object({
  id: z.uuid(),
  entries: z.array(entry).min(1).max(liveDataGroupCatalogLimit),
  unitAbility: z.object({
    unit: liveDataAnchorId,
    ability: liveDataAnchorId,
    before: z.array(liveDataAnchorId).max(2047),
  }).strict().refine(value => !value.before.includes(value.ability)).optional(),
  createUnit: liveCreateUnitData.optional(),
}).strict();
const group = groupRecord.refine(value => !value.createUnit ||
  (value.unitAbility?.unit === value.createUnit.id && value.unitAbility.before.length === 0));
export const dataGroupHistoryLimit = 32;
const transition = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), group, desired: dataGroupSide }).strict(),
  z.object({ kind: z.literal("step"), index: z.number().int().nonnegative(), desired: dataGroupSide }).strict(),
]);
const timeline = z.object({
  ...identity,
  id: z.uuid(),
  revision: z.uuid(),
  groups: z.array(group).max(dataGroupHistoryLimit),
  cursor: z.number().int().nonnegative(),
  pending: transition.nullable(),
  savedCatalogOmissions: z.array(z.string()).max(liveDataAnchorDomain.options.length).optional(),
  savedCommandCardNormalizations: z.array(z.string()).max(liveDataAnchorDomain.options.length).optional(),
  savedCatalogFieldNormalizations: z.array(z.string()).max(liveDataAnchorDomain.options.length).optional(),
}).strict().refine((value) => value.cursor <= value.groups.length &&
  (value.pending?.kind !== "step" || (
    value.pending.index < value.groups.length &&
    (value.pending.index === value.cursor || value.pending.index + 1 === value.cursor)
  )));
const legacyRecord = groupRecord.omit({ unitAbility: true, createUnit: true }).extend({
  ...identity,
  side: dataGroupSide,
  pending: dataGroupSide.nullable(),
}).transform(({ entries, side, pending, ...context }): z.infer<typeof timeline> => ({
  ...context,
  revision: context.id,
  groups: [{ id: context.id, entries }],
  cursor: side === "after" ? 1 : 0,
  pending: pending ? { kind: "step", index: 0, desired: pending } : null,
}));

export type DataGroup = z.infer<typeof group>;
export type DataGroupEntry = z.infer<typeof entry>;
export type DataGroupTimeline = z.infer<typeof timeline>;
export type DataGroupTransition = z.infer<typeof transition>;
export const dataGroupJournal = new PendingComponent("data-groups", z.union([timeline, legacyRecord]), "LIVE_DATA_GROUP", 64 * 1024 * 1024);

const nativeAddDomains = { CUnit: "Unit", CEffectDamage: "Effect", CAbilEffectTarget: "Abil", CActorModel: "Actor" } as const;
const nativeAddType = z.enum(Object.keys(nativeAddDomains) as Array<keyof typeof nativeAddDomains>);
const nativeAnchor = z.object({ object: liveDataAnchorId, type: nativeAddType }).strict();
const nativeAnchors = new PendingComponent("data-anchors", z.object({
  ...identity, id: z.uuid(), anchors: z.array(nativeAnchor).max(64),
}).strict(), "LIVE_DATA_ANCHOR");

/** Record an identity verified after the original Add in this Data window. */
export async function rememberNativeDataAnchor(w: EditorWindow, archive: string, sha256: string, anchor: z.infer<typeof nativeAnchor>) {
  const previous = await nativeAnchors.read(w, archive);
  const retained = previous?.sha256 === sha256 && previous.windowId === w.windowId ? previous.anchors : [];
  const anchors = [...retained.filter(item => item.type !== anchor.type || item.object !== anchor.object), anchor].slice(-64);
  const record = { id: previous?.id ?? randomUUID(), archive, sha256, windowId: w.windowId,
    processId: w.processId, processStart: w.processStart, anchors };
  if (previous) await nativeAnchors.update(w, record);
  else await nativeAnchors.reserve(w, record);
}

export async function nativeDataAnchorType(w: EditorWindow, archive: string, sha256: string,
  domain: z.infer<typeof liveDataAnchorDomain>, object: string) {
  const record = await nativeAnchors.read(w, archive);
  if (record?.sha256 !== sha256 || record.windowId !== w.windowId) return undefined;
  return record.anchors.find(item => item.object === object && nativeAddDomains[item.type] === domain)?.type;
}

export function transitionGroup(history: DataGroupTimeline, movement: DataGroupTransition) {
  return movement.kind === "new" ? movement.group : history.groups[movement.index];
}

export function timelineCatalogs(history: DataGroupTimeline) {
  const catalogs = new Map<string, { entry: DataGroupEntry; source: string }>();
  for (const [index, group] of history.groups.entries()) {
    for (const entry of group.entries) {
      if (index < history.cursor)
        catalogs.set(entry.component, { entry, source: entry.after });
      else if (!catalogs.has(entry.component))
        catalogs.set(entry.component, { entry, source: entry.before });
    }
  }
  return catalogs;
}

export function finishDataGroup(history: DataGroupTimeline, movement: DataGroupTransition, revision: string) {
  const current = { ...history, revision, pending: null };
  if (movement.kind === "step")
    return { ...current, cursor: movement.index + (movement.desired === "after" ? 1 : 0) };
  if (movement.desired === "before") return current;
  const groups = [...history.groups.slice(0, history.cursor), movement.group].slice(-dataGroupHistoryLimit);
  return { ...current, groups, cursor: groups.length };
}
