import { packPreviewTexture2D } from "../assets/texture2D.js";
import { cachedThumbnail, trimThumbnailCache } from "./thumbnailCache.js";
import { prepareCutsceneVideo } from "./video.js";
import { decodePreviewDds, packPreviewCube } from "./cubeTexture.js";
import { pngThumbnail, inspectDds } from "../assets/dds.js";
import { promises as fs } from "node:fs";
import { safeCascPath } from "../../core/formats/cascPath.js";

import { sha, type PreviewResources, type CutscenePreviewRequest } from "./previewResources.js";
import { ThumbnailMemory } from "./thumbnailCache.js";

function sceneTextures(scene: PreviewResources["scene"]) {
  const texturePaths = new Set<string>();
  for (const mesh of Object.values(scene.models)) {
    for (const [index, material] of (mesh.materials ?? []).entries()) {
      if (
        mesh.batches &&
        !mesh.batches.some((b) => b.material === index) &&
        ![...(mesh.effects?.particles ?? []), ...(mesh.effects?.ribbons ?? [])].some(
          (e) => e.materialIndex === index,
        )
      )
        continue;
      for (const standard of [
        material.standard,
        ...(material.composite?.passes.map((p) => p.material) ?? []),
      ])
        for (const layer of Object.values(standard?.layers ?? {}))
          if (layer.texturePath && layer.rttChannel === undefined)
            texturePaths.add(layer.texturePath);
    }
    for (const e of [...(mesh.effects?.particles ?? []), ...(mesh.effects?.ribbons ?? [])])
      if (e.texturePath) texturePaths.add(e.texturePath);
  }
  // One Mi-pixel reserve for localized textures and small RGB32 reflection cubes recovered in v47.
  if (texturePaths.size > 512) throw new Error("CUTSCENE_TEXTURE_COUNT_BUDGET");
  const texturePriority = new Map<string, number>();
  for (const model of Object.values(scene.models)) {
    const rank = model.facial ? 100 : model.bones.length > 20 ? 10 : 0;
    for (const material of model.materials ?? [])
      for (const standard of [
        material.standard,
        ...(material.composite?.passes.map((p) => p.material) ?? []),
      ])
        for (const [slot, layer] of Object.entries(standard?.layers ?? {}))
          if (layer.texturePath) {
            const key = layer.texturePath.toLowerCase().replaceAll("\\", "/"),
              score = rank + (["diffuse", "normal"].includes(slot) ? 2 : 0);
            texturePriority.set(key, Math.max(score, texturePriority.get(key) ?? 0));
          }
  }
  const orderedTextures = [...texturePaths].sort(
    (a, b) =>
      (texturePriority.get(b.toLowerCase().replaceAll("\\", "/")) ?? 0) -
      (texturePriority.get(a.toLowerCase().replaceAll("\\", "/")) ?? 0),
  );

  return { texturePaths, orderedTextures };
}
export async function preparePreviewTextures(
  resources: PreviewResources,
  request: CutscenePreviewRequest,
  thumbnails: ThumbnailMemory,
) {
  const { workspace, scene, localRefs, readGame, packages, locateAsset } = resources;
  scene.textures = {};
  scene.videos = {};
  let videoBytes = 0;
  let textureBudget = 0,
    texturePixels = 0,
    cubePreviewBytes = 0,
    cubeDecodedBytes = 0,
    native2DBytes = 0,
    native2DPixels = 0;
  const packedCubes = new Map<string, ReturnType<typeof packPreviewCube>>();

  const { texturePaths, orderedTextures } = sceneTextures(scene);
  let remainingTextures = texturePaths.size;
  for (const original of orderedTextures) {
    remainingTextures--;
    const logical = safeCascPath(original);
    let data: Buffer | undefined;
    for (const file of ["Base.SC2Assets/" + logical, logical])
      try {
        const full = workspace.resolveUserPath(file),
          stat = await fs.stat(full);
        if (stat.size > 32 * 1024 * 1024) throw new Error("CUTSCENE_TEXTURE_BYTE_BUDGET");
        data = await fs.readFile(full);
        localRefs.push({ file, sha256: sha(data) });
        scene.references.push({ file, sha256: sha(data), size: data.length });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    if (!data)
      for (const pack of [...packages].reverse())
        try {
          data = await readGame(pack + "/base.sc2assets/" + logical);
          break;
        } catch (e) {
          if (String(e).includes("BUILD_CHANGED")) throw e;
        }
    if (!data) {
      const fallback = await locateAsset(logical);
      if (fallback) data = await readGame(fallback);
    }
    if (!data) {
      scene.issues.push({ code: "TEXTURE_MISSING", detail: original });
      continue;
    }
    if (logical.endsWith(".ogv")) {
      try {
        if (Object.keys(scene.videos).length >= 8) throw new Error("CUTSCENE_VIDEO_COUNT_BUDGET");
        const video = await prepareCutsceneVideo(
          data,
          workspace.resolveUserPath(".sc2mcp-cutscene-preview/video-cache"),
        );
        videoBytes += video.bytes.length;
        if (videoBytes > 16 * 1024 * 1024) throw new Error("CUTSCENE_VIDEO_TOTAL_BUDGET");
        scene.videos[logical] = {
          data: "data:video/webm;base64," + video.bytes.toString("base64"),
          source: logical,
          sha256: sha(data),
          maxSeconds: video.maxSeconds,
        };
        scene.issues.push({
          code: "M3_VIDEO_PREVIEW_TRANSCODE",
          detail:
            logical +
            ": WebM, 512px/24fps, first 60 seconds; native video timing/parity unverified.",
        });
      } catch (e) {
        if (String(e).includes("BUDGET")) throw e;
        scene.issues.push({
          code: "M3_VIDEO_PREVIEW_UNAVAILABLE",
          detail: logical + ": installed FFmpeg required; " + String(e),
        });
      }
      continue;
    }
    try {
      const digest = sha(data),
        cubeCacheRevision = inspectDds(data).caps2 & 0x200 ? "-cube-v2" : "";
      let image: ReturnType<typeof decodePreviewDds> | undefined;
      const getThumbnail = async (size: number) => {
        const key = digest + "|" + size + cubeCacheRevision,
          cached = thumbnails.get(key);
        if (cached) return cached;
        const next = await cachedThumbnail(
          workspace.resolveUserPath(".sc2mcp-cutscene-preview/texture-cache"),
          digest + "-" + size + "-v1" + cubeCacheRevision,
          () => {
            image ??= decodePreviewDds(data!);
            return { ...pngThumbnail(image, size), format: image.format };
          },
        );

        thumbnails.store(key, next);
        return next;
      };
      let size = request.textureMaxSize ?? 1024,
        thumb = await getThumbnail(size);
      while (
        (textureBudget + thumb.bytes.length > 48 * 1024 * 1024 ||
          texturePixels + thumb.width * thumb.height + remainingTextures * 128 * 128 >
            25 * 1024 * 1024) &&
        size > 128
      ) {
        size /= 2;
        thumb = await getThumbnail(size);
      }
      if (size < (request.textureMaxSize ?? 1024))
        scene.issues.push({
          code: "TEXTURE_PREVIEW_DOWNSCALED",
          detail: original + ": " + size + " px to bound GPU memory; original untouched.",
        });
      texturePixels += thumb.width * thumb.height;
      textureBudget += thumb.bytes.length;
      if (texturePixels > 25 * 1024 * 1024) throw new Error("CUTSCENE_TEXTURE_PIXEL_BUDGET");
      if (textureBudget > 64 * 1024 * 1024) throw new Error("CUTSCENE_TEXTURE_TOTAL_BUDGET");
      let cube: ReturnType<typeof packPreviewCube> | undefined;
      if (cubeCacheRevision) {
        cube = packedCubes.get(digest);
        if (!cube) {
          cube = packPreviewCube(data);
          packedCubes.set(digest, cube);
          cubeDecodedBytes += cube.levels.reduce((n, l) => n + l.size * l.size * 6 * 4, 0);
        }
        cubePreviewBytes += cube.levels.reduce(
          (n, l) => n + l.faces.reduce((n, f) => n + Buffer.byteLength(f, "base64"), 0),
          0,
        );
        if (cubePreviewBytes > 64 * 1024 * 1024 || cubeDecodedBytes > 256 * 1024 * 1024)
          throw new Error("CUTSCENE_CUBE_TOTAL_BUDGET");
      }
      let native2D: ReturnType<typeof packPreviewTexture2D> | undefined;
      if (!cubeCacheRevision) {
        try {
          const packed = packPreviewTexture2D(data, Math.max(thumb.width, thumb.height)),
            bytes = packed.levels.reduce((n, l) => n + Buffer.byteLength(l.data, "base64"), 0),
            pixels = packed.levels.reduce((n, l) => n + l.width * l.height, 0);
          if (
            native2DBytes + bytes > 32 * 1024 * 1024 ||
            native2DPixels + pixels > 64 * 1024 * 1024
          )
            throw new Error("TEXTURE_NATIVE_MIPS_BUDGET");
          native2D = packed;
          native2DBytes += bytes;
          native2DPixels += pixels;
        } catch (e) {
          scene.issues.push({
            code: "TEXTURE_NATIVE_MIPS_UNAVAILABLE",
            detail: original + ": " + String(e) + "; PNG preview retained.",
          });
        }
      }
      scene.textures[logical] = {
        png: "data:image/png;base64," + thumb.bytes.toString("base64"),
        format: thumb.format,
        width: thumb.width,
        height: thumb.height,
        sha256: digest,
        ...(cube ? { cube } : {}),
        ...(native2D ? { native2D } : {}),
      };
    } catch (e) {
      if (String(e).includes("TOTAL_BUDGET")) throw e;
      scene.issues.push({
        code: "TEXTURE_FORMAT_UNSUPPORTED",
        detail: original + ": " + String(e),
      });
    }
  }
  const thumbnailCache = await trimThumbnailCache(
    workspace.resolveUserPath(".sc2mcp-cutscene-preview/texture-cache"),
  );
  if (scene.references.length > 2048) throw new Error("CUTSCENE_PREVIEW_REFERENCE_BUDGET");

  return {
    thumbnailCache,
    textureCount: Object.keys(scene.textures).length,
    videoCount: Object.keys(scene.videos).length,
    textureBudget,
    texturePixels,
    cubePreviewBytes,
    cubeDecodedBytes,
    videoBytes,
  };
}
