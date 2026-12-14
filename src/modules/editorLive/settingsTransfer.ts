// Drive the editor's component dialogs. Each transfer keeps the owned dialog and its observed
// state together so a timeout can be inspected without repeating the command.

import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import * as z from "zod/v4";
import type { response } from "./transferContracts.js";
import type { EditorWindow } from "./desktop.js";
import type { MemoryDesktop } from "./memoryDesktop.js";
import {
  ComponentTransferError,
  DataAddMode,
  dialogSchema,
  RegionSettingsMode,
} from "./transferContracts.js";
export interface TransferCommands {
  command(
    w: EditorWindow,
    op: number,
    args: Parameters<MemoryDesktop["command"]>[2],
  ): Promise<z.infer<typeof response>>;
  pause(ms: number): Promise<void>;
}
export interface SettingsTransferContext extends TransferCommands {
  readonly desktop: MemoryDesktop;
  location(w: EditorWindow, id: string, suffix?: string): Promise<string>;
}

export async function settingsDialog<T, S extends z.infer<typeof dialogSchema>>(
  ctx: SettingsTransferContext,
  w: EditorWindow,
  mode:
    | "settings.options"
    | "settings.player"
    | "settings.variants"
    | RegionSettingsMode
    | "settings.camera"
    | DataAddMode,
  patch: boolean,
  schema: z.ZodType<S>,
  snapshot: (state: S) => T,
  guardArchive: () => Promise<void>,
  plan: (before: T) => { after: T; configuration?: string; matches?: (observed: T) => boolean },
  unit?: string,
  value?: string,
) {
  const token = randomUUID();
  let active: S | undefined;
  let commitAttempted = false;
  const command = (op: number, args: Parameters<MemoryDesktop["command"]>[2] = {}) =>
    ctx.command(w, op, { ...args, token });
  const waitForClose = async () => {
    for (let attempt = 0; attempt < 50; ++attempt) {
      const current = ctx.desktop.window
        ? await ctx.desktop.window(w.windowId)
        : (await ctx.desktop.windows()).find((window) => window.windowId === w.windowId);
      if (
        current?.enabled &&
        current.processId === w.processId &&
        current.processStart === w.processStart
      ) {
        await ctx.pause(100);
        return;
      }
      await ctx.pause(100);
    }
    throw Error("LIVE_SETTINGS_CLOSE_UNCONFIRMED");
  };
  const read = async () => {
    for (let attempt = 0; attempt < 40; ++attempt) {
      try {
        const current = schema.parse(await command(52));
        if (
          mode === "settings.region_shapes" &&
          !current.manualInput &&
          current.fingerprint !== current.initial
        )
          throw Error("LIVE_REGION_SHAPES_DIALOG_CHANGED");
        if (current.manualInput || current.fingerprint !== current.initial)
          throw Error("LIVE_SETTINGS_MANUAL_INPUT");
        return current;
      } catch (error) {
        if (!String(error).includes("DIALOG_NOT_READY")) throw error;
      }
      await ctx.pause(100);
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
    return {
      status: changed
        ? ("applied" as const)
        : patch
          ? ("unchanged" as const)
          : ("inspected" as const),
      before,
      after: verified,
      mapMutation: changed,
      retryMutation: false,
    };
  } catch (error) {
    if (
      !commitAttempted &&
      !active &&
      (mode.startsWith("data.") ||
        mode === "settings.region_shapes" ||
        mode === "settings.region_name" ||
        mode === "settings.camera" ||
        mode === "settings.player")
    ) {
      const current = await command(52)
        .then((state) => schema.parse(state))
        .catch(() => undefined);
      if (current && !current.manualInput && current.fingerprint === current.initial)
        active = current;
    }
    if (active) {
      const closing = await command(54, { expected: active.fingerprint }).catch(() => undefined);
      if (closing?.cancelRequested === true) await waitForClose().catch(() => undefined);
    }
    return {
      status: commitAttempted ? ("unknown" as const) : ("stopped" as const),
      retryMutation: false,
      error: String(error),
    };
  }
}

export async function locale(
  ctx: SettingsTransferContext,
  w: EditorWindow,
  locale: string,
  source?: string,
) {
  if (!/^[a-z]{2}[A-Z]{2}$/.test(locale)) throw Error("LIVE_LOCALE_INVALID");
  const token = randomUUID(),
    id = randomUUID(),
    file = await ctx.location(w, id, ".txt");
  if (source !== undefined) {
    if (!source.length || Buffer.byteLength(source) > 1024 * 1024 || source.includes("\0"))
      throw Error("LIVE_LOCALE_SOURCE_BOUND");
    await fs.writeFile(file, source, { flag: "wx" });
    await fs.writeFile(await ctx.location(w, id, `_${locale}.txt`), source, { flag: "wx" });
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
        next = schema.parse(await ctx.command(w, 52, { token }));
      } catch (error) {
        if (!String(error).includes("DIALOG_NOT_READY")) throw error;
      }
      if (next) {
        if (next.manualInput || next.fingerprint !== next.initial)
          throw Error("LIVE_COMPONENT_MANUAL_DIALOG_CHANGED");
        if (accept(next)) return (current = next);
      }
      await ctx.pause(100);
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
    return ctx.command(w, op, { ...args, token, expected });
  };
  try {
    const begin = await ctx.command(w, 51, {
      unit: id,
      field: source === undefined ? "locale.export" : "locale.import",
      token,
      ...(source === undefined
        ? {}
        : { expected: createHash("sha256").update(source).digest("hex"), value: locale }),
    });
    if (begin.status !== "pending") throw Error("LIVE_COMPONENT_DIALOG_UNCONFIRMED");
    await state((s) => s.title === title);
    if ((await submit(57)).browseRequested !== true) throw Error("LIVE_LOCALE_BROWSE_UNCONFIRMED");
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
    if ((await submit(53)).submitted !== true) throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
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
    const options = await ctx.command(w, 59, {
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
    if ((await submit(58)).submitted !== true) throw Error("LIVE_COMPONENT_SUBMISSION_UNCONFIRMED");
    let closed = false;
    for (let i = 0; i < 100; i++) {
      const fresh = ctx.desktop.window
        ? await ctx.desktop.window(w.windowId)
        : (await ctx.desktop.windows()).find((x) => x.windowId === w.windowId);
      if (
        fresh?.enabled &&
        fresh.processId === w.processId &&
        fresh.processStart === w.processStart
      ) {
        closed = true;
        break;
      }
      await ctx.pause(100);
    }
    if (!closed) throw Error("LIVE_COMPONENT_NATIVE_COMPLETION_UNKNOWN");
    await ctx.pause(100); // Original deferred handler's guard-release timer.
    if (source !== undefined) {
      for (const input of [file, await ctx.location(w, id, `_${locale}.txt`)]) {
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
    const output = await ctx.location(w, id, `_${locale}.txt`);
    const stat = await fs.lstat(output);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
      throw Error("LIVE_LOCALE_EXPORTED_FILE_INVALID");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(output));
    if (text.includes("\0")) throw Error("LIVE_LOCALE_EXPORTED_FILE_INVALID");
    return { submitted: true, file: output, source: text, retryMutation: false };
  } catch (error) {
    if (current && !current.manualInput && current.fingerprint === current.initial) {
      try {
        const cancelled = await ctx.command(w, 54, { token, expected: current.fingerprint });
        if (cancelled.cancelRequested === true) await ctx.pause(100);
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
