import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync } from "node:fs";
import { sourceBuild, nativeRelease } from "./release.js";
// DLL JSON uses integer flags; accept only its exact 0/1 and boolean forms.
export const nativeFlag = (value: unknown) =>
  value === true || value === 1 ? true : value === false || value === 0 ? false : null;
export const nativeHome = (env: NodeJS.ProcessEnv = process.env) => {
  const configured = env.SC2_NATIVE_TOOLKIT_HOME;
  if (configured !== undefined) {
    if (!configured.trim() || !path.isAbsolute(configured))
      throw Error("NATIVE_RUNTIME_HOME_ABSOLUTE_REQUIRED");
    return path.resolve(configured);
  }
  return fileURLToPath(
    new URL(`../../../.native-toolkit-runtime/${nativeRelease.version}/`, import.meta.url),
  );
};
export function selectNativeRuntime(home: string, env: NodeJS.ProcessEnv, explicit: boolean) {
  const candidate = path.join(path.dirname(home), "source-" + sourceBuild.commit);
  const localBuild =
    !explicit &&
    !env.SC2_NATIVE_MCP_PATH &&
    !env.SC2_NATIVE_TOOLKIT_HOME &&
    !env.SC2_NATIVE_TOOLKIT_VERSION &&
    existsSync(candidate);
  const expectedVersion =
    env.SC2_NATIVE_TOOLKIT_VERSION ?? (localBuild ? sourceBuild.version : nativeRelease.version);
  const supported = [
    "1.2.0-rc.1",
    "1.2.0-rc.1+static-shadows",
    "1.2.0-rc.1+terrain-tools",
    "1.2.0-rc.1+terrain-cliffs",
    "1.2.0-rc.1+map-export-filters",
    sourceBuild.version,
  ];
  if (
    !localBuild &&
    expectedVersion !== nativeRelease.version &&
    (!env.SC2_NATIVE_MCP_PATH || !supported.includes(expectedVersion))
  )
    throw Error(
      "NATIVE_TOOLKIT_LOCAL_VERSION_NOT_SUPPORTED: use SC2_NATIVE_MCP_PATH with a supported local Toolkit build",
    );
  return { home: localBuild ? candidate : home, expectedVersion, localBuild };
}
export const dataInspectionMethods = new Set([
  "sc2_read_data",
  "sc2_data_links",
  "sc2_check_resources",
]);
export const dataInspectionKeys = new Set([
  "map",
  "template",
  "catalog",
  "object_id",
  "field_offset",
  "field_limit",
  "include_xml",
  "query",
  "offset",
  "limit",
]);
export const nativeOperations = [
  "sc2_modules",
  "sc2_editor_start",
  "sc2_open_document",
  "sc2_convert_xml",
  "sc2_compile_all",
  "sc2_export_galaxy",
  "sc2_diagnostics",
  "sc2_cutscene_open",
  "sc2_cutscene_seek",
  "sc2_capture_frame",
  "sc2_capture_terrain",
  "sc2_list_map_cameras",
  "sc2_export_map_image",
  "sc2_export_video",
  "sc2_search_objects",
  "sc2_capture_map_region",
  "sc2_validate_document",
  "sc2_save_reopen",
  "sc2_bake_static_shadows",
  "sc2_modify_height_field",
  "sc2_adjust_cliff_level",
  "sc2_submit_job",
  "sc2_job_status",
  "sc2_job_wait",
  "sc2_job_cancel",
  "sc2_check_map",
  "sc2_read_data",
  "sc2_data_links",
  "sc2_check_resources",
  "sc2_audit_data",
  "sc2_doctor",
  "sc2_query_audit",
  "sc2_find_object_uses",
  "sc2_compare_audits",
] as const;
