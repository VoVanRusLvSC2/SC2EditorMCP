// Drive the editor's component dialogs. Each transfer keeps the owned dialog and its observed
// state together so a timeout can be inspected without repeating the command.

import { promises as fs } from "node:fs";
import { transferDirectory } from "./transferDirectory.js";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import * as z from "zod/v4";
import type { MemoryDesktop } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";
import { libraryLimit, triggerLibrarySignature } from "./triggerLibrary.js";
import { settingsOptionFields } from "../settings/schemas.js";
import { findLiveCatalogEntry } from "./triggerCatalog.js";

const response = z.record(z.string(), z.unknown());
const plainAbilityId = "[A-Za-z_][A-Za-z0-9_]{0,126}";
const unitAbilityListPattern = new RegExp(`^\\(${plainAbilityId}(?:\\|${plainAbilityId})*\\)$`);
function unitAbilityIds(value: string) {
  if (value === "" || value === "()") return [];
  if (!unitAbilityListPattern.test(value)) throw Error("LIVE_DATA_UNIT_ABILITY_LIST_UNSUPPORTED");
  return value.slice(1, -1).split("|");
}
const dialogSchema = z.object({
  title: z.string().optional(),
  fingerprint: z.string(),
  initial: z.string(),
  manualInput: z.boolean(),
  controls: z.array(z.object({ id: z.number(), type: z.string(), text: z.string() })),
});
export const liveMapOptionPatch = settingsOptionFields.omit({ waitForKey: true })
  .refine((value) => Object.keys(value).length > 0, "Empty map options patch");
const livePlayerControl = z.enum(["User", "Computer"]);
// eslint-disable-next-line no-control-regex -- reject control characters in native labels
const playerChoiceLabel = z.string().min(1).max(123).regex(/^[^|\x00-\x1f]+$/);
export const livePlayerPatch = z.object({
  control: livePlayerControl.optional(), color: playerChoiceLabel.optional(),
  race: playerChoiceLabel.optional(), startLocation: playerChoiceLabel.optional(),
  // eslint-disable-next-line no-control-regex -- reject control characters in native names
  name: z.string().max(80).regex(/^[^|\x00-\x1f]*$/).optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), "Player patch is empty");
const lightingChannel = z.number().int().min(0).max(255);
export const liveLightingRgb = z.tuple([lightingChannel, lightingChannel, lightingChannel]);
const lightingMultiplier = z.number().min(0).max(32).multipleOf(0.01);
export const liveLightingPatch = z.object({
  rgb: liveLightingRgb.optional(), specularMultiplier: lightingMultiplier.optional(), emissiveMultiplier: lightingMultiplier.optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), "Lighting patch is empty");
const lightingMultiplierPosition = z.number().int().min(0).max(3200);
const lightingReading = z.object({ rgb: liveLightingRgb,
  positions: z.tuple([lightingMultiplierPosition, lightingMultiplierPosition]).optional() });
const lightingInspection = lightingReading.extend({ status: z.literal("inspected"), fingerprint: z.string().regex(/^\d+$/) });
function lightingMultipliers(positions: [number, number]) {
  return { specularMultiplier: positions[0] / 100, emissiveMultiplier: positions[1] / 100 };
}
const regionCoordinate = z.number().min(0).max(256).multipleOf(0.5);
export const liveRectangleBounds = z.object({
  minX: regionCoordinate, minY: regionCoordinate, maxX: regionCoordinate, maxY: regionCoordinate,
}).strict().refine(bounds => bounds.minX < bounds.maxX && bounds.minY < bounds.maxY, "Rectangle requires positive width and height");
export const liveCircleGeometry = z.object({
  x: regionCoordinate, y: regionCoordinate,
  radius: z.number().min(0.5).max(128).multipleOf(0.5),
}).strict();
const regionSize = z.number().min(0.5).max(256).multipleOf(0.5);
export const liveDiamondGeometry = z.object({
  x: regionCoordinate, y: regionCoordinate, width: regionSize, height: regionSize,
}).strict();
export const liveRegionCreateShape = z.discriminatedUnion("type", [
  liveCircleGeometry.extend({ type: z.literal("circle") }),
  liveRectangleBounds.safeExtend({ type: z.literal("rectangle") }),
  liveDiamondGeometry.extend({ type: z.literal("diamond") }),
]);
type CircleGeometry = z.infer<typeof liveCircleGeometry>;
type DiamondGeometry = z.infer<typeof liveDiamondGeometry>;
type RegionCreateShape = z.infer<typeof liveRegionCreateShape>;
const regionShapeChange = {
  expectedFingerprint: z.string().regex(/^\d+$/),
  negative: z.boolean(),
};
export const liveRegionShapePatch = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), ...regionShapeChange, shape: liveRegionCreateShape }).strict(),
  z.object({ action: z.literal("update"), index: z.number().int().min(1).max(64), ...regionShapeChange,
    shape: liveRegionCreateShape.optional() }).strict(),
  z.object({ action: z.literal("remove"), index: z.number().int().min(1).max(64),
    expectedFingerprint: regionShapeChange.expectedFingerprint }).strict(),
]);
type RegionShapePatch = z.infer<typeof liveRegionShapePatch>;
type RegionSettingsMode = "settings.region" | "settings.region_shapes" | "settings.region_name";
const cameraFields = {
  x: 536, y: 539, distance: 518, pitch: 534, yaw: 543,
  fieldOfView: 488, roll: 492, farClip: 521, nearClip: 524, shadowClip: 527, heightOffset: 545,
  depthOfFieldAmount: 500, focalDepth: 509, falloffStart: 512, falloffEnd: 503,
  falloffStartNear: 515, falloffEndNear: 506, bokehFStop: 497, bokehCoCDiameter: 494,
  depthOfFieldType: 530,
} as const;
const cameraPoseKeys = ["x", "y", "distance", "pitch", "yaw"] as const;
const cameraOpticsKeys = [
  "fieldOfView", "roll", "farClip", "nearClip", "shadowClip", "heightOffset",
  "depthOfFieldAmount", "focalDepth", "falloffStart", "falloffEnd",
  "falloffStartNear", "falloffEndNear", "bokehFStop", "bokehCoCDiameter", "depthOfFieldType",
] as const;
const cameraAllKeys = [...cameraPoseKeys, ...cameraOpticsKeys];
const halfUnits = (min: number, max: number) => z.number().min(min).max(max).multipleOf(0.5);
export const liveCameraPosePatch = z.object({
  x: regionCoordinate, y: regionCoordinate,
  distance: halfUnits(1, 256), pitch: halfUnits(0, 89.5), yaw: halfUnits(0, 359.5),
  fieldOfView: halfUnits(1, 179), roll: halfUnits(-179.5, 179.5),
  farClip: halfUnits(1, 8192), nearClip: halfUnits(0.5, 256), shadowClip: halfUnits(0, 8192),
  heightOffset: halfUnits(-256, 256),
  depthOfFieldAmount: halfUnits(0, 1), focalDepth: halfUnits(0, 256),
  falloffStart: halfUnits(0, 256), falloffEnd: halfUnits(0, 256),
  falloffStartNear: halfUnits(0, 256), falloffEndNear: halfUnits(0, 256),
  bokehFStop: halfUnits(0.5, 64), bokehCoCDiameter: halfUnits(0, 64),
  depthOfFieldType: z.union([z.literal(0), z.literal(1)]),
}).strict().partial().refine(value => Object.values(value).some(item => item !== undefined), "Camera patch is empty");
type CameraPosePatch = z.infer<typeof liveCameraPosePatch>;
const cameraScene = z.object({
  fingerprint: z.string().regex(/^\d+$/),
  table: z.object({ count: z.number().int().min(0).max(128), selected: z.number().int().min(-1),
    rows: z.array(z.tuple([z.string().min(1)], z.string())).max(128) }),
}).refine(value => value.table.rows.length === value.table.count && value.table.selected < value.table.count);
const mapOptions = [
  ["allUnitsUseBaseHeight", "All Units Use Base Height"],
  ["disableObservers", "Disable Observers"],
  ["disableRecoverGame", "Disable Recover Game"],
  ["disableReplay", "Disable Replay Recording"],
  ["disableTakeCommand", "Disable Take Command"],
  ["disableTriggerPreload", "Disable Trigger Preloading"],
  ["disableViewEveryone", "Disable View Everyone"],
  ["showErrorsOnline", "Hide Errors During Online Games"],
  ["hideErrorsTest", "Hide Errors During Test Document"],
  ["showCountdown", "Show Game Start Countdown"],
  ["staggerEvents", "Stagger Periodic Trigger Events"],
  ["horizontalFov", "Use Horizontal Field Of View"],
] as const;
export const liveCreateUnitData = z.object({
  id: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,47}$/),
  // eslint-disable-next-line no-control-regex -- reject control characters in user input
  name: z.string().min(1).max(48).refine(name => name.trim().length > 0 && !/[|\u0000-\u001f]/.test(name)),
  race: z.enum(["Terran", "Protoss", "Zerg", "Neutral"]),
}).strict();
export const liveCreateDamageEffect = liveCreateUnitData.pick({ id: true, name: true });
export const liveCreateTypedData = liveCreateDamageEffect.extend({
  type: z.enum(["CAbilEffectTarget", "CActorModel"]),
}).strict();
type NewUnitData = z.infer<typeof liveCreateUnitData>;
type NewDamageEffect = z.infer<typeof liveCreateDamageEffect>;
type NewTypedData = z.infer<typeof liveCreateTypedData>;
type DataAddMode = "data.unit_add" | "data.effect_add" | "data.ability_add" | "data.actor_add";
const unitAddDialog = dialogSchema.extend({
  title: z.literal("Unit Properties"),
  controls: z.array(z.object({ id: z.number(), type: z.string(), text: z.string(), selection: z.string().optional() })),
});
function readNewUnit(state: z.infer<typeof unitAddDialog>) {
  const control = (id: number, type: string) => state.controls.find(item => item.id === id && item.type === type);
  const name = control(14, "RichEdit20W")?.text, id = control(15, "Edit")?.text;
  const races = new Map([["Terr", "Terran"], ["Prot", "Protoss"], ["Zerg", "Zerg"], ["Neut", "Neutral"]]);
  const race = races.get(control(31, "ComboBox")?.selection ?? "");
  if (name === undefined || id === undefined || !race) throw Error("LIVE_DATA_UNIT_ADD_DIALOG_UNCONFIRMED");
  return { name, id, race };
}
const damageEffectAddDialog = unitAddDialog.extend({ title: z.literal("Effect Properties") });
const typedDataAddDialog = unitAddDialog.extend({ title: z.enum(["Ability Properties", "Actor Properties"]) });
function readTypedData(state: z.infer<typeof damageEffectAddDialog> | z.infer<typeof typedDataAddDialog>) {
  const control = (id: number, type: string) => state.controls.find(item => item.id === id && item.type === type);
  const name = control(14, "RichEdit20W")?.text, id = control(15, "Edit")?.text;
  const type = control(17, "ComboBox")?.selection;
  if (name === undefined || id === undefined || !type)
    throw Error(state.title === "Effect Properties" ? "LIVE_DATA_EFFECT_ADD_DIALOG_UNCONFIRMED" : "LIVE_DATA_TYPED_ADD_DIALOG_UNCONFIRMED");
  return { name, id, type };
}
const mapOptionsDialog = dialogSchema.extend({
  title: z.literal("Map Properties"),
  controls: z.array(z.object({
    id: z.number(), type: z.string(), text: z.string(),
    tree: z.object({ truncated: z.boolean(), items: z.array(z.object({ text: z.string(), stateImage: z.number() })) }).optional(),
  })),
});
function readMapOptions(state: z.infer<typeof mapOptionsDialog>) {
  const tree = state.controls.find((control) => control.id === 36 && control.type === "SysTreeView32")?.tree;
  if (!tree || tree.truncated || tree.items.length !== mapOptions.length)
    throw Error("LIVE_SETTINGS_OPTIONS_TREE_CHANGED");
  return Object.fromEntries(mapOptions.map(([key, label], index) => {
    const row = tree.items[index]!;
    if (row.text !== label || (row.stateImage !== 1 && row.stateImage !== 2))
      throw Error("LIVE_SETTINGS_OPTIONS_TREE_CHANGED");
    return [key, key === "showErrorsOnline" ? row.stateImage === 1 : row.stateImage === 2];
  }));
}
const playerControlLabel = z.enum(["None", "User", "Computer", "Neutral", "Hostile"]);
const playerChoiceFields = [["control", 19], ["color", 17], ["race", 18], ["startLocation", 21]] as const;
const rowSchema = z.tuple([z.string(), z.string(), z.string(), z.string(), playerControlLabel, z.string(), z.string()]);
const playerDialog = dialogSchema.extend({
  title: z.literal("Player Properties"),
  controls: z.array(z.object({
    id: z.number(), type: z.string(), text: z.string(), choices: z.array(z.string()).max(128).optional(),
    selection: z.string().optional(),
    table: z.object({ count: z.literal(16), selected: z.number(), headers: z.tuple([
      z.literal("#"), z.literal("Name"), z.literal("Color"), z.literal("Race"), z.literal("Control"),
      z.literal("Start Location"), z.literal("Decal"),
    ]), rows: z.array(rowSchema).length(16) }).optional(),
  })),
});
function readPlayers(state: z.infer<typeof playerDialog>, selected: number) {
  const table = state.controls.find(control => control.id === 15 && control.type === "SysListView32")?.table;
  if (!table || table.selected !== selected) throw Error("LIVE_SETTINGS_PLAYER_TABLE_CHANGED");
  const players = table.rows.map(([id, name, color, race, control, startLocation, decal], index) => {
    if (id !== String(index)) throw Error("LIVE_SETTINGS_PLAYER_TABLE_CHANGED");
    return { playerId: index, name, color, race, control, startLocation, decal };
  });
  const selectedColor = state.controls.find(item => item.id === 17 && item.type === "ComboBox")?.selection;
  if (!players[selected].color && selectedColor && selectedColor !== "(Any)") players[selected].color = selectedColor;
  const choices = Object.fromEntries(playerChoiceFields.flatMap(([field, id]) => {
    const labels = state.controls.find(item => item.id === id && item.type === "ComboBox")?.choices;
    return labels?.length ? [[field, labels]] : [];
  }));
  return { players, choices };
}
const variantsDialog = dialogSchema.extend({
  title: z.literal("Game Variants"),
  controls: z.array(z.object({
    id: z.number(), type: z.string(), text: z.string(), selection: z.string().optional(), checked: z.number().optional(),
    table: z.object({ count: z.number().int().min(0).max(16), selected: z.number().int(),
      headers: z.tuple([z.literal("")]), rows: z.array(z.tuple([z.string().min(1)])) }).optional(),
  })),
});
function readVariants(state: z.infer<typeof variantsDialog>) {
  const control = (id: number, type: string) => state.controls.find(item => item.id === id && item.type === type);
  const table = control(16, "SysListView32")?.table, defaults = control(21, "Button")?.checked;
  const genre = control(14, "ComboBox")?.selection;
  const mode = control(30, "ComboBox")?.selection || null;
  const teamSize = control(33, "ComboBox")?.selection;
  if (!table || table.rows.length !== table.count || table.selected < -1 || table.selected >= table.count ||
      (defaults !== 0 && defaults !== 1) || !genre || (teamSize && !/^(?:[1-9]|1[0-2])$/.test(teamSize)))
    throw Error("LIVE_SETTINGS_VARIANTS_TABLE_CHANGED");
  return { genre, usesDefaultVariants: defaults === 1,
    variants: table.rows.map(([label]) => label), mode, maxTeamSize: teamSize ? Number(teamSize) : null };
}
const regionDialog = dialogSchema.extend({
  title: z.literal("Region Properties"),
  shapeFingerprint: z.string().regex(/^\d+$/).optional(),
  controls: z.array(z.object({
    id: z.number(), type: z.string(), text: z.string(), enabled: z.boolean(),
    table: z.object({ count: z.number(), selected: z.number(), rows: z.array(z.array(z.string())) }).optional(),
  })),
});
type RegionDialog = z.infer<typeof regionDialog>;
function readRegionFields(state: RegionDialog, shape: "Rectangle" | "Circle" | "Diamond", ids: readonly number[]) {
  const table = state.controls.find(item => item.id === 496 && item.type === "SysListView32")?.table;
  if (!table || table.count !== 1 || table.selected !== 0 ||
      table.rows[0]?.[0] !== shape || table.rows[0]?.[3] !== "Positive")
    throw Error(`LIVE_SETTINGS_SINGLE_POSITIVE_${shape.toUpperCase()}_REQUIRED`);
  return ids.map(id => {
    const text = state.controls.find(item => item.id === id && item.type === "Edit" && item.enabled)?.text;
    if (!text?.trim() || !Number.isFinite(Number(text))) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
    return Number(text);
  });
}
function readRectangle(state: RegionDialog) {
  const [x, y, width, height] = readRegionFields(state, "Rectangle", [497, 499, 501, 503]);
  if (width <= 0 || height <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { minX: x - width / 2, minY: y - height / 2, maxX: x + width / 2, maxY: y + height / 2 };
}
function readCircle(state: RegionDialog): CircleGeometry {
  const [x, y, diameter] = readRegionFields(state, "Circle", [497, 499, 501]);
  if (diameter <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { x, y, radius: diameter / 2 };
}
function readDiamond(state: RegionDialog): DiamondGeometry {
  const [x, y, width, height] = readRegionFields(state, "Diamond", [497, 499, 501, 503]);
  if (width <= 0 || height <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { x, y, width, height };
}
const regionPair = /^\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)$/;
const regionNumber = /^\d+(?:\.\d+)?$/;
const regionSizePair = /^(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?)$/;
function regionShapeFromFields(kind: RegionCreateShape["type"], x: number, y: number, width: number, height: number): RegionCreateShape {
  if (kind === "circle") return { type: kind, x, y, radius: width / 2 };
  if (kind === "diamond") return { type: kind, x, y, width, height };
  return { type: kind, minX: x - width / 2, minY: y - height / 2, maxX: x + width / 2, maxY: y + height / 2 };
}
function regionGeometryFields(shape: RegionCreateShape) {
  if (shape.type === "circle") return [shape.x, shape.y, shape.radius * 2];
  if (shape.type === "diamond") return [shape.x, shape.y, shape.width, shape.height];
  return [(shape.minX + shape.maxX) / 2, (shape.minY + shape.maxY) / 2, shape.maxX - shape.minX, shape.maxY - shape.minY];
}
function readRegionShapes(state: RegionDialog) {
  const table = state.controls.find(item => item.id === 496 && item.type === "SysListView32")?.table;
  if (!table || table.count < 1 || table.count > 64 || table.rows.length !== table.count || !state.shapeFingerprint)
    throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
  const rows = table.rows.map(([kind, center, size, polarity]) => {
    if ((kind !== "Circle" && kind !== "Rectangle" && kind !== "Diamond") || (polarity !== "Positive" && polarity !== "Negative"))
      throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
    const position = regionPair.exec(center);
    const dimensions = kind === "Circle" ? null : regionSizePair.exec(size);
    const width = Number(dimensions?.[1] ?? size), height = Number(dimensions?.[2] ?? width);
    if (!position || (kind === "Circle" ? !regionNumber.test(size) : !dimensions) || width <= 0 || height <= 0)
      throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
    const type = kind === "Circle" ? "circle" : kind === "Rectangle" ? "rectangle" : "diamond";
    return { shape: regionShapeFromFields(type, Number(position[1]), Number(position[2]), width, height), negative: polarity === "Negative" };
  });
  return { rows, selected: table.selected };
}
const regionList = z.object({
  fingerprint: z.string().regex(/^\d+$/), brush: z.string(),
  table: z.object({ count: z.number().int().min(0).max(128), headers: z.tuple([z.literal("Name"), z.literal("Visible")]),
    rows: z.array(z.tuple([z.string().min(1), z.string()])).max(128) }),
}).refine(value => value.table.rows.length === value.table.count);
const cameraDialog = dialogSchema.extend({
  title: z.literal("Camera Properties"),
  controls: z.array(z.object({ id: z.number(), type: z.string(), text: z.string(), enabled: z.boolean() })),
});
function readCameraPose(state: z.infer<typeof cameraDialog>, keys: readonly (keyof typeof cameraFields)[]) {
  return Object.fromEntries(keys.map(key => {
    const text = state.controls.find(item => item.id === cameraFields[key] && item.type === "Edit" && item.enabled)?.text;
    if (!text?.trim() || !Number.isFinite(Number(text))) throw Error("LIVE_CAMERA_POSE_UNAVAILABLE");
    return [key, Number(text)] as const;
  }));
}
/** Reports a live component transfer failure with the native operation details available to the caller. */
export class ComponentTransferError extends Error {
  constructor(
    readonly recoveryContext: {
      token: string;
      windowId: string;
      mode: string;
      componentFile: string;
    },
    cause: unknown,
  ) {
    super(String(cause), { cause });
    this.name = "ComponentTransferError";
  }
}

/** Original modal commands under a caller-held process lease. No map archive I/O. */
export class ComponentTransfer {
  constructor(
    private readonly desktop: MemoryDesktop,
    private readonly pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}
  private async command(
    w: EditorWindow,
    op: number,
    args: Parameters<MemoryDesktop["command"]>[2],
  ) {
    const value = response.parse(await this.desktop.command(w, op, args));
    if (value.status === "unknown" || value.error)
      throw Error(String(value.error ?? "LIVE_COMPONENT_NATIVE_UNKNOWN"));
    return value;
  }
  private async location(w: EditorWindow, id: string, suffix = ".SC2Lib") {
    const directory = await transferDirectory(this.desktop, w, "components");
    return path.join(directory, id + suffix);
  }
  async mapOptions(w: EditorWindow, guardArchive: () => Promise<void>, patch?: z.infer<typeof liveMapOptionPatch>) {
    return this.settingsDialog(w, "settings.options", !!patch, mapOptionsDialog, readMapOptions, guardArchive, (before) => {
      const after = { ...before, ...patch };
      const changes = mapOptions.map(([key]) => {
        if (before[key] === after[key]) return "-";
        const checked = key === "showErrorsOnline" ? !after[key] : after[key];
        return checked ? "1" : "0";
      }).join("");
      return { after, ...(/[01]/.test(changes) && { configuration: changes }) };
    });
  }
  async addDataUnit(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, unit: NewUnitData) {
    const { name, id, race } = unit;
    return this.addDataEntry(w, archiveName, guardArchive, "Unit", id,
      () => this.settingsDialog(w, "data.unit_add", true, unitAddDialog, readNewUnit, guardArchive,
        () => ({ after: { name, id, race }, configuration: [name, id, race].join("|") }), id));
  }
  async removeDataUnit(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, id: string) {
    const request = { unit: id, value: "Unit" };
    await guardArchive();
    await this.command(w, 42, { unit: archiveName, value: "Unit", field: "local_catalog" });
    for (let selection = 0; selection < 2; ++selection) {
      await this.command(w, 1, request);
      let ready = false;
      for (let attempt = 0; attempt < 20; ++attempt) {
        if ((await this.command(w, 0, request)).unitReady === true) { ready = true; break; }
        await this.pause(120);
      }
      if (!ready) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      if ((await this.command(w, 2, request)).source !== archiveName) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      for (let attempt = 0; attempt < 20; ++attempt) {
        const view = await this.command(w, 40, { ...request, field: "status" });
        if (view.selected && view.mapLocal) {
          await guardArchive();
          const boundary = { id, dataWindowId: w.windowId, mapMutation: true, retryMutation: false };
          try {
            const submitted = await this.command(w, 41, { ...request, field: "remove_unit", expected: archiveName });
            if (submitted.unitRemovalSubmitted !== true && submitted.status !== "pending")
              throw Error("LIVE_DATA_UNIT_REMOVAL_UNCONFIRMED");
            const current = await findLiveCatalogEntry(this.desktop, w, { domain: "Unit", id }, this.pause);
            if (current?.source === archiveName) throw Error("LIVE_DATA_UNIT_REMOVAL_UNCONFIRMED");
            await guardArchive();
            return { status: "applied" as const, ...boundary, removedLocalEntry: true,
              ...(current && { retainedDependencySource: current.source }) };
          } catch (error) {
            return { status: "unknown" as const, ...boundary, error: String(error) };
          }
        }
        await this.pause(100);
      }
    }
    throw Error("LIVE_DATA_UNIT_SELECTION_UNCONFIRMED");
  }
  private unitAbilityEditor(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, unit: string) {
    const field = { unit, field: "AbilArray", value: "Unit" };
    const readInline = async (token: string, change?: { ability: string; action: "attach" | "detach" }) => {
      const prepared = await this.command(w, 1, field);
      if (prepared.refreshRequired !== false) await this.pause(650);
      let ready = false;
      for (let attempt = 0; attempt < 20; ++attempt) {
        if ((await this.command(w, 0, field)).unitReady === true) { ready = true; break; }
        await this.pause(150);
      }
      if (!ready) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      const selected = await this.command(w, 2, field);
      if (selected.source !== archiveName) throw Error("LIVE_DATA_LOCAL_UNIT_REQUIRED");
      if (selected.refreshRequired !== false) await this.pause(650);
      for (let attempt = 0; attempt < 20; ++attempt) {
        const status = await this.command(w, 0, field);
        if (status.fieldOwnerReady && status.fieldReady) {
          await guardArchive();
          const opened = await this.command(w, 3, { token, unit, field: field.field,
            ...(change && { value: change.ability, expected: change.action }) });
          if (opened.editOpened !== true && opened.status !== "pending") throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_UNAVAILABLE");
          await this.pause(80);
          const read = await this.command(w, 4, { token });
          if (read.editor !== "inline" || read.unit !== unit || read.field !== field.field || typeof read.value !== "string")
            throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_UNCONFIRMED");
          return { value: read.value, requestedValue: read.requestedValue, fingerprint: read.fingerprint };
        }
        await this.pause(150);
      }
      throw Error("LIVE_DATA_UNIT_ABILITY_FIELD_NOT_READY");
    };
    const settle = async () => {
      const controls = z.array(z.object({ id: z.number(), type: z.string() }));
      for (let attempt = 0; attempt < 20; ++attempt) {
        try {
          const view = await this.command(w, 0, {});
          if (!controls.parse(view.controls).some(control => control.id === 65535 && control.type === "Edit")) return;
        } catch (error) {
          if (!String(error).includes("LIVE_MEMORY_EDIT_BUSY")) throw error;
        }
        await this.pause(100);
      }
      throw Error("LIVE_DATA_UNIT_ABILITY_INPUT_CLOSE_UNCONFIRMED");
    };
    const cancel = async (token: string) => {
      if ((await this.command(w, 6, { token })).cancelRequested !== true)
        throw Error("LIVE_DATA_UNIT_ABILITY_CANCEL_UNCONFIRMED");
      await settle();
    };
    const inspect = async () => {
      const token = randomUUID();
      let reading = true;
      try {
        const { value } = await readInline(token);
        reading = false;
        await cancel(token);
        await guardArchive();
        return unitAbilityIds(value);
      } catch (error) {
        if (reading) await cancel(token).catch(() => undefined);
        throw error;
      }
    };
    return { readInline, cancel, settle, inspect };
  }
  async inspectUnitAbilities(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, unit: string) {
    return this.unitAbilityEditor(w, archiveName, guardArchive, unit).inspect();
  }
  async changeUnitAbility(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>,
    unit: string, ability: string, action: "attach" | "detach", expectedAbilities?: readonly string[]) {
    await guardArchive();
    const reference = action === "attach" &&
      await findLiveCatalogEntry(this.desktop, w, { domain: "Abil", id: ability }, this.pause);
    if (action === "attach" && !reference) throw Error("LIVE_DATA_UNIT_ABILITY_NOT_FOUND: " + ability);
    const { readInline, cancel, settle, inspect } = this.unitAbilityEditor(w, archiveName, guardArchive, unit);
    const boundary = { unit, ability, action, ...(reference && { source: reference.source }),
      dataWindowId: w.windowId, retryMutation: false };
    const token = randomUUID();
    let submitted = false;
    let cancelling = false;
    try {
      const { value: before, requestedValue, fingerprint } = await readInline(token, { ability, action });
      if (typeof requestedValue !== "string" || typeof fingerprint !== "string" || !/^\d+$/.test(fingerprint))
        throw Error("LIVE_DATA_UNIT_ABILITY_PLAN_UNCONFIRMED");
      const abilitiesBefore = unitAbilityIds(before);
      const expected = unitAbilityIds(requestedValue);
      if (expectedAbilities && abilitiesBefore.join("|") !== expectedAbilities.join("|"))
        throw Error("LIVE_DATA_UNIT_ABILITY_LIST_CHANGED");
      if (before === requestedValue) {
        cancelling = true;
        await cancel(token);
        return { status: "unchanged" as const, ...boundary, abilities: abilitiesBefore, mapMutation: false };
      }
      await guardArchive();
      submitted = true;
      if ((await this.command(w, 5, { token, expected: fingerprint })).commitRequested !== true)
        throw Error("LIVE_DATA_UNIT_ABILITY_COMMIT_UNCONFIRMED");
      await settle();
      const abilities = await inspect();
      if (abilities.join("|") !== expected.join("|"))
        throw Error("LIVE_DATA_UNIT_ABILITY_READBACK_MISMATCH");
      return { status: "applied" as const, ...boundary, abilitiesBefore, abilities, mapMutation: true };
    } catch (error) {
      if (submitted) return { status: "unknown" as const, ...boundary, mapMutation: true, error: String(error) };
      if (!cancelling) await cancel(token).catch(() => undefined);
      throw error;
    }
  }
  async addDamageEffect(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, effect: NewDamageEffect) {
    const { name, id } = effect;
    return this.addDataEntry(w, archiveName, guardArchive, "Effect", id,
      () => this.settingsDialog(w, "data.effect_add", true, damageEffectAddDialog, readTypedData, guardArchive,
        () => ({ after: { name, id, type: "CEffectDamage" }, configuration: [name, id].join("|") }), id));
  }
  async addTypedData(w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, entry: NewTypedData) {
    const { name, id, type } = entry;
    const ability = type === "CAbilEffectTarget";
    return this.addDataEntry(w, archiveName, guardArchive, ability ? "Abil" : "Actor", id,
      () => this.settingsDialog(w, ability ? "data.ability_add" : "data.actor_add", true, typedDataAddDialog,
        readTypedData, guardArchive, () => ({ after: { name, id, type }, configuration: [name, id].join("|") }), id));
  }
  private async addDataEntry<R extends { status: string }>(
    w: EditorWindow, archiveName: string, guardArchive: () => Promise<void>, domain: "Unit" | "Effect" | "Abil" | "Actor",
    id: string, add: () => Promise<R>,
  ) {
    const lookup = { token: randomUUID(), unit: id, value: domain };
    const category = domain.toUpperCase();
    let restore = false;
    try {
      try {
        const prepared = await this.command(w, 91, lookup);
        restore = true;
        z.object({ prepared: z.literal(true) }).parse(prepared);
      } catch (error) {
        if (error instanceof Error && error.message === "LIVE_MEMORY_NATIVE_TIMEOUT") restore = true;
        throw error;
      }
      await this.pause(200);
      if ((await this.command(w, 92, lookup)).ready === true) throw Error(`LIVE_DATA_${category}_ID_ALREADY_EXISTS`);
      await guardArchive();
      const receipt = await add();
      if (receipt.status !== "applied") return receipt;
      for (let attempt = 0; attempt < 30; ++attempt) {
        try {
          const current = await this.command(w, 92, lookup);
          if (current.ready === true && current.id === id && current.source === archiveName)
            return { ...receipt, id, source: archiveName };
        } catch { break; }
        await this.pause(100);
      }
      return { status: "unknown" as const, id, mapMutation: true, retryMutation: false,
        error: `LIVE_DATA_${category}_ADD_LOCAL_READBACK_UNCONFIRMED` };
    } finally {
      // The original Cancel is posted. Its Data frame may still be disabled
      // when the modal helper returns.
      for (let attempt = 0; restore && attempt < 30; ++attempt) {
        const current = await (this.desktop.window ? this.desktop.window(w.windowId) :
          this.desktop.windows().then(windows => windows.find(window => window.windowId === w.windowId))).catch(() => undefined);
        if (!current || current.processId !== w.processId || current.processStart !== w.processStart) break;
        if (current.enabled) {
          await this.command(w, 93, lookup).catch(() => undefined);
          break;
        }
        await this.pause(80);
      }
    }
  }
  async mapPlayer(w: EditorWindow, playerId: number, guardArchive: () => Promise<void>, patch?: z.infer<typeof livePlayerPatch>) {
    const receipt = await this.settingsDialog(w, "settings.player", !!patch, playerDialog, state => readPlayers(state, playerId), guardArchive, (before) => {
      const current = before.players[playerId];
      const values = playerChoiceFields.map(([key]) => {
        const label = patch?.[key];
        if (label === undefined || label === current[key]) return "";
        const choices = before.choices[key];
        if (!choices && key === "control") return label;
        if (choices?.filter(item => item === label).length !== 1) throw Error(`LIVE_SETTINGS_PLAYER_CHOICE_UNAVAILABLE: ${key}`);
        return label;
      });
      const nameChanged = patch?.name !== undefined && patch.name !== current.name;
      if (!nameChanged && values.every(value => !value)) return { after: before };
      const configuration = nameChanged ? [...values, patch.name].join("|")
        : values.slice(1).some(Boolean) ? values.join("|") : values[0];
      if (configuration.length >= 128) throw Error("LIVE_SETTINGS_PLAYER_PATCH_BOUND");
      const players = before.players.map(player => player.playerId === playerId ? { ...player, ...patch } : player);
      return {
        after: { ...before, players }, configuration,
        matches: observed => JSON.stringify(observed.players) === JSON.stringify(players),
      };
    }, String(playerId));
    return receipt.before && receipt.after
      ? { ...receipt, before: receipt.before.players[playerId], after: receipt.after.players[playerId], choices: receipt.after.choices }
      : { status: receipt.status, error: receipt.error, retryMutation: receipt.retryMutation };
  }
  async mapVariants(w: EditorWindow, guardArchive: () => Promise<void>, addCustom = false) {
    return this.settingsDialog(w, "settings.variants", addCustom, variantsDialog, readVariants, guardArchive, before => {
      if (!addCustom) return { after: before };
      if (before.genre !== "Other" || before.usesDefaultVariants)
        throw Error("LIVE_SETTINGS_CUSTOM_VARIANT_PROFILE_UNSUPPORTED");
      if (before.variants.length === 1 && before.variants[0] === "Other - Custom" &&
          before.mode === "Custom" && before.maxTeamSize === 12)
        return { after: before };
      if (before.variants.length) throw Error("LIVE_SETTINGS_CUSTOM_VARIANT_REQUIRES_EMPTY_LIST");
      return { after: { ...before, variants: ["Other - Custom"], mode: "Custom", maxTeamSize: 12 },
        configuration: "add_custom" };
    });
  }
  async regionRectangle(w: EditorWindow, name: string, guardArchive: () => Promise<void>, bounds?: z.infer<typeof liveRectangleBounds>) {
    return this.regionProperties(w, name, guardArchive, !!bounds, readRectangle, before => {
      if (!bounds || Object.entries(bounds).every(([key, value]) => before[key as keyof typeof before] === value))
        return { after: before };
      const { minX, minY, maxX, maxY } = bounds;
      return { after: { ...before, ...bounds },
        configuration: [(minX + maxX) / 2, (minY + maxY) / 2, maxX - minX, maxY - minY].join("|") };
    });
  }
  async regionCircle(w: EditorWindow, name: string, guardArchive: () => Promise<void>, geometry?: CircleGeometry) {
    return this.regionProperties(w, name, guardArchive, !!geometry, readCircle, before => {
      if (!geometry || (before.x === geometry.x && before.y === geometry.y && before.radius === geometry.radius))
        return { after: before };
      const { x, y, radius } = geometry;
      return { after: { x, y, radius }, configuration: [x, y, radius * 2].join("|") };
    });
  }
  async regionDiamond(w: EditorWindow, name: string, guardArchive: () => Promise<void>, geometry?: DiamondGeometry) {
    return this.regionProperties(w, name, guardArchive, !!geometry, readDiamond, before => {
      if (!geometry || Object.entries(geometry).every(([key, value]) => before[key as keyof DiamondGeometry] === value))
        return { after: before };
      const { x, y, width, height } = geometry;
      return { after: { x, y, width, height }, configuration: [x, y, width, height].join("|") };
    });
  }
  async listRegions(w: EditorWindow) {
    z.object({ layer: z.literal("Regions") }).parse(await this.command(w, 105, { unit: "Regions" }));
    return this.regionList(w);
  }
  private async regionList(w: EditorWindow) {
    return regionList.parse(await this.command(w, 111, { field: "inspect" }));
  }
  async createRegion(w: EditorWindow, guardArchive: () => Promise<void>, shape: RegionCreateShape, expectedFingerprint: string) {
    const before = await this.listRegions(w);
    if (before.fingerprint !== expectedFingerprint) throw Error("LIVE_REGION_CREATE_STALE_LIST");
    const unit = { circle: "Circle", rectangle: "Rectangle", diamond: "Diamond" }[shape.type];
    const controls = { unit, expected: before.fingerprint };
    if (before.table.count >= 128) throw Error("LIVE_REGION_CREATE_LIST_BOUND");
    z.object({ selectionRequested: z.literal(true) }).parse(await this.command(w, 111, { ...controls, field: "prepare" }));
    let ready = false;
    for (let attempt = 0; attempt < 20; ++attempt) {
      const current = await this.regionList(w);
      if (current.fingerprint !== before.fingerprint) throw Error("LIVE_REGION_CREATE_STALE_LIST");
      if (current.brush === `Brush: Add Region (${unit})`) { ready = true; break; }
      await this.pause(80);
    }
    if (!ready) throw Error("LIVE_REGION_CREATE_BRUSH_UNCONFIRMED");
    const position = shape.type === "rectangle"
      ? [Math.round(shape.minX + shape.maxX) / 2, Math.round(shape.minY + shape.maxY) / 2] : [shape.x, shape.y];
    await guardArchive();
    let name: string | undefined;
    try {
      z.object({ initialized: z.literal(true), finished: z.literal(true), recorded: z.literal(true) }).parse(
        await this.command(w, 111, { ...controls, field: "place", value: position.join("|") }));
      const prior = before.table.rows.map(row => JSON.stringify(row)).sort();
      const names = new Set(before.table.rows.map(row => row[0]));
      for (let attempt = 0; attempt < 20; ++attempt) {
        const { table } = await this.regionList(w);
        if (table.count !== before.table.count) {
          const added = table.rows.filter(row => !names.has(row[0]));
          const existing = table.rows.filter(row => names.has(row[0])).map(row => JSON.stringify(row)).sort();
          if (table.count !== before.table.count + 1 || added.length !== 1 || JSON.stringify(existing) !== JSON.stringify(prior))
            throw Error("LIVE_REGION_CREATE_LIST_CHANGED");
          name = added[0][0];
          break;
        }
        await this.pause(80);
      }
      if (!name) throw Error("LIVE_REGION_CREATE_READBACK_UNCONFIRMED");
      const geometry = shape.type === "rectangle"
        ? await this.regionRectangle(w, name, guardArchive, {
          minX: shape.minX, minY: shape.minY, maxX: shape.maxX, maxY: shape.maxY,
        })
        : shape.type === "circle" ? await this.regionCircle(w, name, guardArchive, shape)
        : await this.regionDiamond(w, name, guardArchive, {
          x: shape.x, y: shape.y, width: shape.width, height: shape.height,
        });
      if (geometry.status !== "applied" && geometry.status !== "unchanged")
        throw Error(geometry.error ?? "LIVE_REGION_CREATE_GEOMETRY_UNCONFIRMED");
      return { status: "applied" as const, name, shape: { type: shape.type, ...geometry.after },
        nativeHistorySteps: geometry.status === "applied" ? 2 : 1, mapMutation: true, retryMutation: false };
    } catch (error) {
      return { status: "unknown" as const, name, mapMutation: true, retryMutation: false, error: String(error) };
    }
  }
  async regionShapes(w: EditorWindow, name: string, guardArchive: () => Promise<void>, patch?: RegionShapePatch) {
    let fingerprint: string | undefined;
    let selected = -1;
    const receipt = await this.regionProperties(w, name, guardArchive, !!patch, state => {
      const current = readRegionShapes(state);
      fingerprint = state.shapeFingerprint;
      selected = current.selected;
      return current.rows;
    }, before => {
      if (!patch) return { after: before };
      if (fingerprint !== patch.expectedFingerprint) throw Error("LIVE_REGION_SHAPES_STALE");
      const index = patch.action === "add" ? before.length : patch.index - 1;
        if (patch.action === "remove") {
          if (!before[index]) throw Error("LIVE_REGION_SHAPES_INVALID_INDEX");
          if (before.length === 1) throw Error("LIVE_REGION_SHAPES_LAST_SHAPE");
          return {
            after: before.filter((_, position) => position !== index),
            configuration: [fingerprint, patch.index, "Remove", before[index].negative ? "Negative" : "Positive", ""].join("|"),
          };
        }
      if (patch.action === "add" && before.length === 64) throw Error("LIVE_REGION_SHAPES_LIMIT");
      const current = before[index]?.shape;
      if (patch.action === "update" && (!current || (patch.shape && current.type !== patch.shape.type)))
        throw Error("LIVE_REGION_SHAPES_INDEX_OR_TYPE_CHANGED");
      let shape = current;
      let fields: number[] = [];
      if (patch.shape) {
        fields = regionGeometryFields(patch.shape);
        const [x, y, width, height = width] = fields;
        shape = regionShapeFromFields(patch.shape.type, x, y, width, height);
      }
      const item = { shape, negative: patch.negative };
      const after = [...before];
      after[index] = item;
      const kind = { circle: "Circle", rectangle: "Rectangle", diamond: "Diamond" }[shape.type];
      const configuration = [fingerprint, patch.action === "add" ? 0 : patch.index, kind,
        patch.negative ? "Negative" : "Positive", fields.join("|")].join("|");
      const neighbors = before.filter((_, position) => position !== index);
      return { after, ...(JSON.stringify(before) !== JSON.stringify(after) && { configuration }),
        matches: (observed: typeof before) =>
          JSON.stringify(observed[selected]) === JSON.stringify(item) &&
          JSON.stringify(observed.filter((_, position) => position !== selected)) === JSON.stringify(neighbors) };
      }, "settings.region_shapes", patch && patch.action !== "add" ? patch.index.toString() : undefined);
    if (receipt.status === "stopped" || receipt.status === "unknown") return receipt;
      if (patch?.action === "remove") return { ...receipt, fingerprint, removedIndex: patch.index };
    const shapeIndex = receipt.status === "applied" ? selected + 1 : patch?.action === "update" ? patch.index : undefined;
    return { ...receipt, fingerprint, ...(shapeIndex !== undefined && { shapeIndex }) };
  }
  async renameRegion(w: EditorWindow, name: string, newName: string, expectedFingerprint: string, guardArchive: () => Promise<void>) {
    const palette = await this.listRegions(w);
    if (palette.fingerprint !== expectedFingerprint) throw Error("LIVE_REGION_RENAME_STALE_LIST");
    if (palette.table.rows.filter(row => row[0] === name).length !== 1) throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
    if (name === newName) return { status: "unchanged" as const, before: name, after: name, mapMutation: false, fingerprint: expectedFingerprint };
    if (palette.table.rows.some(row => row[0] === newName)) throw Error("LIVE_REGION_RENAME_DUPLICATE_NAME");
    const receipt = await this.regionProperties(w, name, guardArchive, true, state => {
      const field = state.controls.find(item => item.id === 14 && item.type === "RichEdit20W" && item.enabled);
      if (!field?.text) throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
      return field.text;
    }, before => {
      if (before !== name) throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
      return { after: newName, configuration: newName };
    }, "settings.region_name", expectedFingerprint);
    if (receipt.status !== "applied") return receipt;
    const expected = palette.table.rows.map(([label, visible]) => JSON.stringify([label === name ? newName : label, visible])).sort();
    try {
      for (let attempt = 0; attempt < 20; ++attempt) {
        const current = await this.regionList(w);
        if (JSON.stringify(current.table.rows.map(row => JSON.stringify(row)).sort()) === JSON.stringify(expected))
          return { ...receipt, fingerprint: current.fingerprint };
        await this.pause(80);
      }
      throw Error("LIVE_REGION_RENAME_PALETTE_UNCONFIRMED");
    } catch (error) {
      return { ...receipt, status: "unknown" as const, error: String(error) };
    }
  }
  private async regionProperties<T>(w: EditorWindow, name: string, guardArchive: () => Promise<void>, patch: boolean,
    snapshot: (state: RegionDialog) => T, plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean },
    mode: RegionSettingsMode = "settings.region", dialogValue?: string) {
    z.object({ layer: z.literal("Regions") }).parse(await this.command(w, 105, { unit: "Regions" }));
    const target = { field: mode, unit: name, token: randomUUID() };
    z.object({ selected: z.literal(true) }).parse(await this.command(w, 51, { ...target, expected: "select" }));
    let ready = false;
    for (let attempt = 0; attempt < 12; ++attempt) {
      if ((await this.command(w, 51, { ...target, expected: "ready" })).ready === true) { ready = true; break; }
      await this.pause(80);
    }
    if (!ready) throw Error("LIVE_SETTINGS_REGION_PROPERTIES_UNAVAILABLE");
    return this.settingsDialog(w, mode, patch, regionDialog, snapshot, guardArchive, plan, name, dialogValue);
  }
  async mapCameras(w: EditorWindow, guardArchive: () => Promise<void>, expectedFingerprint?: string) {
    z.object({ layer: z.literal("Cameras") }).parse(await this.command(w, 105, { unit: "Cameras" }));
    const target = { field: "settings.camera", token: randomUUID() };
    const read = async () => {
      const { fingerprint, table } = cameraScene.parse(await this.command(w, 51, { ...target, expected: "list" }));
      const names = table.rows.map(([name]) => name);
      return { names, selected: names[table.selected] ?? null, fingerprint };
    };
    const before = await read();
    if (!expectedFingerprint) return { status: "inspected" as const, ...before, mapMutation: false };
    if (expectedFingerprint !== before.fingerprint) throw Error("LIVE_CAMERA_CAPTURE_CONTEXT_CHANGED");
    if (before.names.length >= 128) throw Error("LIVE_CAMERA_LIST_BOUND");
    await guardArchive();
    try {
      z.object({ captureRequested: z.literal(true) }).parse(await this.command(w, 51, {
        ...target, expected: "capture", value: before.fingerprint,
      }));
      for (let attempt = 0; attempt < 20; ++attempt) {
        const after = await read();
        const names = [...after.names];
        if (names.length === before.names.length + 1) {
          for (const previous of before.names) {
            const index = names.indexOf(previous);
            if (index < 0) throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
            names.splice(index, 1);
          }
          if (names[0] !== after.selected || before.names.includes(names[0])) throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
          return { status: "applied" as const, name: names[0], before, after, mapMutation: true, retryMutation: false };
        }
        if (after.fingerprint !== before.fingerprint) throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
        await this.pause(100);
      }
      throw Error("LIVE_CAMERA_CAPTURE_UNCONFIRMED");
    } catch (error) {
      return { status: "unknown" as const, before, retryMutation: false, error: String(error) };
    }
  }
  async mapCamera(w: EditorWindow, name: string, guardArchive: () => Promise<void>, patch?: CameraPosePatch, includeOptics = false) {
    z.object({ layer: z.literal("Cameras") }).parse(await this.command(w, 105, { unit: "Cameras" }));
    const target = { field: "settings.camera", unit: name, token: randomUUID() };
    const keys = includeOptics || cameraOpticsKeys.some(key => patch?.[key] !== undefined) ? cameraAllKeys : cameraPoseKeys;
    z.object({ selected: z.literal(true) }).parse(await this.command(w, 51, { ...target, expected: "select" }));
    for (let attempt = 0; attempt < 12; ++attempt) {
      if ((await this.command(w, 51, { ...target, expected: "ready" })).ready === true) {
        return this.settingsDialog(w, "settings.camera", !!patch, cameraDialog, state => readCameraPose(state, keys), guardArchive, before => {
          const after = { ...before };
          let changed = false;
          for (const key of keys) {
            const value = patch?.[key];
            const tolerance = key === "pitch" || key === "yaw" || key === "fieldOfView" || key === "roll" ? 0.02 : 0;
            if (value === undefined || Math.abs(value - before[key]) <= tolerance) continue;
            after[key] = value;
            changed = true;
          }
          if ((patch?.nearClip !== undefined || patch?.farClip !== undefined) && after.nearClip >= after.farClip)
            throw Error("LIVE_CAMERA_CLIP_RANGE_INVALID");
          return changed ? { after, configuration: keys.map(key => after[key]).join("|") } : { after };
        }, name);
      }
      await this.pause(80);
    }
    throw Error("LIVE_CAMERA_PROPERTIES_UNAVAILABLE");
  }
  async lightingAmbient(w: EditorWindow, preset: string, time: string,
    guardArchive: () => Promise<void>, patch?: z.infer<typeof liveLightingPatch>, savedRgb?: z.infer<typeof liveLightingRgb>,
    includeMultipliers = false) {
    let writeAttempted = false;
    try {
      const desired = patch?.rgb;
      const withMultipliers = includeMultipliers || patch?.specularMultiplier !== undefined || patch?.emissiveMultiplier !== undefined;
      let before: z.infer<typeof lightingInspection> | undefined;
      for (let attempt = 0; attempt < 30; ++attempt) {
        const reply = await this.command(w, 110, { field: withMultipliers ? "inspect_properties" : "inspect", unit: preset, value: time });
        if (reply.status !== "loading") {
          before = lightingInspection.parse(reply);
          break;
        }
        await this.pause(125);
      }
      if (!before) throw Error("LIVE_LIGHTING_SELECTION_UNCONFIRMED");
      if (withMultipliers && !before.positions) throw Error("LIVE_LIGHTING_MULTIPLIERS_UNAVAILABLE");
      const current = before.positions;
      const positions = current && [
        patch?.specularMultiplier === undefined ? current[0] : Math.round(patch.specularMultiplier * 100),
        patch?.emissiveMultiplier === undefined ? current[1] : Math.round(patch.emissiveMultiplier * 100),
      ] as [number, number];
      const unchangedPositions = !positions || !!current && positions.every((value, i) => value === current[i]);
      const multipliers = current ? { beforeMultipliers: lightingMultipliers(current), afterMultipliers: lightingMultipliers(current) } : {};
      const savedMatches = savedRgb && before.rgb.every((channel, index) => Math.abs(channel - savedRgb[index]) <= 1);
      const sameColor = !desired || (savedMatches ? savedRgb.every((channel, index) => channel === desired[index])
        : before.rgb.every((channel, index) => channel === desired[index]));
      const stored = savedMatches ? { savedRgb } : {};
      if (sameColor && unchangedPositions)
        return { status: patch ? "unchanged" as const : "inspected" as const, preset, time,
          before: before.rgb, after: before.rgb, ...stored, ...multipliers, mapMutation: false, retryMutation: false };
      await guardArchive();
      const color = sameColor ? before.rgb : desired!;
      writeAttempted = true;
      const applied = lightingReading.extend({ status: z.literal("applied") }).parse(
        await this.command(w, 110, { field: positions ? "set_properties" : "set", unit: preset,
          value: `${time}|${color.join(",")}${positions ? `|${positions.join(",")}` : ""}`, expected: before.fingerprint }));
      if (applied.rgb.some((channel, index) => channel !== color[index]) ||
          (positions && !positions.every((value, i) => value === applied.positions?.[i])))
        throw Error("LIVE_LIGHTING_READBACK_UNCONFIRMED");
      return { status: "applied" as const, preset, time, before: before.rgb, after: applied.rgb,
        ...stored, ...multipliers, ...(applied.positions && { afterMultipliers: lightingMultipliers(applied.positions) }),
        mapMutation: true, retryMutation: false };
    } catch (error) {
      return { status: writeAttempted ? "unknown" as const : "stopped" as const,
        preset, time, retryMutation: false, error: String(error) };
    }
  }
  async lightingPresets(w: EditorWindow, offset: number) {
    const catalog = z.object({
      status: z.literal("inspected"), total: z.number().int().min(0).max(1024),
      nextOffset: z.number().int().positive().nullable(),
      presets: z.array(z.object({ id: z.string().min(1), label: z.string().min(1), times: z.array(z.string()) })).max(16),
    });
    try {
      for (let attempt = 0; attempt < 30; ++attempt) {
        const reply = await this.command(w, 110, { field: "catalog", value: String(offset) });
        if (reply.status !== "loading") return { ...catalog.parse(reply), offset, mapMutation: false };
        await this.pause(125);
      }
      throw Error("LIVE_LIGHTING_SELECTION_UNCONFIRMED");
    } catch (error) {
      return { status: "stopped" as const, mapMutation: false, error: String(error) };
    }
  }
  private async settingsDialog<T, S extends z.infer<typeof dialogSchema>>(w: EditorWindow,
    mode: "settings.options" | "settings.player" | "settings.variants" | RegionSettingsMode | "settings.camera" | DataAddMode, patch: boolean, schema: z.ZodType<S>, snapshot: (state: S) => T,
    guardArchive: () => Promise<void>, plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean }, unit?: string, value?: string) {
    const token = randomUUID();
    let active: S | undefined;
    let commitAttempted = false;
    const command = (op: number, args: Parameters<MemoryDesktop["command"]>[2] = {}) =>
      this.command(w, op, { ...args, token });
    const waitForClose = async () => {
      for (let attempt = 0; attempt < 50; ++attempt) {
        const current = this.desktop.window ? await this.desktop.window(w.windowId) :
          (await this.desktop.windows()).find((window) => window.windowId === w.windowId);
        if (current?.enabled && current.processId === w.processId && current.processStart === w.processStart) {
          await this.pause(100);
          return;
        }
        await this.pause(100);
      }
      throw Error("LIVE_SETTINGS_CLOSE_UNCONFIRMED");
    };
    const read = async () => {
      for (let attempt = 0; attempt < 40; ++attempt) {
        try {
          const current = schema.parse(await command(52));
          if (mode === "settings.region_shapes" && !current.manualInput && current.fingerprint !== current.initial)
            throw Error("LIVE_REGION_SHAPES_DIALOG_CHANGED");
          if (current.manualInput || current.fingerprint !== current.initial)
            throw Error("LIVE_SETTINGS_MANUAL_INPUT");
          return current;
        } catch (error) {
          if (!String(error).includes("DIALOG_NOT_READY")) throw error;
        }
        await this.pause(100);
      }
      throw Error("LIVE_SETTINGS_DIALOG_UNCONFIRMED");
    };
    try {
      if ((await command(51, { field: mode, unit, value })).status !== "pending")
        throw Error("LIVE_SETTINGS_DIALOG_UNCONFIRMED");
      active = await read();
      const before = snapshot(active);
      const { after, configuration, matches } = plan(before);
      let verified = after;
      const changed = !!configuration;
      if (changed) {
        const expected = active.fingerprint;
        active = undefined;
        if ((await command(59, { expected, value: configuration })).optionsSet !== true)
          throw Error("LIVE_SETTINGS_CONFIGURATION_UNCONFIRMED");
        active = await read();
        verified = snapshot(active);
        if (matches ? !matches(verified) : JSON.stringify(verified) !== JSON.stringify(after))
          throw Error("LIVE_SETTINGS_CONFIGURATION_UNCONFIRMED");
        await guardArchive();
      }
      const expected = active.fingerprint;
      active = undefined;
      commitAttempted = changed;
      const closing = await command(changed ? 58 : 54, { expected });
      if (changed ? closing.submitted !== true : closing.cancelRequested !== true)
        throw Error("LIVE_SETTINGS_CLOSE_UNCONFIRMED");
      await waitForClose();
      return { status: changed ? "applied" as const : patch ? "unchanged" as const : "inspected" as const,
        before, after: verified, mapMutation: changed, retryMutation: false };
    } catch (error) {
      if (!commitAttempted && !active && (mode.startsWith("data.") || mode === "settings.region_shapes" ||
          mode === "settings.region_name" || mode === "settings.camera" || mode === "settings.player")) {
        const current = await command(52).then(state => schema.parse(state)).catch(() => undefined);
        if (current && !current.manualInput && current.fingerprint === current.initial) active = current;
      }
      if (active) {
        const closing = await command(54, { expected: active.fingerprint }).catch(() => undefined);
        if (closing?.cancelRequested === true) await waitForClose().catch(() => undefined);
      }
      return { status: commitAttempted ? "unknown" as const : "stopped" as const,
        retryMutation: false, error: String(error) };
    }
  }
  /** Export/import one locale using the original two-stage component dialog.
   * Only a component file enters the original editor; the open map is untouched by I/O. */
  async locale(w: EditorWindow, locale: string, source?: string) {
    if (!/^[a-z]{2}[A-Z]{2}$/.test(locale)) throw Error("LIVE_LOCALE_INVALID");
    const token = randomUUID(),
      id = randomUUID(),
      file = await this.location(w, id, ".txt");
    if (source !== undefined) {
      if (!source.length || Buffer.byteLength(source) > 1024 * 1024 || source.includes("\0"))
        throw Error("LIVE_LOCALE_SOURCE_BOUND");
      await fs.writeFile(file, source, { flag: "wx" });
      await fs.writeFile(await this.location(w, id, `_${locale}.txt`), source, { flag: "wx" });
    }
    const title = source === undefined ? "Export Localized Text" : "Import Localized Text";
    const schema = dialogSchema.extend({
      title: z.string(),
      controls: z.array(
        z.object({
          id: z.number(),
          type: z.string(),
          text: z.string(),
          checked: z.number().optional(),
          tree: z
            .object({
              truncated: z.boolean(),
              items: z.array(z.object({ text: z.string(), stateImage: z.number() })),
            })
            .optional(),
        }),
      ),
    });
    let current: z.infer<typeof schema> | undefined;
    const state = async (accept: (s: z.infer<typeof schema>) => boolean) => {
      for (let i = 0; i < 100; i++) {
        let next: z.infer<typeof schema> | undefined;
        try {
          next = schema.parse(await this.command(w, 52, { token }));
        } catch (error) {
          if (!String(error).includes("DIALOG_NOT_READY")) throw error;
        }
        if (next) {
          if (next.manualInput || next.fingerprint !== next.initial)
            throw Error("LIVE_COMPONENT_MANUAL_DIALOG_CHANGED");
          if (accept(next)) return (current = next);
        }
        await this.pause(100);
      }
      throw Error("LIVE_LOCALE_DIALOG_UNCONFIRMED");
    };
    const submit = async (
      op: number,
      args: NonNullable<Parameters<MemoryDesktop["command"]>[2]> = {},
    ) => {
      if (!current) throw Error("LIVE_COMPONENT_OWNED_DIALOG_REQUIRED");
      const expected = current.fingerprint;
      current = undefined; // Never cancel or replay an uncertain transition/write.
      return this.command(w, op, { ...args, token, expected });
    };
    try {
      const begin = await this.command(w, 51, {
        unit: id,
        field: source === undefined ? "locale.export" : "locale.import",
        token,
        ...(source === undefined
          ? {}
          : { expected: createHash("sha256").update(source).digest("hex"), value: locale }),
      });
      if (begin.status !== "pending") throw Error("LIVE_COMPONENT_DIALOG_UNCONFIRMED");
      await state((s) => s.title === title);
      if ((await submit(57)).browseRequested !== true)
        throw Error("LIVE_LOCALE_BROWSE_UNCONFIRMED");
      await state(
        (s) =>
          s.title === "Choose File" &&
          s.controls.some(
            (c) =>
              c.id === 1 &&
              c.type === "Button" &&
              c.text.replaceAll("&", "") === (source === undefined ? "Save" : "Open"),
          ),
      );
      if ((await submit(53)).submitted !== true)
        throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
      const optionsDialog = await state(
        (s) =>
          s.title === title &&
          s.controls.some(
            (c) =>
              c.type === "Static" &&
              (c.text.endsWith(id + ".txt") || c.text.endsWith(`${id}_${locale}.txt`)),
          ),
      );
      // The options command stages controls only. Keep the prior fingerprint so
      // Cancel can close the same unchanged dialog when the locale is unavailable.
      const options = await this.command(w, 59, {
        token,
        expected: optionsDialog.fingerprint,
        field: locale,
        value: "editor",
      });
      if (options.optionsSet !== true) throw Error("LIVE_LOCALE_OPTIONS_UNCONFIRMED");
      await state((s) => s.title === title);
      const configured = current!,
        tree = configured.controls.find((c) => c.id === 14 && c.type === "SysTreeView32")?.tree;
      if (
        !tree ||
        tree.truncated ||
        !tree.items.length ||
        tree.items.filter((n) => n.stateImage === 2).length !== 1 ||
        !tree.items.some((n) => n.text.endsWith(`<${locale}>`) && n.stateImage === 2) ||
        configured.controls.find((c) => c.id === 15 && c.type === "Button")?.checked !== 1
      )
        throw Error("LIVE_LOCALE_OPTIONS_UNCONFIRMED");
      if ((await submit(58)).submitted !== true)
        throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
      let closed = false;
      for (let i = 0; i < 100; i++) {
        const fresh = this.desktop.window
          ? await this.desktop.window(w.windowId)
          : (await this.desktop.windows()).find((x) => x.windowId === w.windowId);
        if (
          fresh?.enabled &&
          fresh.processId === w.processId &&
          fresh.processStart === w.processStart
        ) {
          closed = true;
          break;
        }
        await this.pause(100);
      }
      if (!closed) throw Error("LIVE_COMPONENT_NATIVE_COMPLETION_UNKNOWN");
      await this.pause(100); // Original deferred handler's guard-release timer.
      if (source !== undefined) {
        for (const input of [file, await this.location(w, id, `_${locale}.txt`)]) {
          const stat = await fs.lstat(input);
          if (
            !stat.isFile() ||
            stat.isSymbolicLink() ||
            stat.size !== Buffer.byteLength(source) ||
            !(await fs.readFile(input)).equals(Buffer.from(source))
          )
            throw Error("LIVE_LOCALE_SOURCE_CHANGED_DURING_IMPORT");
        }
        return { submitted: true, file, sourceUnchanged: true, retryMutation: false };
      }
      const output = await this.location(w, id, `_${locale}.txt`);
      const stat = await fs.lstat(output);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
        throw Error("LIVE_LOCALE_EXPORTED_FILE_INVALID");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(output));
      if (text.includes("\0")) throw Error("LIVE_LOCALE_EXPORTED_FILE_INVALID");
      return { submitted: true, file: output, source: text, retryMutation: false };
    } catch (error) {
      if (current && !current.manualInput && current.fingerprint === current.initial) {
        try {
          const cancelled = await this.command(w, 54, { token, expected: current.fingerprint });
          if (cancelled.cancelRequested === true) await this.pause(100);
        } catch {
          /* Preserve uncertain ownership. */
        }
      }
      throw new ComponentTransferError(
        {
          token,
          windowId: w.windowId,
          mode: source === undefined ? "locale.export" : "locale.import",
          componentFile: file,
        },
        error,
      );
    }
  }
  private async dialog(
    w: EditorWindow,
    mode: string,
    args: NonNullable<Parameters<MemoryDesktop["command"]>[2]>,
    submission: (state: z.infer<typeof dialogSchema>) => {
      op: number;
      args?: NonNullable<Parameters<MemoryDesktop["command"]>[2]>;
    },
    token: string = randomUUID(),
  ) {
    let current: z.infer<typeof dialogSchema> | undefined;
    const begin = await this.command(w, 51, {
      ...args,
      token,
      field: mode,
    });
    if (begin.status !== "pending") throw Error("LIVE_COMPONENT_DIALOG_UNCONFIRMED");
    try {
      for (let i = 0; i < 40; i++) {
        try {
          current = dialogSchema.parse(await this.command(w, 52, { token }));
          break;
        } catch (error) {
          if (!String(error).includes("DIALOG_NOT_READY")) throw error;
        }
        await this.pause(50);
      }
      if (!current || current.manualInput || current.fingerprint !== current.initial)
        throw Error("LIVE_COMPONENT_MANUAL_DIALOG_CHANGED");
      const next = submission(current),
        expected = current.fingerprint;
      current = undefined; // Unknown submission must not cancel or replay a mutation.
      const submitted = await this.command(w, next.op, { ...next.args, token, expected });
      if (submitted.submitted !== true) throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
      let closed = false;
      for (let i = 0; i < 60; i++) {
        const fresh = (await this.desktop.windows()).find(
          (x) =>
            x.windowId === w.windowId &&
            x.processId === w.processId &&
            x.processStart === w.processStart,
        );
        if (fresh?.enabled) {
          closed = true;
          break;
        }
        await this.pause(100);
      }
      if (!closed) throw Error("LIVE_COMPONENT_NATIVE_COMPLETION_UNKNOWN");
      return submitted;
    } catch (error) {
      if (current && !current.manualInput && current.fingerprint === current.initial) {
        try {
          await this.command(w, 54, { token, expected: current.fingerprint });
        } catch {
          /* Preserve uncertain native ownership. */
        }
      }
      throw error;
    }
  }
  async layout(w: EditorWindow, name: string) {
    return this.nameLayout(w, name);
  }
  async renameLayout(w: EditorWindow, current: string, name: string, fingerprint: string, archiveLeaf: string) {
    return this.nameLayout(w, name, { current, fingerprint, archiveLeaf });
  }
  private async nameLayout(w: EditorWindow, name: string, rename?: {
    current: string; fingerprint: string; archiveLeaf: string;
  }) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(name)) throw Error("LIVE_LAYOUT_NAME_INVALID");
    const args = rename
      ? { unit: rename.current, expected: rename.fingerprint, value: rename.archiveLeaf }
      : { unit: randomUUID() };
    return this.dialog(w, rename ? "layout.rename" : "layout.add", args, (state) => {
      const inputs = state.controls.filter((c) => c.id === 13 && c.type === "Edit");
      if (
        inputs.length !== 1 || (rename && (state.title !== "Rename Layout File" || inputs[0].text !== rename.current)) ||
        state.controls.filter(
          (c) => c.id === 11 && c.type === "Button" && c.text.replaceAll("&", "") === "OK",
        ).length !== 1
      )
        throw Error("LIVE_LAYOUT_NAME_DIALOG_REQUIRED");
      return { op: 56, args: { value: name } };
    });
  }
  async library(w: EditorWindow, source?: string, historyToken?: string) {
    const id = randomUUID(),
      file = await this.location(w, id);
    if (source !== undefined) {
      triggerLibrarySignature(source);
      await fs.writeFile(file, source, { flag: "wx" });
    }
    const mode = source === undefined ? "library.export" : "library.import";
    await this.dialog(
      w,
      mode,
      {
        unit: id,
        ...(historyToken && { value: "history_replay" }),
        ...(source === undefined
          ? {}
          : { expected: createHash("sha256").update(source).digest("hex") }),
      },
      (state) => {
        const accept = state.controls.filter(
          (c) =>
            c.id === 1 &&
            c.type === "Button" &&
            ["Save", "Open"].includes(c.text.replaceAll("&", "")),
        );
        if (accept.length !== 1) throw Error("LIVE_COMPONENT_FILE_DIALOG_REQUIRED");
        return { op: 53 };
      },
      historyToken,
    );
    if (source !== undefined) return { submitted: true, file, retryMutation: false };
    const bytes = await this.readStableExport(file, /<\/TriggerData>\s*$/u);
    const text = bytes.toString("utf8");
    triggerLibrarySignature(text);
    return { submitted: true, file, source: text, retryMutation: false };
  }
  async cutscene(w: EditorWindow, scene: string, fingerprint: string) {
    const id = randomUUID();
    const directory = await this.location(w, id, "");
    const file = path.join(directory, scene + ".SC2Cutscene");
    await this.dialog(w, "cutscene.export", { unit: id, value: scene, expected: fingerprint }, (state) => {
      const save = state.controls.filter(control => control.id === 1 && control.type === "Button" &&
        control.text.replaceAll("&", "") === "Save");
      if (state.title !== "Save Scene As..." || save.length !== 1) throw Error("LIVE_CUTSCENE_EXPORT_DIALOG_REQUIRED");
      return { op: 53 };
    });
    const actual = await fs.realpath(directory);
    if (path.resolve(actual).toLowerCase() !== path.resolve(directory).toLowerCase() ||
        (await fs.lstat(directory)).isSymbolicLink()) throw Error("LIVE_TRANSFER_DIRECTORY_INVALID");
    const bytes = await this.readStableExport(file, /(?:<\/CutsceneState>|<CutsceneState(?:\s[^<>]*)?\/>)\s*$/u);
    return { source: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      sceneSha256: createHash("sha256").update(bytes).digest("hex") };
  }

  private async readStableExport(file: string, complete: RegExp) {
    let previous: Buffer | undefined,
      stable = 0;
    for (let i = 0; i < 60; i++) {
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > libraryLimit)
          throw Error("LIVE_COMPONENT_EXPORTED_FILE_INVALID");
        const bytes = await fs.readFile(file);
        stable = previous?.equals(bytes) ? stable + 1 : 0;
        previous = bytes;
        if (bytes.length > libraryLimit) throw Error("LIVE_COMPONENT_EXPORTED_FILE_INVALID");
        if (stable >= 2 && complete.test(bytes.toString("utf8"))) return bytes;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await this.pause(100);
    }
    throw Error("LIVE_COMPONENT_EXPORT_UNCONFIRMED");
  }
}
