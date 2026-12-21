// Drive the editor's component dialogs. Each transfer keeps the owned dialog and its observed
// state together so a timeout can be inspected without repeating the command.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { TransferCommands, settingsDialog } from "./settingsTransfer.js";
import type { EditorWindow } from "./desktop.js";
import {
  CircleGeometry,
  DiamondGeometry,
  liveRectangleBounds,
  readCircle,
  readDiamond,
  readRectangle,
  readRegionShapes,
  RegionCreateShape,
  regionDialog,
  RegionDialog,
  regionGeometryFields,
  regionList,
  RegionSettingsMode,
  regionShapeFromFields,
  RegionShapePatch,
} from "./transferContracts.js";
type BoundRegion<F> = F extends (ctx: RegionTransferContext, ...args: infer A) => infer R
  ? (...args: A) => R
  : never;
type RegionPlan<T> = (before: T) => {
  after: T;
  configuration?: string;
  matches?: (observed: T) => boolean;
};
export interface RegionTransferContext extends TransferCommands {
  listRegions(w: EditorWindow): Promise<z.infer<typeof regionList>>;
  regionList(w: EditorWindow): Promise<z.infer<typeof regionList>>;
  readonly regionCircle: BoundRegion<typeof regionCircle>;
  readonly regionDiamond: BoundRegion<typeof regionDiamond>;
  readonly regionRectangle: BoundRegion<typeof regionRectangle>;
  regionProperties<T>(
    w: EditorWindow,
    name: string,
    guardArchive: () => Promise<void>,
    patch: boolean,
    snapshot: (state: RegionDialog) => T,
    plan: RegionPlan<T>,
    mode?: RegionSettingsMode,
    dialogValue?: string,
  ): ReturnType<typeof settingsDialog<T, RegionDialog>>;
  settingsDialog<T>(
    w: EditorWindow,
    mode: RegionSettingsMode,
    patch: boolean,
    schema: typeof regionDialog,
    snapshot: (state: RegionDialog) => T,
    guardArchive: () => Promise<void>,
    plan: RegionPlan<T>,
    unit?: string,
    value?: string,
  ): ReturnType<typeof settingsDialog<T, RegionDialog>>;
}

export async function regionRectangle(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  guardArchive: () => Promise<void>,
  bounds?: z.infer<typeof liveRectangleBounds>,
) {
  return ctx.regionProperties(w, name, guardArchive, !!bounds, readRectangle, (before) => {
    if (
      !bounds ||
      Object.entries(bounds).every(([key, value]) => before[key as keyof typeof before] === value)
    )
      return { after: before };
    const { minX, minY, maxX, maxY } = bounds;
    return {
      after: { ...before, ...bounds },
      configuration: [(minX + maxX) / 2, (minY + maxY) / 2, maxX - minX, maxY - minY].join("|"),
    };
  });
}

export async function regionCircle(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  guardArchive: () => Promise<void>,
  geometry?: CircleGeometry,
) {
  return ctx.regionProperties(w, name, guardArchive, !!geometry, readCircle, (before) => {
    if (
      !geometry ||
      (before.x === geometry.x && before.y === geometry.y && before.radius === geometry.radius)
    )
      return { after: before };
    const { x, y, radius } = geometry;
    return { after: { x, y, radius }, configuration: [x, y, radius * 2].join("|") };
  });
}

export async function regionDiamond(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  guardArchive: () => Promise<void>,
  geometry?: DiamondGeometry,
) {
  return ctx.regionProperties(w, name, guardArchive, !!geometry, readDiamond, (before) => {
    if (
      !geometry ||
      Object.entries(geometry).every(
        ([key, value]) => before[key as keyof DiamondGeometry] === value,
      )
    )
      return { after: before };
    const { x, y, width, height } = geometry;
    return { after: { x, y, width, height }, configuration: [x, y, width, height].join("|") };
  });
}

export async function listRegions(ctx: RegionTransferContext, w: EditorWindow) {
  z.object({ layer: z.literal("Regions") }).parse(await ctx.command(w, 105, { unit: "Regions" }));
  return ctx.regionList(w);
}

export async function executeRegionList(ctx: RegionTransferContext, w: EditorWindow) {
  return regionList.parse(await ctx.command(w, 111, { field: "inspect" }));
}

export async function createRegion(
  ctx: RegionTransferContext,
  w: EditorWindow,
  guardArchive: () => Promise<void>,
  shape: RegionCreateShape,
  expectedFingerprint: string,
  refreshAfterAdd: () => Promise<EditorWindow>,
) {
  const before = await ctx.listRegions(w);
  if (before.fingerprint !== expectedFingerprint) throw Error("LIVE_REGION_CREATE_STALE_LIST");
  const unit = { circle: "Circle", rectangle: "Rectangle", diamond: "Diamond" }[shape.type];
  const controls = { unit, expected: before.fingerprint };
  if (before.table.count >= 128) throw Error("LIVE_REGION_CREATE_LIST_BOUND");
  z.object({ selectionRequested: z.literal(true) }).parse(
    await ctx.command(w, 111, { ...controls, field: "prepare" }),
  );
  let ready = false;
  for (let attempt = 0; attempt < 20; ++attempt) {
    const current = await ctx.regionList(w);
    if (current.fingerprint !== before.fingerprint) throw Error("LIVE_REGION_CREATE_STALE_LIST");
    if (current.brush === `Brush: Add Region (${unit})`) {
      ready = true;
      break;
    }
    await ctx.pause(80);
  }
  if (!ready) throw Error("LIVE_REGION_CREATE_BRUSH_UNCONFIRMED");
  const position =
    shape.type === "rectangle"
      ? [Math.round(shape.minX + shape.maxX) / 2, Math.round(shape.minY + shape.maxY) / 2]
      : [shape.x, shape.y];
  await guardArchive();
  let name: string | undefined;
  try {
    z.object({
      initialized: z.literal(true),
      finished: z.literal(true),
      recorded: z.literal(true),
    }).parse(await ctx.command(w, 111, { ...controls, field: "place", value: position.join("|") }));
    const refreshed = await refreshAfterAdd();
    if (refreshed.windowId !== w.windowId || refreshed.processId !== w.processId ||
        refreshed.processStart !== w.processStart || !refreshed.enabled)
      throw Error("LIVE_DOCUMENT_COMPONENT_WINDOW_CHANGED");
    w = refreshed;
    const prior = before.table.rows.map((row) => JSON.stringify(row)).sort();
    const names = new Set(before.table.rows.map((row) => row[0]));
    for (let attempt = 0; attempt < 20; ++attempt) {
      const { table } = await ctx.regionList(w);
      if (table.count !== before.table.count) {
        const added = table.rows.filter((row) => !names.has(row[0]));
        const existing = table.rows
          .filter((row) => names.has(row[0]))
          .map((row) => JSON.stringify(row))
          .sort();
        if (
          table.count !== before.table.count + 1 ||
          added.length !== 1 ||
          JSON.stringify(existing) !== JSON.stringify(prior)
        )
          throw Error("LIVE_REGION_CREATE_LIST_CHANGED");
        name = added[0][0];
        break;
      }
      await ctx.pause(80);
    }
    if (!name) throw Error("LIVE_REGION_CREATE_READBACK_UNCONFIRMED");
    const geometry =
      shape.type === "rectangle"
        ? await ctx.regionRectangle(w, name, guardArchive, {
            minX: shape.minX,
            minY: shape.minY,
            maxX: shape.maxX,
            maxY: shape.maxY,
          })
        : shape.type === "circle"
          ? await ctx.regionCircle(w, name, guardArchive, shape)
          : await ctx.regionDiamond(w, name, guardArchive, {
              x: shape.x,
              y: shape.y,
              width: shape.width,
              height: shape.height,
            });
    if (geometry.status !== "applied" && geometry.status !== "unchanged")
      throw Error(geometry.error ?? "LIVE_REGION_CREATE_GEOMETRY_UNCONFIRMED");
    return {
      status: "applied" as const,
      name,
      shape: { type: shape.type, ...geometry.after },
      nativeHistorySteps: geometry.status === "applied" ? 2 : 1,
      mapMutation: true,
      retryMutation: false,
    };
  } catch (error) {
    return {
      status: "unknown" as const,
      name,
      mapMutation: true,
      retryMutation: false,
      error: String(error),
    };
  }
}

export async function regionShapes(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  guardArchive: () => Promise<void>,
  patch?: RegionShapePatch,
) {
  let fingerprint: string | undefined;
  let selected = -1;
  const receipt = await ctx.regionProperties(
    w,
    name,
    guardArchive,
    !!patch,
    (state) => {
      const current = readRegionShapes(state);
      fingerprint = state.shapeFingerprint;
      selected = current.selected;
      return current.rows;
    },
    (before) => {
      if (!patch) return { after: before };
      if (fingerprint !== patch.expectedFingerprint) throw Error("LIVE_REGION_SHAPES_STALE");
      const index = patch.action === "add" ? before.length : patch.index - 1;
      if (patch.action === "remove") {
        if (!before[index]) throw Error("LIVE_REGION_SHAPES_INVALID_INDEX");
        if (before.length === 1) throw Error("LIVE_REGION_SHAPES_LAST_SHAPE");
        return {
          after: before.filter((_, position) => position !== index),
          configuration: [
            fingerprint,
            patch.index,
            "Remove",
            before[index].negative ? "Negative" : "Positive",
            "",
          ].join("|"),
        };
      }
      if (patch.action === "add" && before.length === 64) throw Error("LIVE_REGION_SHAPES_LIMIT");
      const current = before[index]?.shape;
      if (
        patch.action === "update" &&
        (!current || (patch.shape && current.type !== patch.shape.type))
      )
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
      const configuration = [
        fingerprint,
        patch.action === "add" ? 0 : patch.index,
        kind,
        patch.negative ? "Negative" : "Positive",
        fields.join("|"),
      ].join("|");
      const neighbors = before.filter((_, position) => position !== index);
      return {
        after,
        ...(JSON.stringify(before) !== JSON.stringify(after) && { configuration }),
        matches: (observed: typeof before) =>
          JSON.stringify(observed[selected]) === JSON.stringify(item) &&
          JSON.stringify(observed.filter((_, position) => position !== selected)) ===
            JSON.stringify(neighbors),
      };
    },
    "settings.region_shapes",
    patch && patch.action !== "add" ? patch.index.toString() : undefined,
  );
  if (receipt.status === "stopped" || receipt.status === "unknown") return receipt;
  if (patch?.action === "remove") return { ...receipt, fingerprint, removedIndex: patch.index };
  const shapeIndex =
    receipt.status === "applied"
      ? selected + 1
      : patch?.action === "update"
        ? patch.index
        : undefined;
  return { ...receipt, fingerprint, ...(shapeIndex !== undefined && { shapeIndex }) };
}

export async function renameRegion(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  newName: string,
  expectedFingerprint: string,
  guardArchive: () => Promise<void>,
) {
  const palette = await ctx.listRegions(w);
  if (palette.fingerprint !== expectedFingerprint) throw Error("LIVE_REGION_RENAME_STALE_LIST");
  if (palette.table.rows.filter((row) => row[0] === name).length !== 1)
    throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
  if (name === newName)
    return {
      status: "unchanged" as const,
      before: name,
      after: name,
      mapMutation: false,
      fingerprint: expectedFingerprint,
    };
  if (palette.table.rows.some((row) => row[0] === newName))
    throw Error("LIVE_REGION_RENAME_DUPLICATE_NAME");
  const receipt = await ctx.regionProperties(
    w,
    name,
    guardArchive,
    true,
    (state) => {
      const field = state.controls.find(
        (item) => item.id === 14 && item.type === "RichEdit20W" && item.enabled,
      );
      if (!field?.text) throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
      return field.text;
    },
    (before) => {
      if (before !== name) throw Error("LIVE_REGION_RENAME_NAME_UNAVAILABLE");
      return { after: newName, configuration: newName };
    },
    "settings.region_name",
    expectedFingerprint,
  );
  if (receipt.status !== "applied") return receipt;
  const expected = palette.table.rows
    .map(([label, visible]) => JSON.stringify([label === name ? newName : label, visible]))
    .sort();
  try {
    for (let attempt = 0; attempt < 20; ++attempt) {
      const current = await ctx.regionList(w);
      if (
        JSON.stringify(current.table.rows.map((row) => JSON.stringify(row)).sort()) ===
        JSON.stringify(expected)
      )
        return { ...receipt, fingerprint: current.fingerprint };
      await ctx.pause(80);
    }
    throw Error("LIVE_REGION_RENAME_PALETTE_UNCONFIRMED");
  } catch (error) {
    return { ...receipt, status: "unknown" as const, error: String(error) };
  }
}

export async function regionProperties<T>(
  ctx: RegionTransferContext,
  w: EditorWindow,
  name: string,
  guardArchive: () => Promise<void>,
  patch: boolean,
  snapshot: (state: RegionDialog) => T,
  plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean },
  mode: RegionSettingsMode = "settings.region",
  dialogValue?: string,
) {
  z.object({ layer: z.literal("Regions") }).parse(await ctx.command(w, 105, { unit: "Regions" }));
  const target = { field: mode, unit: name, token: randomUUID() };
  z.object({ selected: z.literal(true) }).parse(
    await ctx.command(w, 51, { ...target, expected: "select" }),
  );
  let ready = false;
  for (let attempt = 0; attempt < 12; ++attempt) {
    if ((await ctx.command(w, 51, { ...target, expected: "ready" })).ready === true) {
      ready = true;
      break;
    }
    await ctx.pause(80);
  }
  if (!ready) throw Error("LIVE_SETTINGS_REGION_PROPERTIES_UNAVAILABLE");
  return ctx.settingsDialog(
    w,
    mode,
    patch,
    regionDialog,
    snapshot,
    guardArchive,
    plan,
    name,
    dialogValue,
  );
}
