// Operate on the original Trigger Editor tree and dialogs. Read the current owner and selected
// pane before applying a guarded native change.

import { currentDocumentMatches } from "./documentIdentity.js";
import { liveFileDigest } from "./identity.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import * as z from "zod/v4";
import type { Workspace } from "../../core/workspace.js";
import { type EditorWindow } from "./desktop.js";
import { NativeMemoryTimeout, WindowsMemoryDesktop, type MemoryDesktop } from "./memoryDesktop.js";
import { withEditorLease } from "./editorLease.js";
import type { LiveRuntimeFactory } from "./runtime.js";
import { ComponentTransfer } from "./componentTransfer.js";
import { createTriggerLibrary, libraryLimit, triggerLibrarySignature } from "./triggerLibrary.js";
import { guiCallBodySchema, triggerPlanSchema } from "../trigger/schemas.js";
import { nativeGuiProfile } from "../trigger/nativeProfile.js";
import type { StartupTriggerFlags } from "./triggerStartup.js";
import { startupBody, startupMapResolver } from "./triggerStartupInspection.js";
import { directoryManifest, readArchiveEntry } from "../../archive/archiveAdapter.js";
import { configureLiveWait, configureLivePeriodic } from "./triggerWait.js";
import { editLiteralNumber, triggerRealLiteral } from "./triggerNumber.js";
import { editParameterBinding, triggerStringMatches, triggerStringValue } from "./triggerBinding.js";
import {
  createTriggerMember,
  expectedMemberRemoval,
  selectMemberGroup,
  listTriggerMembers,
  verifyTriggerMember,
  triggerMemberCreateSchema,
  triggerMemberDeleteSchema,
  triggerMemberListSchema,
  triggerMemberVerifySchema,
} from "./triggerMembers.js";
import {
  readDeclaration,
  declarationName,
  declarationPath,
  setDeclaration,
  newDeclaration,
  renameDeclaration,
  triggerDeclarationSchema,
  triggerDeclarationSetSchema,
  triggerNewDeclarationSchema,
  triggerDeclarationRenameSchema,
  type DeclarationContext,
} from "./triggerDeclaration.js";
import {
  editLiteralChoice,
  triggerGameLinkDomain,
  triggerNamedChoices,
  type ChoiceDialogRequest,
  type TriggerChoiceKind,
} from "./triggerChoice.js";
import type { Graph } from "./triggerPatchGraph.js";
import { readTriggerTreePage, readTriggerTreePages, searchTriggerTree, triggerTreeIds } from "./triggerTreePages.js";
import { readOwnedTriggerDialog, resolveEditorModuleContext, resolveTriggerContext } from "./triggerContext.js";
import { collectGuiValues } from "../trigger/authoring.js";
import type { GuiCatalogIdentity } from "../trigger/catalogContext.js";
import { captureTriggerCatalog, liveCatalogReferences } from "./triggerCatalog.js";
import {
  triggerChildPath,
  triggerSection,
  conditionalGroupPath,
  triggerFlagGroups,
  type RowFlagScope,
  triggerSectionLabel,
  triggerItemAtPath,
  triggerChildren,
  triggerAncestors,
  verifyTriggerInsertion,
  assertTriggerContainer,
  triggerNestedFields,
  verifyGraphEdit,
  verifyParameterRebind,
  expectedGraphTransfer,
  structuralTree,
} from "./triggerPaths.js";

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
    trigger: z.object({
      name: triggerPlanSchema.shape.create.unwrap().shape.identifier,
      folder: triggerPlanSchema.shape.create.unwrap().shape.folder,
      events: z.array(guiCallBodySchema).max(100).default([]),
      conditions: z.array(guiCallBodySchema).max(100).default([]),
      actions: z.array(guiCallBodySchema).max(100).default([]),
    }).strict().refine(
      ({ events, conditions, actions }) => events.length + conditions.length + actions.length <= 100,
      "A trigger supports up to 100 top-level calls",
    ).optional(),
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
    member: z.object({
      view: triggerMemberListSchema.shape.kind,
      name: triggerDeclarationSchema.shape.member.unwrap(),
      expectedDetailHash: triggerTreeSchema.shape.expectedFingerprint,
    }).strict().optional(),
    offset: z.number().int().min(0).max(200000).default(0),
  })
  .strict();
export const triggerDeclarationDeleteSchema = triggerUsageSchema.omit({ offset: true, member: true }).extend({
  expectedTreeHash: triggerTreeSchema.shape.expectedFingerprint.unwrap(),
}).strict();
export const triggerStartupInspectSchema = triggerTargetSchema.extend({
  offset: triggerUsageSchema.shape.offset, includeNested: z.boolean().default(false),
}).strict();
export const triggerUsageLookupSchema = triggerUsageSchema.extend({
  path: triggerUsageSchema.shape.path.optional(),
  query: triggerTreeSchema.shape.query,
  source: triggerTreeSchema.shape.source,
}).refine(a => (a.path === undefined) !== (a.query === undefined), "Supply one declaration path or name query")
  .refine(a => !a.member || (a.source !== "dependencies" && a.path !== undefined), "Member lookup requires its exact map owner path");
const usageTable = z.object({
  count: z.number().int().min(0).max(200000),
  headers: z.array(z.string()).max(16),
  rows: z.array(z.array(z.string()).max(16)).max(16),
});
const nativeTriggerUsage = z.object({
  selection: usageTable,
  uses: usageTable,
  state: z.string().min(1),
  usageWindowId: z.string().regex(/^\d+$/),
  mapMutation: z.literal(false),
});
export const triggerHintSchema = triggerTargetSchema.extend({ path: triggerRenameSchema.shape.path }).strict();
export const triggerLocalizedTextSchema = triggerHintSchema.extend({
  key: z.string().regex(/^Param\/Value\/(?:lib_(?:[0-9A-F]{8}|\d{1,8})_)?[0-9A-F]{8}$/),
  locale: z.string().regex(/^[a-z]{2}[A-Z]{2}$/),
});
// eslint-disable-next-line no-control-regex -- reject control characters in localized text
const localizedValue = z.string().max(499).refine(value => !/[\x00-\x1f\x7f]/.test(value), "Use single-line Text");
export const triggerLocalizedTextSetSchema = triggerLocalizedTextSchema.extend({
  text: localizedValue,
  expectedLocalizedTextHash: z.string().regex(/^\d+$/),
});
const nativeLocalizedText = z.object({
  status: z.enum(["read", "submitted", "unchanged"]),
  key: triggerLocalizedTextSchema.shape.key,
  locale: triggerLocalizedTextSchema.shape.locale,
  text: localizedValue,
  previousText: localizedValue,
  textFingerprint: z.string().regex(/^\d+$/),
  nativeHistoryUnchanged: z.literal(true),
});
export const triggerStateSchema = triggerHintSchema;
export const triggerStateSetSchema = triggerStateSchema.extend({
  expectedStateHash: z.string().regex(/^\d+$/),
  field: z.enum(["enabled", "initially_on"]),
  value: z.boolean(),
}).strict();
const nativeTriggerState = z.object({
  stateFingerprint: z.string().regex(/^\d+$/),
  enabled: z.boolean(),
  initiallyOn: z.boolean(),
  enabledAvailable: z.boolean(),
  initiallyOnAvailable: z.boolean(),
});
export const triggerHintSetSchema = triggerHintSchema.extend({
  expectedHintHash: z.string().regex(/^\d+$/),
  // eslint-disable-next-line no-control-regex -- reject control characters in hints
  text: z.string().max(499).refine((value) => !/[\x00-\x1f\x7f]/.test(value), "Use one line of Hint Text"),
}).strict();
export const triggerGrammarSchema = triggerHintSchema;
const triggerGrammarSetTarget = triggerGrammarSchema.extend({
  expectedGrammarHash: z.string().regex(/^\d+$/),
});
export const triggerGrammarSetSchema = z.discriminatedUnion("useDefault", [
  triggerGrammarSetTarget.extend({ useDefault: z.literal(true) }).strict(),
  triggerGrammarSetTarget.extend({ useDefault: z.literal(false), text: triggerHintSetSchema.shape.text.min(1) }).strict(),
]);
const nativeTriggerGrammar = z.object({
  text: z.string(), nativeLabel: z.string(), grammarFingerprint: z.string().regex(/^\d+$/), useDefault: z.boolean(),
});
export const triggerCustomScriptSchema = triggerHintSchema;
export const triggerCustomScriptSetSchema = triggerCustomScriptSchema.extend({
  expectedScriptHash: z.string().regex(/^\d+:\d+$/),
  // eslint-disable-next-line no-control-regex -- allow line breaks and tabs in Galaxy source
  code: z.string().max(8192).refine((value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value), "Use Galaxy source text").optional(),
  enabled: z.boolean().optional(),
}).strict().refine((value) => value.code !== undefined || value.enabled !== undefined, "Supply code, enabled or both");
const nativeScriptMode = z.object({ enabled: z.boolean(), fingerprint: z.string().regex(/^\d+$/) });
const nativeScriptCode = z.object({ code: z.string().max(8192), fingerprint: z.string().regex(/^\d+$/), modified: z.boolean() });
const nativeTriggerHint = z.object({
  text: z.string(), nativeLabel: z.string(), hintFingerprint: z.string().regex(/^\d+$/),
});
export const triggerAppendActionSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: z.string().regex(/^\d+$/).optional(),
    action: z.enum(["skip_remaining", "wait", "builtin_default", "definition_default", "gather_workers"]),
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
        ctx.addIssue({ code: "custom", message: "Default event insertion requires eventName and useDefaults=true and omits seconds" });
      if ((value.event === "definition_default") !== (value.origin !== undefined))
        ctx.addIssue({ code: "custom", message: "definition_default requires the exact native origin; builtin_default uses Built-In" });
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
const triggerPickerTitle = { action: "Action", event: "Event", condition: "Configure Condition" } as const;
type TriggerPickerKind = keyof typeof triggerPickerTitle;
export const triggerPickerSchema = triggerTargetSchema
  .extend({
    path: triggerRenameSchema.shape.path,
    kind: z.enum(["action", "event", "condition"]),
    section: triggerAppendConditionSchema.shape.section.unwrap().optional(),
    groupPath: triggerChildPath.optional(),
    expectedDetailHash: triggerAppendConditionSchema.shape.expectedDetailHash,
    offset: z.number().int().min(0).max(10000).default(0),
    query: z.string().trim().max(120).refine((value) => [...value].every((c) => c.charCodeAt(0) >= 32)).default(""),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.groupPath?.length && !value.expectedDetailHash)
      ctx.addIssue({ code: "custom", message: "Nested picker inspection requires expectedDetailHash" });
    if ((value.kind !== "condition" && value.section !== undefined) ||
        (value.kind === "condition" && value.section === "actions" && !value.groupPath?.length) ||
        (value.kind === "event" && value.groupPath?.length))
      ctx.addIssue({ code: "custom", message: "Picker kind and target group must match" });
  });
const triggerPickerPage = z.object({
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

const triggerGraphTarget = triggerParametersSchema.omit({ parameterPath: true, offset: true, limit: true });
export const triggerGraphEditSchema = triggerGraphTarget
  .extend({ operation: z.enum(["delete", "up", "down", "enable", "disable"]) })
  .strict().refine(a => !a.groupPath?.length || (a.operation !== "enable" && a.operation !== "disable") ||
    conditionalGroupPath(a.section, a.groupPath), "LIVE_TRIGGER_FLAG_BRANCH_REQUIRED");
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
const bindingDisplayName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(
    (value) => [...value].every((c) => c.charCodeAt(0) >= 32),
    "Control characters are not allowed in native displayed names",
  );
const bindingFields = {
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
    value: z.union([z.number().finite().min(-2147483648).max(2147483647), z.boolean(), triggerStringValue]).optional(),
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
      ctx.addIssue({ code: "custom", message: "A localized Text literal requires source=value and a string value" });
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
export const triggerSetRegionSchema = triggerSetPointSchema.omit({ pointName: true }).extend({
  regionName: triggerSetPointSchema.shape.pointName,
}).strict();
export const triggerSetTriggerSchema = triggerSetRegionSchema.omit({ regionName: true })
  .extend({ triggerName: triggerSetUnitSchema.shape.unitName }).strict();
export const triggerSetCameraSchema = triggerSetRegionSchema.omit({ regionName: true })
  .extend({ cameraName: triggerSetUnitSchema.shape.unitName }).strict();
export const triggerSetPlacedUnitSchema = triggerSetRegionSchema.omit({ regionName: true }).extend({
  unitType: triggerSetUnitSchema.shape.unitName,
  placedName: triggerStringValue.max(80).default(""),
  owner: z.number().int().min(0).max(15),
  x: z.number().min(0).max(4096).multipleOf(0.01),
  y: z.number().min(0).max(4096).multipleOf(0.01),
}).strict();
export const triggerSetGameLinkSchema = triggerParametersSchema
  .extend({
    parameterIndex: triggerSetUnitSchema.shape.parameterIndex,
    expectedParameterHash: triggerSetUnitSchema.shape.expectedParameterHash,
    domain: triggerGameLinkDomain,
    gameLinkName: triggerSetUnitSchema.shape.unitName,
  })
  .strict();
const treeSchema = z.object({
  id: z.number(),
  count: z.number(),
  fingerprint: z.string(),
  truncated: z.boolean(),
  items: z.array(z.object({ handle: z.string(), text: z.string() })),
});
const rootsSchema = z.object({ trees: z.array(treeSchema) });
type Target = z.infer<typeof triggerTargetSchema>;
interface WorkerOrder {
  path: string;
  groupPath?: number[];
  regionName?: string;
  player: number;
}
const workerActionName = "Order Workers to Gather Nearby Resources";

function workerCaptionMatches(text: string, player: number, regionName?: string) {
  return /^Unit\s*-\s*(.*)$/.exec(text)?.[1] ===
    `Order workers in ${regionName ?? "(Entire map)"} owned by player ${player} to gather nearby resources`;
}

function workerParametersMatch(root: string, rows: { text: string; hasChildren: boolean }[], player: number, regionName?: string) {
  return root === workerActionName && rows.length === 2 &&
    rows[0].text === "Region: " + (regionName ?? "Entire Map") && rows[1].text === "Player: " + player &&
    rows.every(row => !row.hasChildren);
}
type Tree = z.infer<typeof treeSchema>;
const fullTreeSchema = z.object({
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
type FullTree = z.infer<typeof fullTreeSchema>;
function canonicalTree(tree: FullTree) {
  // Compare topology by item index; native handles can change after a setter.
  const indices = new Map(tree.items.map((item, index) => [item.handle, index]));
  return tree.items.map((item) => ({
    parent: item.parent === "0" ? -1 : indices.get(item.parent),
    depth: item.depth,
    text: item.text,
    stateImage: item.stateImage ?? 0,
  }));
}
function detailPreserved(before: FullTree, after: FullTree, changedHandle: string) {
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
interface PreparedLibrary {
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
type TriggerGraph = Awaited<ReturnType<LiveTriggers["snapshot"]>>["graph"];
export interface TriggerLibraryHistoryCapture {
  name: string;
  target: Target;
  window: EditorWindow;
  sha256: string;
  before: TriggerGraph;
  after: TriggerGraph;
  restore(token: string): Promise<void>;
}
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const label = (text: string) => text.replace(/\*$/, "");
const guiTypeSuffix = (text: string) => label(text).match(/( <[^<>\r\n]+>)$/)?.[1] ?? "";
function toolValue(raw: unknown) {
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

/** Add a self-contained GUI library through the current document's original importer.
 * Existing map graphs are never exported to another map or replaced offline.
 */
export class LiveTriggers {
  busy = false;
  private closed = false;
  private pending?: Promise<unknown>;
  private readonly plans = new Map<string, PreparedLibrary>();
  private dependencyTree?: { window: EditorWindow; tree: FullTree };
  constructor(
    private readonly workspace: Workspace,
    private readonly factory: () => LiveRuntimeFactory | undefined,
    private readonly desktop: MemoryDesktop = new WindowsMemoryDesktop(),
    private readonly blocked = () => false,
    private readonly pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {}
  capabilities() {
    return {
      backend: "original_trigger_library_import",
      tools: [
        "live.trigger.inspect",
        "live.trigger.prepare",
        "live.trigger.create",
        "live.trigger.income",
        "live.trigger.catalog",
        "live.trigger.apply",
        "live.trigger.verify",
        "live.trigger.release",
        "live.trigger.tree",
        "live.trigger.usage",
        "live.trigger.state",
        "live.trigger.state_set",
        "live.trigger.declaration_delete",
        "live.trigger.hint",
        "live.trigger.hint_set",
        "live.trigger.grammar",
        "live.trigger.grammar_set",
        "live.trigger.custom_script",
        "live.trigger.custom_script_set",
        "live.trigger.rename",
        "live.trigger.append_action",
        "live.trigger.details",
        "live.trigger.set_wait",
        "live.trigger.append_event",
        "live.trigger.append_condition",
        "live.trigger.picker_choices",
        "live.trigger.binding_options",
        "live.trigger.bind",
        "live.trigger.edit",
        "live.trigger.move",
        "live.trigger.move_recover",
        "live.trigger.declaration",
        "live.trigger.declaration_set",
        "live.trigger.new_declaration",
        "live.trigger.declaration_rename",
        "live.trigger.member_create",
        "live.trigger.member_list",
        "live.trigger.member_verify",
        "live.trigger.append_numeric",
        "live.trigger.append_configured",
        "live.trigger.configure",
        "live.trigger.set_periodic",
        "live.trigger.localized_text_key",
        "live.trigger.parameters",
        "live.trigger.set_real",
        "live.trigger.set_integer",
        "live.trigger.set_unit",
        "live.trigger.set_point",
        "live.trigger.set_region",
        "live.trigger.set_game_link",
      ],
      scope:
        "Create self-contained GUI libraries, ordinary declarations/triggers and local/function parameters; edit compatible declaration fields, custom function bodies and nested actions/events/conditions; bind native compatible sources and delete/reorder/transfer same-trigger subtrees",
      copiesCreated: 0,
      reopensMap: false,
      savesMap: false,
      limits:
        "1 MiB; Core GUI references; up to 32 exact live Game Links; English embedded names; 4 prepared libraries for 10 minutes",
      unsupported: [
        "Atomic whole map-root/library replacement, comprehensive reference/use migration and callback signatures; parameter source/type/option choices are limited to compatible enabled original controls; reference semantics require generated-code verification",
        "Custom Script",
        "Map-instance references",
        "Non-name localization and translated strings",
      ],
      evidence:
        "Original re-export verifies the new library separately from native compile, runtime and gameplay",
    };
  }
  private async run<T>(work: () => Promise<T>) {
    if (this.closed || this.busy || this.blocked()) throw Error("LIVE_TRIGGER_WORKFLOW_BUSY");
    this.busy = true;
    const task = work();
    this.pending = task;
    try {
      return await task;
    } finally {
      this.pending = undefined;
      this.busy = false;
    }
  }
  private async archive(file: string) {
    const archive = path.resolve(this.workspace.root, file),
      stat = await fs.lstat(archive);
    if (
      !/\.(SC2Map|SC2Mod)$/i.test(archive) ||
      archive.startsWith("\\\\") ||
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size > 1024 ** 3 ||
      path.resolve(await fs.realpath(archive)).toLowerCase() !== archive.toLowerCase()
    )
      throw Error("LIVE_TRIGGER_LOCAL_ARCHIVE_REQUIRED");
    return { archive, sha256: await liveFileDigest(archive) };
  }
  private async window(target: Target, previous?: EditorWindow) {
    let w = this.desktop.window
      ? await this.desktop.window(target.windowId)
      : (await this.desktop.windows()).find((w) => w.windowId === target.windowId);
    if (w && !previous && !w.title.startsWith("Triggers - [")) {
      w = await resolveTriggerContext(this.desktop, target, this.pause);
      // Subsequent readback stays on this exact module. Never reopen a
      // disappeared native module while recovering an uncertain submission.
      target.windowId = w.windowId;
    }
    if (
      !w ||
      !w.enabled ||
      !w.title.startsWith("Triggers - [") ||
      !(await currentDocumentMatches(this.desktop, w, target.archive)) ||
      (previous && (w.processId !== previous.processId || w.processStart !== previous.processStart))
    )
      throw Error("LIVE_TRIGGER_EXACT_WINDOW_REQUIRED");
    return w;
  }
  private async roots(w: EditorWindow) {
    const result = rootsSchema.parse(await this.desktop.command(w, 50, { field: "roots" }));
    const tree = result.trees.find((t) => t.id === 28);
    if (!tree || tree.truncated) throw Error("LIVE_TRIGGER_NATIVE_ROOTS_UNREADABLE");
    return tree;
  }
  private async moduleTree(w: EditorWindow, id: number, additionalIds: readonly number[] = []) {
    // Ordinary triggers have a known control. Declaration views can expose a different pane.
    if (!additionalIds.length && this.desktop.triggerTree) {
      try {
        return await this.desktop.triggerTree(w, id);
      } catch (error) {
        if (!String(error).includes("LIVE_MODULE_TREE_UNREADABLE")) throw error;
        throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE", { cause: error });
      }
    }
    let value: { trees: Array<z.infer<typeof fullTreeSchema>> };
    try {
      value = z
        .object({ trees: z.array(fullTreeSchema) })
        .parse(await this.desktop.command(w, 50, { field: "trees" }));
    } catch (error) {
      if (
        !String(error).includes("LIVE_MEMORY_RESULT_BOUND") &&
        !String(error).includes("LIVE_MODULE_TREE_UNREADABLE")
      )
        throw error;
      if (!additionalIds.length) return readTriggerTreePages(this.desktop, w, id);
      const candidates = [];
      for (const candidate of [id, ...additionalIds]) {
        try {
          candidates.push(await readTriggerTreePages(this.desktop, w, candidate));
        } catch (readError) {
          if (!String(readError).includes("LIVE_MODULE_TREE_UNREADABLE")) throw readError;
        }
      }
      if (candidates.length === 1) return candidates[0];
      throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE", { cause: error });
    }
    const ids = [...triggerTreeIds(id), ...additionalIds];
    const matches = value.trees.filter((t) => ids.includes(t.id));
    if (matches.length !== 1) throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE");
    const tree = matches[0];
    if (tree.truncated) return readTriggerTreePages(this.desktop, w, tree.id, tree.fingerprint);
    if (tree.count !== tree.items.length) throw Error("LIVE_TRIGGER_TREE_UNREADABLE_OR_TOO_LARGE");
    return tree;
  }
  private fullTree(w: EditorWindow) {
    return this.moduleTree(w, 28);
  }
  private async dependencyDefinitions(window: EditorWindow, expected?: string) {
    const cached = this.dependencyTree;
    if (cached && cached.window.windowId === window.windowId && cached.window.processId === window.processId &&
        cached.window.processStart === window.processStart) {
      const current = await readTriggerTreePage(this.desktop, window, 18, 0, expected);
      if (current.fingerprint === cached.tree.fingerprint && current.total === cached.tree.count) return cached.tree;
      expected = current.fingerprint;
    }
    const tree = await readTriggerTreePages(this.desktop, window, 18, expected);
    this.dependencyTree = { window, tree };
    return tree;
  }
  private async triggerRowsWithFlags(window: EditorWindow, detail: FullTree, nested = false, groupIndex?: number) {
    const items: Graph["bodies"][number]["items"] = structuralTree(detail.items);
    const groups = triggerFlagGroups(items, nested);
    if (groupIndex !== undefined && !groups.has(groupIndex)) throw Error("LIVE_TRIGGER_FLAG_BRANCH_REQUIRED");
    const { rows } = z.object({ rows: z.array(z.object({ index: z.number().int().nonnegative(), enabled: z.boolean() })).max(64) })
      .parse(await this.desktop.command(window, 50, { field: nested ? "trigger_nested_row_flags" : "trigger_row_flags", expected: detail.fingerprint }));
    const required = items.flatMap((row, i) => groups.has(row.parent) ? [i] : []);
    if (rows.length !== required.length || rows.some((row, i) => row.index !== required[i]))
      throw Error("LIVE_TRIGGER_ROW_STATE_UNCONFIRMED");
    for (const { index, enabled } of rows) items[index].enabled = enabled;
    return items;
  }
  private async nativeGraph(window: EditorWindow, paths: readonly string[], startupStates?: StartupTriggerFlags[],
    rowStatePaths: readonly RowFlagScope[] = []): Promise<Graph> {
    const root = await this.fullTree(window);
    const bodies: Graph["bodies"] = [], missing: string[] = [];
    let count = root.items.length;
    for (const path of [...new Set(paths)].sort()) {
      try {
        const selected = await this.selectTriggerFromTree(window, root, path, startupStates ? "Actions" : null);
        count += selected.detail.items.length;
        if (count > 32768) throw Error("LIVE_TRIGGER_SNAPSHOT_BOUND");
        const scope = rowStatePaths.find(scope => (typeof scope === "string" ? scope : scope.path) === path);
        const items = scope ? await this.triggerRowsWithFlags(window, selected.detail, typeof scope !== "string") : structuralTree(selected.detail.items);
        bodies.push({ path, items });
        if (startupStates) {
          const { enabled, initiallyOn } = await this.selectedTriggerState(window, selected);
          startupStates.push({ path, enabled, initiallyOn });
        }
      } catch (error) {
        if (String(error).includes("PATH_NOT_UNIQUE_OR_MISSING") || String(error).includes("PATH_NOT_FOUND"))
          missing.push(path);
        else throw error;
      }
    }
    const after = await this.fullTree(window);
    if (root.fingerprint !== after.fingerprint) throw Error("LIVE_TRIGGER_SNAPSHOT_CHANGED");
    return { root: structuralTree(root.items), bodies, missing };
  }
  /** Complete visible GUI graphs for a journalled current-document operation. */
  snapshot(input: Target & { paths: string[] }, readStartupStates = false, rowStatePaths: readonly RowFlagScope[] = []) {
    const a = triggerTargetSchema
      .extend({ paths: z.array(z.string().min(1).max(1024)).max(16) })
      .strict()
      .parse(input);
    return this.run(async () => {
      const archive = await this.archive(a.archive),
        target = { archive: archive.archive, windowId: a.windowId },
        window = await this.window(target);
      return withEditorLease(window, async () => {
        z.object({ ready: z.literal(true) }).parse(
          await this.desktop.command(window, 69, { field: "preflight" }),
        );
        const startupStates: StartupTriggerFlags[] = [];
        const graph = await this.nativeGraph(window, a.paths, readStartupStates ? startupStates : undefined, rowStatePaths);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_SNAPSHOT_CHANGED");
        return {
          archive: archive.archive,
          sha256: archive.sha256,
          window,
          graph,
          startupStates,
          mapMutation: false,
        };
      });
    });
  }
  private async selectTrigger(
    w: EditorWindow,
    path: string,
    groupName: "Actions" | "Events" | "Conditions" | null = "Actions",
    groupPath: readonly number[] = [],
    expectedDetailHash?: string,
  ) {
    return this.selectTriggerFromTree(w, await this.fullTree(w), path, groupName, groupPath, expectedDetailHash);
  }
  private async selectTriggerFromTree(
    w: EditorWindow,
    left: FullTree,
    path: string,
    groupName: "Actions" | "Events" | "Conditions" | null,
    groupPath: readonly number[] = [],
    expectedDetailHash?: string,
  ) {
    let parent = "0",
      trigger: FullTree["items"][number] | undefined;
    for (const part of path.split("/")) {
      const matches = left.items.filter(
        (item) => item.parent === parent && label(item.text) === part,
      );
      if (matches.length !== 1) throw Error("LIVE_TRIGGER_PATH_NOT_UNIQUE_OR_MISSING");
      trigger = matches[0];
      parent = trigger.handle;
    }
    if (!trigger) throw Error("LIVE_TRIGGER_PATH_NOT_FOUND");
    const select = async (handle: string) => {
      z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(w, 55, {
        unit: "28",
        field: handle,
        expected: left.fingerprint,
      }));
    };
    await select(trigger.handle);
    for (let i = 0; i < 30; i++) {
      try {
        const detail = await this.moduleTree(w, 134, groupName === null ? [234, 274] : []);
        const roots = detail.items.filter(
          (item) => item.depth === 0 && label(item.text) === label(trigger.text),
        );
        const groups = groupName === null ? roots : roots.length === 1
          ? detail.items.filter((item) => item.parent === roots[0].handle && item.text === groupName)
          : [];
        if (groups.length === 1) {
          if (expectedDetailHash && detail.fingerprint !== expectedDetailHash)
            throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
          const group = triggerItemAtPath(detail.items, groups[0], groupPath);
          return { left, trigger, detail, group };
        }
      } catch (error) {
        if (!String(error).includes("TREE_UNREADABLE_OR_TOO_LARGE")) throw error;
      }
      if (i === 5 && trigger.parent !== "0") {
        // Undoing a declaration can leave a retained caret and a blank detail pane.
        // Selecting its parent and then the original owner refreshes that native view.
        await select(trigger.parent);
        await select(trigger.handle);
      }
      await this.pause(100);
    }
    throw Error("LIVE_TRIGGER_ACTION_GROUP_NOT_FOUND");
  }
  async findWorkerOrder(target: Target, order: WorkerOrder, guard?: (window: EditorWindow) => Promise<void>) {
    return this.run(async () => {
      const archive = await this.archive(target.archive);
      const w = await this.window({ ...target, archive: archive.archive });
      return withEditorLease(w, async () => {
        await guard?.(w);
        const selected = await this.selectTrigger(w, order.path, "Actions", order.groupPath);
        const { detail, group } = selected;
        const matches = triggerChildren(detail.items, group)
          .filter(row => workerCaptionMatches(row.text, order.player, order.regionName));
        if (!matches.length) return;
        if (matches.length > 1) throw Error("LIVE_TRIGGER_WORKER_ORDER_MULTIPLE_MATCHES");
        const row = matches[0];
        const panel = await this.selectItemParameters(w, triggerParametersSchema.parse({
          ...target, path: order.path, groupPath: order.groupPath, section: "actions",
          itemIndex: row.index, expectedDetailHash: detail.fingerprint,
        }), selected);
        const parameters = triggerChildren(panel.parameters.items, panel.parameterGroup);
        if (panel.item.text !== row.text || !workerParametersMatch(panel.root.text, parameters, order.player, order.regionName))
          throw Error("LIVE_TRIGGER_WORKER_ORDER_PARAMETERS_UNCONFIRMED");
        const groupIndex = panel.detail.items.indexOf(panel.group);
        const flags = await this.triggerRowsWithFlags(w, panel.detail, !!order.groupPath?.length, groupIndex);
        if (!flags[panel.detail.items.indexOf(panel.item)]?.enabled)
          throw Error("LIVE_TRIGGER_WORKER_ORDER_DISABLED");
        if ((await this.archive(archive.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return { itemIndex: row.index, nativeLabel: row.text };
      });
    });
  }
  async details(input: z.input<typeof triggerDetailsSchema>) {
    return this.run(async () => {
      const args = triggerDetailsSchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectTrigger(
          w,
          args.path,
          triggerSectionLabel[args.section],
          args.groupPath,
          args.expectedDetailHash,
        );
        const allActions = triggerChildren(selected.detail.items, selected.group);
        const groupIndex = selected.detail.items.indexOf(selected.group);
        const flagRows = args.includeEnabled ? (await this.triggerRowsWithFlags(w, selected.detail, !!args.groupPath?.length, groupIndex))
          .filter(row => row.parent === groupIndex) : undefined;
        const actions = allActions.slice(args.offset, args.offset + args.limit).map(row =>
          flagRows ? { ...row, enabled: flagRows[row.index - 1].enabled } : row);
        return {
          path: args.path,
          section: args.section,
          ...triggerNestedFields(args),
          ...(args.section === "events"
            ? { events: actions, totalEvents: allActions.length }
            : args.section === "conditions"
              ? { conditions: actions, totalConditions: allActions.length }
              : { actions, totalActions: allActions.length }),
          items: actions,
          detailFingerprint: selected.detail.fingerprint,
          offset: args.offset,
          nextOffset:
            args.offset + actions.length < allActions.length ? args.offset + actions.length : null,
          ...(args.includeDetail ? { detail: selected.detail } : {}),
          archive: target.archive,
          windowId: w.windowId,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  private async selectItemParameters(
    w: EditorWindow,
    args: z.infer<typeof triggerParametersSchema>,
    selection?: Awaited<ReturnType<LiveTriggers["selectTrigger"]>>,
  ) {
    // A caller may already hold this selection under the editor lease. The native
    // selection command still checks its fingerprint before changing the caret.
    const selected = selection ?? await this.selectTrigger(
      w,
      args.path,
      triggerSectionLabel[args.section],
      args.groupPath,
      args.expectedDetailHash,
    );
    if (selected.detail.fingerprint !== args.expectedDetailHash)
      throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
    const items = selected.detail.items.filter((item) => item.parent === selected.group.handle);
    const item = items[args.itemIndex - 1];
    if (!item) throw Error("LIVE_TRIGGER_ITEM_INDEX_OUT_OF_RANGE");
    z.object({ selectionRequested: z.literal(true) }).parse(
      await this.desktop.command(w, 55, {
        unit: "134",
        field: item.handle,
        expected: selected.detail.fingerprint,
      }),
    );
    let parameters: Awaited<ReturnType<LiveTriggers["moduleTree"]>> | undefined;
    let previous = "",
      stable = false;
    for (let i = 0; i < 30; i++) {
      await this.pause(100);
      try {
        parameters = await this.moduleTree(w, 468);
      } catch (error) {
        if (!String(error).includes("TREE_UNREADABLE_OR_TOO_LARGE")) throw error;
      }
      if (
        parameters &&
        parameters.items.some((row) => row.parent === "0") &&
        previous === parameters.fingerprint
      ) {
        stable = true;
        break;
      }
      previous = parameters?.fingerprint ?? "";
    }
    if (!parameters || !stable) throw Error("LIVE_TRIGGER_PARAMETERS_UNAVAILABLE");
    const roots = parameters.items.filter((row) => row.parent === "0");
    if (roots.length !== 1) throw Error("LIVE_TRIGGER_PARAMETERS_AMBIGUOUS");
    const parameterGroup = triggerItemAtPath(parameters.items, roots[0], args.parameterPath);
    return { ...selected, item, parameters, root: roots[0], parameterGroup };
  }
  async parameters(input: z.input<typeof triggerParametersSchema>) {
    return this.run(async () => {
      const args = triggerParametersSchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectItemParameters(w, args);
        const allParameters = triggerChildren(selected.parameters.items, selected.parameterGroup);
        const parameters = allParameters.slice(args.offset, args.offset + args.limit);
        return {
          path: args.path,
          section: args.section,
          itemIndex: args.itemIndex,
          itemText: selected.item.text,
          parameterRoot: selected.root.text,
          parameterContainer: selected.parameterGroup.text,
          ...triggerNestedFields(args),
          parameters,
          totalParameters: allParameters.length,
          offset: args.offset,
          nextOffset:
            args.offset + parameters.length < allParameters.length
              ? args.offset + parameters.length
              : null,
          parameterFingerprint: selected.parameters.fingerprint,
          detailFingerprint: selected.detail.fingerprint,
          archive: target.archive,
          windowId: w.windowId,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  async setReal(input: z.input<typeof triggerSetRealSchema>) {
    return this.setNumber(triggerSetRealSchema.parse(input), "real");
  }
  async setInteger(input: z.input<typeof triggerSetIntegerSchema>) {
    return this.setNumber(triggerSetIntegerSchema.parse(input), "integer");
  }
  private async setNumber(args: z.infer<typeof triggerSetRealSchema>, field: "real" | "integer") {
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectItemParameters(w, args);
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
          desktop: this.desktop,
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
            if ((await this.archive(target.archive)).sha256 !== archive.sha256)
              throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          },
          pause: this.pause,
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
        if (!("window" in edit) || !edit.window) return { ...receipt, ...edit, parameterVerified: false };
        try {
          const afterDetail = await this.moduleTree(edit.window, 134),
            afterParams = await this.moduleTree(edit.window, 468);
          if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          if (edit.status === "unchanged") {
            const preserved = afterDetail.fingerprint === selected.detail.fingerprint &&
              afterParams.fingerprint === selected.parameters.fingerprint;
            return { ...receipt, status: preserved ? "unchanged" : "verification_failed", parameterVerified: preserved };
          }
          const preservedDetail = detailPreserved(
            selected.detail,
            afterDetail,
            selected.item.handle,
          );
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
  async setUnit(input: z.input<typeof triggerSetUnitSchema>) {
    const args = triggerSetUnitSchema.parse(input);
    return this.setChoice(args, "unit", args.unitName);
  }
  async setPoint(input: z.input<typeof triggerSetPointSchema>) {
    const args = triggerSetPointSchema.parse(input);
    return this.setChoice(args, "point", args.pointName);
  }
  async setRegion(input: z.input<typeof triggerSetRegionSchema>) {
    const args = triggerSetRegionSchema.parse(input);
    return this.setChoice(args, "region", args.regionName);
  }
  async setTrigger(input: z.input<typeof triggerSetTriggerSchema>) {
    const args = triggerSetTriggerSchema.parse(input);
    return this.setChoice(args, "trigger", args.triggerName);
  }
  async setCamera(input: z.input<typeof triggerSetCameraSchema>) {
    const args = triggerSetCameraSchema.parse(input);
    return this.setChoice(args, "camera", args.cameraName);
  }
  async setPlacedUnit(input: z.input<typeof triggerSetPlacedUnitSchema>) {
    const args = triggerSetPlacedUnitSchema.parse(input);
    const { unitType, placedName, owner, x, y } = args;
    const position = `[${x.toFixed(2)}, ${y.toFixed(2)}]`;
    const label = `${placedName || unitType} ${position}`;
    const result = await this.setChoice(args, "placed_unit", label, { unitType, placedName, owner, position });
    return { ...result, unitType, placedName, owner, x, y };
  }
  async setGameLink(input: z.input<typeof triggerSetGameLinkSchema>) {
    const args = triggerSetGameLinkSchema.parse(input);
    return this.setChoice(args, { domain: args.domain }, args.gameLinkName);
  }
  private async setChoice(
    args: z.infer<typeof triggerSetUnitSchema> | z.infer<typeof triggerSetPointSchema> |
      z.infer<typeof triggerSetRegionSchema> | z.infer<typeof triggerSetGameLinkSchema> |
      z.infer<typeof triggerSetTriggerSchema> | z.infer<typeof triggerSetCameraSchema> |
      z.infer<typeof triggerSetPlacedUnitSchema>,
    kind: TriggerChoiceKind,
    name: string,
    placedUnit?: ChoiceDialogRequest["placedUnit"],
  ) {
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectItemParameters(w, args);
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
        const named = typeof kind === "string" && kind !== "unit" ? triggerNamedChoices[kind] : undefined;
        const edit = await editLiteralChoice({
          desktop: this.desktop,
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
          activateLiteral: !!named && (match[2] === "(No Value)" ||
            ("defaultValue" in named && match[2] === named.defaultValue) ||
            (kind === "region" && ["No Region", "Triggering Region"].includes(match[2]))) ||
            typeof kind === "object" && ["(No Value)", "No Game Link"].includes(match[2]),
          confirmCurrentValue: match[2] === name && name !== "(No Value)" && name !== "(None)",
          guardArchive: async () => {
            if ((await this.archive(target.archive)).sha256 !== archive.sha256)
              throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          },
          pause: this.pause,
        });
        const receipt = {
          path: args.path,
          section: args.section,
          itemIndex: args.itemIndex,
          parameterIndex: args.parameterIndex,
          ...triggerNestedFields(args),
          ...(typeof kind === "object" ? { domain: kind.domain, gameLinkName: name } :
            { [named?.nameField ?? "unitName"]: name }),
          previousValue: match[2],
          saved: false,
          copiesCreated: 0,
          reopensMap: false,
          retryMutation: false,
        };
        if (!("window" in edit) || !edit.window) return { ...receipt, ...edit, parameterVerified: false };
        try {
          const afterDetail = await this.moduleTree(edit.window, 134),
            afterParams = await this.moduleTree(edit.window, 468);
          if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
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
          const verified = edit.status === "unchanged"
            ? afterDetail.fingerprint === selected.detail.fingerprint && afterParams.fingerprint === selected.parameters.fingerprint
            : detailPreserved(selected.detail, afterDetail, selected.item.handle) && preserved &&
              after[index]?.text === match[1] + ": " + name;
          return {
            ...receipt,
            status: verified ? (edit.status === "unchanged" ? "unchanged" : "applied") : "verification_failed",
            parameterVerified: verified,
            ...(verified
              ? {
                  detailFingerprint: afterDetail.fingerprint,
                  parameterFingerprint: afterParams.fingerprint,
                }
              : {}),
            ...(named ? {
              [named.identityField]: kind === "placed_unit" ? "unique_editor_placement_row" : `unique_editor_${kind}_name`,
            } : {
              ...(kind === "unit" ? { unitIdentity: "unique_editor_display_name" } : { gameLinkIdentity: "unique_editor_display_name" }),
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
  async setWait(input: z.infer<typeof triggerSetWaitSchema>) {
    return this.setDuration({ kind: "wait", args: triggerSetWaitSchema.parse(input) });
  }
  async setPeriodic(input: z.infer<typeof triggerSetPeriodicSchema>) {
    return this.setDuration({ kind: "periodic", args: triggerSetPeriodicSchema.parse(input) });
  }
  private async setDuration(
    input:
      | { kind: "wait"; args: z.infer<typeof triggerSetWaitSchema> }
      | { kind: "periodic"; args: z.infer<typeof triggerSetPeriodicSchema> },
  ) {
    return this.run(async () => {
      const args = input.args,
        archive = await this.archive(args.archive),
        periodic = input.kind === "periodic";
      const index = input.kind === "periodic" ? input.args.eventIndex : input.args.actionIndex;
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectTrigger(w, args.path, periodic ? "Events" : "Actions");
        if (selected.detail.fingerprint !== args.expectedDetailHash)
          throw Error("LIVE_TRIGGER_DETAIL_CHANGED");
        const actions = selected.detail.items.filter(
          (item) => item.parent === selected.group.handle,
        );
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
          await this.desktop.command(w, 55, {
            unit: "134",
            field: action.handle,
            expected: selected.detail.fingerprint,
          }),
        );
        const configure = periodic ? configureLivePeriodic : configureLiveWait;
        const result = await configure({
          desktop: this.desktop,
          window: w,
          triggerHandle: selected.trigger.handle,
          actionHandle: action.handle,
          left: selected.left,
          detail: selected.detail,
          seconds: args.seconds,
          tree: (window, id) => this.moduleTree(window, id),
          guardArchive: async () => {
            if ((await this.archive(target.archive)).sha256 !== archive.sha256)
              throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          },
          pause: this.pause,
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
  async tree(input: z.input<typeof triggerTreeSchema>) {
    return this.run(async () => {
      const args = triggerTreeSchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const id = args.source === "dependencies" ? 18 : 28;
        let page;
        if (args.query) {
          const tree = id === 18 ? await this.dependencyDefinitions(w, args.expectedFingerprint)
            : await readTriggerTreePages(this.desktop, w, id, args.expectedFingerprint);
          page = { ...tree, offset: args.offset, ...searchTriggerTree(tree.items, args.query, args.offset, args.limit) };
        } else {
          page = await readTriggerTreePage(this.desktop, w, id, args.offset, args.expectedFingerprint);
        }
        const items = page.items.slice(0, args.limit);
        return {
          tree: { ...page, items, truncated: items.length !== page.total },
          source: args.source ?? "map",
          offset: args.offset,
          nextOffset: args.offset + items.length < page.total ? args.offset + items.length : null,
          archive: target.archive,
          windowId: w.windowId,
          copiesCreated: 0,
          mapMutation: false,
        };
      });
    });
  }
  private async declarationOperation<T>(
    input: Target,
    operation: (context: DeclarationContext) => Promise<T>,
  ) {
    return this.run(async () => {
      const archive = await this.archive(input.archive),
        target = { archive: archive.archive, windowId: input.windowId };
      const window = await this.window(target);
      return withEditorLease(window, () =>
        operation({
          archive: archive.archive,
          archiveSha256: archive.sha256,
          desktop: this.desktop,
          window,
          pause: this.pause,
          guardArchive: async () => {
            if ((await this.archive(target.archive)).sha256 !== archive.sha256)
              throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          },
          currentWindow: () => this.window(target, window),
        }),
      );
    });
  }
  mapLocales(input: z.input<typeof triggerTargetSchema>) {
    const target = triggerTargetSchema.parse(input);
    return this.declarationOperation(target, async ({ desktop, window, guardArchive }) => {
      const code = z.string().regex(/^[a-z]{2}[A-Z]{2}$/);
      const locales = z.object({ active: code, registered: z.array(code).min(1).max(32) })
        .refine(({ active, registered }) => registered.includes(active) && new Set(registered).size === registered.length)
        .parse(await desktop.command(window, 50, { field: "trigger_locale_menu" }));
      await guardArchive();
      return locales;
    });
  }

  localizedTriggerTextKey(input: z.input<typeof triggerLocalizedTextKeySchema>) {
    const args = triggerLocalizedTextKeySchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId };
      const window = await this.window(target);
      return withEditorLease(window, async () => {
        const { left, detail, parameters, parameterGroup } = await this.selectItemParameters(window, args);
        if (parameters.fingerprint !== args.expectedParameterHash)
          throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
        const rows = parameters.items.filter(row => row.parent === parameterGroup.handle);
        const parameter = rows[args.parameterIndex - 1];
        if (!parameter) throw Error("LIVE_TRIGGER_PARAMETER_INDEX_OUT_OF_RANGE");
        z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(window, 55, {
          unit: "468", field: parameter.handle, expected: parameters.fingerprint,
        }));
        const result = z.object({
          key: triggerLocalizedTextSchema.shape.key.nullable(),
          mapMutation: z.literal(false),
        }).parse(await this.desktop.command(window, 50, {
          field: "trigger_localized_text_key", unit: parameter.handle,
          expected: [left.fingerprint, detail.fingerprint, parameters.fingerprint].join(":"),
        }));
        if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return {
          ...result, path: args.path, section: args.section, itemIndex: args.itemIndex, parameterIndex: args.parameterIndex,
          ...triggerNestedFields(args), windowId: window.windowId,
        };
      });
    });
  }


  private async nativeLocalizedTriggerText(
    window: EditorWindow, args: z.infer<typeof triggerLocalizedTextSchema>,
    change?: { text: string; expectedLocalizedTextHash: string; token?: string },
  ) {
    const filter = { unit: args.key, value: args.locale, token: randomUUID() };
    let opened = false;
    try {
      const state = z.object({ status: z.enum(["pending", "ready"]) });
      for (let attempt = 0; attempt < 30; attempt++) {
        const { status } = state.parse(await this.desktop.command(window, 50, {
          ...filter, field: "trigger_localized_text_filter",
        }));
        opened = true;
        if (status === "ready") {
          const result = nativeLocalizedText.parse(await this.desktop.command(window, change ? 69 : 50, {
            ...filter, field: change ? "trigger_localized_text_set" : "trigger_localized_text_read",
            ...(change && {
              expected: filter.token + ":" + change.expectedLocalizedTextHash, payload: change.text, token: change.token,
            }),
          }));
          if (result.key !== args.key || result.locale !== args.locale ||
              (change ? result.status === "read" || result.text !== change.text : result.status !== "read"))
            throw Error("LIVE_TRIGGER_TEXT_VALUE_UNVERIFIED");
          return result;
        }
        await this.pause(80);
      }
      throw Error("LIVE_TRIGGER_TEXT_KEY_FILTER_UNCONFIRMED");
    } finally {
      if (opened) {
        z.object({ status: z.literal("restored") }).parse(await this.desktop.command(window, 50, {
          ...filter, field: "trigger_localized_text_restore",
        }));
      }
    }
  }

  prepareLocalizedTriggerText(input: z.input<typeof triggerLocalizedTextSchema>) {
    const args = triggerLocalizedTextSchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const target = { ...args, archive: archive.archive };
      const window = await this.window(target);
      await resolveEditorModuleContext(this.desktop, { ...target, windowId: window.windowId }, this.pause, "Text");
      return withEditorLease(window, async () => {
        const saved = await readArchiveEntry(target.archive, `${args.locale}.SC2Data/LocalizedData/GameStrings.txt`);
        const entries = new TextDecoder("utf-8", { fatal: true }).decode(saved).split(/\r?\n/);
        if (entries.filter(line => line.startsWith(args.key + "=")).length !== 1)
          throw Error("LIVE_TRIGGER_TEXT_EXISTING_LOCALIZED_KEY_REQUIRED");
        const selected = await this.selectTrigger(window, args.path, null);
        const ancestors = triggerAncestors(selected.left.items, selected.trigger.handle);
        const roots = selected.left.items.filter(row => row.parent === "0" && ancestors.has(row.handle));
        if (roots.length !== 1) throw Error("LIVE_TRIGGER_TEXT_SOURCE_SELECTION_CHANGED");
        z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(window, 55, {
          unit: "28", field: roots[0].handle, expected: selected.left.fingerprint,
        }));
        const proof = z.object({ keyPresent: z.literal(true), mapMutation: z.literal(false) }).safeParse(
          await this.desktop.command(window, 50, {
            field: "trigger_localized_text_source", unit: args.key, value: roots[0].handle, expected: selected.left.fingerprint,
          }),
        );
        if (!proof.success) throw Error("LIVE_TRIGGER_TEXT_KEY_NOT_IN_CURRENT_GALAXY");
        const value = await this.nativeLocalizedTriggerText(window, args);
        if ((await this.archive(target.archive)).sha256 !== archive.sha256) throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        return value;
      });
    });
  }

  localizedTriggerText(input: z.input<typeof triggerLocalizedTextSchema>) {
    const args = triggerLocalizedTextSchema.parse(input);
    return this.declarationOperation(args, async ({ window, guardArchive }) => {
      const result = await this.nativeLocalizedTriggerText(window, args);
      await guardArchive();
      return result;
    });
  }

  localizedTriggerTextSet(input: z.input<typeof triggerLocalizedTextSetSchema>, token?: string) {
    const args = triggerLocalizedTextSetSchema.parse(input);
    return this.declarationOperation(args, async ({ window, guardArchive }) => {
      await guardArchive();
      const result = await this.nativeLocalizedTriggerText(window, args, { ...args, token });
      const confirmed = result.status === "submitted" ? await this.nativeLocalizedTriggerText(window, args) : result;
      await guardArchive();
      if (confirmed.text !== args.text || confirmed.textFingerprint !== result.textFingerprint)
        throw Error("LIVE_TRIGGER_TEXT_WRITE_UNCONFIRMED");
      return {
        ...result, status: result.status === "submitted" ? "applied" : "unchanged",
        path: args.path, nativeLocalizedTextVerified: true, retryMutation: false, saved: false,
      };
    });
  }

  private async selectedTriggerState(window: EditorWindow, selection: Awaited<ReturnType<LiveTriggers["selectTrigger"]>>) {
    return nativeTriggerState.parse(await this.desktop.command(window, 50, {
      unit: selection.trigger.handle, field: "trigger_state_read",
      expected: `${selection.left.fingerprint}:${selection.detail.fingerprint}`,
    }));
  }

  private async readTriggerState(window: EditorWindow, path: string) {
    const selection = await this.selectTrigger(window, path, null);
    return { selection, state: await this.selectedTriggerState(window, selection) };
  }

  triggerState(input: z.input<typeof triggerStateSchema>) {
    const args = triggerStateSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const { state } = await this.readTriggerState(context.window, args.path);
      await context.guardArchive();
      return { path: args.path, ...state, mapMutation: false as const };
    });
  }

  triggerStateSet(input: z.input<typeof triggerStateSetSchema>) {
    const args = triggerStateSetSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const before = await this.readTriggerState(context.window, args.path);
      if (before.state.stateFingerprint !== args.expectedStateHash) throw Error("LIVE_TRIGGER_STATE_CHANGED");
      const field = args.field === "enabled" ? "enabled" : "initiallyOn";
      const previousState = { enabled: before.state.enabled, initiallyOn: before.state.initiallyOn };
      const flags = { path: args.path, saved: false, copiesCreated: 0, reopensMap: false, retryMutation: false };
      await context.guardArchive();
      if (before.state[field] === args.value)
        return { ...flags, ...before.state, status: "unchanged", mapMutation: false };
      if (!before.state[`${field}Available`]) throw Error("LIVE_TRIGGER_STATE_FIELD_DISABLED");
      try {
        z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(context.window, 69, {
          unit: before.selection.trigger.handle, field: "trigger_state_set", expected: args.expectedStateHash,
          value: args.field, token: String(args.value),
        }));
        const after = await this.readTriggerState(await context.currentWindow(), args.path);
        await context.guardArchive();
        const root = (selection: typeof before.selection) => structuralTree(selection.left.items).map((row, i) =>
          selection.left.items[i].handle === selection.trigger.handle ? { ...row, stateImage: 0 } : row);
        const expected = { ...previousState, [field]: args.value };
        const verified = after.state.enabled === expected.enabled && after.state.initiallyOn === expected.initiallyOn &&
          JSON.stringify(root(before.selection)) === JSON.stringify(root(after.selection)) &&
          JSON.stringify(structuralTree(before.selection.detail.items)) === JSON.stringify(structuralTree(after.selection.detail.items));
        return { ...flags, ...after.state, previousState, field: args.field, value: args.value,
          status: verified ? "needs_validation" : "verification_failed", nativeStateVerified: verified };
      } catch (error) {
        return { ...flags, status: "unknown", error: String(error),
          recovery: "Read the same trigger's original state before any further edit." };
      }
    });
  }

  private async nativeUsage(context: DeclarationContext, args: z.output<typeof triggerUsageSchema> & { source?: "map" | "dependencies" }, leafOnly = false, historyToken?: string) {
    const { window } = context;
    const dependency = args.source === "dependencies";
    const select = async (checkExpected: boolean) => {
      const panel = args.member && await selectMemberGroup(context, { ...args, kind: args.member.view });
      const root = panel?.left ?? (dependency ? await this.dependencyDefinitions(context.window, args.expectedTreeHash) : await this.fullTree(context.window));
      if (checkExpected && args.expectedTreeHash && args.expectedTreeHash !== root.fingerprint)
        throw Error("LIVE_TRIGGER_TREE_CHANGED");
      const owner = panel?.owner ?? declarationPath(root.items, args.path);
      const tree = panel?.detail ?? root;
      if (checkExpected && args.member?.expectedDetailHash && args.member.expectedDetailHash !== tree.fingerprint)
        throw Error("LIVE_TRIGGER_MEMBER_DETAIL_CHANGED");
      const matches = panel ? tree.items.filter(row => row.parent === panel.group.handle &&
        declarationName(row.text) === args.member?.name) : [owner];
      if (matches.length !== 1) throw Error("LIVE_TRIGGER_DECLARATION_MEMBER_NOT_UNIQUE_OR_MISSING");
      const item = matches[0];
      if (leafOnly && (item.parent === "0" || tree.items.some((row) => row.parent === item.handle)))
        throw Error("LIVE_TRIGGER_DECLARATION_DELETE_LEAF_REQUIRED");
      await context.guardArchive();
      z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(context.window, 55, {
        unit: String(tree.id), field: item.handle, expected: tree.fingerprint,
      }));
      return { root, owner, tree, item };
    };
    const before = await select(true);
    const identity = args.member ? {
      field: "trigger_member_usage", unit: `${before.owner.handle}:${before.item.handle}:${before.tree.id}`,
      expected: `${before.root.fingerprint}:${before.tree.fingerprint}`,
    } : { field: dependency ? "trigger_dependency_usage" : "trigger_usage", unit: before.item.handle, expected: before.tree.fingerprint };
    const native = nativeTriggerUsage.parse(await this.desktop.command(window, 50, {
      ...identity, value: String(args.offset),
      ...(historyToken && { token: historyToken }),
    }));
    let closed = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      ({ closed } = z.object({ closed: z.boolean() }).parse(await this.desktop.command(window, 50, {
        field: "trigger_usage_closed", unit: native.usageWindowId,
      })));
      if (closed) break;
      await this.pause(100);
    }
    if (!closed) throw Error("LIVE_TRIGGER_USAGE_CLOSE_UNCONFIRMED");
    const name = declarationName(before.item.text);
    const identityRow = native.selection.rows[0];
    const nativeKind = args.member && { local: "Variable", parameter: "Parameter", preset_value: "Preset Value", record_field: "Variable" }[args.member.view];
    const identified = dependency ? native.selection.headers[1] === "Name" &&
        (identityRow?.[1] === name || identityRow?.[1] === before.item.text) : nativeKind
      ? native.selection.headers[1] === "Name" && identityRow?.[0] === nativeKind &&
        (identityRow[1] === name || identityRow[1] === before.item.text)
      : identityRow?.some(cell => cell === name || cell === before.item.text);
    if (native.selection.count !== 1 ||
        !identified ||
        native.uses.rows.length !== Math.max(0, Math.min(16, native.uses.count - args.offset)))
      throw Error("LIVE_TRIGGER_USAGE_RESULTS_UNCONFIRMED");
    context.window = await context.currentWindow();
    // The dependency lookup is read-only. Recheck the whole tree fingerprint
    // without downloading every page of the original library a second time.
    if (dependency) await readTriggerTreePage(this.desktop, context.window, 18, 0, before.tree.fingerprint);
    const after = dependency ? before : await select(false);
    if (!dependency && JSON.stringify(structuralTree(before.root.items)) !== JSON.stringify(structuralTree(after.root.items)))
      throw Error("LIVE_TRIGGER_USAGE_ROOT_GRAPH_CHANGED");
    if (args.member && JSON.stringify(structuralTree(before.tree.items)) !== JSON.stringify(structuralTree(after.tree.items)))
      throw Error("LIVE_TRIGGER_USAGE_MEMBER_GRAPH_CHANGED");
    await context.guardArchive();
    const next = args.offset + native.uses.rows.length;
    return { ...after, receipt: {
      kind: "trigger_usage", path: args.path, source: args.source ?? "map", element: native.selection, state: native.state,
      ...(args.member && { member: args.member.name, view: args.member.view, detailFingerprint: after.tree.fingerprint }),
      headers: native.uses.headers, rows: native.uses.rows, total: native.uses.count,
      offset: args.offset, nextOffset: next < native.uses.count ? next : null,
      treeFingerprint: after.root.fingerprint, mapMutation: native.mapMutation,
    } };
  }
  usage(input: z.input<typeof triggerUsageLookupSchema>, historyToken?: string) {
    const args = triggerUsageLookupSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      if (args.path !== undefined)
        return (await this.nativeUsage(context, { ...args, path: args.path }, false, historyToken)).receipt;
      const query = args.query!;
      const tree = args.source === "dependencies" ? await this.dependencyDefinitions(context.window, args.expectedTreeHash)
        : await readTriggerTreePages(this.desktop, context.window, 28, args.expectedTreeHash);
      const hits = searchTriggerTree(tree.items, query, 0, 2);
      if (!hits.total) throw Error("LIVE_TRIGGER_USAGE_NAME_NOT_FOUND: " + query);
      const [first, second] = hits.items;
      const exact = (text: string) => text.replace(/\*$/, "").toLowerCase() === query.toLowerCase();
      if (!first.path || (second && (!exact(first.text) || exact(second.text))))
        throw Error("LIVE_TRIGGER_USAGE_PATH_REQUIRED: inspect live.trigger.tree with the same query and source for matching paths.");
      return (await this.nativeUsage(context, { ...args, path: first.path, expectedTreeHash: tree.fingerprint }, false, historyToken)).receipt;
    });
  }
  startupInspect(input: z.input<typeof triggerStartupInspectSchema>) {
    const args = triggerStartupInspectSchema.parse(input);
    return this.declarationOperation(args, async context => {
      const reference = { ...args, path: "Built-In/Game/Game Settings/Map Initialization", source: "dependencies" as const };
      const { receipt } = await this.nativeUsage(context, reference);
      if (receipt.state !== "All" || receipt.headers.join("|") !== "Type|Name|Local|State|Count")
        throw Error("LIVE_TRIGGER_STARTUP_USAGE_FILTER_OR_COLUMNS_CHANGED");
      const tree = await this.fullTree(context.window);
      const resolve = startupMapResolver(tree.items);
      const references = receipt.rows.map(([kind, name, local, state, count]) => ({
        kind, name, local, state, count, mapOwner: kind === "Trigger" ? resolve(name) : null,
      }));
      const paths = [...new Set(references.flatMap(row => row.mapOwner?.path ? [row.mapOwner.path] : []))];
      const flags: StartupTriggerFlags[] = [];
      const scopes: RowFlagScope[] = args.includeNested ? paths.map(path => ({ path, nested: true })) : paths;
      const graph = await this.nativeGraph(context.window, paths, flags, scopes);
      if (graph.missing.length || flags.length !== paths.length) throw Error("LIVE_TRIGGER_STARTUP_OWNER_CHANGED");
      const localTriggers = graph.bodies.map((body, i) => ({
        ...flags[i], ...startupBody(body, resolve, args.includeNested),
      }));
      const { receipt: checked } = await this.nativeUsage(context, { ...reference, expectedTreeHash: receipt.treeFingerprint });
      if (tree.fingerprint !== (await this.fullTree(context.window)).fingerprint ||
          checked.state !== receipt.state || checked.total !== receipt.total ||
          JSON.stringify([checked.headers, checked.rows]) !== JSON.stringify([receipt.headers, receipt.rows]))
        throw Error("LIVE_TRIGGER_STARTUP_USAGE_CHANGED");
      return { kind: "trigger_startup_inspection", references, localTriggers, totalReferences: receipt.total, offset: args.offset,
        nextOffset: receipt.nextOffset, mapMutation: false, saved: false };
    });
  }
  memberDelete(input: z.input<typeof triggerMemberDeleteSchema>) {
    const args = triggerMemberDeleteSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const { root, owner, tree, item, receipt: usage } = await this.nativeUsage(context, {
        ...args, offset: 0, member: { view: args.kind, name: args.name, expectedDetailHash: args.expectedDetailHash },
      }, true);
      const base = { path: args.path, kind: args.kind, name: args.name, saved: false, retryMutation: false, copiesCreated: 0, reopensMap: false };
      if (usage.state !== "All") throw Error("LIVE_TRIGGER_DECLARATION_DELETE_USAGE_FILTER_UNCONFIRMED");
      if (usage.total) return { ...base, status: "in_use", usage, mapMutation: false };
      const expected = expectedMemberRemoval(tree.items, item, args.kind);
      const window = await context.currentWindow();
      await context.guardArchive();
      try {
        z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(window, 69, {
          field: "trigger_member_delete", unit: `${owner.handle}:${item.handle}:${tree.id}`,
          expected: `${root.fingerprint}:${tree.fingerprint}`,
        }));
        context.window = await context.currentWindow();
        const after = await selectMemberGroup(context, args);
        await context.guardArchive();
        const verified = JSON.stringify(expected) === JSON.stringify(structuralTree(after.detail.items)) &&
          JSON.stringify(structuralTree(root.items)) === JSON.stringify(structuralTree(after.left.items));
        return { ...base, status: verified ? "needs_validation" : "verification_failed",
          nativeDeclarationVerified: verified, dependentReferencesUnverified: true, nativeUseCount: usage.total,
          nativeLabel: item.text, detailFingerprint: after.detail.fingerprint, treeFingerprint: after.left.fingerprint,
        };
      } catch (error) {
        return { ...base, status: "unknown", error: String(error),
          recovery: "Inspect the same native member group and any original confirmation dialog before retrying." };
      }
    });
  }
  declarationDelete(input: z.input<typeof triggerDeclarationDeleteSchema>) {
    const args = triggerDeclarationDeleteSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const { tree, item, receipt: usage } = await this.nativeUsage(context, { ...args, offset: 0 }, true);
      const base = { path: args.path, saved: false, retryMutation: false, copiesCreated: 0, reopensMap: false };
      if (usage.state !== "All") throw Error("LIVE_TRIGGER_DECLARATION_DELETE_USAGE_FILTER_UNCONFIRMED");
      if (usage.total) return { ...base, status: "in_use", usage, mapMutation: false };
      const expected = structuralTree(tree.items.filter((row) => row.handle !== item.handle));
      const window = await context.currentWindow();
      await context.guardArchive();
      try {
        z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(window, 67, {
          unit: "28", field: item.handle, value: "delete_declaration", expected: tree.fingerprint,
        }));
        const after = await this.fullTree(await context.currentWindow());
        await context.guardArchive();
        const verified = JSON.stringify(expected) === JSON.stringify(structuralTree(after.items));
        return { ...base, status: verified ? "needs_validation" : "verification_failed",
          nativeDeclarationVerified: verified, dependentReferencesUnverified: true,
          nativeUseCount: usage.total, treeFingerprint: after.fingerprint,
        };
      } catch (error) {
        return { ...base, status: "unknown", error: String(error),
          recovery: "Inspect the current Trigger Editor and any original confirmation dialog before retrying." };
      }
    });
  }
  private async definitionField(window: EditorWindow, path: string, field: "Hint Text" | "Grammar Text" | "Options" | "Custom Script Code") {
    const selection = await this.selectTrigger(window, path, null);
    const rows = selection.detail.items.filter((item) => item.depth === 1 &&
      (field === "Custom Script Code" ? item.text === field : item.text.startsWith(field + ":")));
    if (rows.length !== 1)
      throw Error(field === "Hint Text" ? "LIVE_TRIGGER_HINT_REQUIRED" : field === "Grammar Text" ?
        "LIVE_TRIGGER_GRAMMAR_REQUIRED" : "LIVE_TRIGGER_SCRIPT_REQUIRED");
    const row = rows[0];
    z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(window, 55, {
      unit: "134", field: row.handle, expected: selection.detail.fingerprint,
    }));
    const identity = { unit: selection.trigger.handle, value: row.handle };
    const expected = selection.left.fingerprint + ":" + selection.detail.fingerprint;
    return { selection, row, identity, expected };
  }
  private async nativeHint(window: EditorWindow, path: string) {
    const pane = await this.definitionField(window, path, "Hint Text");
    const hint = nativeTriggerHint.parse(await this.desktop.command(window, 50, {
      ...pane.identity, field: "trigger_hint_read", expected: pane.expected,
    }));
    if (hint.nativeLabel !== pane.row.text) throw Error("LIVE_TRIGGER_HINT_SELECTION_CHANGED");
    return { ...pane, hint };
  }
  private async nativeGrammar(window: EditorWindow, path: string) {
    const pane = await this.definitionField(window, path, "Grammar Text");
    const grammar = nativeTriggerGrammar.parse(await this.desktop.command(window, 50, {
      ...pane.identity, field: "trigger_grammar_read", expected: pane.expected,
    }));
    if (grammar.nativeLabel !== pane.row.text) throw Error("LIVE_TRIGGER_GRAMMAR_SELECTION_CHANGED");
    return { ...pane, grammar };
  }
  hint(input: z.input<typeof triggerHintSchema>) {
    const args = triggerHintSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const { hint } = await this.nativeHint(context.window, args.path);
      await context.guardArchive();
      return { path: args.path, ...hint, mapMutation: false as const };
    });
  }
  hintSet(input: z.input<typeof triggerHintSetSchema>, historyToken?: string) {
    const args = triggerHintSetSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const before = await this.nativeHint(context.window, args.path);
      if (before.hint.hintFingerprint !== args.expectedHintHash) throw Error("LIVE_TRIGGER_HINT_CHANGED");
      const base = { path: args.path, previousText: before.hint.text, saved: false, retryMutation: false };
      await context.guardArchive();
      if (before.hint.text === args.text)
        return { ...base, ...before.hint, status: "unchanged", mapMutation: false as const };
      try {
        const mutation = z.object({
          status: z.literal("submitted"), nativeHistoryUnchanged: z.literal(true).optional(),
        }).parse(await this.desktop.command(context.window, 69, {
          ...before.identity, field: "trigger_hint_set", expected: before.hint.hintFingerprint,
          payload: args.text, token: historyToken,
        }));
        const after = await this.nativeHint(await context.currentWindow(), args.path);
        await context.guardArchive();
        const withoutHint = (state: typeof before) => structuralTree(state.selection.detail.items).map((row, index) =>
          state.selection.detail.items[index] === state.row ? { ...row, text: "" } : row);
        const verified = (!historyToken || mutation.nativeHistoryUnchanged === true) && after.hint.text === args.text &&
          after.hint.nativeLabel === `Hint Text: ${args.text || "(None)"}` &&
          JSON.stringify(withoutHint(before)) === JSON.stringify(withoutHint(after)) &&
          JSON.stringify(structuralTree(before.selection.left.items)) === JSON.stringify(structuralTree(after.selection.left.items));
        return {
          ...base, ...after.hint, ...mutation, status: verified ? "applied" : "verification_failed", nativeHintVerified: verified,
        };
      } catch (error) {
        return { ...base, status: "unknown", error: String(error), recovery: "Read the same hint before any further edit." };
      }
    });
  }
  grammar(input: z.input<typeof triggerGrammarSchema>) {
    const args = triggerGrammarSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const { grammar } = await this.nativeGrammar(context.window, args.path);
      await context.guardArchive();
      return { path: args.path, ...grammar, mapMutation: false as const };
    });
  }
  grammarSet(input: z.input<typeof triggerGrammarSetSchema>, history?: { token: string; paths?: readonly string[] }) {
    const args = triggerGrammarSetSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const before = await this.nativeGrammar(context.window, args.path);
      if (before.grammar.grammarFingerprint !== args.expectedGrammarHash) throw Error("LIVE_TRIGGER_GRAMMAR_CHANGED");
      const base = { path: args.path, previousText: before.grammar.text, previousUseDefault: before.grammar.useDefault,
        saved: false, retryMutation: false };
      await context.guardArchive();
      if (before.grammar.useDefault === args.useDefault && (args.useDefault || before.grammar.text === args.text))
        return { ...base, ...before.grammar, status: "unchanged", mapMutation: false as const };
      if (!args.useDefault) {
        const { items } = before.selection.detail;
        const parameters = items.filter((item) => item.depth === 1 && item.text === "Parameters");
        if (parameters.length !== 1) throw Error("LIVE_TRIGGER_GRAMMAR_PARAMETERS_UNCONFIRMED");
        const slots = (text: string) => new Set([...text.matchAll(/~([^~\r\n]+)~/g)].map((match) => match[1]));
        const currentSlots = slots(before.grammar.text), requestedSlots = slots(args.text);
        const parameterCount = items.filter((item) => item.parent === parameters[0].handle).length;
        if (currentSlots.size !== parameterCount || requestedSlots.size !== currentSlots.size ||
            [...currentSlots].some((slot) => !requestedSlots.has(slot)) || args.text.replace(/~[^~\r\n]+~/g, "").includes("~"))
          throw Error("LIVE_TRIGGER_GRAMMAR_PARAMETERS_CHANGED");
      }
      try {
        let current = before;
        const update = async (field: "trigger_grammar_mode" | "trigger_grammar_text", payload: string) => {
          const window = await context.currentWindow();
          const token = field === "trigger_grammar_text" ? history?.token : undefined;
          const changed = z.object({
            status: z.literal("submitted"), nativeHistoryUnchanged: z.literal(true).optional(),
          }).parse(await this.desktop.command(window, 69, {
            ...current.identity, field, expected: current.grammar.grammarFingerprint, payload, token,
          }));
          if (token && changed.nativeHistoryUnchanged !== true) throw Error("LIVE_TRIGGER_GRAMMAR_NATIVE_HISTORY_CHANGED");
          current = await this.nativeGrammar(await context.currentWindow(), args.path);
          await context.guardArchive();
        };
        const modeChanged = before.grammar.useDefault !== args.useDefault;
        const historyText = triggerHintSetSchema.shape.text.min(1);
        if (history && !args.useDefault && before.grammar.text !== args.text && !historyText.safeParse(before.grammar.text).success)
          throw Error("LIVE_TRIGGER_GRAMMAR_HISTORY_VALUE_UNSUPPORTED");
        if (modeChanged) {
          await update("trigger_grammar_mode", args.useDefault ? "1" : "0");
          if (current.grammar.useDefault !== args.useDefault) throw Error("LIVE_TRIGGER_GRAMMAR_MODE_UNCONFIRMED");
        }
        const modeState = current.grammar;
        const textChanged = !args.useDefault && modeState.text !== args.text;
        let modeGraph: Graph | undefined;
        if (history?.paths && modeChanged && textChanged) {
          if (!historyText.safeParse(modeState.text).success)
            throw Error("LIVE_TRIGGER_GRAMMAR_HISTORY_VALUE_UNSUPPORTED");
          const window = await context.currentWindow();
          modeGraph = await this.nativeGraph(window, history.paths);
          current = await this.nativeGrammar(window, args.path);
          if (current.grammar.grammarFingerprint !== modeState.grammarFingerprint)
            throw Error("LIVE_TRIGGER_GRAMMAR_CHANGED");
        }
        if (!args.useDefault && textChanged) await update("trigger_grammar_text", args.text);
        const withoutGrammar = (state: typeof before) => structuralTree(state.selection.detail.items).map((row, index) =>
          state.selection.detail.items[index] === state.row ? { ...row, text: "" } : row);
        const verified = current.grammar.useDefault === args.useDefault &&
          (args.useDefault || current.grammar.text === args.text) &&
          JSON.stringify(withoutGrammar(before)) === JSON.stringify(withoutGrammar(current)) &&
          JSON.stringify(structuralTree(before.selection.left.items)) === JSON.stringify(structuralTree(current.selection.left.items));
        return { ...base, ...current.grammar, status: verified ? "applied" : "verification_failed", nativeGrammarVerified: verified,
          ...(history && { grammarHistory: {
            modeChanged, textChanged,
            ...(modeGraph && { modeState: { text: modeState.text, useDefault: modeState.useDefault }, modeGraph }),
          } }),
        };
      } catch (error) {
        return { ...base, status: "unknown", error: String(error), recovery: "Read the same grammar before any further edit." };
      }
    });
  }
  private async readScriptMode(window: EditorWindow, path: string) {
    const pane = await this.definitionField(window, path, "Options");
    const mode = nativeScriptMode.parse(await this.desktop.command(window, 50, {
      ...pane.identity, field: "trigger_script_mode_read", expected: pane.expected,
    }));
    return { ...pane, mode };
  }
  private async readScriptCode(window: EditorWindow, path: string) {
    const pane = await this.definitionField(window, path, "Custom Script Code");
    const script = nativeScriptCode.parse(await this.desktop.command(window, 50, {
      ...pane.identity, field: "trigger_script_read", expected: pane.expected,
    }));
    return { ...pane, script };
  }
  private async readScript(window: EditorWindow, path: string) {
    const { mode } = await this.readScriptMode(window, path);
    const pane = await this.readScriptCode(window, path);
    return { ...pane, enabled: mode.enabled, scriptFingerprint: mode.fingerprint + ":" + pane.script.fingerprint };
  }
  customScript(input: z.input<typeof triggerCustomScriptSchema>) {
    const args = triggerCustomScriptSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      const current = await this.readScript(context.window, args.path);
      await context.guardArchive();
      return { path: args.path, code: current.script.code, enabled: current.enabled,
        scriptFingerprint: current.scriptFingerprint, pendingNativeBuffer: current.script.modified, mapMutation: false as const };
    });
  }
  customScriptSet(input: z.input<typeof triggerCustomScriptSetSchema>, historyPaths?: readonly string[]) {
    const args = triggerCustomScriptSetSchema.parse(input);
    return this.declarationOperation(args, async (context) => {
      let before = await this.readScript(context.window, args.path);
      if (before.scriptFingerprint !== args.expectedScriptHash) throw Error("LIVE_TRIGGER_SCRIPT_CHANGED");
      const code = args.code ?? before.script.code;
      const enabled = args.enabled ?? before.enabled;
      const codeChanged = code !== before.script.code, modeChanged = enabled !== before.enabled;
      const base = { path: args.path, saved: false, retryMutation: false };
      await context.guardArchive();
      if (!codeChanged && !modeChanged)
        return { ...base, status: "unchanged", code, enabled, scriptFingerprint: before.scriptFingerprint, mapMutation: false };
      if (before.script.modified) throw Error("LIVE_TRIGGER_SCRIPT_MANUAL_BUFFER");
      if (historyPaths && codeChanged && !before.enabled)
        throw Error("LIVE_TRIGGER_SCRIPT_HISTORY_REQUIRES_ACTIVE_IMPLEMENTATION");
      const watchedOwners = new Set(historyPaths?.filter(path => path !== args.path).map(path => path.split("/").at(-1)));
      const readCallers = async () => {
        try {
          const { receipt } = await this.nativeUsage(context, { ...args, offset: 0 });
          if (receipt.state !== "All" || receipt.nextOffset !== null ||
              receipt.headers.join("|") !== "Type|Name|Local|State|Count") return [];
          return receipt.rows.filter(([kind, owner, , , count]) =>
            watchedOwners.has(owner) && (kind === "Trigger" || kind === "Function") && count === "1")
            .map(([, owner, caption]) => ({ owner, caption }));
        } catch (error) {
          if (!String(error).includes('"LIVE_TRIGGER_USAGE_UNAVAILABLE"')) throw error;
          return [];
        }
      };
      try {
        const checkCallers = modeChanged && watchedOwners.size > 0;
        const previousCallers = checkCallers ? await readCallers() : [];
        if (checkCallers) {
          const current = await this.readScript(await context.currentWindow(), args.path);
          if (current.scriptFingerprint !== before.scriptFingerprint || current.script.modified)
            throw Error("LIVE_TRIGGER_SCRIPT_CHANGED");
          before = current;
        }
        if (codeChanged) {
          z.object({ status: z.literal("submitted"), originalDocumentDirty: z.literal(true) }).parse(
            await this.desktop.command(await context.currentWindow(), 69, {
              ...before.identity, field: "trigger_script_set", expected: before.script.fingerprint, payload: code,
            }),
          );
        }
        const codeGraph = historyPaths && codeChanged && modeChanged
          ? await this.nativeGraph(await context.currentWindow(), historyPaths) : undefined;
        if (modeChanged) {
          const window = await context.currentWindow();
          const current = await this.readScriptMode(window, args.path);
          if (current.mode.enabled !== before.enabled) throw Error("LIVE_TRIGGER_SCRIPT_MODE_CHANGED");
          z.object({ status: z.literal("submitted") }).parse(await this.desktop.command(window, 69, {
            ...current.identity, field: "trigger_script_mode", expected: current.mode.fingerprint, payload: enabled ? "1" : "0",
          }));
        }
        const after = await this.readScript(await context.currentWindow(), args.path);
        await context.guardArchive();
        const metadata = (state: typeof before) => state.selection.detail.items.filter((row) =>
          row.depth === 1 && !row.text.startsWith("Options:") && !["Local Variables", "Actions"].includes(row.text))
          .map((row) => row.text);
        const structure = (state: typeof before) => structuralTree(state.selection.detail.items);
        const verified = after.enabled === enabled && after.script.code === code && !after.script.modified &&
          JSON.stringify(structuralTree(before.selection.left.items)) === JSON.stringify(structuralTree(after.selection.left.items)) &&
          (modeChanged ? JSON.stringify(metadata(before)) === JSON.stringify(metadata(after)) :
            JSON.stringify(structure(before)) === JSON.stringify(structure(after)));
        const currentCallers = verified && previousCallers.length ? await readCallers() : [];
        return { ...base, status: verified ? "needs_validation" : "verification_failed",
          nativeScriptVerified: verified, code: after.script.code, enabled: after.enabled,
          scriptFingerprint: after.scriptFingerprint, compilationRequired: true,
          ...(historyPaths && { scriptHistory: { previousCode: before.script.code, previousEnabled: before.enabled, codeGraph,
            previousCallers, currentCallers } }),
        };
      } catch (error) {
        return { ...base, status: "unknown", error: String(error),
          recovery: "Read the same custom script and current editor state before making another edit." };
      }
    });
  }
  declaration(input: z.input<typeof triggerDeclarationSchema>) {
    const a = triggerDeclarationSchema.parse(input);
    return this.declarationOperation(a, (c) => readDeclaration(c, a));
  }
  declarationSet(input: z.input<typeof triggerDeclarationSetSchema>) {
    const a = triggerDeclarationSetSchema.parse(input);
    return this.declarationOperation(a, (c) => setDeclaration(c, a));
  }
  newDeclaration(input: z.input<typeof triggerNewDeclarationSchema>) {
    const a = triggerNewDeclarationSchema.parse(input);
    return this.declarationOperation(a, (c) => newDeclaration(c, a));
  }
  memberCreate(input: z.input<typeof triggerMemberCreateSchema>) {
    const a = triggerMemberCreateSchema.parse(input);
    return this.declarationOperation(a, (c) => createTriggerMember(c, a));
  }
  memberList(input: z.input<typeof triggerMemberListSchema>) {
    const a = triggerMemberListSchema.parse(input);
    return this.declarationOperation(a, (c) => listTriggerMembers(c, a));
  }
  declarationRename(input: z.input<typeof triggerDeclarationRenameSchema>) {
    const a = triggerDeclarationRenameSchema.parse(input);
    return this.declarationOperation(a, (c) => renameDeclaration(c, a));
  }
  memberVerify(input: z.input<typeof triggerMemberVerifySchema>) {
    const a = triggerMemberVerifySchema.parse(input);
    return this.declarationOperation(a, (c) => verifyTriggerMember(c, a));
  }
  async rename(input: z.infer<typeof triggerRenameSchema>) {
    return this.run(async () => {
      const args = triggerRenameSchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const before = await this.fullTree(w);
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
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        try {
          const submitted = z
            .object({ submitted: z.literal(true), displaySuffix: z.string().default("") })
            .parse(
              await this.desktop.command(w, 66, {
                unit: "28",
                field: selected.handle,
                expected: before.fingerprint,
                value: args.name,
              }),
            );
          const current = await this.window(target, w),
            after = await this.fullTree(current);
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
  async bindingOptions(input: z.input<typeof triggerBindingOptionsSchema>) {
    return this.bindingImpl(triggerBindingOptionsSchema.parse(input), true);
  }
  async bind(input: z.input<typeof triggerBindSchema>) {
    return this.bindingImpl(triggerBindSchema.parse(input), false);
  }
  private async bindingImpl(
    args: z.infer<typeof triggerBindSchema> | z.infer<typeof triggerBindingOptionsSchema>,
    listOnly: boolean,
  ) {
    return this.run(async () => {
      const archive = await this.archive(args.archive),
        target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectItemParameters(w, args);
        if (selected.parameters.fingerprint !== args.expectedParameterHash)
          throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
        const rows = selected.parameters.items.filter(
            (row) => row.parent === selected.parameterGroup.handle,
          ),
          parameter = rows[args.parameterIndex - 1];
        if (!parameter || !parameter.text.includes(":"))
          throw Error("LIVE_TRIGGER_PARAMETER_NOT_BINDABLE");
        const guardArchive = async () => {
          if ((await this.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        };
        const result = await editParameterBinding({
          desktop: this.desktop,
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
          pause: this.pause,
          guardArchive,
        });
        if (result.status !== "submitted") return { ...result, ...triggerNestedFields(args) };
        try {
          const afterDetail = await this.moduleTree(result.window, 134),
            afterParams = await this.moduleTree(result.window, 468);
          const verified = verifyParameterRebind(
            selected.parameters.items,
            afterParams.items,
            parameter.handle,
            "allowTypeReset" in args && args.allowTypeReset === true,
          );
          const preserved = detailPreserved(selected.detail, afterDetail, selected.item.handle);
          const literal = verified.bound?.text.split(": ").slice(1).join(": ").trim();
          let exactText = false;
          if (!listOnly && args.source === "value" && args.literalType === "Text" &&
              result.nativeType === "Text" && typeof args.value === "string" && literal?.endsWith('.."') &&
              !triggerStringMatches(literal, args.value) && verified.verified && verified.bound && preserved) {
            const current = await this.selectItemParameters(result.window, {
              ...args, expectedDetailHash: afterDetail.fingerprint,
            });
            if (current.parameters.fingerprint !== afterParams.fingerprint)
              throw Error("LIVE_TRIGGER_PARAMETER_CHANGED");
            const readback = await editParameterBinding({
              desktop: this.desktop, window: result.window, source: "value",
              triggerHandle: current.trigger.handle, itemHandle: current.item.handle,
              parameterHandle: verified.bound.handle, leftHash: current.left.fingerprint,
              detailHash: current.detail.fingerprint, parameterHash: current.parameters.fingerprint,
              inspectTextLiteral: true, guardArchive, pause: this.pause,
            });
            exactText = readback.status === "inspected_literal" && readback.literal === args.value;
          }
          const literalVerified =
            args.source !== "value" ||
            (!!literal &&
              (typeof args.value === "boolean"
                ? result.nativeType === "Boolean" && literal === (args.value ? "True" : "False")
                : typeof args.value === "string"
                  ? result.nativeType === (args.literalType ?? "String") && (exactText || triggerStringMatches(literal, args.value))
                : /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(literal) && Number(literal) === args.value) &&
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
  async move(input: z.input<typeof triggerMoveSchema>) {
    const args = triggerMoveSchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive),
        target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectTrigger(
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
          text === "Events"
            ? "event"
            : ["If", "Conditions"].includes(text)
              ? "condition"
              : "action";
        if (kind(selected.group.text) !== kind(destination.text))
          throw Error("LIVE_TRIGGER_MOVE_KIND_MISMATCH");
        const children = selected.detail.items.filter((row) => row.parent === destination.handle),
          after = args.afterIndex ?? children.length;
        if (after > children.length)
          throw Error("LIVE_TRIGGER_MOVE_DESTINATION_INDEX_OUT_OF_RANGE");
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
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        const pendingId = randomUUID();
        try {
          let receipt = (await this.desktop.command(w, 68, {
            unit: insertion.handle,
            field: source.handle,
            expected: selected.detail.fingerprint,
            value: "begin",
            token: pendingId,
          })) as Record<string, unknown>;
          for (let i = 0; i < 50 && receipt.status === "pending"; i++) {
            await this.pause(100);
            receipt = (await this.desktop.command(w, 68, {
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
          const current = await this.window(target, w);
          if (!current.enabled) throw Error("LIVE_TRIGGER_TRANSFER_DIALOG_PRESENT");
          const actual = await this.moduleTree(current, 134);
          const observed = JSON.stringify(structuralTree(actual.items));
          const verified = nativeReceipt.phase === "pasted" && observed === JSON.stringify(structuralTree(expected));
          const unchanged = nativeReceipt.phase === "paste_unavailable" && nativeReceipt.nativeTreeVerified &&
            observed === JSON.stringify(structuralTree(selected.detail.items));
          return {
            status:
              unchanged && nativeReceipt.clipboardRestored ? "stopped" :
              verified && nativeReceipt.clipboardRestored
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
  async recoverMove(input: z.input<typeof triggerMoveRecoverySchema>) {
    const args = triggerMoveRecoverySchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive),
        w = await this.window({ archive: archive.archive, windowId: args.windowId });
      return withEditorLease(w, async () => {
        let response = (await this.desktop.command(w, 68, {
          value: args.action === "cancel" ? "cancel" : "advance",
          token: args.pendingId,
        })) as Record<string, unknown>;
        for (let i = 0; i < 50 && response.status === "pending"; i++) {
          await this.pause(100);
          response = (await this.desktop.command(w, 68, {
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
  async editGraph(input: z.input<typeof triggerGraphEditSchema>) {
    const args = triggerGraphEditSchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive),
        target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const selected = await this.selectTrigger(
          w,
          args.path,
          triggerSectionLabel[args.section],
          args.groupPath,
          args.expectedDetailHash,
        );
        const children = selected.detail.items.filter(
            (row) => row.parent === selected.group.handle,
          ),
          item = children[args.itemIndex - 1];
        if (!item) throw Error("LIVE_TRIGGER_ITEM_INDEX_OUT_OF_RANGE");
        if (
          ["Events", "Conditions", "Local Variables", "Actions", "If", "Then", "Else"].includes(
            item.text,
          )
        )
          throw Error("LIVE_TRIGGER_PROTECTED_GROUP");
        if (
          (args.operation === "up" && args.itemIndex === 1) ||
          (args.operation === "down" && args.itemIndex === children.length)
        )
          throw Error("LIVE_TRIGGER_MOVE_BOUNDARY");
        if ((await this.archive(target.archive)).sha256 !== archive.sha256)
          throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
        if (args.operation === "enable" || args.operation === "disable") {
          const nested = !!args.groupPath?.length;
          const before = await this.triggerRowsWithFlags(w, selected.detail, nested);
          const index = selected.detail.items.indexOf(item), enabled = args.operation === "enable";
          if (before[index].enabled === undefined) throw Error("LIVE_TRIGGER_FLAG_BRANCH_REQUIRED");
          const meta = { path: args.path, operation: args.operation, section: args.section, ...triggerNestedFields(args), itemIndex: args.itemIndex, saved: false, retryMutation: false };
          if (before[index].enabled === enabled) return { ...meta, status: "unchanged", enabled, mapMutation: false };
          try {
            z.object({ submitted: z.literal(true) }).parse(await this.desktop.command(w, 67, {
              unit: "134", field: item.handle, expected: selected.detail.fingerprint, value: args.operation,
            }));
            const after = await this.triggerRowsWithFlags(w, await this.moduleTree(w, 134), nested);
            const expected = before.map((row, i) => i === index ? { ...row, enabled } : row);
            if (JSON.stringify(after) !== JSON.stringify(expected)) throw Error("LIVE_TRIGGER_ROW_STATE_UNCONFIRMED");
            return { ...meta, status: "applied", enabled, nativeTreeVerified: true };
          } catch (error) { return { ...meta, status: "unknown", error: String(error) }; }
        }
        let submitted = false;
        try {
          submitted = true;
          z.object({ submitted: z.literal(true) }).parse(
            await this.desktop.command(w, 67, {
              unit: "134",
              field: item.handle,
              expected: selected.detail.fingerprint,
              value: args.operation,
            }),
          );
          let after: FullTree | undefined;
          for (let i = 0; i < 50; i++) {
            const current = await this.window(target, w);
            if (!current.enabled) throw Error("LIVE_TRIGGER_GRAPH_DIALOG_PRESENT");
            after = await this.moduleTree(current, 134);
            if (after.fingerprint !== selected.detail.fingerprint) break;
            await this.pause(100);
          }
          if (!after) throw Error("LIVE_TRIGGER_GRAPH_COMPLETION_UNKNOWN");
          const verification = verifyGraphEdit(
            selected.detail.items,
            after.items,
            item.handle,
            args.operation,
          );
          return {
            status: verification.verified ? "applied" : "verification_failed",
            path: args.path,
            operation: args.operation,
            ...triggerNestedFields(args),
            itemIndex: args.itemIndex,
            movedPath: "movedPath" in verification ? verification.movedPath : undefined,
            nativeTreeVerified: verification.verified,
            detailFingerprint: after.fingerprint,
            copiesCreated: 0,
            reopensMap: false,
            saved: false,
            retryMutation: false,
          };
        } catch (error) {
          return {
            status: submitted ? "unknown" : "stopped",
            path: args.path,
            error: String(error),
            saved: false,
            retryMutation: false,
            recovery:
              "Inspect this document and any native confirmation. Do not repeat an uncertain block edit.",
          };
        }
      });
    });
  }
  async appendAction(input: z.infer<typeof triggerAppendActionSchema>) {
    const args = triggerAppendActionSchema.parse(input);
    if (args.action === "gather_workers")
      return this.appendGuiItem({
        kind: "action", verifyWorkerDefaults: true,
        args: { ...args, action: "definition_default", actionName: workerActionName,
          category: "Unit", origin: "Liberty", useDefaults: true },
      });
    return this.appendGuiItem({ kind: "action", args });
  }
  async appendEvent(input: z.input<typeof triggerAppendEventSchema>) {
    return this.appendGuiItem({ kind: "event", args: triggerAppendEventSchema.parse(input) });
  }
  async appendCondition(input: z.input<typeof triggerAppendConditionSchema>) {
    return this.appendGuiItem({
      kind: "condition",
      args: triggerAppendConditionSchema.parse(input),
    });
  }
  private async prepareTriggerPicker(w: EditorWindow, archive: { archive: string; sha256: string }, args: {
    path: string;
    kind: TriggerPickerKind;
    section?: "actions" | "conditions";
    groupPath?: number[];
    expectedDetailHash?: string;
  }) {
    const section = args.kind === "condition" ? args.section ?? "conditions" : args.kind === "event" ? "events" : "actions";
    const { left, trigger, detail, group } = await this.selectTrigger(
      w, args.path, triggerSectionLabel[section], args.groupPath, args.expectedDetailHash,
    );
    assertTriggerContainer(group, !!args.groupPath?.length);
    if (args.groupPath?.length && (["Conditions", "If"].includes(group.text) !== (args.kind === "condition")))
      throw Error("LIVE_TRIGGER_CHILD_CONTAINER_KIND_MISMATCH");
    const insertion = detail.items.filter((item) => item.parent === group.handle).at(-1) ?? group;
    z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(w, 55, {
      unit: "134", field: insertion.handle, expected: detail.fingerprint,
    }));
    if ((await this.archive(archive.archive)).sha256 !== archive.sha256)
      throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
    const token = randomUUID();
    const dialog = z.object({
      title: z.literal(triggerPickerTitle[args.kind]), fingerprint: z.string(),
      initial: z.string(), manualInput: z.boolean(),
    });
    const read = async () => dialog.parse(await readOwnedTriggerDialog(this.desktop, w, token, this.pause));
    const wait = async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        try { return await read(); }
        catch (error) {
          if (!String(error).includes("DIALOG_NOT_READY")) throw error;
        }
        await this.pause(100);
      }
      throw Error("LIVE_TRIGGER_ACTION_DIALOG_NOT_READY");
    };
    const open = async () => {
      z.object({ status: z.literal("pending") }).parse(await this.desktop.command(w, 51, {
        unit: randomUUID(), field: `trigger.${args.kind}`, token,
        expected: left.fingerprint + ":" + detail.fingerprint,
        value: trigger.handle + ":" + insertion.handle,
      }));
      return wait();
    };
    const waitForClose = async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const current = this.desktop.window
          ? await this.desktop.window(w.windowId)
          : (await this.desktop.windows()).find((x) => x.windowId === w.windowId);
        if (!current || current.processId !== w.processId || current.processStart !== w.processStart)
          throw Error("LIVE_TRIGGER_WINDOW_CHANGED");
        if (current.enabled) return current;
        await this.pause(100);
      }
      throw Error("LIVE_TRIGGER_ACTION_COMPLETION_UNKNOWN");
    };
    const cancel = async () => {
      const current = await read();
      if (current.manualInput || current.fingerprint !== current.initial)
        throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
      z.object({ cancelRequested: z.literal(true) }).parse(await this.desktop.command(w, 54, {
        token, expected: current.fingerprint,
      }));
      await waitForClose();
    };
    return { trigger, detail, group, token, open, read, wait, waitForClose, cancel };
  }
  async pickerChoices(input: z.input<typeof triggerPickerSchema>) {
    return this.run(async () => {
      const args = triggerPickerSchema.parse(input), archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId }, w = await this.window(target);
      return withEditorLease(w, async () => {
        const picker = await this.prepareTriggerPicker(w, archive, args);
        let cancelRequested = false;
        try {
          const dialog = await picker.open();
          if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
            throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
          const page = triggerPickerPage.parse(await this.desktop.command(w, 52, {
            token: picker.token, field: "picker_choices", value: args.query,
            unit: String(args.offset), expected: dialog.fingerprint,
          }));
          cancelRequested = true;
          await picker.cancel();
          await this.window(target, w);
          if ((await this.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          return { ...page, path: args.path, kind: args.kind, offset: args.offset,
            detailFingerprint: picker.detail.fingerprint, mapMutation: false as const };
        } catch (error) {
          if (!cancelRequested) await picker.cancel().catch(() => undefined);
          throw error;
        }
      });
    });
  }
  private async appendGuiItem(
    input:
      | { kind: "action"; args: z.infer<typeof triggerAppendActionSchema>; verifyWorkerDefaults?: true }
      | { kind: "event"; args: z.infer<typeof triggerAppendEventSchema> }
      | { kind: "condition"; args: z.infer<typeof triggerAppendConditionSchema> },
  ) {
    return this.run(async () => {
      const args = input.args,
        archive = await this.archive(args.archive),
        isEvent = input.kind === "event";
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
        ? origin ? "definition_default" : "builtin_default"
        : eventArgs
          ? eventArgs.event
          : actionArgs!.action;
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      return withEditorLease(w, async () => {
        const { trigger, detail, group, token, open, read, wait, waitForClose, cancel } =
          await this.prepareTriggerPicker(w, archive, {
            path: args.path, kind: input.kind, section: conditionArgs?.section,
            groupPath: nesting?.groupPath, expectedDetailHash: nesting?.expectedDetailHash,
          });
        let commitAttempted = false,
          actionVerified = false;
        try {
          let dialog = await open();
          if (dialog.manualInput || dialog.fingerprint !== dialog.initial)
            throw Error("LIVE_TRIGGER_ACTION_DIALOG_CHANGED");
          const selection = z.object({ optionsSet: z.literal(true), category: z.string() }).parse(
            await this.desktop.command(w, 59, {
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
          if ((await this.archive(target.archive)).sha256 !== archive.sha256)
            throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
          commitAttempted = true;
          z.object({ submitted: z.literal(true) }).parse(
            await this.desktop.command(w, 58, {
              token,
              expected: dialog.fingerprint,
              field: nativeAction,
              value: selection.category,
              ...(origin ? { unit: origin } : {}),
            }),
          );
          const current = await waitForClose();
          const after = await this.moduleTree(current, 134);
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
              desktop: this.desktop,
              window: current,
              triggerHandle: trigger.handle,
              actionHandle: addedRoot!.handle,
              left: await this.fullTree(current),
              detail: after,
              seconds: periodic ? eventArgs!.seconds! : actionArgs!.seconds!,
              tree: (window, id) => this.moduleTree(window, id),
              guardArchive: async () => {
                if ((await this.archive(target.archive)).sha256 !== archive.sha256)
                  throw Error("LIVE_TRIGGER_ARCHIVE_CHANGED");
              },
              pause: this.pause,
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
                initialLabel: addedRoot!.text, finalLabel: wait.nativeLabel,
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
              const panel = await this.selectItemParameters(current, triggerParametersSchema.parse({
                ...target, path: args.path, section: "actions", groupPath: nesting?.groupPath,
                itemIndex: groupChildren.length, expectedDetailHash: after.fingerprint,
              }));
              const rows = triggerChildren(panel.parameters.items, panel.parameterGroup);
              workerDefaults = panel.item.text === addedRoot.text &&
                workerCaptionMatches(panel.item.text, 1) && workerParametersMatch(panel.root.text, rows, 1);
            } catch {
              // The editor already inserted the action. Report a partial edit if its parameters cannot be read.
            }
          }
          return {
            status: placeholderInserted
              ? "partial"
              : verified ? (defaults ? "needs_parameters" : "applied") : "verification_failed",
            path: args.path,
            kind,
            ...(placeholderInserted && {
              placeholderInserted: true,
              recovery: "The original editor inserted an empty Custom Script instead of the selected definition. Inspect the new row before continuing.",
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
              action: "gather_workers", status: workerDefaults ? "applied" : "partial",
              parametersVerified: workerDefaults, parameterState: workerDefaults ? "verified" : "editor_defaults_unverified",
              ...(!workerDefaults && { recovery: "Inspect the inserted worker order and both native parameters before continuing." }),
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
            ...(actionVerified
              ? periodic
                ? { createdEvent: true }
                : { createdAction: true }
              : {}),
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
  async inspect(input: Target) {
    return this.run(async () => {
      const target = triggerTargetSchema.parse(input),
        archive = await this.archive(target.archive);
      target.archive = archive.archive;
      const w = await this.window(target);
      return withEditorLease(w, async () => ({
        roots: await this.roots(w),
        archiveSha256: archive.sha256,
        windowId: w.windowId,
        copiesCreated: 0,
        mapMutation: false,
      }));
    });
  }
  async create(
    input: z.input<typeof triggerCreateSchema>,
    captureHistory?: (entry: TriggerLibraryHistoryCapture) => void,
  ) {
    const args = triggerCreateSchema.parse(input);
    const plan = args.plan ?? triggerPlanSchema.parse({
      ...(args.trigger && {
        create: { identifier: args.trigger.name, folder: args.trigger.folder },
        calls: [
          ...args.trigger.events.map(call => ({ kind: "Event", ...call })),
          ...args.trigger.conditions.map(call => ({ kind: "Condition", ...call })),
          ...args.trigger.actions.map(call => ({ kind: "Action", ...call })),
        ],
      }),
      functions: args.definitions,
    });
    return this.run(async () => {
      const started = performance.now();
      const archive = await this.archive(args.archive);
      const window = await resolveTriggerContext(
        this.desktop,
        { archive: archive.archive, windowId: args.windowId },
        this.pause,
      );
      const contextReady = performance.now();
      const prepared = await this.prepareImpl({
        archive: archive.archive,
        windowId: window.windowId,
        name: args.name,
        plan,
      }, { archive, window });
      const preparedAt = performance.now();
      const applied = await this.applyImpl(prepared.planId, captureHistory);
      const finished = performance.now();
      return {
        ...applied,
        timingMs: {
          context: Math.round(contextReady - started),
          prepare: Math.round(preparedAt - contextReady),
          apply: Math.round(finished - preparedAt),
          total: Math.round(finished - started),
        },
        planId: prepared.planId,
        sourceWindowId: args.windowId,
        windowId: window.windowId,
        archive: archive.archive,
      };
    });
  }
  async catalog(input: z.input<typeof triggerCatalogSchema>) {
    const args = triggerCatalogSchema.parse(input);
    return this.run(async () => {
      const archive = await this.archive(args.archive);
      const captured = await captureTriggerCatalog(
        this.desktop,
        { archive: archive.archive, windowId: args.windowId },
        args.references,
        this.pause,
        args.includeMissing,
      );
      return {
        references: captured.identities,
        catalogRevision: captured.revision,
        catalogReferenceCount: captured.identities.length,
        nativeCatalogVerified: captured.missing.length === 0,
        ...(args.includeMissing && { missing: captured.missing }),
        scope: captured.scope,
        archive: archive.archive,
        windowId: captured.windowId,
        mapMutation: false,
        copiesCreated: 0,
        reopensMap: false,
      };
    });
  }
  async prepare(input: z.input<typeof triggerPrepareSchema>) {
    return this.run(() => this.prepareImpl(input));
  }
  private async prepareImpl(
    input: z.input<typeof triggerPrepareSchema>,
    bound?: { archive: { archive: string; sha256: string }; window: EditorWindow },
  ) {
    for (const [id, plan] of this.plans) if (plan.expires <= Date.now()) this.plans.delete(id);
    if (this.plans.size >= 4) throw Error("LIVE_TRIGGER_PREPARED_LIMIT");
    const args = triggerPrepareSchema.parse(input),
      factory = this.factory();
    if (!factory) throw Error("LIVE_TRIGGER_GENERATOR_UNAVAILABLE");
    const archive = bound?.archive ?? await this.archive(args.archive);
    const target = { archive: archive.archive, windowId: args.windowId };
    const w = bound?.window ?? await this.window(target);
    const roots = await withEditorLease(w, () => this.roots(w));
    if (roots.items.some((n) => label(n.text) === args.name))
      throw Error("LIVE_TRIGGER_NAME_EXISTS");
    let planText: string;
    if (args.planFile !== undefined) {
      const raw = await this.workspace.readRaw(args.planFile);
      if (!raw.exists || raw.staged) throw Error("LIVE_TRIGGER_SAVED_PLAN_REQUIRED");
      planText = raw.text;
    } else planText = JSON.stringify(args.plan);
    if (Buffer.byteLength(planText) > libraryLimit) throw Error("LIVE_TRIGGER_PLAN_BYTE_LIMIT");
    const parsed: unknown = JSON.parse(planText, (_key, value: unknown) => {
      if (!value || typeof value !== "object" || !("kind" in value) || value.kind !== "text" ||
          !("value" in value) || typeof value.value !== "string" || Object.keys(value).length !== 2)
        return value;
      // The native library can carry the string argument directly. A text key
      // would require a separate TriggerStrings resource at the destination.
      return {
        kind: "call", function: "StringToText",
        args: { val: { kind: "literal", type: "string", value: value.value } },
      };
    });
    const requests = z.array(triggerPlanSchema).min(1).max(100).parse(Array.isArray(parsed) ? parsed : [parsed]);
    if (
      requests.some((r) => r.stringFiles?.length) ||
      /"translations"\s*:|"objectId"\s*:/.test(planText)
    )
      throw Error("LIVE_TRIGGER_EXTERNAL_CONTEXT_UNSUPPORTED");
    // Resolve only the referenced Game Links against this live document. The
    // generator must not mistake last-saved Data for unsaved Editor contents.
    const links = requests
      .flatMap((r) => collectGuiValues(r))
      .filter((v) => v.kind === "gamelink") as Array<{ domain: string; id: string }>;
    const uniqueLinks = [
      ...new Map(
        links.map((v) => [JSON.stringify([v.domain, v.id]), { domain: v.domain, id: v.id }]),
      ).values(),
    ];
    const catalog = uniqueLinks.length
      ? await captureTriggerCatalog(this.desktop, target, uniqueLinks, this.pause)
      : undefined;
    const id = randomUUID(),
      root = path.join(
        this.workspace.root,
        ".sc2mcp-output/editor-live/triggers",
        id,
        "Components",
      );
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, "Triggers"), "<TriggerData><Root/></TriggerData>", {
      flag: "wx",
    });
    const stringsFile = "enUS.SC2Data/LocalizedData/TriggerStrings.txt";
    const libraryRequests = requests.map((request) => ({
      ...request,
      stringFiles: [stringsFile],
    }));
    // Stage the generated graph in the private workspace. The source and
    // readback libraries are the disk evidence for the original Editor import.
    const runtime = await factory(root, "trigger-library");
    try {
      if (catalog) {
        if (!runtime.bindTriggerCatalog) throw Error("LIVE_TRIGGER_CATALOG_BINDING_UNAVAILABLE");
        runtime.bindTriggerCatalog(catalog.context);
      }
      const generated = toolValue(await runtime.call("trigger.author", {
        request: libraryRequests.length === 1 ? libraryRequests[0] : libraryRequests,
        mode: "stage",
      }));
      if (generated.accepted !== true) throw Error("LIVE_TRIGGER_GENERATOR_FAILED");
      const drafts = runtime.workspace.draftFiles();
      if (!drafts.includes("Triggers") || runtime.workspace.binary.draftFiles().length)
        throw Error("LIVE_TRIGGER_INCOMPLETE_GROUP");
      if (drafts.some((file) => file !== "Triggers" && file !== stringsFile) ||
          (await directoryManifest(root)).some((file) => file.file !== "Triggers"))
        throw Error("LIVE_TRIGGER_EXTRA_COMPONENT");
      const [graph, labels] = await Promise.all([
        runtime.workspace.readRaw("Triggers"),
        runtime.workspace.readRaw(stringsFile),
      ]);
      const xml = graph.text;
      const strings = labels.text;
      const source = createTriggerLibrary(xml, strings, args.name);
      const file = path.join(path.dirname(root), "Prepared.SC2Lib");
      await fs.writeFile(file, source, { flag: "wx" });
      const profile = nativeGuiProfile(xml);
      this.plans.set(id, {
        target,
        window: w,
        archiveSha256: archive.sha256,
        roots,
        source,
        name: args.name,
        root,
        expires: Date.now() + 600000,
        nativeProfile: profile,
        catalog: catalog
          ? { identities: catalog.identities, revision: catalog.revision }
          : undefined,
      });
      return {
        status: "prepared",
        planId: id,
        name: args.name,
        file,
        bytes: Buffer.byteLength(source),
        sha256: digest(source),
        nativeProfile: profile,
        catalogReferenceCount: catalog?.identities.length ?? 0,
        catalogRevision: catalog?.revision,
        copiesCreated: 0,
        mapMutation: false,
        saved: false,
      };
    } finally {
      await runtime.close();
    }
  }
  async apply(planId: string) {
    return this.run(() => this.applyImpl(planId));
  }
  private async applyImpl(planId: string, captureHistory?: (entry: TriggerLibraryHistoryCapture) => void) {
    const id = z.string().uuid().parse(planId),
      p = this.plans.get(id);
    if (!p || p.expires <= Date.now()) throw Error("LIVE_TRIGGER_PLAN_EXPIRED");
    const w = await this.window(p.target, p.window);
    if (p.catalog) {
      // Data can change after preparation without changing the archive or
      // trigger roots, so its identity snapshot needs a separate stale guard.
      const current = await captureTriggerCatalog(
        this.desktop,
        p.target,
        p.catalog.identities,
        this.pause,
      );
      if (current.revision !== p.catalog.revision) throw Error("LIVE_TRIGGER_CATALOG_STALE");
    }
    return withEditorLease(w, async () => {
      if (
        (await this.archive(p.target.archive)).sha256 !== p.archiveSha256 ||
        (await this.roots(w)).fingerprint !== p.roots.fingerprint
      )
        throw Error("LIVE_TRIGGER_PLAN_STALE");
      const before = captureHistory && await this.nativeGraph(w, []);
      this.plans.delete(id); // Consume before native submission. Never replay import.
      const receipt = {
        name: p.name,
        root: p.root,
        copiesCreated: 0,
        reopensMap: false,
        saved: false,
        retryMutation: false,
        nativeProfile: p.nativeProfile,
        catalogReferenceCount: p.catalog?.identities.length ?? 0,
        nativeCatalogVerified: p.catalog ? true : undefined,
      };
      try {
        const transfer = new ComponentTransfer(this.desktop);
        await transfer.library(w, p.source);
        const readback = await this.readImportedLibrary(p, w, transfer);
        await fs.writeFile(path.join(path.dirname(p.root), "Native.SC2Lib"), readback.source, { flag: "wx" });
        const verified = readback.verified;
        const unchanged = (await this.archive(p.target.archive)).sha256 === p.archiveSha256;
        let historyError: string | undefined;
        if (captureHistory && before && verified && unchanged) {
          try {
            const after = await this.nativeGraph(readback.window, []);
            captureHistory({
              name: p.name, target: p.target, window: readback.window,
              sha256: p.archiveSha256, before, after,
              restore: (token) => this.restoreImportedLibrary(p, token),
            });
          } catch (error) {
            historyError = String(error);
          }
        }
        return {
          status: verified && unchanged ? "applied" : "verification_failed",
          ...(historyError && { groupedHistory: { status: "inactive", error: historyError } }),
          ...receipt,
          nativeLibraryVerified: verified,
          existingRootLabelsVerified: true,
          archiveUnchanged: unchanged,
          nativeCompileVerified: false,
          visualVerified: false,
        };
      } catch (error) {
        return {
          status: "unknown",
          ...receipt,
          error: String(error),
          recovery:
            "Inspect this same document/library/dialog; do not repeat import, replace the archive or reopen the map",
        };
      }
    });
  }
  private async readImportedLibrary(
    plan: PreparedLibrary,
    window: EditorWindow,
    transfer: ComponentTransfer,
    token?: string,
  ) {
    const fresh = await this.window(plan.target, window);
    const roots = await this.roots(fresh);
    const added = roots.items.filter((row) => label(row.text) === plan.name);
    const original = plan.roots.items.map((row) => label(row.text)).sort();
    const retained = roots.items.map((row) => label(row.text)).filter((name) => name !== plan.name).sort();
    if (added.length !== 1 || JSON.stringify(original) !== JSON.stringify(retained))
      throw Error("LIVE_TRIGGER_ROOT_READBACK_FAILED");
    z.object({ selectionRequested: z.literal(true) }).parse(await this.desktop.command(fresh, 55, {
      unit: "28", field: added[0].handle, expected: roots.fingerprint, value: "roots",
    }));
    const exported = await transfer.library(fresh, undefined, token);
    if (!exported.source) throw Error("LIVE_TRIGGER_REEXPORT_UNCONFIRMED");
    return { window: fresh, source: exported.source, verified: triggerLibrarySignature(exported.source) === triggerLibrarySignature(plan.source) };
  }

  private restoreImportedLibrary(plan: PreparedLibrary, token: string) {
    return this.run(async () => {
      const window = await this.window(plan.target, plan.window);
      if (plan.catalog) {
        const current = await captureTriggerCatalog(this.desktop, plan.target, plan.catalog.identities, this.pause);
        if (current.revision !== plan.catalog.revision) throw Error("LIVE_TRIGGER_CATALOG_STALE");
      }
      await withEditorLease(window, async () => {
        const roots = await this.roots(window);
        const names = (tree: Tree) => tree.items.map((row) => label(row.text)).sort();
        if ((await this.archive(plan.target.archive)).sha256 !== plan.archiveSha256 ||
            JSON.stringify(names(roots)) !== JSON.stringify(names(plan.roots)))
          throw Error("LIVE_TRIGGER_LIBRARY_REPLAY_CONTEXT_CHANGED");
        z.object({ status: z.literal("submitted") }).parse(
          await this.desktop.command(window, 113, { field: "library_replay", token }),
        );
        const transfer = new ComponentTransfer(this.desktop);
        await transfer.library(window, plan.source, token);
        const result = await this.readImportedLibrary(plan, window, transfer, token);
        if (!result.verified || (await this.archive(plan.target.archive)).sha256 !== plan.archiveSha256)
          throw Error("LIVE_TRIGGER_LIBRARY_REPLAY_UNVERIFIED");
      });
    });
  }

  async verify(input: z.infer<typeof triggerVerifySchema>) {
    return this.run(async () => {
      const args = triggerVerifySchema.parse(input),
        archive = await this.archive(args.archive);
      const target = { archive: archive.archive, windowId: args.windowId },
        w = await this.window(target);
      const expected = await this.workspace.readRaw(args.expectedFile);
      if (!expected.exists || expected.staged) throw Error("LIVE_TRIGGER_SAVED_LIBRARY_REQUIRED");
      const signature = triggerLibrarySignature(expected.text);
      return withEditorLease(w, async () => {
        const roots = await this.roots(w),
          candidates = roots.items.filter((n) => label(n.text) === args.name);
        if (candidates.length !== 1) throw Error("LIVE_TRIGGER_LIBRARY_AMBIGUOUS");
        z.object({ selectionRequested: z.literal(true) }).parse(
          await this.desktop.command(w, 55, {
            unit: "28",
            field: candidates[0].handle,
            expected: roots.fingerprint,
            value: "roots",
          }),
        );
        const exported = await new ComponentTransfer(this.desktop).library(w);
        if (!exported.source) throw Error("LIVE_TRIGGER_REEXPORT_UNCONFIRMED");
        const verified = triggerLibrarySignature(exported.source) === signature;
        return {
          status: verified ? "verified" : "verification_failed",
          nativeLibraryVerified: verified,
          file: exported.file,
          name: args.name,
          nativeCompileVerified: false,
          mapMutation: false,
          saved: false,
          copiesCreated: 0,
          retryMutation: false,
        };
      });
    });
  }
  release(id: string) {
    this.plans.delete(z.string().uuid().parse(id));
    return { released: true, mapMutation: false };
  }
  async close() {
    this.closed = true;
    await this.pending;
    this.plans.clear();
    await this.desktop.close?.();
  }
}
