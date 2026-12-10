// Bind one parameter through the original Value, Variable, Function or Preset picker. Verify
// the selected binding in the native parameter tree.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { NativeMemoryTimeout, type MemoryDesktop } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";
import { readOwnedTriggerDialog } from "./triggerContext.js";
import { triggerRealLiteral } from "./triggerNumber.js";

// eslint-disable-next-line no-control-regex -- reject control characters in native string literals
export const triggerStringValue = z.string().max(127).refine(value => !/[\x00-\x1f\x7f]/.test(value),
  "Use a single-line native String value");
export const triggerStringMatches = (label: unknown, value: string) => label === `"${value}"`;

interface BindingCommon {
  desktop: MemoryDesktop;
  window: EditorWindow;
  source: "variable" | "function" | "preset" | "value" | "parameter";
  name?: string;
  origin?: string;
  value?: number | boolean | string;
  type?: string;
  literalType?: "Text";
  inspectTextLiteral?: boolean;
  listOnly?: boolean;
  offset?: number;
  query?: string;
  guardArchive: () => Promise<void>;
  pause: (ms: number) => Promise<void>;
}
export type BindingRequest = BindingCommon &
  (
    | {
        triggerHandle: string;
        itemHandle: string;
        parameterHandle: string;
        leftHash: string;
        detailHash: string;
        parameterHash: string;
      }
    | {
        declaration: {
          handle: string;
          fingerprint: string;
          controlId: number;
          arraySize?: boolean;
        };
      }
  );
const dialogSchema = z.object({
  title: z.string(),
  fingerprint: z.string(),
  initial: z.string(),
  manualInput: z.boolean(),
  controls: z
    .array(z.object({
      id: z.number(), type: z.string(), text: z.string(), enabled: z.boolean(),
      checked: z.number().optional(),
    }))
    .optional(),
});

/** Original source/type chooser; changes remain uncommitted until the last native OK. */
export async function editParameterBinding(c: BindingRequest) {
  const token = randomUUID();
  let opened = false,
    committed = false;
  const read = async () => dialogSchema.parse(await readOwnedTriggerDialog(c.desktop, c.window, token, c.pause));
  const check = (dialog: z.infer<typeof dialogSchema>) => {
    if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
      throw Error("LIVE_TRIGGER_BINDING_DIALOG_CHANGED");
    return dialog;
  };
  const waitForWindow = async () => {
    // Committing a type reset can rebuild the enclosing native comparison.
    // Wait for that readback without repeating the dialog command.
    const attempts = committed && c.type ? 180 : 50;
    for (let i = 0; i < attempts; i++) {
      const current = c.desktop.window
        ? await c.desktop.window(c.window.windowId)
        : (await c.desktop.windows()).find((w) => w.windowId === c.window.windowId);
      if (!current || current.processId !== c.window.processId || current.processStart !== c.window.processStart)
        throw Error("LIVE_TRIGGER_WINDOW_CHANGED");
      if (current.enabled) return current;
      await c.pause(100);
    }
    throw Error("LIVE_TRIGGER_BINDING_COMPLETION_UNKNOWN");
  };
  try {
    await c.guardArchive();
    if (!("declaration" in c))
      z.object({ selectionRequested: z.literal(true) }).parse(
        await c.desktop.command(c.window, 55, {
          unit: "468",
          field: c.parameterHandle,
          expected: c.parameterHash,
        }),
      );
    z.object({ status: z.literal("pending") }).parse(
      await c.desktop.command(c.window, 51, {
        unit: randomUUID(),
        field: "declaration" in c ? "trigger.declaration"
          : c.inspectTextLiteral ? "trigger.choice_text_read"
          : c.literalType === "Text" ? "trigger.choice_text"
          : c.source === "value" && typeof c.value === "number" && (!c.type || c.type === "Integer")
            ? "trigger.choice_literal" : c.source === "preset" ? "trigger.choice_preset" : "trigger.choice",
        token,
        expected:
          "declaration" in c
            ? c.declaration.fingerprint
            : [c.leftHash, c.detailHash, c.parameterHash].join(":"),
        value:
          "declaration" in c
            ? `${c.declaration.handle}:${c.declaration.controlId}`
            : [c.triggerHandle, c.itemHandle, c.parameterHandle].join(":"),
      }),
    );
    opened = true;
    let dialog: z.infer<typeof dialogSchema> | undefined;
    for (let i = 0; i < 50; i++) {
      try {
        dialog = check(await read());
        break;
      } catch (error) {
        if (!String(error).includes("DIALOG_NOT_READY")) throw error;
      }
      await c.pause(100);
    }
    if (!dialog) throw Error("LIVE_TRIGGER_BINDING_DIALOG_NOT_READY");
    if (c.inspectTextLiteral) {
      const type = dialog.controls?.find(control => control.id === 15 && control.type === "ComboBox");
      const source = dialog.controls?.find(control =>
        control.id === 39 && control.type === "Button" && control.text.replaceAll("&", "") === "Value");
      const literal = dialog.controls?.find(control => control.id === 111 && control.type === "RichEdit20W");
      if (dialog.title !== "Text" || type?.text !== "Text" || !source?.enabled || source.checked !== 1 || !literal?.enabled)
        throw Error("LIVE_TRIGGER_TEXT_VALUE_UNAVAILABLE");
      z.object({ cancelRequested: z.literal(true) }).parse(
        await c.desktop.command(c.window, 54, { token, expected: dialog.fingerprint }),
      );
      opened = false;
      await waitForWindow();
      await c.guardArchive();
      return { status: "inspected_literal" as const, literal: literal.text };
    }
    const set = async (field: string, value: string, unit?: string) => {
      const result = z
        .object({
          optionsSet: z.literal(true),
          name: z.string().optional(),
          origin: z.string().optional(),
        })
        .parse(
          await c.desktop.command(c.window, 59, {
            token,
            expected: dialog!.fingerprint,
            field,
            value,
            ...(unit ? { unit } : {}),
          }),
        );
      dialog = check(await read());
      return result;
    };
    const arraySize = "declaration" in c && c.declaration.arraySize;
    if (c.type) await set("type", c.type);
    if (!arraySize) await set("source", c.source);
    const nativeType = dialog.controls?.find((x) => x.id === 15 && x.type === "ComboBox")?.text;
    if (c.source === "value" && !arraySize && (typeof c.value === "string") !== (nativeType === (c.literalType ?? "String")))
      throw Error("LIVE_TRIGGER_BINDING_STRING_TYPE_MISMATCH");
    if (c.source === "value" && nativeType === "Real" && typeof c.value === "number" &&
        !triggerRealLiteral.safeParse(c.value).success)
      throw Error("LIVE_TRIGGER_REAL_REQUIRES_AT_MOST_FOUR_DECIMALS");
    if (c.listOnly) {
      if (c.source === "value") throw Error("LIVE_TRIGGER_BINDING_CATALOG_SOURCE_REQUIRED");
      const choices = z
        .object({
          total: z.number().int().nonnegative(),
          items: z.array(z.object({ name: z.string(), category: z.string(), origin: z.string() })),
        })
        .parse(
          await c.desktop.command(c.window, 59, {
            token,
            expected: dialog.fingerprint,
            field: "choices",
            value: c.source,
            unit: c.query ? `${c.offset ?? 0}:${c.query}` : String(c.offset ?? 0),
          }),
        );
      opened = false; // Cancel is posted once even if its acknowledgment is interrupted.
      z.object({ cancelRequested: z.literal(true) }).parse(
        await c.desktop.command(c.window, 54, { token, expected: dialog.fingerprint }),
      );
      await waitForWindow();
      await c.guardArchive();
      const offset = c.offset ?? 0;
      return {
        status: "inspected" as const,
        nativeType,
        ...choices,
        offset,
        nextOffset:
          offset + choices.items.length < choices.total ? offset + choices.items.length : null,
        mapMutation: false,
      };
    }
    const field = arraySize ? "array_size" : c.literalType === "Text" ? "localized_text" : c.source === "value" ? "binding_value" : c.source;
    const value = c.source === "value" ? String(c.value) : c.name!;
    const selection = await set(field, value, c.origin);
    await c.guardArchive();
    committed = true;
    z.object({ submitted: z.literal(true) }).parse(
      await c.desktop.command(c.window, 58, {
        token,
        expected: dialog.fingerprint,
        field,
        value,
        ...(c.origin ? { unit: c.origin } : {}),
      }),
    );
    const current = await waitForWindow();
    return {
      status: "submitted" as const,
      window: current,
      nativeType,
      selectedName: selection.name,
      selectedOrigin: selection.origin,
    };
  } catch (error) {
    if (opened && !committed)
      try {
        const dialog = check(await read());
        await c.desktop.command(c.window, 54, { token, expected: dialog.fingerprint });
      } catch {
        /* Preserve a manually edited or unrecognised native dialog. */
      }
    return {
      status: committed ? ("unknown" as const) : ("stopped" as const),
      error: String(error),
      ...(error instanceof NativeMemoryTimeout && { nativeTimeout: error.diagnostic }),
      retryMutation: false,
    };
  }
}
