import type { Project } from "./project.js";

export const routes = {
  inspect: ["map.inspect", "document.dependencies.list"],
  unit: ["data.query", "data.entity_card", "data.explain_usage"],
  ability: ["data.entity_card", "data.references", "data.explain_usage"],
  placement: ["data.query", "placement.scan", "placement.retype_unit"],
  trigger: ["trigger.describe_functions", "trigger.author"],
  surface: ["terrain.inspect", "terrain.surface.sample", "terrain.validate"],
  export: ["project.status", "map.inspect", "map.export"],
  editor: ["live.windows", "live.document.status"],
  play: ["project.test.plan", "project.test.run", "project.test.report"],
  recover: ["project.history", "project.undo", "project.status"],
  redo: ["project.history", "project.redo", "project.status"],
  archive: ["map.inspect", "map.import", "map.inspect"],
  mission: ["world.plan_campaign", "world.skeleton", "world.build", "world.verify"],
  text: ["text.context", "text.inspect_styles", "text.validate"],
  script: ["script.inspect", "script.validate"],
} as const;

export async function sessionStatus(
  project: Pick<Project, "workspace" | "selection">,
  args: {
    editor?: { archive: string; windowId: string };
    task?: string;
    saved?: boolean;
  },
  roots: () => string[] | undefined,
  inspect: (
    target: NonNullable<typeof args.editor>,
  ) => ReturnType<Project["live"]["document"]["status"]>,
  access: (name: string) => "direct" | "batch" | "unavailable",
) {
  const { workspace, selection } = project;
  const live = selection.modules.has("editor-live") || selection.modules.has("live");
  const history = await workspace.draftHistory.inspect();
  const files = [...new Set([...workspace.draftFiles(), ...workspace.binary.draftFiles()])].sort();
  const dependencies = roots();
  const saved = args.saved ? await workspace.history.list(0, 1) : undefined;
  const document = args.editor && live ? await inspect(args.editor) : undefined;
  const issues: string[] = [];
  if (args.editor && !live) issues.push("LIVE_PROFILE_REQUIRED");
  if (document) {
    if (document.localeRisk?.multiple) issues.push("LIVE_SAVE_MULTIPLE_LOCALES");
    if (!document.stateComplete) issues.push("INCOMPLETE_STATE");
    if (document.pendingInput || document.pendingXmlBuffers || document.dialogPresent)
      issues.push("PENDING_EDITOR_INPUT");
    if (document.documentDirty) issues.push("UNSAVED_EDITOR_CHANGES");
  }
  if (selection.unknown.length) issues.push("UNKNOWN_SELECTION");
  const task =
    args.task && Object.hasOwn(routes, args.task) ? (args.task as keyof typeof routes) : undefined;
  if (args.task && !task) issues.push("UNKNOWN_TASK");
  const steps = task ? routes[task] : [];
  const required =
    task === "editor"
      ? ["SC2 Editor", "EditorLive adapter"]
      : task === "play"
        ? ["SC2 client", "Game Toolkit"]
        : task && ["export", "archive", "mission"].includes(task)
          ? ["archive backend"]
          : task === "unit" || task === "ability"
            ? ["ModKit encounter for extended analysis"]
            : [];
  const direct = steps.filter((name) => access(name) === "direct");
  const batch = steps.filter((name) => access(name) === "batch");
  const missing = steps.filter((name) => access(name) === "unavailable");
  const blockers = [...issues, ...missing.map((tool) => "PROFILE_REQUIRED: " + tool)];
  const first = steps.find((name) => name !== "project.status");
  const next = issues.length
    ? "Review issues before any write"
    : files.length
      ? "project.history"
      : !first || missing.length
        ? "modkit.capabilities"
        : access(first) === "batch"
          ? "modkit.batch"
          : first;
  const recovery = issues.length
    ? {
        automaticRetry: false,
        inspect: document ? "live.document.status" : "project.status",
        reason: issues[0],
      }
    : missing.length
      ? { profile: "workflow", inspect: "modkit.capabilities" }
      : files.length
        ? { inspect: "project.history", mode: "draft" }
        : null;
  return {
    ok: issues.length === 0,
    capabilities: { direct, batch, missing, required, verifiedRuntime: false },
    blockers,
    nextActions: issues.length
      ? []
      : [next === "modkit.batch" ? { tool: next, step: first } : { tool: next }],
    recovery,
    mutation: false,
    root: workspace.root,
    profile: selection.profile,
    modules: [...selection.modules],
    unknown: selection.unknown,
    dependencies:
      dependencies === undefined
        ? null
        : { roots: dependencies.slice(0, 20), count: dependencies.length },
    drafts: {
      count: files.length,
      files: files.slice(0, 20),
      canRequestSave: files.length > 0,
      undo: history.undo?.revisionId,
      redo: history.redo?.revisionId,
    },
    saved: saved ? { count: saved.total, latest: saved.revisions[0]?.revisionId } : undefined,
    editor: document ?? { enabled: live, observed: false },
    issues,
    next,
    guide: task
      ? {
          task,
          steps: routes[task],
          scope:
            "Suggested sequence only. Check availability and review arguments before each change.",
        }
      : Object.keys(routes),
    scope:
      "Session snapshot only. Null dependencies mean catalog not initialized. Save requires fresh checks. Editor and workspace revisions are independent.",
  };
}
