// Drive the editor's component dialogs. Each transfer keeps the owned dialog and its observed
// state together so a timeout can be inspected without repeating the command.

import * as z from "zod/v4";
import { settingsOptionFields } from "../settings/schemas.js";

export const response = z.record(z.string(), z.unknown());
export const plainAbilityId = "[A-Za-z_][A-Za-z0-9_]{0,126}";
export const unitAbilityListPattern = new RegExp(
  `^\\(${plainAbilityId}(?:\\|${plainAbilityId})*\\)$`,
);
export function unitAbilityIds(value: string) {
  if (value === "" || value === "()") return [];
  if (!unitAbilityListPattern.test(value)) throw Error("LIVE_DATA_UNIT_ABILITY_LIST_UNSUPPORTED");
  return value.slice(1, -1).split("|");
}
export const dialogSchema = z.object({
  title: z.string().optional(),
  fingerprint: z.string(),
  initial: z.string(),
  manualInput: z.boolean(),
  controls: z.array(z.object({ id: z.number(), type: z.string(), text: z.string() })),
});
export const liveMapOptionPatch = settingsOptionFields
  .omit({ waitForKey: true })
  .refine((value) => Object.keys(value).length > 0, "Empty map options patch");
export const livePlayerControl = z.enum(["User", "Computer"]);
export const playerChoiceLabel = z
  .string()
  .min(1)
  .max(123)
  // eslint-disable-next-line no-control-regex -- reject control characters in native labels
  .regex(/^[^|\x00-\x1f]+$/);
export const livePlayerPatch = z
  .object({
    control: livePlayerControl.optional(),
    color: playerChoiceLabel.optional(),
    race: playerChoiceLabel.optional(),
    startLocation: playerChoiceLabel.optional(),
    name: z
      .string()
      .max(80)
      // eslint-disable-next-line no-control-regex -- reject control characters in native names
      .regex(/^[^|\x00-\x1f]*$/)
      .optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).some((item) => item !== undefined),
    "Player patch is empty",
  );
export const lightingChannel = z.number().int().min(0).max(255);
export const liveLightingRgb = z.tuple([lightingChannel, lightingChannel, lightingChannel]);
export const lightingMultiplier = z.number().min(0).max(32).multipleOf(0.01);
export const liveLightingPatch = z
  .object({
    rgb: liveLightingRgb.optional(),
    specularMultiplier: lightingMultiplier.optional(),
    emissiveMultiplier: lightingMultiplier.optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).some((item) => item !== undefined),
    "Lighting patch is empty",
  );
export const lightingMultiplierPosition = z.number().int().min(0).max(3200);
export const lightingReading = z.object({
  rgb: liveLightingRgb,
  positions: z.tuple([lightingMultiplierPosition, lightingMultiplierPosition]).optional(),
});
export const lightingInspection = lightingReading.extend({
  status: z.literal("inspected"),
  fingerprint: z.string().regex(/^\d+$/),
});
export function lightingMultipliers(positions: [number, number]) {
  return { specularMultiplier: positions[0] / 100, emissiveMultiplier: positions[1] / 100 };
}
export const regionCoordinate = z.number().min(0).max(256).multipleOf(0.5);
export const liveRectangleBounds = z
  .object({
    minX: regionCoordinate,
    minY: regionCoordinate,
    maxX: regionCoordinate,
    maxY: regionCoordinate,
  })
  .strict()
  .refine(
    (bounds) => bounds.minX < bounds.maxX && bounds.minY < bounds.maxY,
    "Rectangle requires positive width and height",
  );
export const liveCircleGeometry = z
  .object({
    x: regionCoordinate,
    y: regionCoordinate,
    radius: z.number().min(0.5).max(128).multipleOf(0.5),
  })
  .strict();
export const regionSize = z.number().min(0.5).max(256).multipleOf(0.5);
export const liveDiamondGeometry = z
  .object({
    x: regionCoordinate,
    y: regionCoordinate,
    width: regionSize,
    height: regionSize,
  })
  .strict();
export const liveRegionCreateShape = z.discriminatedUnion("type", [
  liveCircleGeometry.extend({ type: z.literal("circle") }),
  liveRectangleBounds.safeExtend({ type: z.literal("rectangle") }),
  liveDiamondGeometry.extend({ type: z.literal("diamond") }),
]);
export type CircleGeometry = z.infer<typeof liveCircleGeometry>;
export type DiamondGeometry = z.infer<typeof liveDiamondGeometry>;
export type RegionCreateShape = z.infer<typeof liveRegionCreateShape>;
export const regionShapeChange = {
  expectedFingerprint: z.string().regex(/^\d+$/),
  negative: z.boolean(),
};
export const liveRegionShapePatch = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("add"), ...regionShapeChange, shape: liveRegionCreateShape })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      index: z.number().int().min(1).max(64),
      ...regionShapeChange,
      shape: liveRegionCreateShape.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("remove"),
      index: z.number().int().min(1).max(64),
      expectedFingerprint: regionShapeChange.expectedFingerprint,
    })
    .strict(),
]);
export type RegionShapePatch = z.infer<typeof liveRegionShapePatch>;
export type RegionSettingsMode =
  "settings.region" | "settings.region_shapes" | "settings.region_name";
export const cameraFields = {
  x: 536,
  y: 539,
  distance: 518,
  pitch: 534,
  yaw: 543,
  fieldOfView: 488,
  roll: 492,
  farClip: 521,
  nearClip: 524,
  shadowClip: 527,
  heightOffset: 545,
  depthOfFieldAmount: 500,
  focalDepth: 509,
  falloffStart: 512,
  falloffEnd: 503,
  falloffStartNear: 515,
  falloffEndNear: 506,
  bokehFStop: 497,
  bokehCoCDiameter: 494,
  depthOfFieldType: 530,
} as const;
export const cameraPoseKeys = ["x", "y", "distance", "pitch", "yaw"] as const;
export const cameraOpticsKeys = [
  "fieldOfView",
  "roll",
  "farClip",
  "nearClip",
  "shadowClip",
  "heightOffset",
  "depthOfFieldAmount",
  "focalDepth",
  "falloffStart",
  "falloffEnd",
  "falloffStartNear",
  "falloffEndNear",
  "bokehFStop",
  "bokehCoCDiameter",
  "depthOfFieldType",
] as const;
export const cameraAllKeys = [...cameraPoseKeys, ...cameraOpticsKeys];
export const halfUnits = (min: number, max: number) => z.number().min(min).max(max).multipleOf(0.5);
export const liveCameraPosePatch = z
  .object({
    x: regionCoordinate,
    y: regionCoordinate,
    distance: halfUnits(1, 256),
    pitch: halfUnits(0, 89.5),
    yaw: halfUnits(0, 359.5),
    fieldOfView: halfUnits(1, 179),
    roll: halfUnits(-179.5, 179.5),
    farClip: halfUnits(1, 8192),
    nearClip: halfUnits(0.5, 256),
    shadowClip: halfUnits(0, 8192),
    heightOffset: halfUnits(-256, 256),
    depthOfFieldAmount: halfUnits(0, 1),
    focalDepth: halfUnits(0, 256),
    falloffStart: halfUnits(0, 256),
    falloffEnd: halfUnits(0, 256),
    falloffStartNear: halfUnits(0, 256),
    falloffEndNear: halfUnits(0, 256),
    bokehFStop: halfUnits(0.5, 64),
    bokehCoCDiameter: halfUnits(0, 64),
    depthOfFieldType: z.union([z.literal(0), z.literal(1)]),
  })
  .strict()
  .partial()
  .refine(
    (value) => Object.values(value).some((item) => item !== undefined),
    "Camera patch is empty",
  );
export type CameraPosePatch = z.infer<typeof liveCameraPosePatch>;
export const cameraScene = z
  .object({
    fingerprint: z.string().regex(/^\d+$/),
    table: z.object({
      count: z.number().int().min(0).max(128),
      selected: z.number().int().min(-1),
      rows: z.array(z.tuple([z.string().min(1)], z.string())).max(128),
    }),
  })
  .refine(
    (value) =>
      value.table.rows.length === value.table.count && value.table.selected < value.table.count,
  );
export const mapOptions = [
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
export const liveCreateUnitData = z
  .object({
    id: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,47}$/),
    name: z
      .string()
      .min(1)
      .max(48)
      // eslint-disable-next-line no-control-regex -- reject control characters in user input
      .refine((name) => name.trim().length > 0 && !/[|\u0000-\u001f]/.test(name)),
    race: z.enum(["Terran", "Protoss", "Zerg", "Neutral"]),
  })
  .strict();
export const liveCreateDamageEffect = liveCreateUnitData.pick({ id: true, name: true });
export const liveCreateTypedData = liveCreateDamageEffect
  .extend({
    type: z.enum(["CAbilEffectTarget", "CActorModel"]),
  })
  .strict();
export type NewUnitData = z.infer<typeof liveCreateUnitData>;
export type NewDamageEffect = z.infer<typeof liveCreateDamageEffect>;
export type NewTypedData = z.infer<typeof liveCreateTypedData>;
export type DataAddMode =
  "data.unit_add" | "data.effect_add" | "data.ability_add" | "data.actor_add";
export const unitAddDialog = dialogSchema.extend({
  title: z.literal("Unit Properties"),
  controls: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      text: z.string(),
      selection: z.string().optional(),
    }),
  ),
});
export function readNewUnit(state: z.infer<typeof unitAddDialog>) {
  const control = (id: number, type: string) =>
    state.controls.find((item) => item.id === id && item.type === type);
  const name = control(14, "RichEdit20W")?.text,
    id = control(15, "Edit")?.text;
  const races = new Map([
    ["Terr", "Terran"],
    ["Prot", "Protoss"],
    ["Zerg", "Zerg"],
    ["Neut", "Neutral"],
  ]);
  const race = races.get(control(31, "ComboBox")?.selection ?? "");
  if (name === undefined || id === undefined || !race)
    throw Error("LIVE_DATA_UNIT_ADD_DIALOG_UNCONFIRMED");
  return { name, id, race };
}
export const damageEffectAddDialog = unitAddDialog.extend({
  title: z.literal("Effect Properties"),
});
export const typedDataAddDialog = unitAddDialog.extend({
  title: z.enum(["Ability Properties", "Actor Properties"]),
});
export function readTypedData(
  state: z.infer<typeof damageEffectAddDialog> | z.infer<typeof typedDataAddDialog>,
) {
  const control = (id: number, type: string) =>
    state.controls.find((item) => item.id === id && item.type === type);
  const name = control(14, "RichEdit20W")?.text,
    id = control(15, "Edit")?.text;
  const type = control(17, "ComboBox")?.selection;
  if (name === undefined || id === undefined || !type)
    throw Error(
      state.title === "Effect Properties"
        ? "LIVE_DATA_EFFECT_ADD_DIALOG_UNCONFIRMED"
        : "LIVE_DATA_TYPED_ADD_DIALOG_UNCONFIRMED",
    );
  return { name, id, type };
}
export const mapOptionsDialog = dialogSchema.extend({
  title: z.literal("Map Properties"),
  controls: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      text: z.string(),
      tree: z
        .object({
          truncated: z.boolean(),
          items: z.array(z.object({ text: z.string(), stateImage: z.number() })),
        })
        .optional(),
    }),
  ),
});
export function readMapOptions(state: z.infer<typeof mapOptionsDialog>) {
  const tree = state.controls.find(
    (control) => control.id === 36 && control.type === "SysTreeView32",
  )?.tree;
  if (!tree || tree.truncated || tree.items.length !== mapOptions.length)
    throw Error("LIVE_SETTINGS_OPTIONS_TREE_CHANGED");
  return Object.fromEntries(
    mapOptions.map(([key, label], index) => {
      const row = tree.items[index]!;
      if (row.text !== label || (row.stateImage !== 1 && row.stateImage !== 2))
        throw Error("LIVE_SETTINGS_OPTIONS_TREE_CHANGED");
      return [key, key === "showErrorsOnline" ? row.stateImage === 1 : row.stateImage === 2];
    }),
  );
}
export const playerControlLabel = z.enum(["None", "User", "Computer", "Neutral", "Hostile"]);
export const playerChoiceFields = [
  ["control", 19],
  ["color", 17],
  ["race", 18],
  ["startLocation", 21],
] as const;
export const rowSchema = z.tuple([
  z.string(),
  z.string(),
  z.string(),
  z.string(),
  playerControlLabel,
  z.string(),
  z.string(),
]);
export const playerDialog = dialogSchema.extend({
  title: z.literal("Player Properties"),
  controls: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      text: z.string(),
      choices: z.array(z.string()).max(128).optional(),
      selection: z.string().optional(),
      table: z
        .object({
          count: z.literal(16),
          selected: z.number(),
          headers: z.tuple([
            z.literal("#"),
            z.literal("Name"),
            z.literal("Color"),
            z.literal("Race"),
            z.literal("Control"),
            z.literal("Start Location"),
            z.literal("Decal"),
          ]),
          rows: z.array(rowSchema).length(16),
        })
        .optional(),
    }),
  ),
});
export function readPlayers(state: z.infer<typeof playerDialog>, selected: number) {
  const table = state.controls.find(
    (control) => control.id === 15 && control.type === "SysListView32",
  )?.table;
  if (!table || table.selected !== selected) throw Error("LIVE_SETTINGS_PLAYER_TABLE_CHANGED");
  const players = table.rows.map(
    ([id, name, color, race, control, startLocation, decal], index) => {
      if (id !== String(index)) throw Error("LIVE_SETTINGS_PLAYER_TABLE_CHANGED");
      return { playerId: index, name, color, race, control, startLocation, decal };
    },
  );
  const selectedColor = state.controls.find(
    (item) => item.id === 17 && item.type === "ComboBox",
  )?.selection;
  if (!players[selected].color && selectedColor && selectedColor !== "(Any)")
    players[selected].color = selectedColor;
  const choices = Object.fromEntries(
    playerChoiceFields.flatMap(([field, id]) => {
      const labels = state.controls.find(
        (item) => item.id === id && item.type === "ComboBox",
      )?.choices;
      return labels?.length ? [[field, labels]] : [];
    }),
  );
  return { players, choices };
}
export const variantsDialog = dialogSchema.extend({
  title: z.literal("Game Variants"),
  controls: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      text: z.string(),
      selection: z.string().optional(),
      checked: z.number().optional(),
      table: z
        .object({
          count: z.number().int().min(0).max(16),
          selected: z.number().int(),
          headers: z.tuple([z.literal("")]),
          rows: z.array(z.tuple([z.string().min(1)])),
        })
        .optional(),
    }),
  ),
});
export function readVariants(state: z.infer<typeof variantsDialog>) {
  const control = (id: number, type: string) =>
    state.controls.find((item) => item.id === id && item.type === type);
  const table = control(16, "SysListView32")?.table,
    defaults = control(21, "Button")?.checked;
  const genre = control(14, "ComboBox")?.selection;
  const mode = control(30, "ComboBox")?.selection || null;
  const teamSize = control(33, "ComboBox")?.selection;
  if (
    !table ||
    table.rows.length !== table.count ||
    table.selected < -1 ||
    table.selected >= table.count ||
    (defaults !== 0 && defaults !== 1) ||
    !genre ||
    (teamSize && !/^(?:[1-9]|1[0-2])$/.test(teamSize))
  )
    throw Error("LIVE_SETTINGS_VARIANTS_TABLE_CHANGED");
  return {
    genre,
    usesDefaultVariants: defaults === 1,
    variants: table.rows.map(([label]) => label),
    mode,
    maxTeamSize: teamSize ? Number(teamSize) : null,
  };
}
export const regionDialog = dialogSchema.extend({
  title: z.literal("Region Properties"),
  shapeFingerprint: z.string().regex(/^\d+$/).optional(),
  controls: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      text: z.string(),
      enabled: z.boolean(),
      table: z
        .object({ count: z.number(), selected: z.number(), rows: z.array(z.array(z.string())) })
        .optional(),
    }),
  ),
});
export type RegionDialog = z.infer<typeof regionDialog>;
export function readRegionFields(
  state: RegionDialog,
  shape: "Rectangle" | "Circle" | "Diamond",
  ids: readonly number[],
) {
  const table = state.controls.find(
    (item) => item.id === 496 && item.type === "SysListView32",
  )?.table;
  if (
    !table ||
    table.count !== 1 ||
    table.selected !== 0 ||
    table.rows[0]?.[0] !== shape ||
    table.rows[0]?.[3] !== "Positive"
  )
    throw Error(`LIVE_SETTINGS_SINGLE_POSITIVE_${shape.toUpperCase()}_REQUIRED`);
  return ids.map((id) => {
    const text = state.controls.find(
      (item) => item.id === id && item.type === "Edit" && item.enabled,
    )?.text;
    if (!text?.trim() || !Number.isFinite(Number(text)))
      throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
    return Number(text);
  });
}
export function readRectangle(state: RegionDialog) {
  const [x, y, width, height] = readRegionFields(state, "Rectangle", [497, 499, 501, 503]);
  if (width <= 0 || height <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { minX: x - width / 2, minY: y - height / 2, maxX: x + width / 2, maxY: y + height / 2 };
}
export function readCircle(state: RegionDialog): CircleGeometry {
  const [x, y, diameter] = readRegionFields(state, "Circle", [497, 499, 501]);
  if (diameter <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { x, y, radius: diameter / 2 };
}
export function readDiamond(state: RegionDialog): DiamondGeometry {
  const [x, y, width, height] = readRegionFields(state, "Diamond", [497, 499, 501, 503]);
  if (width <= 0 || height <= 0) throw Error("LIVE_SETTINGS_REGION_GEOMETRY_UNAVAILABLE");
  return { x, y, width, height };
}
export const regionPair = /^\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)$/;
export const regionNumber = /^\d+(?:\.\d+)?$/;
export const regionSizePair = /^(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?)$/;
export function regionShapeFromFields(
  kind: RegionCreateShape["type"],
  x: number,
  y: number,
  width: number,
  height: number,
): RegionCreateShape {
  if (kind === "circle") return { type: kind, x, y, radius: width / 2 };
  if (kind === "diamond") return { type: kind, x, y, width, height };
  return {
    type: kind,
    minX: x - width / 2,
    minY: y - height / 2,
    maxX: x + width / 2,
    maxY: y + height / 2,
  };
}
export function regionGeometryFields(shape: RegionCreateShape) {
  if (shape.type === "circle") return [shape.x, shape.y, shape.radius * 2];
  if (shape.type === "diamond") return [shape.x, shape.y, shape.width, shape.height];
  return [
    (shape.minX + shape.maxX) / 2,
    (shape.minY + shape.maxY) / 2,
    shape.maxX - shape.minX,
    shape.maxY - shape.minY,
  ];
}
export function readRegionShapes(state: RegionDialog) {
  const table = state.controls.find(
    (item) => item.id === 496 && item.type === "SysListView32",
  )?.table;
  if (
    !table ||
    table.count < 1 ||
    table.count > 64 ||
    table.rows.length !== table.count ||
    !state.shapeFingerprint
  )
    throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
  const rows = table.rows.map(([kind, center, size, polarity]) => {
    if (
      (kind !== "Circle" && kind !== "Rectangle" && kind !== "Diamond") ||
      (polarity !== "Positive" && polarity !== "Negative")
    )
      throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
    const position = regionPair.exec(center);
    const dimensions = kind === "Circle" ? null : regionSizePair.exec(size);
    const width = Number(dimensions?.[1] ?? size),
      height = Number(dimensions?.[2] ?? width);
    if (
      !position ||
      (kind === "Circle" ? !regionNumber.test(size) : !dimensions) ||
      width <= 0 ||
      height <= 0
    )
      throw Error("LIVE_REGION_SHAPES_TABLE_UNAVAILABLE");
    const type = kind === "Circle" ? "circle" : kind === "Rectangle" ? "rectangle" : "diamond";
    return {
      shape: regionShapeFromFields(type, Number(position[1]), Number(position[2]), width, height),
      negative: polarity === "Negative",
    };
  });
  return { rows, selected: table.selected };
}
export const regionList = z
  .object({
    fingerprint: z.string().regex(/^\d+$/),
    brush: z.string(),
    table: z.object({
      count: z.number().int().min(0).max(128),
      headers: z.tuple([z.literal("Name"), z.literal("Visible")]),
      rows: z.array(z.tuple([z.string().min(1), z.string()])).max(128),
    }),
  })
  .refine((value) => value.table.rows.length === value.table.count);
export const cameraDialog = dialogSchema.extend({
  title: z.literal("Camera Properties"),
  controls: z.array(
    z.object({ id: z.number(), type: z.string(), text: z.string(), enabled: z.boolean() }),
  ),
});
export function readCameraPose(
  state: z.infer<typeof cameraDialog>,
  keys: readonly (keyof typeof cameraFields)[],
) {
  return Object.fromEntries(
    keys.map((key) => {
      const text = state.controls.find(
        (item) => item.id === cameraFields[key] && item.type === "Edit" && item.enabled,
      )?.text;
      if (!text?.trim() || !Number.isFinite(Number(text)))
        throw Error("LIVE_CAMERA_POSE_UNAVAILABLE");
      return [key, Number(text)] as const;
    }),
  );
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
