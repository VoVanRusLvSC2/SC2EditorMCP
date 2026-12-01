/** Component authoring only; no nested sessions, archive handoffs or native test workers. */
export function refreshAuthoringAllowed(name: string, args?: Record<string, unknown>) {
  if (
    /^(ui|text|data|browse|placement|terrain|script|trigger|settings|ai|assets|lighting|casc|cutscene)\./.test(
      name,
    )
  )
    return true;
  if (["modkit.save", "modkit.discard", "modkit.author_help", "world.route_current", "world.outpost_mission"].includes(name))
    return true;
  if (["project.history", "project.undo", "project.redo"].includes(name)) return true;
  if (/^document\.(components|metadata)\.(inspect|apply)$/.test(name)) return true;
  if (
    !name.startsWith("map.") ||
    /^(map\.(export|import|clone|create|blueprint\.register))$/.test(name)
  )
    return false;
  return name !== "map.minimap.rebuild" || args?.backend === "overview";
}
