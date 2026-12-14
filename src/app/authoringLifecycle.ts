import type { BatchStep } from "./batchTypes.js";
import { dataRecipeCommands } from "./dataRecipeCommands.js";

export type AuthorMode = "plan" | "stage" | "save";

export function expandAuthoringCommand(
  command: { tool: string; args: Record<string, unknown>; saveFile?: string },
  mode: AuthorMode,
  base: string,
): BatchStep[] {
  const first: BatchStep = { id: base, tool: command.tool, args: command.args };
  const direct = directCommandSteps(command, mode, first);
  if (direct) return direct;
  if (mode === "plan") {
    checkPlanCommand(command);
    return [first];
  }
  if (command.tool.startsWith("live.")) return [first];
  if (command.tool === "text.apply") {
    first.args = { ...first.args, dryRun: false, stage: mode === "stage", includePreview: false };
    return [first];
  }
  const from = (field: string) => ({ $from: `${base}.${field}` });
  let apply: BatchStep | undefined, save: BatchStep | undefined;
  if (command.tool === "script.plan") {
    apply = {
      id: base + "_apply",
      tool: "script.apply",
      args: { planId: from("planId"), dryRun: false },
    };
    if (mode === "save") {
      if (!command.saveFile) throw new Error("AUTHOR_SAVE_FILE_REQUIRED");
      save = { id: base + "_save", tool: "script.save", args: { file: command.saveFile } };
    }
  } else if (
    command.tool === "project.organize" ||
    command.tool === "trigger.organize" ||
    command.tool === "trigger.custom_script" ||
    command.tool === "terrain.compose" ||
    command.tool === "terrain.assemble"
  ) {
    first.args = { ...first.args, dryRun: false, stage: true };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool: "modkit.save",
        args: {
          file: ["terrain.compose", "terrain.assemble"].includes(command.tool)
            ? { $from: base + ".saveFile" }
            : ["trigger.organize", "trigger.custom_script"].includes(command.tool) ||
                (command.tool === "project.organize" && command.args.target !== "galaxy")
              ? "Triggers"
              : ".sc2mcp/organization.json",
        },
      };
  } else if (
    command.tool === "trigger.plan_file" ||
    command.tool === "trigger.plan" ||
    command.tool === "trigger.recipe_skirmish" ||
    command.tool === "world.outpost_mission" ||
    command.tool === "trigger.recipe_hero_select"
  ) {
    apply = {
      id: base + "_apply",
      tool: "trigger.apply",
      args: { planId: from("planId"), dryRun: false, stage: true },
    };
    if (mode === "save") save = { id: base + "_save", tool: "trigger.save", args: {} };
  } else if (
    command.tool === "terrain.plan" ||
    command.tool === "terrain.site.plan" ||
    command.tool === "terrain.scene.plan" ||
    command.tool === "world.route_current" ||
    command.tool === "terrain.plan_file" ||
    command.tool === "terrain.landscape.plan" ||
    command.tool === "terrain.landscape.plan_file" ||
    command.tool === "terrain.landscape.zone.plan" ||
    command.tool === "terrain.paint" ||
    command.tool === "terrain.blend" ||
    command.tool === "terrain.cliff.paint" ||
    command.tool === "terrain.cliff.repair" ||
    command.tool === "terrain.load.repair" ||
    command.tool === "terrain.ramp.create" ||
    command.tool === "terrain.ramp.remove" ||
    command.tool === "terrain.ramp.repair" ||
    command.tool === "terrain.generate"
  ) {
    apply = {
      id: base + "_apply",
      tool: "terrain.apply",
      args: { planId: from("id"), dryRun: false, stage: true },
    };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool: "terrain.save",
        args: { planId: from("id"), dryRun: false },
      };
  } else if (command.tool === "terrain.ramp.place") {
    apply = {
      id: base + "_apply",
      tool: "terrain.modkit.apply",
      args: { planId: from("planId"), dryRun: false },
    };
    if (mode === "save")
      save = { id: base + "_save", tool: "modkit.save", args: { file: from("files.0.file") } };
  } else if (
    command.tool === "placement.addUnit" ||
    command.tool === "placement.addDoodad" ||
    command.tool === "placement.addBatch" ||
    command.tool === "placement.removeBatch" ||
    command.tool === "placement.scatterDoodads" ||
    command.tool === "placement.setVariations"
  ) {
    apply = {
      id: base + "_apply",
      tool: "placement.apply",
      args: {
        planId:
          command.tool === "placement.scatterDoodads" ? { $from: base + ".plan.id" } : from("id"),
        dryRun: false,
        stage: true,
      },
    };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool: "modkit.save",
        args: { file: command.args.objectFile ?? "Objects" },
      };
  } else if (
    command.tool === "data.apply" ||
    dataRecipeCommands.has(command.tool) ||
    command.tool === "ui.apply"
  ) {
    first.args = { ...first.args, dryRun: false, stage: true };
    if (mode === "save") {
      if (!command.saveFile) throw new Error("AUTHOR_SAVE_FILE_REQUIRED");
      save = { id: base + "_save", tool: "modkit.save", args: { file: command.saveFile } };
    }
  } else if (
    command.tool === "ai.apply" ||
    command.tool === "cutscene.compose" ||
    command.tool === "cutscene.create" ||
    command.tool === "cutscene.apply" ||
    command.tool === "cutscene.register_document"
  ) {
    first.args = { ...first.args, dryRun: false, stage: true };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool:
          command.tool === "ai.apply" || command.tool === "cutscene.register_document"
            ? "modkit.save"
            : "cutscene.save",
        args: { file: command.saveFile ?? command.args.file },
      };
  } else if (command.tool === "ui.recipe_timer") {
    first.args = { ...first.args, dryRun: false, stage: true };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool: "ui.assets.save",
        args: { transactionId: from("transaction.transactionId"), dryRun: false },
      };
  } else if (command.tool === "settings.plan" || command.tool === "settings.plan_file") {
    apply = {
      id: base + "_apply",
      tool: "settings.apply",
      args: { planId: from("id"), dryRun: false, stage: true },
    };
    if (mode === "save")
      save = {
        id: base + "_save",
        tool: "settings.save",
        args: { transactionId: { $from: base + "_apply.transactionId" }, dryRun: false },
      };
  } else if (command.tool === "document.plan" || command.tool === "document.plan_file") {
    if (mode === "stage") throw Error("AUTHOR_DOCUMENT_NO_STAGING: use plan or save");
    apply = {
      id: base + "_create",
      tool: "document.create",
      args: { planId: from("id"), dryRun: false, output: "components" },
    };
  } else if (command.tool === "map.create" || command.tool === "map.clone") {
    if (mode === "stage") throw new Error("AUTHOR_MAP_NO_STAGING: use plan or save");
    first.args = { ...first.args, dryRun: false };
  } else throw new Error("AUTHOR_LIFECYCLE_UNSUPPORTED: " + command.tool);
  return [first, ...(apply ? [apply] : []), ...(save ? [save] : [])];
}

function checkPlanCommand(command: Parameters<typeof expandAuthoringCommand>[0]) {
  const inspectCurrentComponent =
    [
      "live.settings.options",
      "live.settings.player",
      "live.settings.variants",
      "live.placement.region_rectangle",
      "live.placement.region_circle",
      "live.placement.region_diamond",
      "live.placement.region_shapes",
      "live.placement.regions",
      "live.placement.cameras",
      "live.placement.camera",
      "live.lighting.ambient",
      "live.lighting.presets",
    ].includes(command.tool) && command.args.patch === undefined;
  if (
    command.tool.startsWith("live.") &&
    !inspectCurrentComponent &&
    ![
      "live.windows",
      "live.status",
      "live.document.status",
      "live.document.history_pending",
      "live.history",
      "live.refresh.pending",
      "live.refresh.history",
      "live.memory.capabilities",
      "live.placement.inspect",
      "live.placement.inspect_object",
      "live.terrain.inspect",
      "live.terrain.point",
      "live.terrain.world_point",
      "live.terrain.seed_plan",
      "live.placement.job_status",
      "live.trigger.inspect",
      "live.trigger.tree",
      "live.trigger.details",
      "live.trigger.parameters",
      "live.trigger.localized_text_key",
      "live.ui.read",
      "live.text.read",
      "live.text.verify",
      "live.import.verify",
    ].includes(command.tool) &&
    !(command.tool === "live.text.style" && command.args.change === undefined) &&
    !(command.tool === "live.cutscene.preview" && command.args.action === "inspect") &&
    !(command.tool === "live.cutscene.actor_flag" && command.args.value === undefined) &&
    !(
      (command.tool === "live.cutscene.node_rotate" ||
        command.tool === "live.cutscene.node_height_offset") &&
      command.args.direction === "inspect"
    ) &&
    !(command.tool === "live.text.locale" && command.args.select === undefined)
  )
    throw new Error(
      "AUTHOR_LIVE_REQUIRES_STAGE: live session mutations require explicit stage/save mode",
    );
  if (command.tool === "project.test.run" || command.tool === "project.test.cancel")
    throw new Error("AUTHOR_LIVE_REQUIRES_STAGE: test run/cancel is explicit; use stage mode");
  if (command.tool === "project.undo" || command.tool === "project.redo")
    throw new Error("AUTHOR_HISTORY_REQUIRES_STAGE: use stage or save mode for history mutations");
  if (command.args.dryRun === false) throw new Error("AUTHOR_PLAN_REQUIRES_DRY_RUN");
}

function directCommandSteps(
  command: Parameters<typeof expandAuthoringCommand>[0],
  mode: AuthorMode,
  first: BatchStep,
) {
  if (command.tool === "project.quality.plan") {
    first.select = [
      "integrity",
      "roadmapReady",
      "index",
      "bindingsFile",
      "pendingDrafts",
      "coverage",
      "bindingsTotal",
      "offset",
      "nextOffset",
      "bindings",
      "scope",
    ];
    return [first];
  }
  if (command.tool === "terrain.landscape.inspect") {
    first.select = [
      "version",
      "totalZones",
      "total",
      "offset",
      "returned",
      "truncated",
      "zones",
      "routeSource",
      "padSource",
      "field",
      "staged",
    ];
    return [first];
  }
  if (command.tool === "data.card.check") return [first];
  if (["terrain.surface.sample", "text.inspect_styles", "text.context"].includes(command.tool))
    return [first];
  if (command.tool === "trigger.author") {
    if (command.args.mode !== undefined && command.args.mode !== mode)
      throw new Error("AUTHOR_TRIGGER_MODE_CONFLICT");
    first.args = { ...first.args, mode };
    return [first];
  }
}
