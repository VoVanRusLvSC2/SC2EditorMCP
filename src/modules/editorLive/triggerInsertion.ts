// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { type EditorWindow } from "./desktop.js";
import { withEditorLease } from "./editorLease.js";
import { NativeMemoryTimeout } from "./memoryDesktop.js";
import { readOwnedTriggerDialog } from "./triggerContext.js";
import {
  TriggerPickerKind,
  triggerAppendActionSchema,
  triggerAppendConditionSchema,
  triggerAppendEventSchema,
  triggerParametersSchema,
  triggerPickerPage,
  triggerPickerSchema,
  triggerPickerTitle,
  workerCaptionMatches,
  workerParametersMatch,
} from "./triggerContracts.js";
import {
  assertTriggerContainer,
  triggerChildren,
  triggerNestedFields,
  triggerSectionLabel,
  verifyTriggerInsertion,
} from "./triggerPaths.js";
import type { TriggerSession } from "./triggerSession.js";
import { configureLivePeriodic, configureLiveWait } from "./triggerWait.js";
export type TriggerInsertionContext = {
  readonly archive: TriggerSession["archive"];
  readonly desktop: TriggerSession["desktop"];
  readonly fullTree: TriggerSession["fullTree"];
  readonly moduleTree: TriggerSession["moduleTree"];
  readonly pause: TriggerSession["pause"];
  readonly prepareTriggerPicker: TriggerSession["prepareTriggerPicker"];
  readonly run: TriggerSession["run"];
  readonly selectItemParameters: TriggerSession["selectItemParameters"];
  readonly selectTrigger: TriggerSession["selectTrigger"];
  readonly window: TriggerSession["window"];
};

export async function prepareTriggerPicker(
  ctx: TriggerInsertionContext,
  w: EditorWindow,
  archive: { archive: string; sha256: string },
  args: {
    path: string;
    kind: TriggerPickerKind;
    section?: "actions" | "conditions";
    groupPath?: number[];
    expectedDetailHash?: string;
  },
) {
  const section =
    args.kind === "condition"
      ? (args.section ?? "conditions")
      : args.kind === "event"
        ? "events"
        : "actions";
  const { left, trigger, detail, group } = await ctx.selectTrigger(
    w,
    args.path,
    triggerSectionLabel[section],
    args.groupPath,
    args.expectedDetailHash,
  );
  assertTriggerContainer(group, !!args.groupPath?.length);
  if (
    args.groupPath?.length &&
    ["Conditions", "If"].includes(group.text) !== (args.kind === "condition")
  )
    throw Error("LIVE_TRIGGER_CHILD_CONTAINER_KIND_MISMATCH");
  const insertion = detail.items.filter((item) => item.parent === group.handle).at(-1) ?? group;
  z.object({ selectionRequested: z.literal(true) }).parse(
    await ctx.desktop.command(w, 55, {
      unit: "134",
      field: insertion.handle,
      expected: detail.fingerprint,
    }),
  );
  if ((await ctx.archive(archive.archive)).sha256 !== archive.sha256)
    throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
  const token = randomUUID();
  const dialog = z.object({
    title: z.literal(triggerPickerTitle[args.kind]),
    fingerprint: z.string(),
    initial: z.string(),
    manualInput: z.boolean(),
  });
  const read = async () =>
    dialog.parse(await readOwnedTriggerDialog(ctx.desktop, w, token, ctx.pause));
  const wait = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        return await read();
      } catch (error) {
        if (!String(error).includes("DIALOG_NOT_READY")) throw error;
      }
      await ctx.pause(100);
    }
    throw Error("LIVE_TRIGGER_ACTION_DIALOG_NOT_READY");
  };
  const open = async () => {
    z.object({ status: z.literal("pending") }).parse(
      await ctx.desktop.command(w, 51, {
        unit: randomUUID(),
        field: `trigger.${args.kind}`,
        token,
        expected: left.fingerprint + ":" + detail.fingerprint,
        value: trigger.handle + ":" + insertion.handle,
      }),
    );
    return wait();
  };
  const waitForClose = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const current = ctx.desktop.window
        ? await ctx.desktop.window(w.windowId)
        : (await ctx.desktop.windows()).find((x) => x.windowId === w.windowId);
      if (!current || current.processId !== w.processId || current.processStart !== w.processStart)
        throw Error("LIVE_TRIGGER_WINDOW_CHANGED");
      if (current.enabled) return current;
      await ctx.pause(100);
    }
    throw Error("LIVE_TRIGGER_ACTION_COMPLETION_UNKNOWN");
  };
  const cancel = async () => {
    const current = await read();
    if (current.manualInput || current.fingerprint !== current.initial)
      throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
    z.object({ cancelRequested: z.literal(true) }).parse(
      await ctx.desktop.command(w, 54, {
        token,
        expected: current.fingerprint,
      }),
    );
    await waitForClose();
  };
  return { trigger, detail, group, token, open, read, wait, waitForClose, cancel };
}

export async function pickerChoices(
  ctx: TriggerInsertionContext,
  input: z.input<typeof triggerPickerSchema>,
) {
  return ctx.run(async () => {
    const args = triggerPickerSchema.parse(input),
      archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const picker = await ctx.prepareTriggerPicker(w, archive, args);
      let cancelRequested = false;
      try {
        const dialog = await picker.open();
        if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
          throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
        const page = triggerPickerPage.parse(
          await ctx.desktop.command(w, 52, {
            token: picker.token,
            field: "picker_choices",
            value: args.query,
            unit: String(args.offset),
            expected: dialog.fingerprint,
          }),
        );
        cancelRequested = true;
        await picker.cancel();
        await ctx.window(target, w);
        if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return {
          ...page,
          path: args.path,
          kind: args.kind,
          offset: args.offset,
          detailFingerprint: picker.detail.fingerprint,
          mapMutation: false as const,
        };
      } catch (error) {
        if (!cancelRequested) await picker.cancel().catch(() => undefined);
        throw error;
      }
    });
  });
}

export async function appendGuiItem(
  ctx: TriggerInsertionContext,
  input:
    | {
        kind: "action";
        args: z.infer<typeof triggerAppendActionSchema>;
        verifyWorkerDefaults?: true;
      }
    | { kind: "event"; args: z.infer<typeof triggerAppendEventSchema> }
    | { kind: "condition"; args: z.infer<typeof triggerAppendConditionSchema> },
) {
  return ctx.run(async () => {
    const args = input.args,
      archive = await ctx.archive(args.archive),
      isEvent = input.kind === "event";
    const {actionArgs, eventArgs, conditionArgs, origin, nesting, periodic, nativeAction, category, kind} = pickerSelection(input);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const { trigger, detail, group, token, open, read, wait, waitForClose, cancel } =
        await ctx.prepareTriggerPicker(w, archive, {
          path: args.path,
          kind: input.kind,
          section: conditionArgs?.section,
          groupPath: nesting?.groupPath,
          expectedDetailHash: nesting?.expectedDetailHash,
        });
      let commitAttempted = false,
        actionVerified = false;
      try {
        let dialog = await open();
        if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
          throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
        const selection = z.object({ optionsSet: z.literal(true), category: z.string() }).parse(
          await ctx.desktop.command(w, 59, {
            token,
            expected: dialog.fingerprint,
            field: nativeAction,
            value: category,
            ...(origin ? { unit: origin } : {}),
          }),
        );
        dialog = conditionArgs ? await wait() : await read();
        if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
          throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
        if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        commitAttempted = true;
        z.object({ submitted: z.literal(true) }).parse(
          await ctx.desktop.command(w, 58, {
            token,
            expected: dialog.fingerprint,
            field: nativeAction,
            value: selection.category,
            ...(origin ? { unit: origin } : {}),
          }),
        );
        const current = await waitForClose();
        const after = await ctx.moduleTree(current, 134);
        const addedRoot = verifyTriggerInsertion(detail.items, after.items, group.handle);
        const groupChildren = after.items.filter((item) => item.parent === addedRoot?.parent);
        const expectedAction =
          kind === "wait"
            ? /^General\s*-\s*Wait\s+\d+(?:\.\d+)?\s+Game Time seconds$/i
            : kind === "periodic"
              ? /^Timer\s*-\s*Every\s+\d+(?:\.\d+)?\s+seconds of Game Time$/i
              : kind === "skip_remaining"
                ? /skip remaining actions/i
                : /\S/;
        // The picker can acknowledge a named definition and insert an empty inline script.
        const placeholderInserted = !!origin && addedRoot?.text === "Custom Script: (None)";
        const verified = !!addedRoot && !placeholderInserted && expectedAction.test(addedRoot.text);
        if (verified && (actionArgs?.action === "wait" || periodic)) {
          actionVerified = true;
          const configure = periodic ? configureLivePeriodic : configureLiveWait;
          const wait = await configure({
            desktop: ctx.desktop,
            window: current,
            triggerHandle: trigger.handle,
            actionHandle: addedRoot!.handle,
            left: await ctx.fullTree(current),
            detail: after,
            seconds: periodic ? eventArgs!.seconds! : actionArgs!.seconds!,
            tree: (window, id) => ctx.moduleTree(window, id),
            guardArchive: async () => {
              if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
                throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
            },
            pause: ctx.pause,
          });
          if (wait.status !== "applied")
            return {
              status: wait.status === "unknown" ? "unknown" : "partial",
              path: args.path,
              ...(periodic
                ? { event: "periodic", createdEvent: true, seconds: eventArgs!.seconds }
                : {
                    action: actionArgs!.action,
                    ...triggerNestedFields(nesting ?? {}),
                    createdAction: true,
                    seconds: actionArgs!.seconds,
                  }),
              parameterVerified: false,
              parameterResult: wait,
              retryMutation: false,
              saved: false,
              recovery:
                "The action or event was already created. Inspect its parameter and dialog; do not append it again.",
            };
          return {
            status: "applied",
            path: args.path,
            ...triggerNestedFields(nesting ?? {}),
            ...(periodic
              ? { event: "periodic", seconds: eventArgs!.seconds }
              : { action: actionArgs!.action, seconds: actionArgs!.seconds }),
            nativeTreeVerified: true,
            parameterVerified: true,
            itemIndex: groupChildren.length,
            nativeLabel: wait.nativeLabel,
            nativeCreation: {
              initialLabel: addedRoot!.text,
              finalLabel: wait.nativeLabel,
              detailIndex: after.items.findIndex((item) => item.handle === addedRoot!.handle),
            },
            durationChanged: wait.durationChanged,
            detailFingerprint: wait.detailFingerprint,
            copiesCreated: 0,
            reopensMap: false,
            saved: false,
            retryMutation: false,
          };
        }
        const defaults = kind === "builtin_default" || kind === "definition_default";
        let workerDefaults: boolean | undefined;
        if (input.kind === "action" && input.verifyWorkerDefaults && addedRoot && verified) {
          workerDefaults = false;
          try {
            const panel = await ctx.selectItemParameters(
              current,
              triggerParametersSchema.parse({
                ...target,
                path: args.path,
                section: "actions",
                groupPath: nesting?.groupPath,
                itemIndex: groupChildren.length,
                expectedDetailHash: after.fingerprint,
              }),
            );
            const rows = triggerChildren(panel.parameters.items, panel.parameterGroup);
            workerDefaults =
              panel.item.text === addedRoot.text &&
              workerCaptionMatches(panel.item.text, 1) &&
              workerParametersMatch(panel.root.text, rows, 1);
          } catch {
            // The editor already inserted the action. Report a partial edit if its parameters cannot be read.
          }
        }
        return {
          status: placeholderInserted
            ? "partial"
            : verified
              ? defaults
                ? "needs_parameters"
                : "applied"
              : "verification_failed",
          path: args.path,
          kind,
          ...(placeholderInserted && {
            placeholderInserted: true,
            recovery:
              "The original editor inserted an empty Custom Script instead of the selected definition. Inspect the new row before continuing.",
          }),
          ...(!isEvent && !conditionArgs ? { action: kind } : {}),
          ...triggerNestedFields(nesting ?? {}),
          ...(defaults
            ? {
                ...(conditionArgs
                  ? {
                      createdCondition: verified ? true : "unconfirmed",
                      conditionName: nativeAction,
                      section: conditionArgs.section,
                    }
                  : isEvent
                    ? { createdEvent: verified ? true : "unconfirmed", eventName: nativeAction }
                    : {
                        createdAction: verified ? true : "unconfirmed",
                        actionName: nativeAction,
                      }),
                category: selection.category,
                ...(origin ? { origin } : {}),
                nativeLabel: addedRoot?.text,
                itemIndex: verified || placeholderInserted ? groupChildren.length : undefined,
                detailFingerprint: verified || placeholderInserted ? after.fingerprint : undefined,
                parametersVerified: false,
                parameterState: "editor_defaults_unverified",
              }
            : {}),
          nativeTreeVerified: verified,
          ...(workerDefaults !== undefined && {
            action: "gather_workers",
            status: workerDefaults ? "applied" : "partial",
            parametersVerified: workerDefaults,
            parameterState: workerDefaults ? "verified" : "editor_defaults_unverified",
            ...(!workerDefaults && {
              recovery:
                "Inspect the inserted worker order and both native parameters before continuing.",
            }),
          }),
          ...(verified
            ? {
                itemIndex: groupChildren.length,
                nativeLabel: addedRoot!.text,
                detailFingerprint: after.fingerprint,
              }
            : {}),
          copiesCreated: 0,
          reopensMap: false,
          saved: false,
          retryMutation: false,
        };
      } catch (error) {
        if (!commitAttempted) {
          try {
            await cancel();
          } catch {
            /* Leave manually edited and unrecognised dialogs untouched. */
          }
        }
        return {
          status: actionVerified ? "partial" : commitAttempted ? "unknown" : "stopped",
          path: args.path,
          kind,
          ...(actionVerified ? (periodic ? { createdEvent: true } : { createdAction: true }) : {}),
          error: String(error),
          ...(error instanceof NativeMemoryTimeout && { nativeTimeout: error.diagnostic }),
          retryMutation: false,
          saved: false,
          recovery:
            "Inspect this trigger and any open dialog; never replay an uncertain insertion.",
        };
      }
    });
  });
}

function pickerSelection(input:Parameters<typeof appendGuiItem>[1]){
    const actionArgs = input.kind === "action" ? input.args : undefined;
    const eventArgs = input.kind === "event" ? input.args : undefined;
    const conditionArgs = input.kind === "condition" ? input.args : undefined;
    const origin = conditionArgs?.origin ?? eventArgs?.origin ?? actionArgs?.origin;
    const nesting = conditionArgs ?? actionArgs;
    const periodic = eventArgs?.event === "periodic";
    const nativeAction = conditionArgs
      ? conditionArgs.conditionName
      : eventArgs
        ? periodic
          ? "Periodic Event"
          : eventArgs.eventName!
        : actionArgs!.action === "wait"
          ? "Wait"
          : actionArgs!.action === "skip_remaining"
            ? "Skip Remaining Actions"
            : actionArgs!.actionName!;
    const category = conditionArgs
      ? (conditionArgs.category ?? "")
      : eventArgs
        ? periodic
          ? "Timer"
          : (eventArgs.category ?? "")
        : actionArgs!.action === "builtin_default" || actionArgs!.action === "definition_default"
          ? (actionArgs!.category ?? "")
          : "General";
    const kind = conditionArgs
      ? origin
        ? "definition_default"
        : "builtin_default"
      : eventArgs
        ? eventArgs.event
        : actionArgs!.action;
  return {actionArgs, eventArgs, conditionArgs, origin, nesting, periodic, nativeAction, category, kind};
}
