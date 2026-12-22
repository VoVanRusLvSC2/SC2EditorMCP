import { publishPreview } from "./publishPreview.js";
import { readSc2Fxe } from "./fxe.js";
import { readSc2Fxa } from "./fxa.js";
import {
  modelScene,
  modelInput,
  inspectSection,
  type ModelSection,
  type ModelOptions,
} from "./modelInspection.js";
import { loadPreviewSource, sceneSourcePackages } from "./nativeSource.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Workspace } from "../../core/workspace.js";
import { safeCascPath } from "../../core/formats/cascPath.js";
import { type CascWorkspace } from "../casc/workspace.js";
import { parsePreviewScene } from "./scene.js";
import { renderCutscene, orbitCamera } from "./render.js";

import { inspectNativeRig } from "./nativeAdapter.js";
import { PreviewActors } from "./previewActors.js";
import { previewReport } from "./previewReport.js";
import { followsMap, sha, type CutscenePreviewRequest } from "./previewResources.js";
export type { CutscenePreviewRequest } from "./previewResources.js";
import { collectPreviewCatalogs } from "./previewCatalogs.js";
import { preparePreviewSpeech } from "./previewSpeech.js";
import { preparePreviewEnvironment } from "./previewEnvironment.js";
import { preparePreviewTextures } from "./previewTextures.js";
import { ThumbnailMemory } from "./thumbnailCache.js";
/** Resolves scene, rig and animation inputs to build a tracked preview of a cutscene. */
export class PreviewEngine {
  private readonly actors = new PreviewActors();
  private assetLocations = new Map<string, string | undefined>();
  private readonly thumbnails = new ThumbnailMemory();
  constructor(
    readonly workspace: Workspace,
    readonly casc: CascWorkspace,
  ) {}
  async modelSection(kind: ModelSection, options: ModelOptions) {
    const { bytes, source, build, verify, packages } = await modelInput(
      this.workspace,
      this.casc,
      options.file,
      options.packages ?? sceneSourcePackages("casc:" + options.file),
    );
    const details = await inspectSection(
      this.workspace,
      this.casc,
      bytes,
      kind,
      options,
      packages,
      build,
    );
    await verify();
    return {
      file: options.file,
      source,
      build,
      sha256: sha(bytes),
      kind,
      engineValidated: false,
      ...details,
    };
  }
  async rigInfo(asset: string, packages?: string[]) {
    const { bytes, source, build, verify } = await modelInput(
      this.workspace,
      this.casc,
      asset,
      packages,
    );
    const rig = await inspectNativeRig(bytes),
      boneNames = new Map(rig.bones.map((b) => [b.index, b.name]));
    await verify();
    return {
      asset,
      source,
      build,
      sha256: sha(bytes),
      boneCount: rig.bones.length,
      attachmentPoints: rig.attachmentPoints.map((p) => ({
        ...p,
        boneName: boneNames.get(p.boneIndex),
      })),
      lookAtGroups: rig.lookAtGroups.map((g) => ({
        name: g.name,
        parts: g.parts.map((p) => ({
          boneIndex: p.boneIndex,
          boneName: boneNames.get(p.boneIndex),
          yawLimited: p.yawLimited,
          yawMin: p.yawMin,
          yawMax: p.yawMax,
          pitchLimited: p.pitchLimited,
          pitchMin: p.pitchMin,
          pitchMax: p.pitchMax,
        })),
      })),
      geometryDecoded: false,
    };
  }
  async facialInfo(asset: string, offset = 0, limit = 20) {
    const file = safeCascPath(asset);
    if (!/\.fx[ae]$/.test(file)) throw new Error("FXA_INFO_REQUIRES_FXA_OR_FXE_PATH");
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw new Error("FXA_INFO_PAGE");
    let data: Buffer,
      source = file,
      build: string | undefined;
    try {
      const local = this.workspace.resolveUserPath(file),
        stat = await fs.stat(local);
      if (stat.size > 16 * 1024 * 1024) throw new Error("FXA_BYTE_BUDGET");
      data = await fs.readFile(local);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      const r = await this.casc.read(file);
      data = r.bytes;
      source = r.metadata.path;
      build = r.metadata.buildKey;
    }
    const f = file.endsWith(".fxe")
        ? { ...readSc2Fxe(data), bones: [], nodes: [], unsupported: [] }
        : readSc2Fxa(data),
      digest = sha(data);
    if (build && (await this.casc.refreshBuild()).build.buildKey !== build)
      throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
    if (!build && sha(await fs.readFile(this.workspace.resolveUserPath(file))) !== digest)
      throw new Error("CUTSCENE_PREVIEW_LOCAL_ASSET_CHANGED");
    return {
      source,
      sha256: digest,
      build,
      version: f.version,
      bones: f.bones.map((b) => b.name),
      graphNodes: f.nodes.length,
      unsupported: f.unsupported,
      total: f.clips.length,
      nextOffset: offset + limit < f.clips.length ? offset + limit : null,
      clips: f.clips.slice(offset, offset + limit).map((c) => ({
        name: c.name,
        group: c.group,
        duration: Math.max(0, ...c.curves.flatMap((c) => c.keys.map((k) => k[0]))),
        curves: c.curves.length,
      })),
      engineValidated: false,
    };
  }
  async previewModel(file: string, sequence?: string) {
    const { asset, virtual, source } = modelScene(file, sequence);
    const packages = sceneSourcePackages("casc:" + asset);
    return this.workspace.withReadSet(async () => {
      const result = await this.previewTracked(
        { file: virtual, camera: "orbit", packages, width: 512, height: 512, times: [0] },
        source,
      );
      if (!result.loadedModels) throw new Error("MODEL_PREVIEW_UNRESOLVED");
      return { ...result, file: asset, renderer: "cutscene", sequence };
    });
  }
  async preview(request: CutscenePreviewRequest) {
    return this.workspace.withReadSet(async () =>
      this.previewTracked(
        request,
        await loadPreviewSource(
          request.file,
          this.workspace,
          this.casc,
          request.packages ?? sceneSourcePackages(request.file),
        ),
      ),
    );
  }
  private async previewTracked(
    request: CutscenePreviewRequest,
    source: Awaited<ReturnType<typeof loadPreviewSource>>,
  ) {
    const start = performance.now(),
      raw = source.raw;
    const scene = parsePreviewScene(source.text, raw.file, request),
      width = request.width ?? 960,
      height = request.height ?? 540,
      times = request.times ?? [0, Math.round(scene.duration / 2)],
      mode = request.mode ?? "solid",
      camera = request.camera ?? "director";
    if (
      width < 160 ||
      height < 120 ||
      width > 1920 ||
      height > 1080 ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      times.length < 1 ||
      times.length > 12 ||
      times.some((t) => !Number.isInteger(t) || t < 0 || t > scene.duration)
    )
      throw new Error("CUTSCENE_PREVIEW_REQUEST_BOUNDS");
    if (camera !== "orbit" && camera !== "director" && !scene.cameras.some((c) => c.id === camera))
      throw new Error("CUTSCENE_PREVIEW_CAMERA_MISSING");
    if (![512, 1024, 2048].includes(request.textureMaxSize ?? 1024))
      throw new Error("CUTSCENE_TEXTURE_SIZE_BUDGET");
    const packages = request.packages ??
      sceneSourcePackages(request.file) ?? [
        "mods/core.sc2mod",
        "mods/liberty.sc2mod",
        "campaigns/liberty.sc2campaign",
      ];
    if (
      packages.length > 12 ||
      packages.some(
        (p) => !/^(mods|campaigns)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.sc2(mod|campaign)$/.test(p),
      )
    )
      throw new Error("CUTSCENE_PREVIEW_PACKAGES");
    scene.sha256 = sha(raw.text);
    scene.references.push(...source.references);
    scene.issues.push(...source.issues);
    let build: string | undefined = source.build;
    const localRefs: Array<{ file: string; sha256: string }> = [];
    const readGame = async (file: string) => {
      const r = await this.casc.readLimited(file, 32 * 1024 * 1024);
      if (build && build !== r.metadata.buildKey) throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
      build = r.metadata.buildKey;
      scene.references.push({ file, sha256: r.metadata.sha256, size: r.bytes.length });
      return r.bytes;
    };
    const locateAsset = async (logical: string, area = "base.sc2assets") => {
      const key =
        (build ?? (await this.casc.refreshBuild()).build.buildKey) + "|" + area + "|" + logical;
      if (this.assetLocations.has(key)) return this.assetLocations.get(key);
      const result = await this.casc.search("", path.posix.basename(logical), 0, 100),
        matches = result.items.filter(
          (e) => e.local && e.path.endsWith("/" + area + "/" + logical),
        ),
        contents = new Set(matches.map((e) => e.contentKey));
      const selected = contents.size === 1 ? matches[0]?.path : undefined;
      if (matches.length && contents.size > 1)
        scene.issues.push({ code: "CASC_ASSET_LAYER_AMBIGUOUS", detail: logical });
      if (this.assetLocations.size >= 512)
        this.assetLocations.delete(this.assetLocations.keys().next().value!);
      this.assetLocations.set(key, selected);
      return selected;
    };

    const resources = {
      workspace: this.workspace,
      scene,
      packages,
      readGame,
      locateAsset,
      localRefs,
    };
    const { catalogRefs, catalogs, gameUiTexts, lightTexts } =
      await collectPreviewCatalogs(resources);
    const { readMedia, locale, localizationRefs } = await preparePreviewSpeech(
      resources,
      request,
      catalogRefs,
      source.text,
      raw.file,
    );

    const headerMergeEvidence = await this.actors.prepare(
      resources,
      request,
      catalogs,
      readMedia,
      locale,
    );
    await preparePreviewEnvironment(scene, request, gameUiTexts, lightTexts, readMedia);

    const useTerrain = request.terrain !== undefined || followsMap(scene);
    const verifyTerrain = useTerrain
      ? await (await import("./terrain.js")).prepareTerrain(scene, this.workspace, request.terrain)
      : undefined;
    const textures = await preparePreviewTextures(resources, request, this.thumbnails);
    const identity = sha(
      JSON.stringify({
        request,
        refs: scene.references,
        terrain: scene.terrain?.sha256,
        renderer: "cutscene-preview-webgl2-v55-height-reference",
      }),
    );
    let png: Buffer | undefined;
    const snapshots = [];
    for (const time of request.snapshots === false ? [] : times) {
      const rendered = await renderCutscene(scene, time, width, height, camera, mode);
      snapshots.push({ time, ...rendered });
    }
    if (snapshots.length) {
      const { default: sharp } = await import("sharp"),
        columns = Math.min(3, times.length),
        cellWidth = Math.min(width, 640),
        cellHeight = Math.round((height * cellWidth) / width),
        rows = Math.ceil(times.length / columns);
      png = await sharp({
        create: {
          width: columns * cellWidth,
          height: rows * cellHeight,
          channels: 4,
          background: "#121c29",
        },
      })
        .composite(
          await Promise.all(
            snapshots.map(async (s, i) => ({
              input: await sharp(s.png).resize(cellWidth, cellHeight).toBuffer(),
              left: (i % columns) * cellWidth,
              top: Math.floor(i / columns) * cellHeight,
            })),
          ),
        )
        .png()
        .toBuffer();
    }

    const report = previewReport(
      scene,
      source,
      build,
      locale,
      headerMergeEvidence,
      snapshots,
      textures,
    );
    const { previewPage } = await import("./viewer.js");
    const resourceMode = request.resourceMode ?? (build ? "shared" : "embedded");
    const sharedAssets = new Map<string, string>();
    const html = previewPage(
      scene,
      orbitCamera(scene),
      camera,
      mode,
      resourceMode === "shared" ? sharedAssets : undefined,
    );
    const sharedBytes = [...sharedAssets.values()].reduce(
      (sum, body) => sum + Buffer.byteLength(body),
      0,
    );
    const htmlBytes = Buffer.byteLength(html);
    if (htmlBytes + sharedBytes > 384 * 1024 * 1024)
      throw new Error("CUTSCENE_PREVIEW_HTML_BUDGET: " + (htmlBytes + sharedBytes) + " > 402653184");
    const artifacts = await publishPreview(
      this.workspace.resolveUserPath(".sc2mcp-cutscene-preview"),
      identity,
      html,
      JSON.stringify(
        { ...report, resourceMode, htmlBytes, sharedBytes, sharedFiles: [...sharedAssets.keys()] },
        null,
        2,
      ),
      png,
      async () => {
        await source.verify();
        await verifyTerrain?.();
        for (const ref of localizationRefs)
          if (sha((await this.workspace.readRaw(ref.file)).text) !== ref.sha256)
            throw new Error("CUTSCENE_PREVIEW_LOCALIZATION_CHANGED");
        for (const ref of catalogRefs)
          if (sha((await this.workspace.readRaw(ref.file)).text) !== ref.sha256)
            throw new Error("CUTSCENE_PREVIEW_CATALOG_CHANGED");
        for (const ref of localRefs)
          if (sha(await fs.readFile(this.workspace.resolveUserPath(ref.file))) !== ref.sha256)
            throw new Error("CUTSCENE_PREVIEW_LOCAL_ASSET_CHANGED");
        if (build && (await this.casc.refreshBuild()).build.buildKey !== build)
          throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
      },
      sharedAssets,
    );
    const previewBuildMs = Math.round(performance.now() - start);
    return {
      ...artifacts,
      resourceMode,
      htmlBytes,
      sharedBytes,
      sharedFiles: sharedAssets.size,
      actorCount: scene.actors.length,
      loadedModels: Object.keys(scene.models).length,
      cameraCount: scene.cameras.length,
      frameCount: snapshots.length,
      issueCount: scene.issues.length,
      timeUnit: scene.timeUnit,
      duration: scene.duration,
      sceneDurationMs: scene.ticksPerSecond ? Math.round(scene.duration * 1000 / scene.ticksPerSecond) : null,
      previewBuildMs,
      durationMs: previewBuildMs, // Historical field for preview generation time.
      engineValidated: false,
    };
  }
}
