import { cutsceneCoverage } from "./manualCoverage.js";
import { meshResidentBytes } from "./meshMemory.js";
import type { renderCutscene } from "./render.js";
import type { loadPreviewSource } from "./nativeSource.js";
import type { PreviewActors } from "./previewActors.js";
import type { preparePreviewTextures } from "./previewTextures.js";
import type { PreviewScene } from "./types.js";

export function previewReport(
  scene: PreviewScene,
  source: Awaited<ReturnType<typeof loadPreviewSource>>,
  build: string | undefined,
  locale: string,
  headerMergeEvidence: Awaited<ReturnType<PreviewActors["prepare"]>>,
  snapshots: Array<Awaited<ReturnType<typeof renderCutscene>> & { time: number }>,
  textures: Awaited<ReturnType<typeof preparePreviewTextures>>,
) {
  const raw = source.raw;
  const {
    thumbnailCache,
    textureBudget,
    texturePixels,
    cubePreviewBytes,
    cubeDecodedBytes,
    videoBytes,
    textureCount,
    videoCount,
  } = textures;
  return {
    thumbnailCache,
    materialAnimationEvidence: {
      headerMergeEvidence,
      nativeHeaderMergeValidated: true,
      nativePropertyBindings: Object.values(scene.models).reduce(
        (n, m) => n + (m.materialBindings?.length ?? 0),
        0,
      ),
      decodedTrackTypes: [
        ...new Set(
          Object.values(scene.models).flatMap((m) =>
            m.clips.flatMap((c) =>
              (c.collections ?? []).flatMap((g) =>
                g.entries.flatMap((e) => (e.track.type === undefined ? [] : [e.track.type])),
              ),
            ),
          ),
        ),
      ].sort((a, b) => a - b),
      perPropertySelection: true,
      sourceIdentityRetained: true,
      nativeInterpolationValidated:
        "step/linear helpers and header merge confirmed; quaternion interpolation unvalidated",
      nativeBlendEquationsValidated: false,
    },
    resources: {
      modelResidentBytes: Object.values(scene.models).reduce((n, m) => n + meshResidentBytes(m), 0),
      texturePreviewBytes: textureBudget,
      texturePixels,
      cubePreviewBytes,
      cubeDecodedBytes,
      textureAssets: textureCount,
      videoBytes,
    },
    subtitles: (scene.speech ?? [])
      .filter((s) => s.subtitleKey || s.subtitle)
      .map((s) => ({
        id: s.id,
        start: s.start,
        end: s.end,
        speaker: s.speaker,
        key: s.subtitleKey,
        text: s.subtitle,
        origin: s.subtitleOrigin,
      })),
    audio: Object.entries(scene.audio ?? {}).map(([asset, v]) => ({
      asset,
      source: v.source,
      sha256: v.sha256,
      format: v.format,
      duration: v.duration,
      channels: v.channels,
      sampleRate: v.sampleRate,
    })),
    manualCoverage: cutsceneCoverage(raw.text, raw.file),
    file: raw.file,
    sourceSha256: scene.sha256,
    expandedReferences: source.expandedReferences,
    linkStats: scene.linkStats,
    build,
    timeUnit: scene.timeUnit,
    ticksPerSecond: scene.ticksPerSecond,
    duration: scene.duration,
    actorCount: scene.actors.length,
    media: {
      locale,
      audioAssets: Object.keys(scene.audio ?? {}).length,
      speechEvents: scene.speech?.length ?? 0,
      facialControllers: Object.values(scene.models).filter((m) => m.facial).length,
    },
    loadedModels: Object.keys(scene.models).length,
    cameras: scene.cameras.map((c) => ({ id: c.id, name: c.name })),
    models: Object.entries(scene.models).map(([asset, m]) => ({
      asset,
      source: m.source,
      sha256: m.sha256,
      vertices: m.positions.length / 3,
      triangles: m.indices.length / 3,
      bones: m.bones.length,
      materials: m.materials?.length ?? 0,
      materialBindings: m.materialBindings?.length ?? 0,
      nativeFeatures: m.nativeFeatures,
      facial: m.facial
        ? {
            bones: m.facial.bones.length,
            nodes: m.facial.nodes.length,
            clips: m.facial.clips.length,
            parity: false,
          }
        : undefined,
      attachmentPoints: m.attachmentPoints,
      lookAtGroups: m.lookAtGroups?.map((g) => ({
        name: g.name,
        bones: g.parts.map((p) => p.boneIndex),
      })),
      embeddedCameras: m.modelCameras?.length ?? 0,
      embeddedLights: m.modelLights?.length ?? 0,
      particles: m.effects?.particles.length ?? 0,
      ribbons: m.effects?.ribbons.length ?? 0,
      clips: m.clips.map((c) => ({ name: c.name, tracks: Object.keys(c.tracks).length })),
    })),
    snapshots: snapshots.map((s) => ({
      time: s.time,
      camera: s.camera,
      visibleActors: s.visibleActors,
      triangles: s.triangles,
      work: s.work,
      constraintIssues: s.constraintIssues,
    })),
    issues: scene.issues,
    references: scene.references,
    terrain: scene.terrain
      ? {
          sha256: scene.terrain.sha256,
          files: scene.terrain.files,
          width: scene.terrain.width,
          height: scene.terrain.height,
          offset: scene.terrain.offset,
          scale: scene.terrain.scale,
          surface: scene.terrain.surface,
          interpolation: "bilinear",
          engineValidated: false,
        }
      : undefined,
    capabilities: {
      audio: true,
      facialFxa: true,
      facialFxe: true,
      nativeSources: true,
      nativeLinks: true,
      externalReferences: true,
      conversationSubtitles: true,
      masterAudioClock: true,
      postprocess: scene.postprocess ? "approximate-gpu" : false,
      reflectionStrength: scene.reflectionStrength,
      reflections: scene.reflectionStrength ? "screen-space-specular" : undefined,
      cameraFocus: scene.postprocess ? "approximate-distance-bands-or-lens" : undefined,
      ambientOcclusion: scene.postprocess ? "view-space-depth" : undefined,
      displayGain: scene.postprocess ? (scene.displayGain ?? 1) : undefined,
      geometry: true,
      skeletalClips: true,
      directorCameras: true,
      timeline: true,
      materials: true,
      fog: true,
      localLights: true,
      rtt: true,
      particles: true,
      ribbons: true,
      reflectionCube: true,
      videos: videoCount,
      textures: textureCount,
      gpuSkinning: true,
      layerBlending: true,
    },
    lighting: scene.lighting,
    environment: {
      fogNodes: scene.fog?.length ?? 0,
      localLights: scene.lights?.length ?? 0,
      rttWindows: scene.rtt?.length ?? 0,
      rttChannels: [...new Set(scene.rtt?.map((r) => r.channel) ?? [])],
      directCameraClipNormalization:
        "near=min(rawNear,rawFar-0.001);far=max(distance,rawFar,rawNear+0.001); source-confirmed direct camera paths",
      embeddedCameraOrientation:
        "M3 bone -Z forward, +Y up; Blender camera gizmo convention; requires engine comparison",
      rtSize: 512,
      rtFeedback: "ping-pong previous frame",
      materialParity: false,
    },
    snapshotRenderer:
      "software surfaces + approximate height fog; dynamic particles/ribbons, local lights, RTT and postprocess are shown by WebGL2 only",
    engineValidated: false,
    allSupported: false,
  };
}
