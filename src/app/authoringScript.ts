import type { BatchStep, BatchTool } from "./mcpBatch.js";
import { coalesceDataAuthoringSteps } from "./authoringDataGroups.js";
import { coalesceAuthoringSteps } from "./authoringGroups.js";
import { refreshAuthoringAllowed } from "../modules/editorLive/refreshPolicy.js";
import { fontStyleFile } from "../core/formats/fontStylePaths.js";

import { expandAuthoringCommand, type AuthorMode } from "./authoringLifecycle.js";
import { dataRecipeCommands } from "./dataRecipeCommands.js";
import { parseCommandArguments, tokenizeCommand } from "./authoringArguments.js";

export type { AuthorMode } from "./authoringLifecycle.js";
export { authoringGuide } from "./authoringGuide.js";
type Args = Record<string, unknown>;
const aliases: Record<string, string> = {
  "map.check": "map.validate",
  "map.status": "map.inspect",
  "map.preview": "map.preview",
  "terrain.status": "terrain.inspect",
  "terrain.check": "terrain.validate",
  "terrain.pathing": "terrain.pathing.paint",
  "terrain.nav": "terrain.navigation.preview",
  "terrain.cliff": "terrain.cliff.paint",
  "terrain.ramp": "terrain.ramp.create",
  "terrain.landscape": "terrain.landscape.plan_file",
  "terrain.landscape.zone": "terrain.landscape.zone.plan",
  "objects.status": "placement.scan",
  "objects.check": "placement.validate",
  "objects.unit": "placement.addUnit",
  "objects.doodad": "placement.addDoodad",
  "objects.remove": "placement.removeBatch",
  "objects.unit_refs": "placement.gui_unit_references",
  "objects.variants": "placement.setVariations",
  "data.find": "data.peek",
  "data.unit": "data.unit.copy",
  "data.check": "data.validate",
  "logic.status": "script.inspect",
  "logic.check": "script.validate",
  "logic.symbols": "script.symbols",
  "galaxy.status": "script.inspect",
  "galaxy.check": "script.validate",
  "gui.status": "trigger.inspect",
  "gui.check": "trigger.validate",
  "gui.plan": "trigger.plan_file",
  "gui.author": "trigger.author",
  "cutscene.status": "cutscene.list_files",
  "cutscene.show": "cutscene.preview",
  "ui.status": "ui.list_files",
  "text.check": "text.validate",
  "settings.status": "settings.inspect",
  "settings.players": "settings.players.list",
  "ui.timer": "ui.recipe_timer",
  "document.empty": "document.plan",
  "ai.status": "ai.context",
  "ai.find": "ai.query",
  "ai.check": "ai.validate",
  "assets.find": "assets.search",
  "casc.find": "casc.search",
  "document.status": "document.inspect",
  "lighting.status": "lighting.inspect",
};
const directCommands = new Set([
  "live.windows",
  "live.placement.inspect",
  "live.placement.inspect_object",
  "live.terrain.inspect",
  "live.terrain.select_layer",
  "live.terrain.point",
  "live.terrain.world_point",
  "live.terrain.raise_at",
  "live.terrain.seed_plan",
  "live.terrain.seed_generate",
  "live.terrain.raise_batch",
  "live.terrain.lower",
  "live.terrain.paint_at",
  "live.terrain.paint_batch",
  "live.terrain.cliff_at",
  "live.terrain.vision_at",
  "live.terrain.vision_batch",
  "live.terrain.water_at",
  "live.terrain.water_batch",
  "live.terrain.pathing_at",
  "live.terrain.pathing_batch",
  "live.terrain.visibility_at",
  "live.terrain.visibility_batch",
  "live.terrain.flatten_all",
  "live.placement.catalog",
  "live.placement.create",
  "live.placement.create_point",
  "live.placement.region_rectangle",
  "live.placement.region_circle",
  "live.placement.region_diamond",
  "live.placement.regions",
  "live.placement.region_create",
  "live.placement.region_shapes",
  "live.placement.region_rename",
  "live.data.create_unit",
  "live.data.remove_unit",
  "live.data.attach_unit_ability",
  "live.data.detach_unit_ability",
  "live.data.create_damage_effect",
  "live.data.create_entry",
  "live.data.append_xml",
  "live.data.author_group",
  "live.data.group_recover",
  "live.placement.cameras",
  "live.placement.camera",
  "live.placement.create_group",
  "live.placement.job_start",
  "live.placement.job_status",
  "live.placement.job_cancel",
  "live.placement.prepare",
  "live.placement.duplicate",
  "live.placement.move",
  "live.placement.delete",
  "live.data.list",
  "live.data.read",
  "live.data.author",
  "live.data.release",
  "live.trigger.inspect",
  "live.trigger.state",
  "live.trigger.state_set",
  "live.trigger.hint",
  "live.trigger.hint_set",
  "live.trigger.grammar",
  "live.trigger.grammar_set",
  "live.trigger.localized_text_key",
  "live.trigger.localized_text_set",
  "live.trigger.custom_script",
  "live.trigger.custom_script_set",
  "live.trigger.tree",
  "live.trigger.rename",
  "live.trigger.append_action",
  "live.trigger.gather_workers",
  "live.trigger.append_event",
  "live.trigger.append_condition",
  "live.trigger.binding_options",
  "live.trigger.declaration",
  "live.trigger.declaration_set",
  "live.trigger.new_declaration",
  "live.trigger.patch",
  "live.trigger.patch_history",
  "live.trigger.patch_recover",
  "live.trigger.declaration_rename",
  "live.trigger.declaration_delete",
  "live.trigger.usage",
  "live.trigger.startup_inspect",
  "live.trigger.member_create",
  "live.trigger.member_delete",
  "live.trigger.member_list",
  "live.trigger.member_verify",
  "live.trigger.bind",
  "live.trigger.edit",
  "live.trigger.move",
  "live.trigger.move_recover",
  "live.trigger.append_numeric",
  "live.trigger.append_configured",
  "live.trigger.configure",
  "live.trigger.details",
  "live.trigger.parameters",
  "live.trigger.set_real",
  "live.trigger.set_integer",
  "live.trigger.set_unit",
  "live.trigger.set_placed_unit",
  "live.trigger.set_point",
  "live.trigger.set_region",
  "live.trigger.set_trigger",
  "live.trigger.set_camera",
  "live.trigger.set_game_link",
  "live.trigger.set_wait",
  "live.trigger.set_periodic",
  "live.trigger.create",
  "live.trigger.income",
  "live.trigger.prepare",
  "live.trigger.apply",
  "live.trigger.verify",
  "live.trigger.release",
  "live.ui.create",
  "live.ui.remove",
  "live.ui.rename",
  "live.ui.read",
  "live.ui.author",
  "live.ui.release",
  "live.cutscene.preview",
  "live.cutscene.export",
  "live.cutscene.animation_layer_add",
  "live.cutscene.property_layer_add",
  "live.cutscene.curve_open",
  "live.cutscene.actor_flag",
  "live.cutscene.create",
  "live.cutscene.rename",
  "live.cutscene.node_add",
  "live.cutscene.node_remove",
  "live.cutscene.node_rotate",
  "live.cutscene.node_height_offset",
  "live.cutscene.node_move",
  "live.cutscene.model_add",
  "live.cutscene.sound_add",
  "live.text.read",
  "live.text.locale",
  "live.text.create",
  "live.text.set",
  "live.text.remove",
  "live.text.style",
  "live.text.style_create",
  "live.text.author",
  "live.text.verify",
  "live.text.release",
  "live.import.prepare",
  "live.import.apply",
  "live.import.remove",
  "live.import.verify",
  "live.import.release",
  "live.refresh.prepare",
  "live.refresh.begin",
  "live.refresh.resume",
  "live.refresh.author",
  "live.refresh.call",
  "live.refresh.resources",
  "live.refresh.compile_snapshot",
  "live.refresh.adopt_compiled",
  "live.refresh.compile_begin",
  "live.refresh.compile_finish",
  "live.refresh.compile_apply",
  "live.refresh.apply",
  "live.refresh.pending",
  "live.refresh.recover",
  "live.refresh.history",
  "live.refresh.release",
  "ui.apply",
  "live.document.status",
  "live.document.save",
  "live.document.history_pending",
  "live.document.history_recover",
  "live.settings.options",
  "live.settings.player",
  "live.settings.variants",
  "live.lighting.ambient",
  "live.lighting.presets",
  "live.history",
  "live.undo",
  "live.redo",
  "live.memory.capabilities",
  "live.memory.read",
  "live.memory.set",
  "live.connect",
  "live.status",
  "live.author",
  "live.publish",
  "live.present",
  "live.pull",
  "live.disconnect",
  "project.quality.plan",
  "project.history",
  "project.undo",
  "project.redo",
  "project.test.plan",
  "project.test.combat.plan",
  "project.test.review",
  "project.test.observe",
  "project.test.run",
  "project.test.status",
  "project.test.report",
  "project.test.cancel",
  "project.organize",
  "project.check",
  "trigger.organize",
  "terrain.catalog",
  "terrain.style",
  "terrain.compose",
  "terrain.measure",
  "terrain.palette_preview",
  "terrain.visual_reference",
  "terrain.prefab",
  "terrain.site.plan",
  "terrain.scene.plan",
  "world.route_current",
  "world.outpost_mission",
  "terrain.assemble",
  "assets.measure",
  "data.presentation.check",
  "data.unit.presentation",
  "map.inspect",
  "map.validate",
  "map.create",
  "map.clone",
  "map.blueprint.list",
  "map.blueprint.inspect",
  "map.preview",
  "terrain.inspect",
  "terrain.validate",
  "terrain.palette",
  "terrain.capabilities",
  "terrain.load.inspect",
  "terrain.load.repair",
  "terrain.paint",
  "terrain.blend",
  "terrain.raise",
  "terrain.lower",
  "terrain.flatten",
  "terrain.generate",
  "terrain.cliff.paint",
  "terrain.cliff.repair",
  "terrain.ramp.create",
  "terrain.ramp.remove",
  "terrain.ramp.repair",
  "terrain.plan_file",
  "terrain.landscape.plan",
  "terrain.landscape.plan_file",
  "terrain.landscape.inspect",
  "terrain.landscape.zone.plan",
  "terrain.pathing.paint",
  "terrain.pathing.fill",
  "terrain.navigation.preview",
  "terrain.decorate",
  "terrain.objects.snap",
  "terrain.ramp.place",
  "terrain.ramp.fit",
  "terrain.modkit.inspect",
  "terrain.modkit.plan_file",
  "placement.scan",
  "placement.gui_unit_references",
  "placement.validate",
  "placement.geometry_check",
  "placement.addUnit",
  "placement.addDoodad",
  "placement.addBatch",
  "placement.removeBatch",
  "placement.scatterDoodads",
  "placement.snapToTerrain",
  "placement.setVariations",
  "data.peek",
  "data.query",
  "data.context",
  "data.resolve",
  "data.validate",
  "data.card.check",
  "data.set",
  ...dataRecipeCommands.keys(),
  "script.inspect",
  "script.validate",
  "script.symbols",
  "script.context",
  "trigger.inspect",
  "trigger.validate",
  "trigger.plan_file",
  "trigger.plan",
  "trigger.author",
  "trigger.recipe_hero_select",
  "trigger.custom_script",
  "trigger.search_functions",
  "trigger.describe_functions",
  "trigger.types",
  "ui.list_files",
  "ui.query_frames",
  "ui.get_frame",
  "ui.preview_dialogs",
  "ui.preview_batch",
  "ui.recipe_timer",
  "ui.hookup.validate",
  "text.context",
  "text.inspect",
  "text.inspect_styles",
  "text.validate",
  "text.set",
  "text.style",
  "terrain.surface.sample",
  "cutscene.list_files",
  "cutscene.context",
  "cutscene.preview",
  "cutscene.coverage",
  "cutscene.create",
  "cutscene.compose",
  "cutscene.open",
  "cutscene.inspect",
  "cutscene.validate",
  "cutscene.rig_info",
  "cutscene.facial_info",
  "settings.inspect",
  "settings.players.list",
  "settings.capabilities",
  "settings.plan_file",
  "settings.player",
  "assets.search",
  "assets.inspect",
  "assets.inspect_many",
  "assets.preview",
  "ai.context",
  "ai.query",
  "ai.validate",
  "ai.definition",
  "ai.wave",
  "casc.search",
  "casc.file.inspect",
  "casc.read_text",
  "document.inspect",
  "document.plan_file",
  "document.plan",
  "document.validate_plan",
  "lighting.inspect",
]);

function take(args: Args, key: string) {
  const value = args[key];
  delete args[key];
  return value;
}
function point(value: unknown, count: number, label: string): number[] {
  const parts = Array.isArray(value) ? value : String(value ?? "").split(",");
  const numbers = parts.map(Number);
  if (numbers.length !== count || numbers.some((n) => !Number.isFinite(n)))
    throw new Error("AUTHOR_" + label + "_COORDINATES");
  return numbers;
}
function area(args: Args) {
  const at = take(args, "at"),
    radius = take(args, "radius"),
    rect = take(args, "rect");
  if (rect !== undefined) {
    if (at !== undefined || radius !== undefined) throw new Error("AUTHOR_AREA_CONFLICT");
    const [minX, minY, maxX, maxY] = point(rect, 4, "RECT");
    return { type: "rectangle", minX, minY, maxX, maxY };
  }
  if (at !== undefined && radius !== undefined) {
    const [x, y] = point(at, 2, "AT");
    return { type: "circle", center: { x, y }, radius: Number(radius) };
  }
  if (at !== undefined || radius !== undefined) throw new Error("AUTHOR_AREA_INCOMPLETE");
  return undefined;
}
type ShorthandCommand = { tool: string; args: Args; saveFile?: string };
function liveAndSceneShorthand(
  name: string,
  args: Args,
  block?: string,
): ShorthandCommand | undefined {
  if (name === "live.placement.group" || name === "live.placement.start") {
    const type = take(args, "type"),
      points = take(args, "points"),
      expectedId = take(args, "expectedId");
    if (
      typeof type !== "string" ||
      !type ||
      typeof points !== "string" ||
      !points ||
      args.objects !== undefined
    )
      throw Error("AUTHOR_LIVE_PLACEMENT_GROUP_TYPE_AND_POINTS_REQUIRED");
    const coordinates = points.split(";");
    if (
      coordinates.length > (name === "live.placement.start" ? 50 : 8) ||
      coordinates.some((p) => !p.trim())
    )
      throw Error("AUTHOR_LIVE_PLACEMENT_GROUP_POINTS_INVALID");
    args.objects = coordinates.map((p) => {
      const [x, y] = point(p, 2, "LIVE_PLACEMENT_GROUP");
      return { type, x, y, ...(expectedId === undefined ? {} : { expectedId }) };
    });
    return {
      tool:
        name === "live.placement.start"
          ? "live.placement.job_start"
          : "live.placement.create_group",
      args,
    };
  }
  if (name === "objects.remove" || name === "objects.unit_refs") {
    const raw = take(args, "ids");
    if (raw === undefined || args.objectIds !== undefined)
      throw Error("AUTHOR_OBJECT_IDS_REQUIRED");
    const values = String(raw).split(",");
    const ids = values.map((value) => Number(value));
    if (
      values.some((value) => !/^[1-9]\d*$/.test(value)) ||
      ids.some((id) => !Number.isSafeInteger(id)) ||
      new Set(ids).size !== ids.length ||
      ids.length > 5000
    )
      throw Error("AUTHOR_OBJECT_IDS_INVALID");
    args.objectIds = ids;
    return {
      tool: name === "objects.remove" ? "placement.removeBatch" : "placement.gui_unit_references",
      args,
    };
  }
  if ((name === "live.refresh.author" || name === "live.trigger.patch") && block !== undefined) {
    if (args.script !== undefined)
      throw Error(
        name === "live.trigger.patch"
          ? "AUTHOR_TRIGGER_PATCH_SCRIPT_CONFLICT"
          : "AUTHOR_REFRESH_SCRIPT_CONFLICT",
      );
    args.script = block;
  }
  if (name === "live.refresh.resource") {
    const sessionId = take(args, "sessionId");
    return { tool: "live.refresh.resources", args: { sessionId, changes: [args] } };
  }
  if (name === "cutscene.edit" || name === "cutscene.apply") {
    const file = take(args, "file");
    const operations = block === undefined ? take(args, "operations") : JSON.parse(block);
    if (
      typeof file !== "string" ||
      !Array.isArray(operations) ||
      !operations.length ||
      operations.length > 250 ||
      (block !== undefined && args.operations !== undefined)
    )
      throw Error("AUTHOR_CUTSCENE_EDIT_ARGS");
    return { tool: "cutscene.apply", args: { ...args, file, operations }, saveFile: file };
  }
  if (name === "cutscene.register" || name === "cutscene.register_document")
    return { tool: "cutscene.register_document", args, saveFile: "ComponentList.SC2Components" };
  if (name === "text.localized") {
    const key = take(args, "key"),
      table = take(args, "table") ?? "GameStrings";
    const values: unknown = block === undefined ? take(args, "values") : JSON.parse(block);
    if (
      typeof key !== "string" ||
      !key ||
      typeof table !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_]*$/.test(table) ||
      !values ||
      typeof values !== "object" ||
      Array.isArray(values) ||
      Object.keys(args).length
    )
      throw Error("AUTHOR_TEXT_LOCALIZED_ARGS");
    const locales = Object.entries(values);
    if (
      !locales.length ||
      locales.length > 32 ||
      locales.some(
        ([locale, value]) => !/^[a-z]{2}[A-Z]{2}$/.test(locale) || typeof value !== "string",
      )
    )
      throw Error("AUTHOR_TEXT_LOCALIZED_VALUES");
    const stringFiles = Object.fromEntries(
      locales.map(([locale]) => [locale, `${locale}.SC2Data/LocalizedData/${table}.txt`]),
    );
    return {
      tool: "text.apply",
      args: { stringFiles, operations: [{ op: "text.setLocalized", key, values }] },
      saveFile: Object.values(stringFiles)[0],
    };
  }
}

function layoutAndScriptShorthand(
  name: string,
  args: Args,
  block?: string,
): ShorthandCommand | undefined {
  if (name === "ui.apply" || name === "data.apply")
    return { tool: name, args, saveFile: typeof args.file === "string" ? args.file : undefined };
  if (["ui.frame", "ui.property", "ui.anchor", "ui.remove", "ui.template"].includes(name)) {
    const file = take(args, "file"),
      common: Args = {};
    for (const key of ["dryRun", "stage", "expectedSha256", "validate", "allowInvalid", "backup"]) {
      const value = take(args, key);
      if (value !== undefined) common[key] = value;
    }
    let operation: Args;
    if (name === "ui.frame") {
      const width = take(args, "width"),
        height = take(args, "height"),
        left = take(args, "left"),
        top = take(args, "top");
      if (args.properties !== undefined && !Array.isArray(args.properties))
        throw Error("AUTHOR_UI_PROPERTIES_ARRAY_REQUIRED");
      if (args.anchors !== undefined && !Array.isArray(args.anchors))
        throw Error("AUTHOR_UI_ANCHORS_ARRAY_REQUIRED");
      const properties = Array.isArray(args.properties) ? [...args.properties] : [];
      const anchors = Array.isArray(args.anchors) ? [...args.anchors] : [];
      if (width !== undefined) properties.push({ tag: "Width", attrs: { val: width } });
      if (height !== undefined) properties.push({ tag: "Height", attrs: { val: height } });
      for (const [side, offset] of [
        ["Left", left],
        ["Top", top],
      ] as const)
        if (offset !== undefined) {
          if (anchors.some((a) => a && typeof a === "object" && a.side === side))
            throw Error("AUTHOR_UI_ANCHOR_CONFLICT");
          anchors.push({ side, relative: "$parent", pos: "Min", offset });
        }
      operation = {
        op: "create_frame",
        ...args,
        ...(properties.length ? { properties } : {}),
        ...(anchors.length ? { anchors } : {}),
      };
    } else if (name === "ui.anchor") {
      const framePath = take(args, "framePath");
      operation = { op: "set_anchor", framePath, anchor: args };
    } else
      operation = {
        op:
          name === "ui.property"
            ? "set_property"
            : name === "ui.remove"
              ? "delete_frame"
              : "apply_template",
        ...args,
      };
    return {
      tool: "ui.apply",
      args: { file, ...common, operations: [operation] },
      saveFile: typeof file === "string" ? file : undefined,
    };
  }
  if (["logic.file", "logic.function", "logic.body"].includes(name))
    name = "galaxy." + name.slice(6);
  if (name.startsWith("galaxy.") && ["file", "function", "body"].includes(name.slice(7))) {
    if (block === undefined) throw new Error("AUTHOR_GALAXY_BLOCK_REQUIRED");
    const file = take(args, "file");
    if (typeof file !== "string" || !file.endsWith(".galaxy"))
      throw new Error("AUTHOR_GALAXY_FILE_REQUIRED");
    const kind = name.slice(7),
      functionName = take(args, "name");
    if (
      Object.keys(args).length ||
      (kind === "body" && typeof functionName !== "string") ||
      (kind !== "body" && functionName !== undefined)
    )
      throw new Error("AUTHOR_GALAXY_ARGS");
    const operation =
      kind === "file"
        ? { op: "file.create", file, source: block }
        : kind === "function"
          ? { op: "function.add", file, source: block }
          : { op: "function.body", file, name: functionName, body: block };
    return { tool: "script.plan", args: { operations: [operation] }, saveFile: file };
  }
}

function terrainAndObjectShorthand(name: string, args: Args): ShorthandCommand | undefined {
  if (
    [
      "terrain.paint",
      "terrain.blend",
      "terrain.pathing",
      "terrain.pathing.paint",
      "terrain.cliff",
      "terrain.cliff.repair",
      "terrain.compose",
    ].includes(name)
  ) {
    const target = area(args);
    if (target) args.area = target;
  }
  if (["terrain.prefab", "terrain.assemble", "terrain.site.plan"].includes(name)) {
    const at = take(args, "at");
    if (at !== undefined) {
      const [x, y] = point(at, 2, "AT");
      args.anchor = { x, y };
    }
  }
  if (name === "terrain.scene.plan") {
    const bounds = take(args, "rect");
    if (bounds !== undefined) {
      if (args.bounds !== undefined) throw Error("AUTHOR_SCENE_BOUNDS_CONFLICT");
      const [minX, minY, maxX, maxY] = point(bounds, 4, "RECT");
      args.bounds = { minX, minY, maxX, maxY };
    }
  }
  if (name === "trigger.recipe_hero_select") {
    if (typeof args.heroes === "string") args.heroes = args.heroes.split(",");
    if (typeof args.players === "string") args.players = args.players.split(",").map(Number);
    else if (typeof args.players === "number") args.players = [args.players];
    const at = take(args, "at");
    if (at !== undefined) {
      const [x, y] = point(at, 2, "AT");
      args.spawn = { x, y };
    }
  }
  if (name === "terrain.ramp.place" || name === "terrain.ramp.fit") {
    if (typeof args.bounds === "string" || Array.isArray(args.bounds)) {
      const [minX, minY, maxX, maxY] = point(args.bounds, 4, "BOUNDS");
      args.bounds = { minX, minY, maxX, maxY };
    }
    const offset = take(args, "offset");
    if (offset !== undefined) {
      if (args.offsetX !== undefined || args.offsetY !== undefined)
        throw Error("AUTHOR_OFFSET_CONFLICT");
      const [x, y] = point(offset, 2, "OFFSET");
      args.offsetX = x;
      args.offsetY = y;
    }
  }
  if (name === "terrain.ramp") {
    const at = take(args, "at");
    if (at !== undefined) {
      const [x, y] = point(at, 2, "AT");
      args.center = { x, y };
    }
  }
  if (name === "terrain.raise" || name === "terrain.lower" || name === "terrain.flatten") {
    const target = area(args);
    if (!target) throw new Error("AUTHOR_TERRAIN_AREA_REQUIRED");
    const directory = take(args, "directory") ?? "";
    return {
      tool: "terrain.plan",
      args: {
        directory,
        operations: [
          {
            op:
              name === "terrain.flatten"
                ? "height.flatten"
                : name === "terrain.raise"
                  ? "height.raise"
                  : "height.lower",
            area: target,
            ...args,
          },
        ],
      },
    };
  }
  if (name === "objects.unit" || name === "objects.doodad") {
    const player = take(args, "player");
    if (player !== undefined) {
      if (name !== "objects.unit" || args.owner !== undefined)
        throw Error("AUTHOR_OBJECT_PLAYER_ALIAS");
      args.owner = player;
    }
    const at = take(args, "at");
    if (at !== undefined) {
      const coords = String(at).split(",");
      if (coords.length !== 2 && coords.length !== 3) throw new Error("AUTHOR_AT_COORDINATES");
      const xy = point(at, coords.length, "AT");
      args.position = { x: xy[0], y: xy[1], z: xy[2] ?? 0 };
      if (args.snapToTerrain === undefined) args.snapToTerrain = true;
    }
  }
}

function catalogShorthand(name: string, args: Args): ShorthandCommand | undefined {
  if (name === "data.set") {
    const object = take(args, "id"),
      path = take(args, "path"),
      value = take(args, "value"),
      file = take(args, "file") ?? "Base.SC2Data/GameData/UnitData.xml";
    if (
      typeof object !== "string" ||
      typeof path !== "string" ||
      value === undefined ||
      typeof file !== "string" ||
      Object.keys(args).length
    )
      throw new Error("AUTHOR_DATA_SET_ARGS");
    return {
      tool: "data.apply",
      args: { file, operations: [{ op: "field.set", object, path, value }] },
      saveFile: file,
    };
  }
  if (name === "data.hero.veterancy" && args.xp !== undefined) {
    const xp = String(take(args, "xp")).split(",");
    if (
      args.levels !== undefined ||
      xp.length > 100 ||
      xp.some((n) => !n.trim() || !Number.isFinite(Number(n)))
    )
      throw Error("AUTHOR_VETERANCY_THRESHOLDS");
    const life = take(args, "lifeDelta") ?? 0,
      damage = take(args, "damageDelta") ?? 0;
    args.levels = xp.map((value, index) => ({
      xp: Number(value),
      lifeDelta: index ? life : 0,
      damageDelta: index ? damage : 0,
    }));
  }
  if (name === "data.hero.learn" && args.ability !== undefined) {
    if (args.entries !== undefined) throw Error("AUTHOR_LEARN_ENTRIES_CONFLICT");
    const entry: Record<string, unknown> = { command: take(args, "command") ?? 1 };
    for (const key of ["ability", "button", "minLevel", "levelSkip", "card"]) {
      const value = take(args, key);
      if (value !== undefined) entry[key] = value;
    }
    args.entries = [entry];
  }
  if (dataRecipeCommands.has(aliases[name] ?? name)) {
    const file =
      take(args, "file") ??
      (name === "data.actor.ability_animation"
        ? "Base.SC2Data/GameData/ActorData.xml"
        : name === "data.effect.projectile"
          ? "Base.SC2Data/GameData/EffectData.xml"
          : name === "data.xp.search"
            ? "Base.SC2Data/GameData/GameData.xml"
            : "Base.SC2Data/GameData/UnitData.xml");
    return { tool: aliases[name] ?? name, args: { file, ...args }, saveFile: String(file) };
  }
}

function projectResourceShorthand(name: string, args: Args): ShorthandCommand | undefined {
  if (name === "assets.inspect_many") {
    const files = take(args, "files");
    args.files = typeof files === "string" ? files.split(",").map((file) => file.trim()) : files;
    return { tool: name, args };
  }
  if (name === "cutscene.show" || name === "cutscene.preview") {
    const times = take(args, "times");
    if (typeof times === "string") {
      const parts = times.split(",").map((value) => value.trim());
      if (parts.some((value) => !/^\d+$/.test(value))) throw Error("AUTHOR_CUTSCENE_TIMES");
      args.times = parts.map(Number);
    } else if (times !== undefined) args.times = times;
    return { tool: aliases[name] ?? name, args };
  }
  if (name === "document.empty") {
    const kind = take(args, "kind") ?? "map",
      width = take(args, "width"),
      height = take(args, "height");
    if (kind === "map") {
      if (width === undefined || height === undefined)
        throw new Error("AUTHOR_DOCUMENT_SIZE_REQUIRED");
      return { tool: "document.plan", args: { ...args, kind, map: { width, height } } };
    }
    if (kind === "mod") return { tool: "document.plan", args: { ...args, kind } };
    throw new Error("AUTHOR_DOCUMENT_KIND");
  }
  if (name === "settings.player.set") {
    const playerId = take(args, "id"),
      directory = take(args, "directory") ?? "";
    return {
      tool: "settings.plan",
      args: { directory, operations: [{ op: "player.set", playerId, patch: args }] },
    };
  }
  if (name === "settings.player") {
    const playerId = take(args, "id"),
      control = take(args, "control") ?? "User",
      directory = take(args, "directory") ?? "";
    return {
      tool: "settings.plan",
      args: { directory, operations: [{ op: "player.create", playerId, control, ...args }] },
    };
  }
  if (name === "ai.definition" || name === "ai.wave") {
    const file = take(args, "file") ?? "CustomAI",
      id = take(args, "id");
    if (typeof file !== "string" || typeof id !== "string")
      throw new Error("AUTHOR_AI_ID_REQUIRED");
    const operation =
      name === "ai.definition"
        ? { op: "definition.create", id, properties: args }
        : { op: "wave.create", id, definition: take(args, "definition"), properties: args };
    return { tool: "ai.apply", args: { file, operations: [operation] }, saveFile: file };
  }
  if (name === "text.set") {
    const key = take(args, "key"),
      value = take(args, "value"),
      table = take(args, "table") ?? "GameStrings",
      locale = take(args, "locale") ?? "enUS";
    if (
      typeof key !== "string" ||
      value === undefined ||
      typeof locale !== "string" ||
      typeof table !== "string" ||
      !/^[A-Za-z][A-Za-z0-9_]*$/.test(table) ||
      Object.keys(args).length
    )
      throw new Error("AUTHOR_TEXT_SET_ARGS");
    const file = `${locale}.SC2Data/LocalizedData/${table}.txt`;
    return {
      tool: "text.apply",
      args: {
        stringFiles: { [locale]: file },
        operations: [{ op: "text.set", key, value: String(value), locale }],
      },
      saveFile: file,
    };
  }
  if (name === "text.style") {
    const file = args.file === undefined ? fontStyleFile : take(args, "file"),
      id = take(args, "id"),
      template = take(args, "template"),
      create = take(args, "create");
    if (
      typeof file !== "string" ||
      typeof id !== "string" ||
      (template !== undefined && typeof template !== "string") ||
      (create !== undefined && typeof create !== "boolean")
    )
      throw new Error("AUTHOR_TEXT_STYLE_ARGS");
    return {
      tool: "text.apply",
      args: {
        styleFile: file,
        operations: [{ op: create ? "style.add" : "style.set", id, template, values: args }],
      },
      saveFile: file,
    };
  }
  if (name === "data.find" && args.text === undefined && args.id !== undefined) {
    args.ids = [take(args, "id")];
  }
}

function triggerShorthand(name: string, args: Args, block?: string): ShorthandCommand | undefined {
  if (name === "gui.plan") return { tool: "trigger.plan_file", args };
  if (name === "gui.script") {
    const identifier = take(args, "identifier"),
      folder = take(args, "folder"),
      triggerId = take(args, "triggerId"),
      kind = take(args, "kind") ?? (triggerId ? "action" : "declaration");
    if (typeof identifier !== "string" || typeof folder !== "string" || block === undefined)
      throw new Error("AUTHOR_GUI_SCRIPT_REQUIRED");
    return {
      tool: "trigger.custom_script",
      args: {
        ...args,
        items: [{ identifier, folder, kind, ...(triggerId ? { triggerId } : {}), code: block }],
      },
    };
  }
  if (name === "gui.folder") {
    const folder = take(args, "path");
    if (typeof folder !== "string") throw new Error("AUTHOR_GUI_FOLDER_REQUIRED");
    return { tool: "trigger.organize", args: { ...args, folders: [folder] } };
  }
  if (name === "gui.move") {
    const type = take(args, "type"),
      id = take(args, "id"),
      folder = take(args, "folder");
    if (typeof type !== "string" || typeof id !== "string" || typeof folder !== "string")
      throw new Error("AUTHOR_GUI_MOVE_REQUIRED");
    return { tool: "trigger.organize", args: { ...args, assignments: [{ type, id, folder }] } };
  }
  if (name === "logic.gui") throw new Error("AUTHOR_GUI_EXPLICIT: use gui.plan file=...");
}
function shorthand(name: string, args: Args, block?: string): ShorthandCommand {
  const expanded =
    liveAndSceneShorthand(name, args, block) ??
    layoutAndScriptShorthand(name, args, block) ??
    terrainAndObjectShorthand(name, args) ??
    catalogShorthand(name, args) ??
    projectResourceShorthand(name, args) ??
    triggerShorthand(name, args, block);
  if (expanded) return expanded;
  const tool = aliases[name] ?? name;
  if (!directCommands.has(name) && !directCommands.has(tool))
    throw new Error("AUTHOR_COMMAND_UNSUPPORTED: " + name);
  return { tool, args };
}
export interface AuthorCompilationReceipt {
  commands: number;
  expandedCalls: number;
  groupedCalls: number;
  avoidedCalls: number;
  declaredFiles: string[];
  declaredDirectories: string[];
  validationTools: string[];
}

export function compileAuthorScript(
  source: string,
  mode: AuthorMode,
  tools?: ReadonlyMap<string, BatchTool>,
  receipt?: (value: AuthorCompilationReceipt) => void,
  defaults?: { dataFile?: string; uiFile?: string; textLocale?: string },
  refreshPreflight = false,
): BatchStep[] {
  if (Buffer.byteLength(source) > 65536) throw new Error("AUTHOR_SOURCE_LIMIT");
  const lines = source.replaceAll("\r\n", "\n").split("\n"),
    steps: BatchStep[] = [];
  let commands = 0;
  for (let line = 0; line < lines.length; line++) {
    const raw = lines[line].trim();
    if (!raw || raw.startsWith("#")) continue;
    const match = raw.match(/^(.*?)(?:\s+<<([A-Za-z_]\w*))?$/)!;
    const tokens = tokenizeCommand(match[1]);
    if (!tokens.length) continue;
    let name = tokens.shift()!;
    if (!name.includes(".")) {
      if (!tokens.length) throw new Error(`AUTHOR_VERB_REQUIRED: ${line + 1}`);
      name += "." + tokens.shift();
    }
    if (!/^[A-Za-z][\w.-]*$/.test(name)) throw new Error("AUTHOR_COMMAND: " + name);
    if (refreshPreflight && name === "live.refresh.author")
      throw new Error("LIVE_REFRESH_AUTHORING_ONLY");
    let block: string | undefined;
    if (match[2]) {
      const start = line + 1;
      while (++line < lines.length && lines[line].trim() !== match[2]) {
        /* literal Galaxy source */
      }
      if (line === lines.length) throw new Error(`AUTHOR_BLOCK_UNTERMINATED: ${start}`);
      block = lines.slice(start, line).join("\n");
    }
    if (
      block !== undefined &&
      !name.startsWith("galaxy.") &&
      !name.startsWith("logic.") &&
      name !== "gui.script" &&
      name !== "live.refresh.author" &&
      name !== "live.trigger.patch" &&
      name !== "text.localized" &&
      name !== "cutscene.edit" &&
      name !== "cutscene.apply"
    )
      throw new Error("AUTHOR_BLOCK_ONLY_GALAXY_OR_REFRESH");
    const args = parseCommandArguments(tokens, name);
    if (defaults?.textLocale && name === "text.localized")
      throw Error("AUTHOR_TEXT_LOCALE_SCOPE_MISMATCH");
    const sessionReference = args.sessionId;
    if (
      name.startsWith("live.refresh.") &&
      sessionReference &&
      typeof sessionReference === "object"
    ) {
      if (
        Array.isArray(sessionReference) ||
        Object.keys(sessionReference).length !== 1 ||
        !("$from" in sessionReference) ||
        typeof sessionReference.$from !== "string" ||
        !/^s[1-9]\d{0,3}\.sessionId$/.test(sessionReference.$from)
      )
        throw Error("AUTHOR_REFRESH_SESSION_REFERENCE_INVALID");
      const reference = sessionReference.$from;
      const referencedId = reference.split(".")[0];
      const referenced = steps.find((step) => step.id === referencedId);
      if (
        !referenced ||
        !["live.refresh.begin", "live.refresh.prepare", "live.refresh.resume"].includes(
          referenced.tool,
        )
      )
        throw Error("AUTHOR_REFRESH_SESSION_REFERENCE_INVALID: " + reference);
    }
    if (defaults?.textLocale && name === "text.set") {
      if (args.locale !== undefined && args.locale !== defaults.textLocale)
        throw Error("AUTHOR_TEXT_LOCALE_SCOPE_MISMATCH");
      args.locale = defaults.textLocale;
    }
    if (defaults?.dataFile && name.startsWith("data.")) {
      if (args.file !== undefined && args.file !== defaults.dataFile)
        throw Error("LIVE_DATA_SINGLE_DATASPACE_REQUIRED");
      args.file = defaults.dataFile;
    }
    if (defaults?.uiFile && name.startsWith("ui.")) {
      if (args.file !== undefined && args.file !== defaults.uiFile)
        throw Error("LIVE_UI_SINGLE_LAYOUT_REQUIRED");
      args.file = defaults.uiFile;
    }
    const command = shorthand(name, args, block);
    if (name === "live.refresh.author" && typeof command.args.script === "string") {
      // Compile the nested syntax before begin can save the current document.
      // The real child registry still validates schemas and performs grouping.
      const nested = compileAuthorScript(
        command.args.script,
        command.args.mode === "plan" ? "plan" : "save",
        undefined,
        undefined,
        undefined,
        true,
      );
      if (nested.some((step) => !refreshAuthoringAllowed(step.tool, step.args)))
        throw new Error("LIVE_REFRESH_AUTHORING_ONLY");
    }
    commands++;
    if (tools && !tools.has(command.tool))
      throw new Error("AUTHOR_TOOL_UNAVAILABLE: " + command.tool);
    const next = expandAuthoringCommand(command, mode, "s" + (steps.length + 1));
    for (const step of next)
      if (tools && !tools.has(step.tool)) throw new Error("AUTHOR_TOOL_UNAVAILABLE: " + step.tool);
    steps.push(...next);
  }
  if (!steps.length) throw new Error("AUTHOR_EMPTY");
  const grouped = coalesceAuthoringSteps(
    coalesceDataAuthoringSteps(steps, mode, tools),
    mode,
    tools,
  );
  if (!refreshPreflight && grouped.length > 20) throw new Error("AUTHOR_STEP_LIMIT");
  const strings = (keys: string[]) =>
    [
      ...new Set(
        grouped.flatMap((step) =>
          keys
            .map((key) => step.args[key])
            .filter((value): value is string => typeof value === "string"),
        ),
      ),
    ].sort();
  receipt?.({
    commands,
    expandedCalls: steps.length,
    groupedCalls: grouped.length,
    avoidedCalls: steps.length - grouped.length,
    declaredFiles: [
      ...new Set([
        ...strings(["file", "objectFile", "componentListFile", "styleFile"]),
        ...grouped
          .flatMap((step) =>
            Object.values((step.args.stringFiles ?? {}) as Record<string, unknown>),
          )
          .filter((file): file is string => typeof file === "string"),
      ]),
    ].sort(),
    declaredDirectories: strings(["directory", "terrainDirectory"]),
    validationTools: [
      ...new Set(
        grouped
          .filter((step) => /\.(?:apply|plan|check|validate)$/.test(step.tool))
          .map((step) => step.tool),
      ),
    ],
  });
  return grouped;
}
