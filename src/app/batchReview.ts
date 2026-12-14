// Preserve advisory findings separately from blocking validation failures.
import { compactResult } from "./toolResults.js";

const modelFields = [
  "file",
  "source",
  "sha256",
  "build",
  "kind",
  "total",
  "offset",
  "items",
  "nextOffset",
  "scope",
  "issues",
  "warning",
  "bones",
  "packages",
  "engineValidated",
  "metadataCount",
];
const timelineFields = [
  "file",
  "staged",
  "unit",
  "issues",
  "items",
  "total",
  "nextOffset",
  "scope",
];
const settingsFields = [
  "directory",
  "components",
  "scope",
  "valid",
  "passed",
  "errors",
  "unknown",
  "references",
  "diagnostics",
  "players",
  "startLocationIds",
  "dryRun",
  "before",
  "after",
  "affected",
  "requiresReview",
];
const fields: Record<string, string[]> = {
  "ai.inspect": ["source", "waves", "definitions", "diagnostics"],
  "ai.references": ["source", "bindings", "links", "readOnly"],
  "ai.schedule": ["source", "items", "projection", "offset", "nextOffset", "total", "policy"],
  "ai.plan": ["planId", "dryRun", "apply", "preview"],
  "cutscene.timeline.inspect": timelineFields,
  "cutscene.timeline.conflicts": timelineFields,
  "cutscene.curves.inspect": timelineFields,
  "cutscene.timeline.plan": ["dryRun", "affected", "accepted", "apply", "validation"],
  "assets.materials": modelFields,
  "assets.dependencies": modelFields,
  "assets.animations": modelFields,
  "assets.attachments": modelFields,
  "assets.preview": [
    "file",
    "renderer",
    "sequence",
    "reportFile",
    "loadedModels",
    "htmlFile",
    "pngFile",
    "issueCount",
    "engineValidated",
  ],
  "settings.references": settingsFields,
  "settings.validate": settingsFields,
  "settings.impact": settingsFields,
  "live.document.save": [
    "componentInventory",
    "localeRisk",
    "recoverySteps",
    "triggerArtifacts",
    "pendingRevisionId",
    "recovery",
    "retryMutation",
    "verification",
    "saved",
    "sha256",
  ],
  "project.status": [
    "capabilities",
    "blockers",
    "nextActions",
    "recovery",
    "ok",
    "root",
    "profile",
    "modules",
    "unknown",
    "dependencies",
    "drafts",
    "saved",
    "editor",
    "issues",
    "next",
    "guide",
    "scope",
    "mutation",
  ],
  "world.verify": ["stage", "verifiedArchiveHash"],
  "world.critic": ["repairPlan", "status", "report"],
  "world.critic_refine": [
    "repairPlan",
    "localLightEdit",
    "localGroups",
    "campaignFillEdit",
    "draftArchive",
    "status",
  ],
  "world.plan": ["stage", "planningHistory", "levels", "survey", "timings"],
  "world.plan_intent": ["stage", "planningHistory", "levels", "survey", "timings"],
  "world.plan_campaign": ["stage", "planningHistory", "levels", "survey", "timings"],
  "world.skeleton": ["stage", "planningHistory", "levels", "survey", "timings", "cell"],
  "data.entity_card": [
    "state",
    "card",
    "locale",
    "hasLocalStrings",
    "activationWarnings",
    "cache",
    "timing",
    "revision",
    "coverage",
    "scope",
    "issues",
    "reason",
    "bytes",
    "files",
  ],
  "data.pulse_check": [
    "unit",
    "id",
    "passed",
    "issues",
    "radius",
    "amount",
    "delay",
    "duration",
    "cooldown",
    "model",
    "referenceSteps",
    "comparison",
    "scope",
  ],
  "data.explain_usage": [
    "isolation",
    "total",
    "status",
    "coverage",
    "scope",
    "reason",
    "truncated",
    "next",
    "issuePagination",
  ],
  "ui.review_hookups": [
    "source",
    "reference",
    "mode",
    "section",
    "examined",
    "unknown",
    "differences",
    "total",
    "rows",
    "next",
    "progressProperties",
    "scope",
    "file",
    "framePath",
    "template",
  ],
  "script.ai_natives": [
    "items",
    "unique",
    "overlap",
    "total",
    "next",
    "version",
    "issues",
    "reference",
    "entryFile",
    "scope",
    "compiler",
  ],
  "modkit.runtime": [
    "available",
    "state",
    "receiptSha256",
    "loadedReceiptSha256",
    "encounter",
    "restartRequired",
    "setup",
    "nodeSupported",
  ],
  "trigger.recipe_boss": ["system", "planId", "nativeProfile", "compiler"],
  "placement.retype_unit": ["id", "warnings", "entity"],
};

export function compactToolResult(tool: string, value: unknown) {
  const out = compactResult(value);
  if (!Object.hasOwn(fields, tool) || !value || typeof value !== "object") return out;
  const row = value as Record<string, unknown>;
  const extra = Object.fromEntries(
    fields[tool].filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]),
  );
  if (!Object.keys(extra).length) return out;
  const result: Record<string, unknown> = { ...(out as Record<string, unknown>), ...extra };
  delete result.resultAvailable;
  return result;
}
export function validationFailed(tool: string, value: unknown) {
  const result = value as {
    valid?: boolean;
    ok?: boolean;
    accepted?: boolean;
    passed?: boolean;
  } | null;
  return (
    result?.valid === false ||
    result?.ok === false ||
    result?.accepted === false ||
    (tool === "data.pulse_check" && result?.passed === false)
  );
}
