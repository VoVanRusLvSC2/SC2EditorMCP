// Resolve literal choices by the exact labels offered by the original picker. Game Links
// include a domain so an identical label in another catalog stays distinct.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import type { MemoryDesktop } from "./memoryDesktop.js";
import type { EditorWindow } from "./desktop.js";

export const triggerGameLinkDomain = z.string().trim().min(1).max(63)
  // eslint-disable-next-line no-control-regex -- reject control characters in native labels
  .refine(value => !/[\x00-\x1f\x7f]/.test(value), "Use the native Game Link domain label");
export const triggerNamedChoices = {
  point: { title: "Point", nameField: "pointName", identityField: "pointIdentity", defaultValue: "No Point" },
  region: { title: "Region", nameField: "regionName", identityField: "regionIdentity", defaultValue: "Entire Map" },
  trigger: { title: "Trigger", nameField: "triggerName", identityField: "triggerIdentity" },
  camera: { title: "Camera Object", nameField: "cameraName", identityField: "cameraIdentity", defaultValue: "Default Game Camera" },
  placed_unit: { title: "Unit", nameField: "placedUnitLabel", identityField: "placedUnitIdentity", defaultValue: "Triggering Unit" },
} as const;
export type TriggerChoiceKind = "unit" | keyof typeof triggerNamedChoices | { domain: string };

export interface ChoiceDialogRequest {
  desktop: MemoryDesktop;
  window: EditorWindow;
  triggerHandle: string;
  itemHandle: string;
  parameterHandle: string;
  leftHash: string;
  detailHash: string;
  parameterHash: string;
  kind: TriggerChoiceKind;
  name: string;
  placedUnit?: { unitType: string; placedName: string; owner: number; position: string };
  activateLiteral?: boolean;
  confirmCurrentValue: boolean;
  guardArchive: () => Promise<void>;
  pause: (ms: number) => Promise<void>;
}

/** Select a unique displayed literal through the original Editor dialog. */
export async function editLiteralChoice(c: ChoiceDialogRequest) {
  let committed = false,
    opened = false;
  const token = randomUUID();
  const gameLinkDomain = typeof c.kind === "object" ? c.kind.domain : undefined;
  // The Unit domain has its own native picker operation, shared with set_unit.
  const field = typeof c.kind === "string" ? c.kind : gameLinkDomain === "Unit" ? "unit" : "game_link";
  const named = field !== "unit" && field !== "game_link";
  const domain = field === "game_link" && gameLinkDomain ? { unit: gameLinkDomain } : {};
  const source = c.placedUnit ? { unit: [
    c.activateLiteral ? "1" : "0", c.placedUnit.placedName, `(${c.placedUnit.owner})`, c.placedUnit.position,
  ].join("\t") } : named && c.activateLiteral ? { unit: "empty" } : domain;
  const value = c.placedUnit?.unitType ?? c.name;
  const expectedTitle = named ? triggerNamedChoices[field].title : `Game Link - ${gameLinkDomain ?? "Unit"}`;
  const read = async () =>
    z
      .object({
        title: z.string(),
        fingerprint: z.string(),
        initial: z.string(),
        manualInput: z.boolean(),
      })
      .parse(await c.desktop.command(c.window, 52, { token }));
  try {
    z.object({ selectionRequested: z.literal(true) }).parse(
      await c.desktop.command(c.window, 55, {
        unit: "468",
        field: c.parameterHandle,
        expected: c.parameterHash,
      }),
    );
    await c.guardArchive();
    z.object({ status: z.literal("pending") }).parse(
      await c.desktop.command(c.window, 51, {
        unit: randomUUID(),
        field: "trigger.choice",
        token,
        expected: `${c.leftHash}:${c.detailHash}:${c.parameterHash}`,
        value: `${c.triggerHandle}:${c.itemHandle}:${c.parameterHandle}`,
      }),
    );
    opened = true;
    let dialog: Awaited<ReturnType<typeof read>> | undefined;
    for (let i = 0; i < 100; i++) {
      try {
        dialog = await read();
        break;
      } catch (error) {
        if (!String(error).includes("DIALOG_NOT_READY")) throw error;
      }
      await c.pause(100);
    }
    const check = () => {
      if (
        !dialog ||
        dialog.title !== expectedTitle ||
        dialog.manualInput ||
        dialog.fingerprint !== dialog.initial
      )
        throw Error("LIVE_TRIGGER_CHOICE_DIALOG_CHANGED");
    };
    check();
    if (!named) {
      z.object({ optionsSet: z.literal(true) }).parse(
        await c.desktop.command(c.window, 59, {
          token,
          expected: dialog!.fingerprint,
          field: "list",
          ...(c.activateLiteral && { value: "empty" }),
          ...domain,
        }),
      );
      dialog = await read();
      check();
    }
    z.object({ optionsSet: z.literal(true) }).parse(
      await c.desktop.command(c.window, 59, {
        token,
        expected: dialog!.fingerprint,
        field,
        value,
        ...source,
      }),
    );
    dialog = await read();
    check();
    await c.guardArchive();
    if (c.confirmCurrentValue) {
      z.object({ cancelRequested: z.literal(true) }).parse(await c.desktop.command(c.window, 54, {
        token,
        expected: dialog!.fingerprint,
      }));
      opened = false;
    } else {
      committed = true;
      z.object({ submitted: z.literal(true) }).parse(await c.desktop.command(c.window, 58, {
        token,
        expected: dialog!.fingerprint,
        field,
        value,
        ...source,
      }));
    }
    let current: EditorWindow | undefined;
    for (let i = 0; i < 100; i++) {
      current = c.desktop.window
        ? await c.desktop.window(c.window.windowId)
        : (await c.desktop.windows()).find((w) => w.windowId === c.window.windowId);
      if (
        !current ||
        current.processId !== c.window.processId ||
        current.processStart !== c.window.processStart
      )
        throw Error("LIVE_TRIGGER_WINDOW_CHANGED");
      if (current.enabled) break;
      await c.pause(100);
    }
    if (!current?.enabled) throw Error("LIVE_TRIGGER_CHOICE_COMPLETION_UNKNOWN");
    return { status: c.confirmCurrentValue ? "unchanged" as const : "submitted" as const, window: current };
  } catch (error) {
    if (opened && !committed) {
      try {
        const dialog = await read();
        if (!dialog.manualInput && dialog.fingerprint === dialog.initial)
          await c.desktop.command(c.window, 54, { token, expected: dialog.fingerprint });
      } catch {
        /* Preserve unknown or manually edited dialogs. */
      }
    }
    return {
      status: committed ? ("unknown" as const) : ("stopped" as const),
      error: String(error),
      retryMutation: false,
    };
  }
}
