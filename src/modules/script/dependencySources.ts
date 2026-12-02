import path from "node:path";
import { promises as fs } from "node:fs";
import type { Workspace } from "../../core/workspace.js";
import { sc2BuiltinDependencies } from "../../core/sc2BuiltinDependencies.js";
import type { CascWorkspace } from "../casc/workspace.js";
import { readDocumentInfo } from "../document/codecs/metadata.js";
import { DocumentDependencies, type ResolvedDependency } from "../document/dependencies.js";
import type { DirectoryEntry } from "../../archive/archiveAdapter.js";
import {
  galaxyIncludeKey,
  galaxyNativeFile,
  includeRelativeTo,
  safeGalaxyInclude,
  stripBaseData,
  type GalaxySource,
} from "../../integrations/galaxyToolkit/galaxy.js";
import { GalaxyDocument } from "./document.js";

const scriptName = (file: string) => galaxyIncludeKey(file) + ".galaxy";

export async function galaxyDependencySources(
  workspace: Workspace,
  casc: CascWorkspace,
  local: ReadonlyMap<string, string>,
  entry: string,
) {
  const files = new Map([...local].map(([file, text]) => [scriptName(file), text]));
  const baseData = new Map([...files].map(([file]) => [stripBaseData(file), file]));
  const keywords = new Set<string>();
  const pending = [scriptName(entry)];
  const checked = new Set<string>();
  for (let i = 0; i < pending.length; i++) {
    const file = pending[i];
    if (checked.has(file)) continue;
    checked.add(file);
    const source = files.get(file);
    if (source === undefined) {
      keywords.add(file);
      continue;
    }
    for (const include of new GalaxyDocument(source).includes) {
      if (!safeGalaxyInclude(include.path)) continue;
      const name = scriptName(include.path);
      const relative = includeRelativeTo(file, name);
      pending.push(
        files.has(relative) ? relative : files.has(name) ? name : (baseData.get(name) ?? name),
      );
    }
  }
  const result: { files: GalaxySource[]; native?: GalaxySource; issues: string[] } = {
    files: [],
    issues: [],
  };
  const info = await workspace.readRaw("DocumentInfo");
  if (!info.exists && !info.staged) return result;
  try {
    const { build } = await casc.refreshBuild();
    const nativePath = "mods/core.sc2mod/base.sc2data/triggerlibs/natives.galaxy";
    const nativeBytes = await casc.read(nativePath);
    if (nativeBytes.metadata.buildKey !== build.buildKey)
      throw Error("GALAXY_TOOLKIT_CASC_BUILD_CHANGED");
    result.native = {
      file: galaxyNativeFile,
      include: "triggerlibs/natives.galaxy",
      text: nativeBytes.bytes.toString("utf8"),
      layer: nativePath,
      build: build.buildKey,
    };
    const manifest = new Map<string, DirectoryEntry[]>();
    const layers = new Map<string, ResolvedDependency>();
    const resolver = new DocumentDependencies(workspace, casc);
    const entries = readDocumentInfo(Buffer.from(info.text)).dependencies;
    const processed = new Set<string>();
    // Resolve each declared dependency so one unavailable layer cannot hide the others.
    async function addDeclaredLayer(spec: string) {
      const file = spec.match(/(?:^|,)file:([^,]+)$/)?.[1];
      if (!file) {
        result.issues.push("Dependency has no local source: " + spec);
        return;
      }
      const key = file.replaceAll("\\", "/").toLowerCase();
      if (processed.has(key)) return;
      if (processed.size >= 48) {
        if (!result.issues.includes("Declared dependency budget reached"))
          result.issues.push("Declared dependency budget reached");
        return;
      }
      processed.add(key);
      const bnet = spec.match(/^bnet:([^,]+),/)?.[1];
      try {
        const resolved = await resolver.resolve({ mode: "custom", entries: [{ file, bnet }] });
        if (resolved.source.build.buildKey !== build.buildKey)
          throw Error("GALAXY_TOOLKIT_CASC_BUILD_CHANGED");
        for (const layer of resolved.ordered) layers.set(layer.file.toLowerCase(), layer);
        for (const tree of resolved.source.localTrees) manifest.set(tree.root, tree.manifest);
      } catch (error) {
        // Some installed story/mission packs have named CASC files without a
        // loose DocumentInfo manifest. Only admit an exact, declared local prefix.
        const installed =
          !Object.hasOwn(sc2BuiltinDependencies, key) &&
          /^(mods|campaigns)\/[a-z0-9_/-]+\.sc2(?:mod|campaign)$/.test(key) &&
          (await fs.lstat(workspace.resolveUserPath(file)).then(
            () => false,
            (e: NodeJS.ErrnoException) => e.code === "ENOENT",
          )) &&
          (await casc.search(key, "", 0, 1)).items.some(
            (row) => row.local && row.path.startsWith(key + "/"),
          );
        if (installed) {
          let manifestPath: string | undefined;
          for (const member of ["documentinfo", "base.sc2data/documentinfo"]) {
            const exact = key + "/" + member;
            if (exact.length > 128) continue;
            const page = await casc.search(key, exact, 0, 4);
            if (page.items.some((row) => row.local && row.path === exact)) {
              manifestPath = exact;
              break;
            }
          }
          if (manifestPath) {
            const read = await casc.readLimited(manifestPath, 256 * 1024);
            if (read.metadata.buildKey !== build.buildKey)
              throw Error("GALAXY_TOOLKIT_CASC_BUILD_CHANGED", { cause: error });
            for (const dependency of readDocumentInfo(read.bytes).dependencies)
              await addDeclaredLayer(dependency);
          } else {
            result.issues.push(
              "Installed package script candidates only; transitive manifest unavailable: " + file,
            );
          }
          layers.set(key, { file, specification: spec, source: "builtin", implicit: false });
        } else {
          result.issues.push(error instanceof Error ? error.message : String(error));
        }
      }
    }
    for (const spec of ["file:Mods/Core.SC2Mod", ...entries]) await addDeclaredLayer(spec);
    const candidates = [...layers.values()].reverse();
    const visited = new Set<string>();
    const queue = [...keywords];
    function enqueueIncludes(file: string, text: string) {
      for (const child of new GalaxyDocument(text).includes) {
        if (!safeGalaxyInclude(child.path)) continue;
        const name = scriptName(child.path);
        queue.push(includeRelativeTo(file, name), name);
      }
    }
    enqueueIncludes("triggerlibs/natives.galaxy", result.native.text);
    let bytes = 0;
    for (let i = 0; i < queue.length; i++) {
      const include = queue[i];
      if (visited.has(include)) continue;
      if (stripBaseData(include) === "triggerlibs/natives.galaxy") continue;
      if (visited.size >= 384 || result.files.length >= 192 || bytes >= 16 * 1024 * 1024) {
        result.issues.push("External Galaxy read budget reached");
        break;
      }
      visited.add(include);
      const wanted = [include, "base.sc2data/" + include];
      for (const layer of candidates) {
        let text: string | undefined;
        let source: string | undefined;
        if (layer.source === "local") {
          const entries = manifest.get(layer.root!) ?? [];
          const selected = wanted
            .map((name) => entries.find((x) => scriptName(x.file) === name))
            .find(Boolean);
          if (selected && /\.galaxy$/i.test(selected.file) && selected.size <= 1024 * 1024) {
            source = selected.file;
            text = await workspace.readDependency(path.join(layer.root!, source));
          }
        } else {
          const prefix = layer.file.replaceAll("\\", "/").toLowerCase();
          const page = await casc.search(prefix, include, 0, 24);
          const selected = wanted
            .map((name) => page.items.find((x) => x.path === `${prefix}/${name}`))
            .find(Boolean);
          if (selected?.local && selected.size <= 1024 * 1024) {
            source = selected.path.slice(prefix.length + 1);
            const read = await casc.read(selected.path);
            if (read.metadata.buildKey !== build.buildKey)
              throw Error("GALAXY_TOOLKIT_CASC_BUILD_CHANGED");
            text = read.bytes.toString("utf8");
          }
        }
        if (source === undefined || text === undefined) continue;
        result.files.push({ file: `${layer.file}/${source}`, include, text, layer: layer.file });
        bytes += Buffer.byteLength(text);
        enqueueIncludes(include, text);
        break;
      }
    }
  } catch (error) {
    result.issues.push(error instanceof Error ? error.message : String(error));
  }
  return result;
}
