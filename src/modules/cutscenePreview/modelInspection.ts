import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { Workspace } from "../../core/workspace.js";
import { safeCascPath } from "../../core/formats/cascPath.js";
import type { CascWorkspace } from "../casc/workspace.js";
import { readM3Metadata } from "../cutscene/assets.js";
import { readM3Clips } from "./m3Clips.js";
import { readM3Rig } from "./m3Rig.js";
import { inspectNativeMaterials, inspectNativeRig } from "./nativeAdapter.js";
import type { SurfaceMaterial } from "./types.js";

export type ModelSection = "materials" | "animations" | "attachments" | "dependencies";
export interface ModelOptions {
  file: string;
  packages?: string[];
  offset?: number;
  limit?: number;
}
export function summarizeMaterials(materials: SurfaceMaterial[]) {
  return materials.map((m, index) => {
    const passes = [m.standard, ...(m.composite?.passes.map((p) => p.material) ?? [])];
    return {
      index,
      name: m.name,
      layers: passes.flatMap((pass, passIndex) =>
        Object.entries(pass?.layers ?? {}).map(([slot, layer]) => ({
          pass: passIndex,
          slot,
          texture: layer.texturePath,
          uv: layer.uvSource,
          rtt: layer.rttChannel,
          blend: pass?.blendMode,
          lighting: pass?.lightingModel,
        })),
      ),
    };
  });
}
export async function locateTexture(
  workspace: Workspace,
  casc: CascWorkspace,
  value: string,
  packages: string[],
  build?: string,
) {
  let logical;
  try {
    logical = safeCascPath(value);
  } catch {
    return { path: value, status: "unsafe" };
  }
  for (const file of ["Base.SC2Assets/" + logical, logical]) {
    try {
      const stat = await fs.stat(workspace.resolveUserPath(file));
      if (stat.isFile()) return { path: value, status: "workspace", file };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  const candidates = /^(mods|campaigns)\//.test(logical)
    ? [logical]
    : [...packages].reverse().map((p) => p + "/base.sc2assets/" + logical);
  for (const file of candidates) {
    try {
      const found = await casc.inspect(file);
      if (build && found.build.buildKey !== build) throw new Error("ASSET_BUILD_CHANGED");
      return {
        path: value,
        file,
        status: found.local ? "local" : "not-installed",
        build: found.build.buildKey,
      };
    } catch (error) {
      if (String(error).includes("BUILD_CHANGED")) throw error;
      if (!String(error).includes("CASC_PATH_NOT_FOUND"))
        return { path: value, status: "unknown", reason: String(error) };
    }
  }
  return { path: value, status: candidates.length ? "missing-in-search-scope" : "unknown" };
}

export async function inspectSection(
  workspace: Workspace,
  casc: CascWorkspace,
  bytes: Buffer,
  kind: ModelSection,
  options: ModelOptions,
  packages: string[],
  build?: string,
) {
  const { offset = 0, limit = 50 } = options;
  const page = <T>(all: T[]) => ({
    total: all.length,
    items: all.slice(offset, offset + limit),
    offset,
    nextOffset: offset + limit < all.length ? offset + limit : null,
  });
  if (kind === "animations") {
    const meta = readM3Metadata(bytes);
    if (!meta.valid) throw new Error(meta.error);
    try {
      const clips = readM3Clips(bytes, [], true);
      return {
        ...page(
          clips.map((c) => ({
            name: c.name,
            start: c.start,
            end: c.end,
            looping: c.looping,
            index: c.sequenceIndex,
          })),
        ),
        scope: "Embedded M3 sequences only",
        metadataCount: meta.animations.length,
      };
    } catch (error) {
      return {
        ...page(meta.animations.map((name) => ({ name }))),
        scope: "Names only",
        warning: String(error),
      };
    }
  }
  if (kind === "attachments") {
    const rig = await inspectNativeRig(bytes);
    let warning: string | undefined,
      parents: number[] = [];
    try {
      parents = readM3Rig(bytes, []).bones.map((b) => b.parent);
    } catch (e) {
      warning = String(e);
    }
    return {
      ...page(rig.attachmentPoints.map((a) => ({ ...a, boneName: rig.bones[a.boneIndex]?.name }))),
      bones: page(rig.bones.map((b) => ({ ...b, parent: parents[b.index] ?? null }))),
      warning,
    };
  }
  const data = await inspectNativeMaterials(bytes),
    materials = summarizeMaterials(data.materials);
  if (kind === "materials") return { ...page(materials), issues: data.issues };
  const paths = new Set<string>();
  for (const material of materials)
    for (const layer of material.layers)
      if (layer.texture && layer.rtt === undefined) paths.add(layer.texture);
  for (const path of data.effects) if (path) paths.add(path);
  const result = page([...paths]),
    items = [];
  let revision = build;
  for (const path of result.items) {
    const item = await locateTexture(workspace, casc, path, packages, revision);
    if ("build" in item) revision ??= item.build;
    items.push(item);
  }
  if (revision && (await casc.refreshBuild()).build.buildKey !== revision)
    throw new Error("ASSET_BUILD_CHANGED");
  return {
    ...result,
    items,
    packages,
    scope: "Direct material and effect textures. Missing means absent from these layers.",
    issues: data.issues,
  };
}

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
export async function modelInput(
  workspace: Workspace,
  casc: CascWorkspace,
  asset: string,
  packages = ["mods/core.sc2mod", "mods/liberty.sc2mod", "campaigns/liberty.sc2campaign"],
) {
  const logical = safeCascPath(asset);
  if (!/\.m3$/i.test(logical)) throw new Error("CUTSCENE_RIG_REQUIRES_M3_PATH");
  if (
    packages.length > 12 ||
    packages.some(
      (p) => !/^(mods|campaigns)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.sc2(mod|campaign)$/.test(p),
    )
  )
    throw new Error("CUTSCENE_PREVIEW_PACKAGES");
  let bytes: Buffer | undefined,
    source = logical,
    build: string | undefined;
  for (const file of ["Base.SC2Assets/" + logical, logical])
    try {
      const full = workspace.resolveUserPath(file),
        stat = await fs.stat(full);
      if (stat.size > 32 * 1024 * 1024) throw new Error("M3_RIG_BYTE_BUDGET");
      bytes = await fs.readFile(full);
      source = file;
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  if (!bytes)
    for (const file of /^(mods|campaigns)\//.test(logical)
      ? [logical]
      : [...packages].reverse().map((p) => p + "/base.sc2assets/" + logical))
      try {
        const r = await casc.readLimited(file, 32 * 1024 * 1024);
        bytes = r.bytes;
        build = r.metadata.buildKey;
        source = file;
        break;
      } catch (e) {
        if (String(e).includes("BUILD_CHANGED")) throw e;
      }
  if (!bytes) throw new Error("CUTSCENE_RIG_ASSET_MISSING");
  const data = bytes;
  const verify = async () => {
    if (build && (await casc.refreshBuild()).build.buildKey !== build)
      throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
    if (!build && sha(await fs.readFile(workspace.resolveUserPath(source))) !== sha(data))
      throw new Error("CUTSCENE_PREVIEW_LOCAL_ASSET_CHANGED");
  };
  return { bytes: data, source, build, verify, packages };
}

export function modelScene(file: string, sequence?: string) {
  const asset = safeCascPath(file);
  if (!asset.endsWith(".m3")) throw new Error("MODEL_PREVIEW_REQUIRES_M3");
  const escape = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const layer = sequence
    ? '<CCutsceneNodeAnimLayer guid="2"><CCutsceneElementAnim guid="3" anim="' +
      escape(sequence) +
      '" duration="4000" looping="1"/></CCutsceneNodeAnimLayer>'
    : "";
  const text =
    '<CutsceneState cutsceneVersion="1.300000"><CCutsceneNodeActor guid="1" name="Model" modelPath="' +
    escape(asset) +
    '">' +
    layer +
    "</CCutsceneNodeActor></CutsceneState>";

  const virtual = "asset-" + sha(text).slice(0, 20) + ".SC2Cutscene";
  const source = {
    raw: { file: virtual, text, exists: false, staged: false },
    text,
    references: [],
    issues: [],
    expandedReferences: 0,
    build: undefined,
    verify: async () => {},
  };
  return { asset, virtual, source };
}
