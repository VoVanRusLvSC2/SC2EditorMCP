// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import * as z from "zod/v4";
import { withEditorLease } from "./editorLease.js";
import {
  editLiteralChoice,
  triggerNamedChoices,
  type ChoiceDialogRequest,
  type TriggerChoiceKind,
} from "./triggerChoice.js";
import {
  canonicalTree,
  detailPreserved,
  triggerSetCameraSchema,
  triggerSetGameLinkSchema,
  triggerSetPeriodicSchema,
  triggerSetPlacedUnitSchema,
  triggerSetPointSchema,
  triggerSetRealSchema,
  triggerSetRegionSchema,
  triggerSetTriggerSchema,
  triggerSetUnitSchema,
  triggerSetWaitSchema,
} from "./triggerContracts.js";
import { editLiteralNumber } from "./triggerNumber.js";
import { triggerAncestors, triggerNestedFields } from "./triggerPaths.js";
import type { TriggerSession } from "./triggerSession.js";
import { configureLivePeriodic, configureLiveWait } from "./triggerWait.js";
export type TriggerParameterEditsContext = {
  readonly archive: TriggerSession["archive"];
  readonly desktop: TriggerSession["desktop"];
  readonly moduleTree: TriggerSession["moduleTree"];
  readonly pause: TriggerSession["pause"];
  readonly run: TriggerSession["run"];
  readonly selectItemParameters: TriggerSession["selectItemParameters"];
  readonly selectTrigger: TriggerSession["selectTrigger"];
  readonly window: TriggerSession["window"];
};

export async function setNumber(
  ctx: TriggerParameterEditsContext,
  args: z.infer<typeof triggerSetRealSchema>,
  field: "real" | "integer",
) {
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectItemParameters(w, args);
      if (selected.parameters.fingerprint !== args.expectedParameterHash)
        throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
      const rows = selected.parameters.items.filter(
        (item) => item.parent === selected.parameterGroup.handle,
      );
      const parameter = rows[args.parameterIndex - 1],
        match = parameter?.text.match(/^(.+?):\s*(-?\d+(?:\.\d+)?)$/);
      if (
        !parameter ||
        !match ||
        selected.parameters.items.some((item) => item.parent === parameter.handle)
      )
        throw Error("LIVE_TRIGGER_PARAMETER_NOT_LITERAL_NUMBER");
      const previousValue = Number(match[2]);
      const edit = await editLiteralNumber({
        desktop: ctx.desktop,
        window: w,
        triggerHandle: selected.trigger.handle,
        itemHandle: selected.item.handle,
        parameterHandle: parameter.handle,
        leftHash: selected.left.fingerprint,
        detailHash: selected.detail.fingerprint,
        parameterHash: selected.parameters.fingerprint,
        field,
        value: args.value,
        confirmCurrentValue: previousValue === args.value,
        guardArchive: async () => {
          if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        },
        pause: ctx.pause,
      });
      const receipt = {
        path: args.path,
        section: args.section,
        itemIndex: args.itemIndex,
        parameterIndex: args.parameterIndex,
        ...triggerNestedFields(args),
        previousValue,
        value: args.value,
        saved: false,
        copiesCreated: 0,
        reopensMap: false,
        retryMutation: false,
      };
      if (!("window" in edit) || !edit.window)
        return { ...receipt, ...edit, parameterVerified: false };
      try {
        const afterDetail = await ctx.moduleTree(edit.window, 134),
          afterParams = await ctx.moduleTree(edit.window, 468);
        if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        if (edit.status === "unchanged") {
          const preserved =
            afterDetail.fingerprint === selected.detail.fingerprint &&
            afterParams.fingerprint === selected.parameters.fingerprint;
          return {
            ...receipt,
            status: preserved ? "unchanged" : "verification_failed",
            parameterVerified: preserved,
            ...(preserved
              ? {
                  detailFingerprint: afterDetail.fingerprint,
                  parameterFingerprint: afterParams.fingerprint,
                }
              : {}),
          };
        }
        const preservedDetail = detailPreserved(selected.detail, afterDetail, selected.item.handle);
        const before = canonicalTree(selected.parameters),
          after = canonicalTree(afterParams);
        const targetIndex = selected.parameters.items.findIndex(
          (item) => item.handle === parameter.handle,
        );
        const changed = after[targetIndex]?.text.match(/^(.+?):\s*(-?\d+(?:\.\d+)?)$/);
        const changedAncestors = triggerAncestors(selected.parameters.items, parameter.handle);
        const parameterPreserved =
          before.length === after.length &&
          before.every(
            (old, index) =>
              old.parent === after[index]?.parent &&
              old.depth === after[index]?.depth &&
              (changedAncestors.has(selected.parameters.items[index].handle) ||
                old.text === after[index]?.text),
          );
        const verified =
          preservedDetail &&
          parameterPreserved &&
          !!changed &&
          changed[1] === match[1] &&
          Number(changed[2]) === args.value;
        return {
          ...receipt,
          status: verified ? "applied" : "verification_failed",
          parameterVerified: verified,
          ...(verified
            ? {
                detailFingerprint: afterDetail.fingerprint,
                parameterFingerprint: afterParams.fingerprint,
              }
            : {}),
        };
      } catch (error) {
        return {
          ...receipt,
          status: "unknown",
          error: String(error),
          parameterVerified: false,
          recovery:
            "Inspect the same parameter and editor state; do not replay an uncertain commit.",
        };
      }
    });
  });
}

export async function setChoice(
  ctx: TriggerParameterEditsContext,
  args:
    | z.infer<typeof triggerSetUnitSchema>
    | z.infer<typeof triggerSetPointSchema>
    | z.infer<typeof triggerSetRegionSchema>
    | z.infer<typeof triggerSetGameLinkSchema>
    | z.infer<typeof triggerSetTriggerSchema>
    | z.infer<typeof triggerSetCameraSchema>
    | z.infer<typeof triggerSetPlacedUnitSchema>,
  kind: TriggerChoiceKind,
  name: string,
  placedUnit?: ChoiceDialogRequest["placedUnit"],
) {
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectItemParameters(w, args);
      if (selected.parameters.fingerprint !== args.expectedParameterHash)
        throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
      const rows = selected.parameters.items.filter(
        (item) => item.parent === selected.parameterGroup.handle,
      );
      const parameter = rows[args.parameterIndex - 1],
        match = parameter?.text.match(/^(.+?):\s*(.*)$/);
      if (
        !parameter ||
        !match ||
        selected.parameters.items.some((item) => item.parent === parameter.handle)
      )
        throw Error("LIVE_TRIGGER_PARAMETER_NOT_LITERAL_CHOICE");
      const named =
        typeof kind === "string" && kind !== "unit" ? triggerNamedChoices[kind] : undefined;
      const edit = await editLiteralChoice({
        desktop: ctx.desktop,
        window: w,
        triggerHandle: selected.trigger.handle,
        itemHandle: selected.item.handle,
        parameterHandle: parameter.handle,
        leftHash: selected.left.fingerprint,
        detailHash: selected.detail.fingerprint,
        parameterHash: selected.parameters.fingerprint,
        kind,
        name,
        placedUnit,
        activateLiteral:
          (!!named &&
            (match[2] === "(No Value)" ||
              ("defaultValue" in named && match[2] === named.defaultValue) ||
              (kind === "region" && ["No Region", "Triggering Region"].includes(match[2])))) ||
          (typeof kind === "object" && ["(No Value)", "No Game Link"].includes(match[2])),
        confirmCurrentValue: match[2] === name && name !== "(No Value)" && name !== "(None)",
        guardArchive: async () => {
          if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        },
        pause: ctx.pause,
      });
      const receipt = {
        path: args.path,
        section: args.section,
        itemIndex: args.itemIndex,
        parameterIndex: args.parameterIndex,
        ...triggerNestedFields(args),
        ...(typeof kind === "object"
          ? { domain: kind.domain, gameLinkName: name }
          : { [named?.nameField ?? "unitName"]: name }),
        previousValue: match[2],
        saved: false,
        copiesCreated: 0,
        reopensMap: false,
        retryMutation: false,
      };
      if (!("window" in edit) || !edit.window)
        return { ...receipt, ...edit, parameterVerified: false };
      try {
        const afterDetail = await ctx.moduleTree(edit.window, 134),
          afterParams = await ctx.moduleTree(edit.window, 468);
        if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        const before = canonicalTree(selected.parameters),
          after = canonicalTree(afterParams);
        const index = selected.parameters.items.findIndex(
          (item) => item.handle === parameter.handle,
        );
        const changedAncestors = triggerAncestors(selected.parameters.items, parameter.handle);
        const preserved =
          before.length === after.length &&
          before.every(
            (old, i) =>
              old.parent === after[i]?.parent &&
              old.depth === after[i]?.depth &&
              (changedAncestors.has(selected.parameters.items[i].handle) ||
                old.text === after[i]?.text),
          );
        const verified =
          edit.status === "unchanged"
            ? afterDetail.fingerprint === selected.detail.fingerprint &&
              afterParams.fingerprint === selected.parameters.fingerprint
            : detailPreserved(selected.detail, afterDetail, selected.item.handle) &&
              preserved &&
              after[index]?.text === match[1] + ": " + name;
        return {
          ...receipt,
          status: verified
            ? edit.status === "unchanged"
              ? "unchanged"
              : "applied"
            : "verification_failed",
          parameterVerified: verified,
          ...(verified
            ? {
                detailFingerprint: afterDetail.fingerprint,
                parameterFingerprint: afterParams.fingerprint,
              }
            : {}),
          ...(named
            ? {
                [named.identityField]:
                  kind === "placed_unit"
                    ? "unique_editor_placement_row"
                    : `unique_editor_${kind}_name`,
              }
            : {
                ...(kind === "unit"
                  ? { unitIdentity: "unique_editor_display_name" }
                  : { gameLinkIdentity: "unique_editor_display_name" }),
                catalogIdVerified: false,
              }),
        };
      } catch (error) {
        return {
          ...receipt,
          status: "unknown",
          error: String(error),
          parameterVerified: false,
          recovery:
            "Inspect the same parameter and editor state; do not replay an uncertain commit.",
        };
      }
    });
  });
}

export async function setDuration(
  ctx: TriggerParameterEditsContext,
  input:
    | { kind: "wait"; args: z.infer<typeof triggerSetWaitSchema> }
    | { kind: "periodic"; args: z.infer<typeof triggerSetPeriodicSchema> },
) {
  return ctx.run(async () => {
    const args = input.args,
      archive = await ctx.archive(args.archive),
      periodic = input.kind === "periodic";
    const index = input.kind === "periodic" ? input.args.eventIndex : input.args.actionIndex;
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectTrigger(w, args.path, periodic ? "Events" : "Actions");
      if (selected.detail.fingerprint !== args.expectedDetailHash)
        throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
      const actions = selected.detail.items.filter((item) => item.parent === selected.group.handle);
      const action = actions[index - 1];
      const pattern = periodic
        ? /^Timer\s*-\s*Every\s+([0-9]+(?:\.[0-9]+)?)\s+seconds of Game Time$/
        : /^General\s*-\s*Wait\s+([0-9]+(?:\.[0-9]+)?)\s+Game Time seconds$/;
      const currentValue = action?.text.match(pattern);
      if (!action || !currentValue)
        throw Error(
          periodic
            ? "LIVE_TRIGGER_SELECTED_EVENT_NOT_LITERAL_PERIODIC"
            : "LIVE_TRIGGER_SELECTED_ACTION_NOT_LITERAL_GAME_TIME_WAIT",
        );
      if (Number(currentValue[1]) === args.seconds)
        return {
          status: "already_current",
          path: args.path,
          ...(periodic ? { eventIndex: index } : { actionIndex: index }),
          seconds: args.seconds,
          saved: false,
          copiesCreated: 0,
          mapMutation: false,
        };
      z.object({ selectionRequested: z.literal(true) }).parse(
        await ctx.desktop.command(w, 55, {
          unit: "134",
          field: action.handle,
          expected: selected.detail.fingerprint,
        }),
      );
      const configure = periodic ? configureLivePeriodic : configureLiveWait;
      const result = await configure({
        desktop: ctx.desktop,
        window: w,
        triggerHandle: selected.trigger.handle,
        actionHandle: action.handle,
        left: selected.left,
        detail: selected.detail,
        seconds: args.seconds,
        tree: (window, id) => ctx.moduleTree(window, id),
        guardArchive: async () => {
          if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        },
        pause: ctx.pause,
      });
      return {
        ...result,
        path: args.path,
        ...(periodic ? { eventIndex: index } : { actionIndex: index }),
        previousSeconds: Number(currentValue[1]),
        seconds: args.seconds,
        saved: false,
        copiesCreated: 0,
        reopensMap: false,
      };
    });
  });
}
