import { registerComponent } from "../../core/registerComponent.js";
import { scanXml } from "../../core/xmlScanner.js";
import { readVersion, versionMarker } from "../../core/documentMetadata.js";

import { runtimePath, fontStyleFile, fontVersionFile } from "../../core/formats/fontStylePaths.js";
export { fontStyleFile, fontVersionFile } from "../../core/formats/fontStylePaths.js";

export function prepareFontStyleLoad(files: Map<string, Buffer>): string[] {
  const styles = files.get(fontStyleFile);
  if (!styles?.length) return [];
  const manifestFile = "ComponentList.SC2Components";
  const source = files.get(manifestFile)?.toString("utf8") ?? "";
  const manifest = registerComponent(source, "font", runtimePath);
  if (manifest === undefined) return [];
  const marker = files.get(fontVersionFile);
  const changed: string[] = [];
  if (marker?.length) {
    if (readVersion(marker).tag !== "font") throw Error("EDITOR_LOAD_FONT_VERSION_TAG");
  } else {
    const parsed = scanXml(styles.toString("utf8"));
    const root = parsed.rootIds.length === 1 ? parsed.nodes[parsed.rootIds[0]] : undefined;
    if (root?.tag !== "StyleFile" || parsed.diagnostics.some(d => d.severity === "error"))
      throw Error("EDITOR_LOAD_FONT_STYLES_INVALID");
    const donor = ["MapInfo.version", "DocumentInfo.version", "Objects.version", "t3Terrain.version"]
      .map(name => files.get(name)).find(bytes => bytes?.length);
    if (!donor) throw Error("EDITOR_LOAD_VERSION_SOURCE_REQUIRED");
    const build = readVersion(donor);
    const count = root.childIds.filter(id => parsed.nodes[id].tag === "Style").length;
    files.set(fontVersionFile, versionMarker("font", build, build.timestamp, count));
    changed.push(fontVersionFile);
  }
  if (manifest !== source) {
    files.set(manifestFile, Buffer.from(manifest));
    changed.push(manifestFile);
  }
  return changed;
}
