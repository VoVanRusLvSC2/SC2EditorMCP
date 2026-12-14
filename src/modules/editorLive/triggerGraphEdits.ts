// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { withEditorLease } from "./editorLease.js";
import { editParameterBinding, triggerStringMatches } from "./triggerBinding.js";
import {
  detailPreserved,
  guiTypeSuffix,
  label,
  triggerBindSchema,
  triggerBindingOptionsSchema,
  triggerMoveRecoverySchema,
  triggerMoveSchema,
  triggerRenameSchema,
} from "./triggerContracts.js";
import {
  assertTriggerContainer,
  expectedGraphTransfer,
  structuralTree,
  triggerItemAtPath,
  triggerNestedFields,
  triggerSectionLabel,
  verifyParameterRebind,
} from "./triggerPaths.js";
import type { TriggerSession } from "./triggerSession.js";
export type TriggerGraphEditsContext = {
  readonly archive: TriggerSession["archive"];
  readonly bindingImpl: TriggerSession["bindingImpl"];
  readonly desktop: TriggerSession["desktop"];
  readonly fullTree: TriggerSession["fullTree"];
  readonly moduleTree: TriggerSession["moduleTree"];
  readonly pause: TriggerSession["pause"];
  readonly run: TriggerSession["run"];
  readonly selectItemParameters: TriggerSession["selectItemParameters"];
  readonly selectTrigger: TriggerSession["selectTrigger"];
  readonly window: TriggerSession["window"];
};

export async function rename(
  ctx: TriggerGraphEditsContext,
  input: z.infer<typeof triggerRenameSchema>,
) {
  return ctx.run(async () => {
    const args = triggerRenameSchema.parse(input),
      archive = await ctx.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const before = await ctx.fullTree(w);
      let parent = "0",
        selected: (typeof before.items)[number] | undefined;
      for (const part of args.path.split("/")) {
        const matches = before.items.filter(
          (item) => item.parent === parent && label(item.text) === part,
        );
        if (matches.length !== 1) throw Error("LIVE_TRIGGER_PATH_NOT_UNIQUE_OR_MISSING");
        selected = matches[0];
        parent = selected.handle;
      }
      if (
        !selected ||
        before.items.some(
          (item) =>
            item.parent === selected!.parent &&
            item.handle !== selected!.handle &&
            (label(item.text) === args.name ||
              label(item.text) === args.name + guiTypeSuffix(item.text)),
        )
      )
        throw Error("LIVE_TRIGGER_RENAME_NAME_EXISTS");
      if (label(selected.text) === args.name) throw Error("LIVE_TRIGGER_RENAME_NO_CHANGE");
      if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
        throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
      try {
        const submitted = z
          .object({ submitted: z.literal(true), displaySuffix: z.string().default("") })
          .parse(
            await ctx.desktop.command(w, 66, {
              unit: "28",
              field: selected.handle,
              expected: before.fingerprint,
              value: args.name,
            }),
          );
        const current = await ctx.window(target, w),
          after = await ctx.fullTree(current);
        const oldByHandle = new Map(before.items.map((item) => [item.handle, item]));
        const verified =
          after.items.length === before.items.length &&
          after.items.every((item) => {
            const original = oldByHandle.get(item.handle);
            return (
              original &&
              original.parent === item.parent &&
              label(item.text) ===
                (item.handle === selected!.handle
                  ? args.name + submitted.displaySuffix
                  : label(original.text))
            );
          });
        return {
          status: verified ? "applied" : "verification_failed",
          path: args.path,
          name: args.name,
          archive: target.archive,
          nativeTreeVerified: verified,
          copiesCreated: 0,
          reopensMap: false,
          saved: false,
          retryMutation: false,
        };
      } catch (error) {
        return {
          status: "unknown",
          path: args.path,
          name: args.name,
          error: String(error),
          retryMutation: false,
          saved: false,
          recovery:
            "Inspect the same GUI tree and any native dialog; do not replay an uncertain rename.",
        };
      }
    });
  });
}

export async function bindingOptions(
  ctx: TriggerGraphEditsContext,
  input: z.input<typeof triggerBindingOptionsSchema>,
) {
  return ctx.bindingImpl(triggerBindingOptionsSchema.parse(input), true);
}

export async function bind(
  ctx: TriggerGraphEditsContext,
  input: z.input<typeof triggerBindSchema>,
) {
  return ctx.bindingImpl(triggerBindSchema.parse(input), false);
}

export async function bindingImpl(
  ctx: TriggerGraphEditsContext,
  args: z.infer<typeof triggerBindSchema> | z.infer<typeof triggerBindingOptionsSchema>,
  listOnly: boolean,
) {
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive),
      target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectItemParameters(w, args);
      if (selected.parameters.fingerprint !== args.expectedParameterHash)
        throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
      const rows = selected.parameters.items.filter(
          (row) => row.parent === selected.parameterGroup.handle,
        ),
        parameter = rows[args.parameterIndex - 1];
      if (!parameter || !parameter.text.includes(":"))
        throw Error("LIVE_TRIGGER_PARAMETER_NOT_BINDABLE");
      const guardArchive = async () => {
        if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
      };
      const result = await editParameterBinding({
        desktop: ctx.desktop,
        window: w,
        triggerHandle: selected.trigger.handle,
        itemHandle: selected.item.handle,
        parameterHandle: parameter.handle,
        leftHash: selected.left.fingerprint,
        detailHash: selected.detail.fingerprint,
        parameterHash: selected.parameters.fingerprint,
        source: args.source,
        type: args.type,
        ...(!listOnly
          ? {
              name: (args as z.infer<typeof triggerBindSchema>).name,
              origin: (args as z.infer<typeof triggerBindSchema>).origin,
              value: (args as z.infer<typeof triggerBindSchema>).value,
              literalType: (args as z.infer<typeof triggerBindSchema>).literalType,
            }
          : {}),
        listOnly,
        offset: args.offset,
        query: "query" in args ? args.query : undefined,
        pause: ctx.pause,
        guardArchive,
      });
      if (result.status !== "submitted") return { ...result, ...triggerNestedFields(args) };
      try {
        const afterDetail = await ctx.moduleTree(result.window, 134),
          afterParams = await ctx.moduleTree(result.window, 468);
        const verified = verifyParameterRebind(
          selected.parameters.items,
          afterParams.items,
          parameter.handle,
          "allowTypeReset" in args && args.allowTypeReset === true,
        );
        const preserved = detailPreserved(selected.detail, afterDetail, selected.item.handle);
        const literal = verified.bound?.text.split(": ").slice(1).join(": ").trim();
        let exactText = false;
        if (
          !listOnly &&
          args.source === "value" &&
          args.literalType === "Text" &&
          result.nativeType === "Text" &&
          typeof args.value === "string" &&
          literal?.endsWith('.."') &&
          !triggerStringMatches(literal, args.value) &&
          verified.verified &&
          verified.bound &&
          preserved
        ) {
          const current = await ctx.selectItemParameters(result.window, {
            ...args,
            expectedDetailHash: afterDetail.fingerprint,
          });
          if (current.parameters.fingerprint !== afterParams.fingerprint)
            throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
          const readback = await editParameterBinding({
            desktop: ctx.desktop,
            window: result.window,
            source: "value",
            triggerHandle: current.trigger.handle,
            itemHandle: current.item.handle,
            parameterHandle: verified.bound.handle,
            leftHash: current.left.fingerprint,
            detailHash: current.detail.fingerprint,
            parameterHash: current.parameters.fingerprint,
            inspectTextLiteral: true,
            guardArchive,
            pause: ctx.pause,
          });
          exactText = readback.status === "inspected_literal" && readback.literal === args.value;
        }
        const literalVerified =
          args.source !== "value" ||
          (!!literal &&
            (typeof args.value === "boolean"
              ? result.nativeType === "Boolean" && literal === (args.value ? "True" : "False")
              : typeof args.value === "string"
                ? result.nativeType === (args.literalType ?? "String") &&
                  (exactText || triggerStringMatches(literal, args.value))
                : /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(literal) &&
                  Number(literal) === args.value) &&
            !afterParams.items.some((row) => row.parent === verified.bound?.handle));
        const accepted = verified.verified && preserved && literalVerified;
        return {
          status: accepted
            ? args.type || args.source === "function"
              ? "needs_parameters"
              : "applied"
            : "verification_failed",
          ...triggerNestedFields(args),
          path: args.path,
          section: args.section,
          itemIndex: args.itemIndex,
          parameterIndex: args.parameterIndex,
          source: args.source,
          nativeType: result.nativeType,
          selectedName: result.selectedName,
          selectedOrigin: result.selectedOrigin,
          previousValue: parameter.text,
          nativeLabel: verified.bound?.text,
          nativeBindingVerified: accepted,
          parameterGraphVerified: accepted,
          dependentParametersUnverified: !!args.type,
          parametersVerified: false,
          detailFingerprint: afterDetail.fingerprint,
          parameterFingerprint: afterParams.fingerprint,
          copiesCreated: 0,
          reopensMap: false,
          saved: false,
          retryMutation: false,
        };
      } catch (error) {
        return {
          status: "unknown",
          error: String(error),
          retryMutation: false,
          saved: false,
          recovery: "Inspect the existing parameter; do not repeat an uncertain binding.",
        };
      }
    });
  });
}

export async function move(
  ctx: TriggerGraphEditsContext,
  input: z.input<typeof triggerMoveSchema>,
) {
  const args = triggerMoveSchema.parse(input);
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive),
      target = { archive: archive.archive, windowId: args.windowId },
      w = await ctx.window(target);
    return withEditorLease(w, async () => {
      const selected = await ctx.selectTrigger(
        w,
        args.path,
        triggerSectionLabel[args.section],
        args.groupPath,
        args.expectedDetailHash,
      );
      const source = selected.detail.items.filter((row) => row.parent === selected.group.handle)[
        args.itemIndex - 1
      ];
      if (!source) throw Error("LIVE_TRIGGER_ITEM_INDEX_OUT_OF_RANGE");
      if (
        ["Events", "Conditions", "Local Variables", "Actions", "If", "Then", "Else"].includes(
          source.text,
        )
      )
        throw Error("LIVE_TRIGGER_PROTECTED_GROUP");
      const root = selected.detail.items.find((row) => row.depth === 0)!;
      const section = selected.detail.items.find(
        (row) =>
          row.parent === root.handle && row.text === triggerSectionLabel[args.destinationSection],
      );
      if (!section) throw Error("LIVE_TRIGGER_DESTINATION_GROUP_MISSING");
      const destination = triggerItemAtPath(
        selected.detail.items,
        section,
        args.destinationGroupPath,
      );
      assertTriggerContainer(destination, true);
      const kind = (text: string) =>
        text === "Events" ? "event" : ["If", "Conditions"].includes(text) ? "condition" : "action";
      if (kind(selected.group.text) !== kind(destination.text))
        throw Error("LIVE_TRIGGER_MOVE_KIND_MISMATCH");
      const children = selected.detail.items.filter((row) => row.parent === destination.handle),
        after = args.afterIndex ?? children.length;
      if (after > children.length) throw Error("LIVE_TRIGGER_MOVE_DESTINATION_INDEX_OUT_OF_RANGE");
      const insertion = after ? children[after - 1] : destination;
      if (insertion.handle === source.handle)
        return {
          status: "already_applied",
          nativeTreeVerified: true,
          saved: false,
          copiesCreated: 0,
          reopensMap: false,
        };
      const expected = expectedGraphTransfer(
        selected.detail.items,
        source.handle,
        destination.handle,
        insertion.handle,
      );
      if ((await ctx.archive(target.archive)).sha256 !== archive.sha256)
        throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
      const pendingId = randomUUID();
      try {
        let receipt = (await ctx.desktop.command(w, 68, {
          unit: insertion.handle,
          field: source.handle,
          expected: selected.detail.fingerprint,
          value: "begin",
          token: pendingId,
        })) as Record<string, unknown>;
        for (let i = 0; i < 50 && receipt.status === "pending"; i++) {
          await ctx.pause(100);
          receipt = (await ctx.desktop.command(w, 68, {
            value: "advance",
            token: pendingId,
          })) as Record<string, unknown>;
        }
        if (receipt.status === "pending")
          return {
            status: "pending",
            pendingId,
            phase: receipt.phase,
            saved: false,
            retryMutation: false,
            recovery:
              "Poll live.trigger.move_recover with the same pendingId; never begin the transfer again.",
          };
        const nativeReceipt = z
          .object({
            submitted: z.literal(true),
            phase: z.string(),
            clipboardRestored: z.boolean(),
            nativeTreeVerified: z.boolean(),
            singlePaste: z.boolean().optional(),
          })
          .parse(receipt);
        const current = await ctx.window(target, w);
        if (!current.enabled) throw Error("LIVE_TRIGGER_TRANSFER_DIALOG_PRESENT");
        const actual = await ctx.moduleTree(current, 134);
        const observed = JSON.stringify(structuralTree(actual.items));
        const verified =
          nativeReceipt.phase === "pasted" && observed === JSON.stringify(structuralTree(expected));
        const unchanged =
          nativeReceipt.phase === "paste_unavailable" &&
          nativeReceipt.nativeTreeVerified &&
          observed === JSON.stringify(structuralTree(selected.detail.items));
        return {
          status:
            unchanged && nativeReceipt.clipboardRestored
              ? "stopped"
              : verified && nativeReceipt.clipboardRestored
                ? "applied"
                : verified
                  ? "partial"
                  : "verification_failed",
          path: args.path,
          ...triggerNestedFields(args),
          destinationSection: args.destinationSection,
          destinationGroupPath: args.destinationGroupPath,
          afterIndex: after,
          itemIndex: args.itemIndex,
          nativeTreeVerified: verified || unchanged,
          ...(unchanged && { error: "LIVE_TRIGGER_TRANSFER_PASTE_UNAVAILABLE" }),
          clipboardRestored: nativeReceipt.clipboardRestored,
          ...(nativeReceipt.singlePaste && { singlePaste: true }),
          phase: nativeReceipt.phase,
          detailFingerprint: actual.fingerprint,
          copiesCreated: 0,
          reopensMap: false,
          saved: false,
          retryMutation: false,
        };
      } catch (error) {
        return {
          status: "unknown",
          pendingId,
          error: String(error),
          saved: false,
          retryMutation: false,
          recovery:
            "Inspect the same trigger and native Undo state. Do not repeat an uncertain transfer.",
        };
      }
    });
  });
}

export async function recoverMove(
  ctx: TriggerGraphEditsContext,
  input: z.input<typeof triggerMoveRecoverySchema>,
) {
  const args = triggerMoveRecoverySchema.parse(input);
  return ctx.run(async () => {
    const archive = await ctx.archive(args.archive),
      w = await ctx.window({ archive: archive.archive, windowId: args.windowId });
    return withEditorLease(w, async () => {
      let response = (await ctx.desktop.command(w, 68, {
        value: args.action === "cancel" ? "cancel" : "advance",
        token: args.pendingId,
      })) as Record<string, unknown>;
      for (let i = 0; i < 50 && response.status === "pending"; i++) {
        await ctx.pause(100);
        response = (await ctx.desktop.command(w, 68, {
          value: "advance",
          token: args.pendingId,
        })) as Record<string, unknown>;
      }
      const pending = response.status === "pending";
      return {
        ...response,
        status: pending
          ? "pending"
          : response.nativeTreeVerified === true && response.clipboardRestored === true
            ? response.phase === "cancelled"
              ? "cancelled"
              : "applied"
            : "verification_failed",
        ...(pending ? { pendingId: args.pendingId } : {}),
        saved: false,
        copiesCreated: 0,
        reopensMap: false,
        retryMutation: false,
      };
    });
  });
}
