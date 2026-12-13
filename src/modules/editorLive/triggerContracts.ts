// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { createHash } from "node:crypto";
import * as z from "zod/v4";
import type { GuiCatalogIdentity } from "../trigger/catalogContext.js";
import { guiCallBodySchema, triggerPlanSchema } from "../trigger/schemas.js";
import { type EditorWindow } from "./desktop.js";
import { triggerStringValue } from "./triggerBinding.js";
import { liveCatalogReferences } from "./triggerCatalog.js";
import { triggerGameLinkDomain } from "./triggerChoice.js";
import { triggerDeclarationSchema } from "./triggerDeclaration.js";
import { triggerMemberListSchema } from "./triggerMembers.js";
import { triggerRealLiteral } from "./triggerNumber.js";
import {
  conditionalGroupPath,
  triggerAncestors,
  triggerChildPath,
  triggerSection,
} from "./triggerPaths.js";
import type { LiveTriggers } from "./triggers.js";

export const triggerTargetSchema = z
  .object({ archive: z.string().min(1).max(4096), windowId: z.string().regex(/^\d+$/) })
  .strict();
export const triggerTreeSchema = triggerTargetSchema
  .extend({
    source: z.enum(["map", "dependencies"]).optional(),
    query: z.string().trim().min(1).max(128).optional(),
    offset: z.number().int().min(0).max(8192).default(0),
    limit: z.number().int().min(1).max(128).default(128),
    expectedFingerprint: z.string().regex(/^\d+$/).optional(),
  })
  .strict();
export const triggerPrepareSchema = triggerTargetSchema
  .extend({
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(
        (value) => Array.from(value).every((c) => c.charCodeAt(0) >= 32 && c !== "*"),
        "Control characters and asterisks are not permitted",
      ),
    planFile: z.string().min(1).max(4096).optional(),
    plan: z.union([triggerPlanSchema, z.array(triggerPlanSchema).min(1).max(100)]).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.planFile === undefined) === (value.plan === undefined))
      ctx.addIssue({ code: "custom", message: "Provide exactly one of planFile or plan" });
  });
export const triggerCreateSchema = triggerTargetSchema
  .extend({
    name: triggerPrepareSchema.shape.name,
    groupHistory: z.boolean().default(false),
    plan: triggerPrepareSchema.shape.plan,
    trigger: z
      .object({
        name: triggerPlanSchema.shape.create.unwrap().shape.identifier,
        folder: triggerPlanSchema.shape.create.unwrap().shape.folder,
        events: z.array(guiCallBodySchema).max(100).default([]),
        conditions: z.array(guiCallBodySchema).max(100).default([]),
        actions: z.array(guiCallBodySchema).max(100).default([]),
      })
      .strict()
      .refine(
        ({ events, conditions, actions }) =>
          events.length + conditions.length + actions.length <= 100,
        "A trigger supports up to 100 top-level calls",
      )
      .optional(),
    definitions: triggerPlanSchema.shape.functions.removeDefault().min(1).optional(),
  })
  .strict()
  .refine(
    ({ plan, trigger, definitions }) => (plan !== undefined) !== !!(trigger || definitions),
    "Provide either plan or trigger and/or definitions",
  );
export const triggerCatalogSchema = triggerTargetSchema
  .extend({ references: liveCatalogReferences, includeMissing: z.boolean().optional() })
  .strict();
export const triggerVerifySchema = triggerTargetSchema
  .extend({ name: triggerPrepareSchema.shape.name, expectedFile: z.string().min(1).max(4096) })
  .strict();
export const triggerRenameSchema = triggerTargetSchema
  .extend({
    path: z
      .string()
      .min(1)
      .max(1024)
      .refine(
        (value) =>
          value.split("/").length <= 16 && value.split("/").every((part) => part.trim().length > 0),
      ),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32 && c !== "*" && c !== "/")),
  })
  .strict();
export const triggerUsageSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    expectedTreeHash: triggerTreeSchema.shape.expectedFingerprint,
    member: z
      .object({
        view: triggerMemberListSchema.shape.kind,
        name: triggerDeclarationSchema.shape.member.unwrap(),
        expectedDetailHash: triggerTreeSchema.shape.expectedFingerprint,
      })
      .strict()
      .optional(),
    offset: z.number().int().min(0).max(200000).default(0),
  })
  .strict();
export const triggerDeclarationDeleteSchema = triggerUsageSchema
  .omit({ offset: true, member: true })
  .extend({
    expectedTreeHash: triggerTreeSchema.shape.expectedFingerprint.unwrap(),
  })
  .strict();
export const triggerStartupInspectSchema = triggerTargetSchema
  .extend({
    offset: triggerUsageSchema.shape.offset,
    includeNested: z.boolean().default(false),
  })
  .strict();
export const triggerUsageLookupSchema = triggerUsageSchema
  .extend({
    path: triggerUsageSchema.shape.path.optional(),
    query: triggerTreeSchema.shape.query,
    source: triggerTreeSchema.shape.source,
  })
  .refine(
    (a) => (a.path === undefined) !== (a.query === undefined),
    "Supply one declaration path or name query",
  )
  .refine(
    (a) => !a.member || (a.source !== "dependencies" && a.path !== undefined),
    "Member lookup requires its exact map owner path",
  );
export const usageTable = z.object({
  count: z.number().int().min(0).max(200000),
  headers: z.array(z.string()).max(16),
  rows: z.array(z.array(z.string()).max(16)).max(16),
});
export const nativeTriggerUsage = z.object({
  selection: usageTable,
  uses: usageTable,
  state: z.string().min(1),
  usageWindowId: z.string().regex(/^\d+$/),
  mapMutation: z.literal(false),
});
export const triggerHintSchema = triggerTargetSchema
  .extend({ path: triggerRenameSchema.shape.path })
  .strict();
export const triggerLocalizedTextSchema = triggerHintSchema.extend({
  key: z.string().regex(/^Param\/Value\/(?:lib_(?:[0-9A-F]{8}|\d{1,8})_)?[0-9A-F]{8}$/),
  locale: z.string().regex(/^[a-z]{2}[A-Z]{2}$/),
});
export const localizedValue = z
  .string()
  .max(499)
  // eslint-disable-next-line no-control-regex -- reject control characters in localized text
  .refine((value) => !/[\x00-\x1f\x7f]/.test(value), "Use single-line Text");
export const triggerLocalizedTextSetSchema = triggerLocalizedTextSchema.extend({
  text: localizedValue,
  expectedLocalizedTextHash: z.string().regex(/^\d+$/),
});
export const nativeLocalizedText = z.object({
  status: z.enum(["read", "submitted", "unchanged"]),
  key: triggerLocalizedTextSchema.shape.key,
  locale: triggerLocalizedTextSchema.shape.locale,
  text: localizedValue,
  previousText: localizedValue,
  textFingerprint: z.string().regex(/^\d+$/),
  nativeHistoryUnchanged: z.literal(true),
});
export const triggerStateSchema = triggerHintSchema;
export const triggerStateSetSchema = triggerStateSchema
  .extend({
    expectedStateHash: z.string().regex(/^\d+$/),
    field: z.enum(["enabled", "initially_on"]),
    value: z.boolean(),
  })
  .strict();
export const nativeTriggerState = z.object({
  stateFingerprint: z.string().regex(/^\d+$/),
  enabled: z.boolean(),
  initiallyOn: z.boolean(),
  enabledAvailable: z.boolean(),
  initiallyOnAvailable: z.boolean(),
});
export const triggerHintSetSchema = triggerHintSchema
  .extend({
    expectedHintHash: z.string().regex(/^\d+$/),
    text: z
      .string()
      .max(499)
      // eslint-disable-next-line no-control-regex -- reject control characters in hints
      .refine((value) => !/[\x00-\x1f\x7f]/.test(value), "Use one line of Hint Text"),
  })
  .strict();
export const triggerGrammarSchema = triggerHintSchema;
export const triggerGrammarSetTarget = triggerGrammarSchema.extend({
  expectedGrammarHash: z.string().regex(/^\d+$/),
});
export const triggerGrammarSetSchema = z.discriminatedUnion("useDefault", [
  triggerGrammarSetTarget.extend({ useDefault: z.literal(true) }).strict(),
  triggerGrammarSetTarget
    .extend({ useDefault: z.literal(false), text: triggerHintSetSchema.shape.text.min(1) })
    .strict(),
]);
export const nativeTriggerGrammar = z.object({
  text: z.string(),
  nativeLabel: z.string(),
  grammarFingerprint: z.string().regex(/^\d+$/),
  useDefault: z.boolean(),
});
export const triggerCustomScriptSchema = triggerHintSchema;
export const triggerCustomScriptSetSchema = triggerCustomScriptSchema
  .extend({
    expectedScriptHash: z.string().regex(/^\d+:\d+$/),
    code: z
      .string()
      .max(8192)
      // eslint-disable-next-line no-control-regex -- allow line breaks and tabs in Galaxy source
      .refine((value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value), "Use Galaxy source text")
      .optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => value.code !== undefined || value.enabled !== undefined,
    "Supply code, enabled or both",
  );
export const nativeScriptMode = z.object({
  enabled: z.boolean(),
  fingerprint: z.string().regex(/^\d+$/),
});
export const nativeScriptCode = z.object({
  code: z.string().max(8192),
  fingerprint: z.string().regex(/^\d+$/),
  modified: z.boolean(),
});
export const nativeTriggerHint = z.object({
  text: z.string(),
  nativeLabel: z.string(),
  hintFingerprint: z.string().regex(/^\d+$/),
});
export const triggerAppendActionSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: z.string().regex(/^\d+$/).optional(),
    action: z.enum([
      "skip_remaining",
      "wait",
      "builtin_default",
      "definition_default",
      "gather_workers",
    ]),
    origin: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => [...v].every((c) => c.charCodeAt(0) >= 32))
      .optional(),
    seconds: triggerRealLiteral.min(0).max(3600).optional(),
    actionName: z.string().trim().min(1).max(100).optional(),
    category: z.string().trim().max(100).optional(),
    useDefaults: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.groupPath?.length && !value.expectedDetailHash)
      ctx.addIssue({ code: "custom", message: "Nested insertion requires expectedDetailHash" });
    if ((value.action === "wait") !== (value.seconds !== undefined))
      ctx.addIssue({
        code: "custom",
        message: "wait requires seconds; skip_remaining must omit seconds",
      });
    if (value.action === "builtin_default" || value.action === "definition_default") {
      if (
        !value.actionName ||
        value.useDefaults !== true ||
        value.actionName.toLowerCase() === "custom script"
      )
        ctx.addIssue({
          code: "custom",
          message: "builtin_default requires a non-script actionName and useDefaults=true",
        });
      if ((value.action === "definition_default") !== (value.origin !== undefined))
        ctx.addIssue({
          code: "custom",
          message:
            "definition_default requires the exact native origin; builtin_default uses Built-In.",
        });
    } else if (
      value.actionName !== undefined ||
      value.category !== undefined ||
      value.useDefaults !== undefined ||
      value.origin !== undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "actionName, category and useDefaults are for builtin_default only",
      });
  });
export const triggerSetWaitSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    actionIndex: z.number().int().min(1).max(8192),
    expectedDetailHash: z.string().regex(/^\d+$/),
    seconds: triggerRealLiteral.min(0).max(3600),
  })
  .strict();
export const triggerAppendEventSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    event: z.enum(["periodic", "builtin_default", "definition_default"]).default("builtin_default"),
    eventName: z.string().trim().min(1).max(100).optional(),
    category: z.string().trim().max(100).optional(),
    origin: triggerAppendActionSchema.shape.origin,
    useDefaults: z.boolean().optional(),
    seconds: triggerRealLiteral.min(0.01).max(3600).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.event === "periodic") {
      if (
        value.seconds === undefined ||
        value.eventName !== undefined ||
        value.category !== undefined ||
        value.origin !== undefined ||
        value.useDefaults !== undefined
      )
        ctx.addIssue({
          code: "custom",
          message: "periodic requires seconds and does not accept default-event fields",
        });
    } else {
      if (!value.eventName || value.useDefaults !== true || value.seconds !== undefined)
        ctx.addIssue({
          code: "custom",
          message:
            "Default event insertion requires eventName and useDefaults=true and omits seconds",
        });
      if ((value.event === "definition_default") !== (value.origin !== undefined))
        ctx.addIssue({
          code: "custom",
          message:
            "definition_default requires the exact native origin; builtin_default uses Built-In",
        });
    }
  });
export const triggerAppendConditionSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    section: z.enum(["actions", "conditions"]).default("conditions"),
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: z.string().regex(/^\d+$/).optional(),
    conditionName: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(100).optional(),
    origin: triggerAppendActionSchema.shape.origin,
    useDefaults: z.literal(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.groupPath?.length && !value.expectedDetailHash)
      ctx.addIssue({ code: "custom", message: "Nested insertion requires expectedDetailHash" });
  });
export const triggerPickerTitle = {
  action: "Action",
  event: "Event",
  condition: "Configure Condition",
} as const;
export type TriggerPickerKind = keyof typeof triggerPickerTitle;
export const triggerPickerSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    kind: z.enum(["action", "event", "condition"]),
    section: triggerAppendConditionSchema.shape.section.unwrap().optional(),
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: triggerAppendConditionSchema.shape.expectedDetailHash,
    offset: z.number().int().min(0).max(10000).default(0),
    query: z
      .string()
      .trim()
      .max(120)
      .refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32))
      .default(""),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.groupPath?.length && !value.expectedDetailHash)
      ctx.addIssue({
        code: "custom",
        message: "Nested picker inspection requires expectedDetailHash",
      });
    if (
      (value.kind !== "condition" && value.section !== undefined) ||
      (value.kind === "condition" && value.section === "actions" && !value.groupPath?.length) ||
      (value.kind === "event" && value.groupPath?.length)
    )
      ctx.addIssue({ code: "custom", message: "Picker kind and target group must match" });
  });
export const triggerPickerPage = z.object({
  items: z.array(z.object({ name: z.string(), category: z.string(), origin: z.string() })).max(32),
  total: z.number().int().min(0).max(10000),
  nextOffset: z.number().int().min(1).max(10000).nullable(),
});
export const triggerSetPeriodicSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    eventIndex: z.number().int().min(1).max(8192),
    expectedDetailHash: z.string().regex(/^\d+$/),
    seconds: triggerRealLiteral.min(0.01).max(3600),
  })
  .strict();
export const triggerDetailsSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    section: triggerSection.default("actions"),
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: z.string().regex(/^\d+$/).optional(),
    offset: z.number().int().min(0).max(8192).default(0),
    limit: z.number().int().min(1).max(32).default(16),
    includeDetail: z.boolean().default(false),
    includeEnabled: z.boolean().default(false),
  })
  .strict();
export const triggerParametersSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    section: triggerSection,
    groupPath: triggerChildPath.optional(),
    parameterPath: triggerChildPath.optional(),
    itemIndex: z.number().int().min(1).max(8192),
    expectedDetailHash: z.string().regex(/^\d+$/),
    offset: z.number().int().min(0).max(8192).default(0),
    limit: z.number().int().min(1).max(32).default(16),
  })
  .strict();
export const triggerLocalizedTextKeySchema = triggerParametersSchema.extend({
  parameterIndex: z.number().int().min(1).max(8192),
  expectedParameterHash: z.string().regex(/^\d+$/),
});

export const triggerGraphTarget = triggerParametersSchema.omit({
  parameterPath: true,
  offset: true,
  limit: true,
});
export const triggerGraphEditSchema = triggerGraphTarget
  .extend({ operation: z.enum(["delete", "up", "down", "enable", "disable"]) })
  .strict()
  .refine(
    (a) =>
      !a.groupPath?.length ||
      (a.operation !== "enable" && a.operation !== "disable") ||
      conditionalGroupPath(a.section, a.groupPath),
    "LIVE_TRIGGER_FLAG_BRANCH_REQUIRED",
  );
export const triggerMoveSchema = triggerGraphTarget
  .extend({
    destinationSection: triggerSection.default("actions"),
    destinationGroupPath: triggerChildPath.optional(),
    afterIndex: z.number().int().min(0).max(8192).optional(),
  })
  .strict();
export const triggerMoveRecoverySchema = triggerTargetSchema
  .extend({ pendingId: z.string().uuid(), action: z.enum(["finish", "cancel"]).default("finish") })
  .strict();
export const bindingDisplayName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(
    (value) => [...value].every((c) => c.charCodeAt(0) >= 32),
    "Control characters are not allowed in native displayed names",
  );
export const bindingFields = {
  source: z.enum(["variable", "function", "preset", "value", "parameter"]),
  type: bindingDisplayName.optional(),
};
export const triggerBindingOptionsSchema = triggerParametersSchema
  .extend({
    ...bindingFields,
    source: z.enum(["variable", "function", "preset", "parameter"]),
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    offset: z.number().int().min(0).max(10000).default(0),
    query: bindingDisplayName.optional(),
  })
  .strict();
export const triggerBindSchema = triggerParametersSchema
  .extend({
    ...bindingFields,
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    name: bindingDisplayName.optional(),
    origin: bindingDisplayName.optional(),
    value: z
      .union([
        z.number().finite().min(-2147483648).max(2147483647),
        z.boolean(),
        triggerStringValue,
      ])
      .optional(),
    literalType: z.literal("Text").optional(),
    allowTypeReset: z.literal(true).optional(),
  })
  .strict()
  .superRefine((args, ctx) => {
    if (
      args.source === "value"
        ? args.value === undefined || args.name !== undefined || args.origin !== undefined
        : !args.name || args.value !== undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "value source requires only value; other sources require name and optional origin",
      });
    if (args.literalType && (args.source !== "value" || typeof args.value !== "string"))
      ctx.addIssue({
        code: "custom",
        message: "A localized Text literal requires source=value and a string value",
      });
    if (args.type && !args.allowTypeReset)
      ctx.addIssue({
        code: "custom",
        message:
          "Changing the native type requires allowTypeReset=true and may reset dependent parameters",
      });
  });
export const triggerSetRealSchema = triggerParametersSchema
  .extend({
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    value: triggerRealLiteral.min(-3600).max(3600),
  })
  .strict();
export const triggerSetIntegerSchema = triggerParametersSchema
  .extend({
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    value: z.number().int().min(-2147483648).max(2147483647),
  })
  .strict();
export const triggerSetUnitSchema = triggerParametersSchema
  .extend({
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    unitName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32)),
  })
  .strict();
export const triggerSetPointSchema = triggerParametersSchema
  .extend({
    parameterIndex: z.number().int().min(1).max(8192),
    expectedParameterHash: z.string().regex(/^\d+$/),
    pointName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32)),
  })
  .strict();
export const triggerSetRegionSchema = triggerSetPointSchema
  .omit({ pointName: true })
  .extend({
    regionName: triggerSetPointSchema.shape.pointName,
  })
  .strict();
export const triggerSetTriggerSchema = triggerSetRegionSchema
  .omit({ regionName: true })
  .extend({ triggerName: triggerSetUnitSchema.shape.unitName })
  .strict();
export const triggerSetCameraSchema = triggerSetRegionSchema
  .omit({ regionName: true })
  .extend({ cameraName: triggerSetUnitSchema.shape.unitName })
  .strict();
export const triggerSetPlacedUnitSchema = triggerSetRegionSchema
  .omit({ regionName: true })
  .extend({
    unitType: triggerSetUnitSchema.shape.unitName,
    placedName: triggerStringValue.max(80).default(""),
    owner: z.number().int().min(0).max(15),
    x: z.number().min(0).max(4096).multipleOf(0.01),
    y: z.number().min(0).max(4096).multipleOf(0.01),
  })
  .strict();
export const triggerSetGameLinkSchema = triggerParametersSchema
  .extend({
    parameterIndex: triggerSetUnitSchema.shape.parameterIndex,
    expectedParameterHash: triggerSetUnitSchema.shape.expectedParameterHash,
    domain: triggerGameLinkDomain,
    gameLinkName: triggerSetUnitSchema.shape.unitName,
  })
  .strict();
export const treeSchema = z.object({
  id: z.number(),
  count: z.number(),
  fingerprint: z.string(),
  truncated: z.boolean(),
  items: z.array(z.object({ handle: z.string(), text: z.string() })),
});
export const rootsSchema = z.object({ trees: z.array(treeSchema) });
export type Target = z.infer<typeof triggerTargetSchema>;
export interface WorkerOrder {
  path: string;
  groupPath?: number[];
  regionName?: string;
  player: number;
}
export const workerActionName = "Order Workers to Gather Nearby Resources";

export function workerCaptionMatches(text: string, player: number, regionName?: string) {
  return (
    /^Unit\s*-\s*(.*)$/.exec(text)?.[1] ===
    `Order workers in ${regionName ?? "(Entire map)"} owned by player ${player} to gather nearby resources`
  );
}

export function workerParametersMatch(
  root: string,
  rows: { text: string; hasChildren: boolean }[],
  player: number,
  regionName?: string,
) {
  return (
    root === workerActionName &&
    rows.length === 2 &&
    rows[0].text === "Region: " + (regionName ?? "Entire Map") &&
    rows[1].text === "Player: " + player &&
    rows.every((row) => !row.hasChildren)
  );
}
export type Tree = z.infer<typeof treeSchema>;
export const fullTreeSchema = z.object({
  id: z.number(),
  count: z.number(),
  fingerprint: z.string(),
  truncated: z.boolean(),
  items: z.array(
    z.object({
      handle: z.string(),
      parent: z.string(),
      depth: z.number(),
      text: z.string(),
      stateImage: z.number().int().min(0).max(15).optional(),
    }),
  ),
});
export type FullTree = z.infer<typeof fullTreeSchema>;
export function canonicalTree(tree: FullTree) {
  // Compare topology by item index; native handles can change after a setter.
  const indices = new Map(tree.items.map((item, index) => [item.handle, index]));
  return tree.items.map((item) => ({
    parent: item.parent === "0" ? -1 : indices.get(item.parent),
    depth: item.depth,
    text: item.text,
    stateImage: item.stateImage ?? 0,
  }));
}
export function detailPreserved(before: FullTree, after: FullTree, changedHandle: string) {
  const changedAncestors = triggerAncestors(before.items, changedHandle);
  const old = canonicalTree(before),
    current = canonicalTree(after);
  return (
    current.length === old.length &&
    old.every((item, index) => {
      const now = current[index];
      return (
        now.parent === item.parent &&
        now.depth === item.depth &&
        now.stateImage === item.stateImage &&
        ((item.parent !== -1 && changedAncestors.has(before.items[index].handle)) ||
          now.text === item.text)
      );
    })
  );
}
export interface PreparedLibrary {
  catalog?: { identities: GuiCatalogIdentity[]; revision: string };
  target: Target;
  window: EditorWindow;
  archiveSha256: string;
  roots: Tree;
  source: string;
  name: string;
  root: string;
  expires: number;
  nativeProfile: unknown;
}
export type TriggerGraph = Awaited<ReturnType<LiveTriggers["snapshot"]>>["graph"];
export interface TriggerLibraryHistoryCapture {
  name: string;
  target: Target;
  window: EditorWindow;
  sha256: string;
  before: TriggerGraph;
  after: TriggerGraph;
  restore(token: string): Promise<void>;
}
export const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
export const label = (text: string) => text.replace(/\*$/, "");
export const guiTypeSuffix = (text: string) => label(text).match(/( <[^<>\r\n]+>)$/)?.[1] ?? "";
export function toolValue(raw: unknown) {
  const envelope = z
    .object({
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
      isError: z.boolean().optional(),
    })
    .parse(raw);
  const value = JSON.parse(envelope.content.find((c) => c.type === "text")?.text ?? "null");
  if (envelope.isError || !value || typeof value !== "object")
    throw Error("LIVE_TRIGGER_GENERATOR_FAILED");
  return value as Record<string, unknown>;
}
