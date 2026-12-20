import type { ModuleSelection } from "./moduleSelection.js";

const missionTools = [
  "world.plan",
  "world.plan_campaign",
  "world.port_concept",
  "world.plan_intent",
  "world.route_current",
  "world.outpost_mission",
  "world.build",
  "world.replay_archive",
  "world.rebuild",
  "world.verify",
  "mission.contract",
  "mission.campaign",
  "mission.inspect",
  "mission.resume",
  "mission.plan",
  "mission.apply",
  "mission.layout",
  "mission.build",
  "mission.buildMod",
  "mission.checkpoint",
  "mission.decor_density",
  "mission.materials",
  "mission.styles",
  "mission.verify",
  "mission.views",
];
const projectHistoryTools = ["project.status", "project.history", "project.undo", "project.redo"];

const builderTools = new Set([
  ...missionTools,
  ...projectHistoryTools,
  "map.preview",
  "data.modkit.query",
  "document.inspect",
  "document.plan_file",
  "document.create",
  "document.validate_plan",
  "document.dependencies.list",
  "document.terrain_sets.list",
  "map.create",
  "map.import",
  "map.export",
  "map.inspect",
  "trigger.describe_functions",
  "trigger.plan_file",
  "trigger.author",
  "trigger.recipe_skirmish",
  "trigger.generate_runtime",
  "trigger.apply",
  "trigger.save",
  "trigger.validate",
  "trigger.inspect",
  "recovery.status",
  "recovery.build",
  "terrain.plan_file",
  "terrain.inspect",
  "terrain.palette",
  "terrain.cliff.paint",
  "terrain.cliff_doodad.place",
  "terrain.ramp.create",
  "terrain.ramp.remove",
  "terrain.apply",
  "terrain.save",
  "terrain.validate",
  "placement.geometry_check",
  "placement.setTints",
  "placement.addBatch",
  "terrain.decor_group.plan",
  "terrain.measure",
  "terrain.surface.sample",
  "placement.apply",
  "placement.validate",
  "placement.scan",
  "placement.regions.inspect",
  "placement.regions.apply",
  "ui.recipe_timer",
  "ui.assets.register",
  "ui.assets.save",
  "ui.hookup.validate",
  "ui.save",
  "ui.discard",
  "text.context",
  "text.inspect_styles",
  "text.apply",
  "text.validate",
  "data.apply",
  "data.query",
  "data.peek",
  "data.context",
  "data.unit.with_spells",
  "data.resolve",
  "casc.search",
  "casc.file.inspect",
  "casc.read_text",
  "casc.mount",
  "settings.inspect",
  "settings.plan_file",
  "settings.apply",
  "settings.save",
]);

/** Discovery policy only; hidden tools remain available to internal batch dispatch. */
export class ToolVisibilityPolicy {
  readonly focused: boolean;
  private readonly workflow: boolean;
  private readonly workflowTools: Set<string>;

  constructor(readonly selection: ModuleSelection) {
    this.focused = ["map-builder", "workflow", "cutscene-preview"].includes(selection.profile);
    this.workflow = ["workflow", "cutscene-preview"].includes(selection.profile);
    this.workflowTools = new Set([
      "modkit.author",
      "modkit.author_help",
      "modkit.batch",
      "modkit.tools",
      "modkit.enable_tools",
      "modkit.capabilities",
      "modkit.usage",
      ...projectHistoryTools,
      ...(selection.profile === "cutscene-preview"
        ? ["cutscene.preview", "cutscene.render"]
        : [
            "ui.preview_batch",
            "recovery.status",
            "recovery.build",
            "data.unit.with_spells",
            ...missionTools,
          ]),
    ]);
  }

  visible(name: string): boolean {
    return this.workflow
      ? this.workflowTools.has(name)
      : !this.focused || name.startsWith("modkit.") || builderTools.has(name);
  }
}
