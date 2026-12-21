import { readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

export const liveBridgeSources = [
  "Program.cs",
  "MemoryData.cs",
  "ArchiveIdentity.cs",
  "DesktopContext.cs",
  "PortableDocumentRefresh.cs",
  "PortableTerrain.cs",
  "PortableHistory.cs",
];
export const liveMemorySources = [
  "memory.cpp",
  "dialog_response.inc",
  "dialog_begin.inc",
  "dialog_controls.inc",
  "cutscene_commands.inc",
  "dialog_context.inc",
  "document.inc",
  "placement.inc",
  "placement_current.inc",
  "palette.inc",
  "terrain_brush.inc",
  "terrain_samples.inc",
  "terrain_region.inc",
  "xml_buffer.inc",
  "transfer_paths.inc",
  "ui_xml.inc",
  "ui_layout_remove.inc",
  "file_dialog.inc",
  "region_properties.inc",
  "region_shapes.inc",
  "region_create.inc",
  "camera_properties.inc",
  "lighting_current.inc",
  "import_dialog.inc",
  "tree_snapshot.inc",
  "module_inspection.inc",
  "font_style.inc",
  "font_style_colors.inc",
  "font_style_layout.inc",
  "font_style_create.inc",
  "text_create.inc",
  "text_entry.inc",
  "import_remove.inc",
  "cutscene_preview.inc",
  "cutscene_seek.inc",
  "trigger_script.inc",
  "trigger_localized_text.inc",
  "trigger_graph.inc",
  "trigger_declaration.inc",
  "data_xml.inc",
  "data_shortcuts.inc",
  "trigger_patch_history.inc",
  "catalog.inc",
  "memory_protocol.h",
  "memory_loader.cpp",
  "desktop_context.h",
  "CMakeLists.txt",
];

export const liveBinaryNames = ["sc2-mcp-live-data.dll", "sc2-mcp-live-loader.exe"];
export const liveDigest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function cachedLiveBridge(base, sourceSha256) {
  try {
    const record = JSON.parse(readFileSync(path.join(base, "sc2-mcp-live-bridge.json"), "utf8"));
    if (
      record.protocol !== 1 ||
      record.sourceSha256 !== sourceSha256 ||
      !/^live-bridge\/[a-f0-9]{16}-[a-f0-9]{8}$/.test(record.home)
    )
      return;
    const home = path.join(base, record.home),
      name = "sc2-mcp-live.exe";
    if (
      realpathSync(home).toLowerCase() !== path.resolve(home).toLowerCase() ||
      !/^[a-f0-9]{64}$/.test(record.files?.[name] ?? "") ||
      liveDigest(readFileSync(path.join(home, name))) !== record.files[name]
    )
      return;
    return { home, record };
  } catch {
    return;
  }
}

/** Reuse verified immutable outputs; never relink a DLL already loaded by Editor. */
export function cachedLiveRuntime(base, sourceSha256) {
  let record;
  try {
    record = JSON.parse(readFileSync(path.join(base, "sc2-mcp-live-memory.json"), "utf8"));
    if (
      record.protocol !== 1 ||
      record.sourceSha256 !== sourceSha256 ||
      !/^live-memory\/[a-f0-9]{16}-[a-f0-9]{8}$/.test(record.home) ||
      record.message !== "SC2EditorToolkit.LiveData.v1." + path.basename(record.home)
    )
      return;
    const home = path.join(base, record.home);
    if (realpathSync(home).toLowerCase() !== path.resolve(home).toLowerCase()) return;
    for (const name of liveBinaryNames)
      if (
        !/^[a-f0-9]{64}$/.test(record.files?.[name] ?? "") ||
        liveDigest(readFileSync(path.join(home, name))) !== record.files[name]
      )
        return;
    return { home, record };
  } catch {
    return;
  }
}
