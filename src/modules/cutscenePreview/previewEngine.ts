import { decodeAmbientCube } from "../lighting/cube.js";
import { packPreviewTexture2D } from "../assets/texture2D.js";
import { resolveGameMedia } from "./mediaSource.js";
import { environmentIrradiance } from "./environmentMap.js";
import { cachedThumbnail, trimThumbnailCache } from "./thumbnailCache.js";
import { prepareCutsceneVideo } from "./video.js";
import { readSc2Fxe } from "./fxe.js";
import { readAudioMetadata } from "./audioMetadata.js";
import {
  addConversationCatalog,
  conversationLine,
  selectedGameStrings,
  type ConversationEntry,
} from "./conversationCatalog.js";
import { packMeshGeometry, meshResidentBytes } from "./meshMemory.js";
import { loadPreviewSource, sceneSourcePackages } from "./nativeSource.js";
import { prepareWaveAudio } from "./waveAudio.js";
import { addSoundCatalog, resolvedSound, type SoundEntry } from "./soundCatalog.js";
import { readSc2Fxa } from "./fxa.js";
import { createFacialKernel } from "./facialRuntime.js";
import { modelTokens, modelScaleValue, resolvedModel, type ModelEntry } from "./modelCatalog.js";
import { resolveLookAtStyles } from "./lookAtStyles.js";
import { cutsceneCoverage } from "./manualCoverage.js";
import { resolvePreviewLighting } from "./lighting.js";
import { decodePreviewDds, packPreviewCube } from "./cubeTexture.js";
import { inspectNativeRig, enrichM3, inspectNativeAnimationHeaders } from "./nativeAdapter.js";
import { cloneModelAnimationReferences, mergeNativeAnimationHeaders } from "./nativeBindings.js";
import { pngThumbnail, inspectDds } from "../assets/dds.js";
import { readM3Clips, mergeM3Clips } from "./m3Clips.js";
import { createPreviewKernel } from "./kernel.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Workspace } from "../../core/workspace.js";
import { scanXml } from "../../core/xmlScanner.js";
import { safeCascPath } from "../../core/formats/cascPath.js";import { type CascWorkspace } from "../casc/workspace.js";
import { parsePreviewScene } from "./scene.js";
import { readM3Rig } from "./m3Rig.js";
import { readM3Geometry } from "../assets/m3.js";
import { renderCutscene, orbitCamera } from "./render.js";
import { previewPage } from "./viewer.js";
import type { PreviewMesh } from "./types.js";
export interface CutscenePreviewRequest {
  file: string;
  postprocess?: boolean;
  locale?: "enUS" | "ruRU";
  lightPreset?: string;
  snapshots?: boolean;
  times?: number[];
  width?: number;
  height?: number;
  camera?: string;
  ticksPerSecond?: number;
  scaleMode?: "percent" | "factor";
  mode?: "solid" | "wireframe" | "skeleton";
  packages?: string[];
  assetOverrides?: Record<string, string>;
  textureMaxSize?: 512 | 1024 | 2048;
  filters?: string[];
  showGuides?: boolean;
}
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
/** Resolves scene, rig and animation inputs to build a tracked preview of a cutscene. */
export class PreviewEngine {
  private models = new Map<string, { mesh: PreviewMesh; size: number }>();
  private modelBytes = 0;
  private assetLocations = new Map<string, string | undefined>();
  private thumbnails = new Map<
    string,
    { width: number; height: number; bytes: Buffer; format: string }
  >();
  private thumbnailBytes = 0;
  constructor(
    readonly workspace: Workspace,
    readonly casc: CascWorkspace,
  ) {}
  async rigInfo(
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
        const full = this.workspace.resolveUserPath(file),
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
          const r = await this.casc.read(file);
          bytes = r.bytes;
          build = r.metadata.buildKey;
          source = file;
          break;
        } catch (e) {
          if (String(e).includes("BUILD_CHANGED")) throw e;
        }
    if (!bytes) throw new Error("CUTSCENE_RIG_ASSET_MISSING");
    const rig = await inspectNativeRig(bytes),
      boneNames = new Map(rig.bones.map((b) => [b.index, b.name]));
    if (build && (await this.casc.refreshBuild()).build.buildKey !== build)
      throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
    if (!build && sha(await fs.readFile(this.workspace.resolveUserPath(source))) !== sha(bytes))
      throw new Error("CUTSCENE_PREVIEW_LOCAL_ASSET_CHANGED");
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
      clips: f.clips
        .slice(offset, offset + limit)
        .map((c) => ({
          name: c.name,
          group: c.group,
          duration: Math.max(0, ...c.curves.flatMap((c) => c.keys.map((k) => k[0]))),
          curves: c.curves.length,
        })),
      engineValidated: false,
    };
  }
  async preview(request: CutscenePreviewRequest) {
    return this.workspace.withReadSet(() => this.previewTracked(request));
  }
  private async previewTracked(request: CutscenePreviewRequest) {
    const start = performance.now(),
      source = await loadPreviewSource(
        request.file,
        this.workspace,
        this.casc,
        request.packages ?? sceneSourcePackages(request.file),
      ),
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
    const lightTexts: string[] = [],
      gameUiTexts: string[] = [];
    for (const pack of packages)
      try {
        gameUiTexts.push(
          (await readGame(pack + "/base.sc2data/gamedata/gameuidata.xml")).toString("utf8"),
        );
      } catch (e) {
        if (String(e).includes("BUILD_CHANGED")) throw e;
        scene.issues.push({ code: "LOOKAT_CATALOG_UNAVAILABLE", detail: pack });
      }
    for (const pack of packages)
      try {
        lightTexts.push(
          (await readGame(pack + "/base.sc2data/gamedata/lightdata.xml")).toString("utf8"),
        );
      } catch (e) {
        if (String(e).includes("BUILD_CHANGED")) throw e;
        scene.issues.push({ code: "LIGHT_CATALOG_UNAVAILABLE", detail: pack });
      }
    const catalogRefs: Array<{ file: string; sha256: string }> = [];
    const catalogs = new Map<string, ModelEntry>();
    const addCatalog = (text: string) => {
      const parsed = scanXml(text);
      if (parsed.diagnostics.some((d) => d.severity === "error"))
        throw new Error("CUTSCENE_PREVIEW_CATALOG_XML");
      for (const n of parsed.nodes.filter((n) => n.tag === "CModel" && n.attrs.id)) {
        const own = n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "Model"),
          previous = catalogs.get(n.attrs.id);
        catalogs.set(n.attrs.id, {
          scaleMin:
            modelScaleValue(
              n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "ScaleMin")?.attrs
                .value,
            ) ?? previous?.scaleMin,
          scaleMax:
            modelScaleValue(
              n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "ScaleMax")?.attrs
                .value,
            ) ?? previous?.scaleMax,
          tokens: { ...previous?.tokens, ...modelTokens(text, n) },
          parent: n.attrs.parent ?? previous?.parent,
          model: own?.attrs.value ?? previous?.model,
          facial:
            n.childIds.map((id) => parsed.nodes[id]).find((c) => c.tag === "FacialController")
              ?.attrs.value ?? previous?.facial,
          required: [
            ...(previous?.required ?? []),
            ...n.childIds
              .map((id) => parsed.nodes[id])
              .filter((c) => c.tag === "RequiredAnims")
              .flatMap((c) => (c.attrs.value ? [c.attrs.value] : [])),
          ],
          optional: [
            ...(previous?.optional ?? []),
            ...n.childIds
              .map((id) => parsed.nodes[id])
              .filter((c) => c.tag === "OptionalAnims")
              .flatMap((c) => (c.attrs.value ? [c.attrs.value] : [])),
          ],
        });
      }
    };
    for (const pack of packages)
      try {
        addCatalog(
          (await readGame(pack + "/base.sc2data/gamedata/modeldata.xml")).toString("utf8"),
        );
      } catch (e) {
        if (String(e).includes("BUILD_CHANGED")) throw e;
        scene.issues.push({ code: "MODEL_CATALOG_UNAVAILABLE", detail: pack + ": " + String(e) });
      }
    const dataDir = this.workspace.resolveUserPath("Base.SC2Data/GameData");
    try {
      const files = (await fs.readdir(dataDir)).filter((f) => f.toLowerCase().endsWith(".xml"));
      if (files.length > 96) throw new Error("CUTSCENE_PREVIEW_CATALOG_BUDGET");
      for (const name of files) {
        const file = "Base.SC2Data/GameData/" + name,
          r = await this.workspace.readRaw(file);
        if (Buffer.byteLength(r.text) > 4 * 1024 * 1024)
          throw new Error("CUTSCENE_PREVIEW_CATALOG_BUDGET");
        addCatalog(r.text);
        if (r.text.includes("<CLight")) lightTexts.push(r.text);
        if (r.text.includes("<LookAtTypes")) gameUiTexts.push(r.text);
        catalogRefs.push({ file, sha256: sha(r.text) });
        scene.references.push({ file, sha256: sha(r.text), size: Buffer.byteLength(r.text) });
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const locale = request.locale ?? "enUS";
    if (!["enUS", "ruRU"].includes(locale)) throw new Error("CUTSCENE_MEDIA_LOCALE");
    const readMedia = async (logical: string) => {
      logical = safeCascPath(logical);
      for (const file of ["Base.SC2Assets/" + logical, logical])
        try {
          const stat = await fs.stat(this.workspace.resolveUserPath(file));
          if (stat.size > 16 * 1024 * 1024) throw new Error("CUTSCENE_MEDIA_BYTE_BUDGET");
          const bytes = await fs.readFile(this.workspace.resolveUserPath(file));
          localRefs.push({ file, sha256: sha(bytes) });
          scene.references.push({ file, sha256: sha(bytes), size: bytes.length });
          return { bytes, source: file };
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      return resolveGameMedia(logical, packages, locale, readGame, locateAsset);
    };
    const conversationCatalog = new Map<string, ConversationEntry>(),
      conversations = new Set(
        (scene.speech ?? [])
          .flatMap((s) => (s.conversationLink ? [s.conversationLink] : []))
          .concat((scene.drivers ?? []).map((d) => d.conversation)),
      );
    if (conversations.size) {
      for (const pack of packages)
        try {
          const text = (
            await readGame(pack + "/base.sc2data/gamedata/conversationdata.xml")
          ).toString("utf8");
          if (
            [...conversations].some((id) => text.includes('id="' + id + '"')) ||
            text.includes('default="1"')
          )
            addConversationCatalog(conversationCatalog, text);
        } catch (e) {
          if (String(e).includes("BUILD_CHANGED")) throw e;
          scene.issues.push({ code: "CONVERSATION_CATALOG_UNAVAILABLE", detail: pack });
        }
      for (const ref of catalogRefs)
        addConversationCatalog(conversationCatalog, (await this.workspace.readRaw(ref.file)).text);
    }
    const subtitleKeys = new Set<string>();
    for (const speech of scene.speech ?? [])
      if (speech.conversationLink && speech.conversationLine) {
        const line = conversationLine(
          conversationCatalog,
          speech.conversationLink,
          speech.conversationLine,
        );
        if (!line) {
          scene.issues.push({
            code: "CONVERSATION_LINE_UNRESOLVED",
            object: speech.id,
            detail: speech.conversationLink + ":" + speech.conversationLine,
          });
          continue;
        }
        speech.soundLink ||= line.Sound ?? "";
        speech.facialAnim ||= line.FacialAnim || undefined;
        speech.speaker = line.SpeakerCharacter || line["Objects:Speaker"] || line.DefaultSpeaker2;
        speech.subtitleKey = line.Text;
        if (line.Text) subtitleKeys.add(line.Text);
        if (speech.speaker) subtitleKeys.add("Character/Name/" + speech.speaker);
      }

    const soundCatalog = new Map<string, SoundEntry>();
    scene.audio = {};
    let audioBytes = 0;
    if (scene.speech?.some((s) => s.soundLink && s.scopeEnabled !== false)) {
      for (const pack of packages)
        try {
          addSoundCatalog(
            soundCatalog,
            (await readGame(pack + "/base.sc2data/gamedata/sounddata.xml")).toString("utf8"),
          );
        } catch (e) {
          if (String(e).includes("BUILD_CHANGED")) throw e;
          scene.issues.push({ code: "SOUND_CATALOG_UNAVAILABLE", detail: pack });
        }
      for (const ref of catalogRefs)
        addSoundCatalog(soundCatalog, (await this.workspace.readRaw(ref.file)).text);
    }
    const localizationRefs: Array<{ file: string; sha256: string }> = [];
    for (const speech of scene.speech ?? []) {
      const sound = resolvedSound(soundCatalog, speech.soundLink, speech.variation);
      speech.subtitleOrigin = speech.subtitle
        ? "Inline"
        : speech.subtitleKey
          ? "Conversation"
          : sound.subtitle
            ? "SoundData"
            : undefined;
      speech.subtitleKey ??= sound.subtitle;
      speech.speakerKey =
        sound.speaker ?? (speech.speaker ? "Character/Name/" + speech.speaker : undefined);
      if (speech.subtitleKey) subtitleKeys.add(speech.subtitleKey);
      if (speech.speakerKey) subtitleKeys.add(speech.speakerKey);
    }
    const subtitles: Record<string, string> = {};
    if (subtitleKeys.size) {
      for (const pack of packages)
        for (const table of ["gamestrings", "conversationstrings"])
          try {
            Object.assign(
              subtitles,
              selectedGameStrings(
                (
                  await readGame(
                    pack + "/" + locale.toLowerCase() + ".sc2data/localizeddata/" + table + ".txt",
                  )
                ).toString("utf8"),
                subtitleKeys,
              ),
            );
          } catch (e) {
            if (String(e).includes("BUILD_CHANGED")) throw e;
          }
      for (const table of ["GameStrings", "ConversationStrings"]) {
        const file = locale + ".SC2Data/LocalizedData/" + table + ".txt",
          r = await this.workspace.readRaw(file);
        if (r.exists || r.staged) {
          if (Buffer.byteLength(r.text) > 4 * 1024 * 1024)
            throw new Error("SUBTITLE_LOCALIZATION_BUDGET");
          Object.assign(subtitles, selectedGameStrings(r.text, subtitleKeys));
          localizationRefs.push({ file: r.file, sha256: sha(r.text) });
          scene.references.push({
            file: r.file,
            sha256: sha(r.text),
            size: Buffer.byteLength(r.text),
          });
        }
      }
      for (const speech of scene.speech ?? []) {
        if (speech.speakerKey) speech.speaker = subtitles[speech.speakerKey] ?? speech.speaker;
        if (speech.subtitleKey) {
          speech.subtitle ??= subtitles[speech.subtitleKey];
          if (!speech.subtitle)
            scene.issues.push({
              code: "CONVERSATION_SUBTITLE_UNRESOLVED",
              object: speech.id,
              detail: speech.subtitleKey,
            });
        }
      }
    }
    for (const speech of scene.speech ?? []) {
      if (!speech.soundLink || speech.scopeEnabled === false) continue;
      const sound = resolvedSound(soundCatalog, speech.soundLink, speech.variation),
        asset =
          sound.asset ??
          (/\.(ogg|wav|mp3)$/i.test(speech.soundLink) ? speech.soundLink : undefined);
      if (!asset) {
        scene.issues.push({
          code: "SOUND_LINK_UNRESOLVED",
          object: speech.id,
          detail: speech.soundLink + ": " + speech.variation,
        });
        continue;
      }
      if (sound.singleVariationFallback)
        scene.issues.push({
          code: "SOUND_SINGLE_VARIATION_SELECTED",
          object: speech.id,
          detail:
            "Native soundIndex " + speech.variation + "; only one actual asset variation exists.",
        });
      if (speech.mode < 0)
        speech.mode =
          sound.fields.Mode === "3DRelative" ? 1 : sound.fields.Mode === "3DWorld" ? 2 : 0;
      speech.facialFile = sound.facialFile;
      speech.facialAnim ??= sound.facialAnim;
      speech.facialGroup ??= sound.facialGroup;
      const logical = safeCascPath(asset);
      speech.sound = {
        gain: sound.gain,
        pitch: sound.pitch,
        loop: sound.loop,
        near: sound.near,
        far: sound.far,
        fadeIn: sound.fadeIn,
        fadeOut: sound.fadeOut,
      };
      speech.asset = logical;
      if (scene.audio[logical]) continue;
      if (Object.keys(scene.audio).length >= 128) throw new Error("CUTSCENE_AUDIO_COUNT_BUDGET");
      const data = await readMedia(logical);
      if (!data) {
        scene.issues.push({
          code: "AUDIO_BYTES_MISSING",
          object: speech.id,
          detail: logical + " [" + locale + "]",
        });
        continue;
      }
      audioBytes += data.bytes.length;
      if (audioBytes > 32 * 1024 * 1024) throw new Error("CUTSCENE_AUDIO_TOTAL_BUDGET");
      const head = data.bytes.subarray(0, 12),
        format =
          head.toString("ascii", 0, 4) === "OggS"
            ? "ogg"
            : head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WAVE"
              ? "wav"
              : undefined;
      if (!format) {
        scene.issues.push({ code: "AUDIO_FORMAT_UNSUPPORTED", object: speech.id, detail: logical });
        continue;
      }
      const converted =
        format === "wav"
          ? prepareWaveAudio(data.bytes)
          : { bytes: data.bytes, sourceFormat: "ogg" };
      scene.audio[logical] = {
        data:
          "data:audio/" +
          (format === "wav" ? "wav" : "ogg") +
          ";base64," +
          converted.bytes.toString("base64"),
        format: converted.sourceFormat,
        ...readAudioMetadata(converted.bytes),
        sha256: sha(data.bytes),
        source: data.source,
        gain: sound.gain,
        pitch: sound.pitch,
        loop: sound.loop,
        near: sound.near,
        far: sound.far,
      };
      if (Object.keys(sound.fields).some((k) => k.startsWith("Flags:")))
        scene.issues.push({
          code: "SOUND_CATALOG_PARAMETERS_PARTIAL",
          object: speech.id,
          detail:
            "Playback supports resolved asset/gain/pitch/loop/attenuation; offset fade envelopes supported; native duplicate/duck/reverb flags not reproduced.",
        });
    }
    const durationOverrides = new Map<string, number>();
    for (const s of scene.speech ?? []) {
      const asset = s.asset ? scene.audio[s.asset] : undefined;
      if (!s.master && s.conversationLink && s.nodeGuid && asset?.duration !== undefined)
        durationOverrides.set(
          s.nodeGuid,
          Math.max(
            0,
            Math.round(
              (asset.duration * (scene.ticksPerSecond ?? 1000) - (s.offset ?? 0)) /
                Math.max(0.0025, s.pitch * (s.sound?.pitch ?? 1)) +
                (s.durationOffset ?? 0),
            ),
          ),
        );
    }
    if (durationOverrides.size) {
      const oldSpeech = new Map(scene.speech?.map((s) => [s.id, s])),
        parsed = parsePreviewScene(source.text, raw.file, { ...request, durationOverrides });
      const refs = scene.references,
        issues = scene.issues,
        audio = scene.audio,
        sourceSha = scene.sha256;
      Object.assign(scene, parsed);
      scene.references = refs;
      scene.issues = [
        ...issues,
        ...parsed.issues.filter(
          (i) =>
            !issues.some(
              (j) => j.code === i.code && j.object === i.object && j.detail === i.detail,
            ),
        ),
      ];
      scene.audio = audio;
      scene.sha256 = sourceSha;
      scene.speech = parsed.speech?.map((s) => {
        const old = oldSpeech.get(s.id);
        return old ? { ...old, start: s.start, end: s.end } : s;
      });
    }
    const resolve = (id: string) => resolvedModel(catalogs, id).asset;
    const needed = new Map<string, Set<string>>();
    for (const a of scene.actors)
      if (a.model) {
        const n = needed.get(a.model) ?? new Set<string>();
        for (const c of a.clips) n.add(c.name);
        needed.set(a.model, n);
      }
    const bundleNames = (id: string) => resolvedModel(catalogs, id).bundles;
    const bundles = new Map<string, ReturnType<typeof readM3Clips>>(),
      headerBundles = new Map<
        string,
        { sha256: string; headers: import("./types.js").NativeAnimationHeader[] }
      >(),
      headerMergeEvidence: Array<{
        actor: string;
        bundle: string;
        sha256: string;
        mappedHeaders: number;
        references: number;
        matched: number;
        upgraded: number;
      }> = [];
    const applyBundleHeaders = (model: PreviewMesh, bundle: string, actorId: string) => {
      const incoming = headerBundles.get(bundle);
      if (!incoming) return;
      const result = mergeNativeAnimationHeaders(model, incoming.headers, {
        sourceBundle: bundle,
        sourceSha256: incoming.sha256,
      });
      headerMergeEvidence.push({
        actor: actorId,
        bundle,
        sha256: incoming.sha256,
        mappedHeaders: incoming.headers.filter((h) => h.mapped).length,
        ...result,
      });
    };
    const kernel = createPreviewKernel(createFacialKernel());
    for (const actor of scene.actors) {
      const original = actor.model;
      if (!original) continue;
      if (actor.scopeEnabled === false) {
        scene.issues.push({
          code: "ACTOR_DISABLED_NOT_LOADED",
          object: actor.id,
          detail: actor.name + ": permanently disabled in source; resources omitted.",
        });
        actor.model = undefined;
        continue;
      }
      const asset =
        request.assetOverrides?.[original] ??
        (/\.m3$/i.test(original) ? original : resolve(original));
      if (!asset) {
        scene.issues.push({ code: "MODEL_LINK_UNRESOLVED", object: actor.id, detail: original });
        actor.model = undefined;
        continue;
      }
      let safe: string;
      try {
        safe = safeCascPath(asset);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "CASC_PATH_UNSAFE") throw error;
        scene.issues.push({
          code: "MODEL_PATH_UNRESOLVED",
          object: actor.id,
          detail:
            actor.name +
            ": " +
            asset +
            "; origin=" +
            (request.assetOverrides?.[original]
              ? "assetOverrides"
              : actor.rawModel
                ? "native modelPath"
                : "CModel " + original) +
            "; " +
            String(error),
        });
        actor.model = undefined;
        continue;
      }
      if (!actor.rawModel && !/\.m3$/i.test(original)) {
        const descriptor = resolvedModel(catalogs, original);
        actor.modelScale = descriptor.fixedScale;
        if (!descriptor.fixedScale && (descriptor.scaleMin || descriptor.scaleMax))
          scene.issues.push({
            code: "MODEL_SCALE_RANGE_UNVALIDATED",
            object: actor.id,
            detail:
              original +
              ": " +
              JSON.stringify({ min: descriptor.scaleMin, max: descriptor.scaleMax }) +
              "; random/range choice is unproven; intrinsic scale remains1.",
          });
      }
      actor.model = safe;
      if (!scene.models[safe] && Object.keys(scene.models).length >= 128)
        throw new Error("CUTSCENE_PREVIEW_MODEL_BUDGET");
      let bytes: Buffer | undefined,
        source = safe;
      for (const file of ["Base.SC2Assets/" + safe, safe]) {
        const full = this.workspace.resolveUserPath(file);
        try {
          const stat = await fs.stat(full);
          if (stat.size > 32 * 1024 * 1024) throw new Error("CUTSCENE_PREVIEW_ASSET_BYTE_BUDGET");
          bytes = await fs.readFile(full);
          source = file;
          localRefs.push({ file, sha256: sha(bytes) });
          scene.references.push({ file, sha256: sha(bytes), size: bytes.length });
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      }
      if (!bytes) {
        const paths = /^(mods|campaigns)\//.test(safe)
          ? [safe]
          : [...packages].reverse().map((pack) => pack + "/base.sc2assets/" + safe);
        for (const file of paths)
          try {
            bytes = await readGame(file);
            source = file;
            break;
          } catch (e) {
            if (String(e).includes("BUILD_CHANGED")) throw e;
          }
      }
      if (!bytes) {
        const fallback = await locateAsset(safe);
        if (fallback) {
          bytes = await readGame(fallback);
          source = fallback;
          scene.issues.push({
            code: "CASC_UNIQUE_ASSET_LAYER_RESOLVED",
            object: actor.id,
            detail: fallback,
          });
        }
      }
      if (!bytes) {
        scene.issues.push({ code: "MODEL_BYTES_MISSING", object: actor.id, detail: safe });
        actor.model = undefined;
        continue;
      }
      if (bytes.length > 32 * 1024 * 1024) throw new Error("CUTSCENE_PREVIEW_ASSET_BYTE_BUDGET");
      const digest = sha(bytes),
        baseNames = [...(needed.get(original) ?? [])],
        key = source + "\0" + digest + "|" + baseNames.sort().join("|");
      let mesh = this.models.get(key)?.mesh;
      if (!mesh) {
        try {
          mesh = { ...readM3Rig(bytes, baseNames), source, sha256: digest };
          for (const c of mesh.clips) {
            c.sourceBundle = safe;
            c.sourceSha256 = digest;
            for (const collection of c.collections ?? []) {
              collection.sourceBundle = safe;
              collection.sourceSha256 = digest;
            }
          }
        } catch (error) {
          try {
            const g = readM3Geometry(bytes);
            mesh = {
              positions: g.positions,
              indices: g.indices,
              bounds: g.bounds,
              bones: [],
              clips: [],
              inverseBind: [],
              weights: [],
              joints: [],
              source,
              sha256: digest,
              pose: "native-bind-geometry",
              issues: [{ code: "MODEL_ANIMATION_UNSUPPORTED", detail: String(error) }],
            };
          } catch (e) {
            scene.issues.push({
              code: "MODEL_GEOMETRY_UNSUPPORTED",
              object: actor.id,
              detail: String(e),
            });
            actor.model = undefined;
            continue;
          }
        }
        try {
          await enrichM3(mesh, bytes);
        } catch (e) {
          mesh.issues.push({ code: "MATERIAL_DECODE_UNSUPPORTED", detail: String(e) });
        }
        packMeshGeometry(mesh);
        const size = meshResidentBytes(mesh);
        if (size > 96 * 1024 * 1024)
          throw new Error("CUTSCENE_PREVIEW_MODEL_MEMORY_BUDGET: " + source + " " + size);
        while (this.models.size >= 64 || this.modelBytes + size > 192 * 1024 * 1024) {
          const first = this.models.keys().next().value!;
          this.modelBytes -= this.models.get(first)!.size;
          this.models.delete(first);
        }
        this.models.set(key, { mesh, size });
        this.modelBytes += size;
      }
      const names = needed.get(original) ?? new Set<string>();
      mesh = {
        ...cloneModelAnimationReferences(scene.models[safe] ?? mesh),
        clips: mesh.clips.map((c) => ({ ...c, tracks: { ...c.tracks } })),
      };
      mergeNativeAnimationHeaders(mesh, []);
      const explicitBundles = (actor.animationBundles ?? []).filter((b) => b.enabled !== false),
        paths = [...new Set([...bundleNames(original), ...explicitBundles.map((b) => b.file)])];
      if (paths.length > 32)
        scene.issues.push({
          code: "M3A_BUNDLE_LIST_TRUNCATED",
          object: actor.id,
          detail: "Only first 32 animation bundles inspected.",
        });
      for (const bundle of paths.slice(0, 32)) {
        let logical: string;
        try {
          logical = safeCascPath(bundle);
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "CASC_PATH_UNSAFE") throw error;
          scene.issues.push({
            code: "M3A_PATH_UNRESOLVED",
            object: actor.id,
            detail:
              bundle +
              "; origin=RequiredAnims/OptionalAnims or native CCutsceneNodeM3A; " +
              String(error),
          });
          continue;
        }
        const bundleGuids = [
            ...new Set(
              explicitBundles
                .filter((b) => b.file.replaceAll("\\", "/").toLowerCase() === logical)
                .flatMap((b) => (b.guid ? [b.guid] : [])),
            ),
          ],
          bundleGuid = bundleGuids.length === 1 ? bundleGuids[0] : undefined,
          bundleKey = logical + "\0" + bundleGuids.join("|") + "\0" + [...names].sort().join("|");
        let clips = bundles.get(bundleKey);
        if (!clips) {
          let animationBytes: Buffer | undefined;
          for (const file of ["Base.SC2Assets/" + logical, logical]) {
            try {
              const full = this.workspace.resolveUserPath(file),
                stat = await fs.stat(full);
              if (stat.size > 32 * 1024 * 1024) throw new Error("CUTSCENE_M3A_BYTE_BUDGET");
              animationBytes = await fs.readFile(full);
              localRefs.push({ file, sha256: sha(animationBytes) });
              scene.references.push({
                file,
                sha256: sha(animationBytes),
                size: animationBytes.length,
              });
              break;
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
            }
          }
          if (!animationBytes)
            for (const pack of [...packages].reverse())
              try {
                animationBytes = await readGame(pack + "/base.sc2assets/" + logical);
                break;
              } catch (e) {
                if (String(e).includes("BUILD_CHANGED")) throw e;
              }
          if (!animationBytes) {
            scene.issues.push({ code: "M3A_BYTES_MISSING", object: actor.id, detail: logical });
            continue;
          }
          if (animationBytes.length > 32 * 1024 * 1024) throw new Error("CUTSCENE_M3A_BYTE_BUDGET");
          if (!headerBundles.has(logical))
            try {
              headerBundles.set(logical, {
                sha256: sha(animationBytes),
                headers: await inspectNativeAnimationHeaders(animationBytes),
              });
            } catch (e) {
              scene.issues.push({
                code: "M3A_HEADER_FORMAT_UNSUPPORTED",
                object: actor.id,
                detail: logical + ": " + String(e),
              });
            }
          try {
            clips = readM3Clips(animationBytes, [...names], false, {
              sourceBundle: logical,
              sourceSha256: sha(animationBytes),
              sourceGuid: bundleGuid,
              sourceGuids: bundleGuids,
              includeGlobalLoops: true,
            });
            bundles.set(bundleKey, clips);
          } catch (e) {
            scene.issues.push({
              code: "M3A_FORMAT_UNSUPPORTED",
              object: actor.id,
              detail: logical + ": " + String(e),
            });
            applyBundleHeaders(mesh, logical, actor.id);
            continue;
          }
        }
        applyBundleHeaders(mesh, logical, actor.id);
        mergeM3Clips(mesh.clips, clips);
      }
      const previousModel = scene.models[safe];
      if (previousModel) mergeM3Clips(mesh.clips, previousModel.clips);
      if (previousModel?.facial && !mesh.facial) mesh.facial = previousModel.facial;
      const facialPath = resolvedModel(catalogs, original).facial;
      if (facialPath && scene.speech?.some((s) => s.actor === actor.id && s.facialAnim)) {
        const data = await readMedia(facialPath);
        if (!data)
          scene.issues.push({
            code: "FXA_BYTES_MISSING",
            object: actor.id,
            detail: facialPath + " [" + locale + "]",
          });
        else
          try {
            const controller = readSc2Fxa(data.bytes);
            if (previousModel?.facial)
              for (const c of previousModel.facial.clips)
                if (!controller.clips.some((a) => a.group === c.group && a.name === c.name))
                  controller.clips.push(c);
            for (const file of [
              ...new Set(
                scene.speech
                  ?.filter((s) => s.actor === actor.id && s.facialFile)
                  .map((s) => s.facialFile!) ?? [],
              ),
            ]) {
              const group = await readMedia(file);
              if (!group) {
                scene.issues.push({ code: "FXE_BYTES_MISSING", object: actor.id, detail: file });
                continue;
              }
              try {
                const clips = readSc2Fxe(group.bytes).clips;
                for (const c of clips)
                  if (!controller.clips.some((a) => a.group === c.group && a.name === c.name))
                    controller.clips.push(c);
              } catch (e) {
                scene.issues.push({
                  code: "FXE_FORMAT_UNSUPPORTED",
                  object: actor.id,
                  detail: String(e),
                });
              }
            }
            const check = createFacialKernel().compatibility(controller, mesh);
            if (!check.compatible)
              scene.issues.push({
                code: "FXA_RIG_INCOMPATIBLE",
                object: actor.id,
                detail: JSON.stringify(check),
              });
            else if (controller.unsupported.length)
              scene.issues.push({
                code: "FXA_GRAPH_UNSUPPORTED",
                object: actor.id,
                detail: controller.unsupported.join(", "),
              });
            else {
              if (check.mismatch.length)
                scene.issues.push({
                  code: "FXA_REFERENCE_POSE_RETARGETED",
                  object: actor.id,
                  detail:
                    check.mismatch.join(", ") +
                    ": facial deltas applied to current M3 reference pose",
                });
              mesh.facial = controller;
              const unbound = [
                ...new Set(
                  controller.clips
                    .filter((c) =>
                      scene.speech?.some((s) => s.actor === actor.id && s.facialAnim === c.name),
                    )
                    .flatMap((c) =>
                      c.curves
                        .filter(
                          (c) => c.keys.length && !controller.nodes.some((n) => n.name === c.name),
                        )
                        .map((c) => c.name),
                    ),
                ),
              ];
              if (unbound.length)
                scene.issues.push({
                  code: "FXA_AUXILIARY_CURVES_UNBOUND",
                  object: actor.id,
                  detail: unbound.join(", ") + ": no native M3 auxiliary binding yet",
                });
              for (const e of scene.speech.filter((s) => s.actor === actor.id && s.facialAnim))
                if (
                  !controller.clips.some(
                    (c) => c.name === e.facialAnim && (!e.facialGroup || c.group === e.facialGroup),
                  )
                )
                  scene.issues.push({
                    code: "FXA_ANIMATION_UNRESOLVED",
                    object: actor.id,
                    detail: (e.facialGroup ?? "") + ": " + e.facialAnim,
                  });
              scene.issues.push({
                code: "FXA_ENGINE_PARITY_UNVERIFIED",
                object: actor.id,
                detail:
                  "Compiled linear graph, cubic Hermite curves and bone pose deltas decoded; exact native blend/auxiliary channels require comparison.",
              });
            }
          } catch (e) {
            scene.issues.push({
              code: "FXA_FORMAT_UNSUPPORTED",
              object: actor.id,
              detail: String(e),
            });
          }
      }
      scene.models[safe] = mesh;
      scene.issues.push(...mesh.issues.map((i) => ({ ...i, object: actor.id })));
      for (const clip of actor.clips) {
        const normalized = clip.name.toLowerCase().replace(/[^a-z0-9]/g, ""),
          sources = mesh.clips.filter(
            (c) =>
              c.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized &&
              (!clip.sourceBundleGuid ||
                c.sourceGuid === clip.sourceBundleGuid ||
                c.sourceGuids?.includes(clip.sourceBundleGuid)),
          ),
          identities = new Set(
            sources.map((c) => JSON.stringify([c.sourceBundle, c.sourceSha256, c.sequenceIndex])),
          );
        if (identities.size > 1)
          scene.issues.push({
            code: "ANIMATION_SOURCE_AMBIGUOUS",
            object: actor.id,
            detail:
              clip.name +
              ": " +
              sources
                .slice(0, 16)
                .map((c) => (c.sourceBundle ?? "unknown") + "#" + (c.sequenceIndex ?? "?"))
                .join(", ") +
              "; unscoped preview keeps ordered lookup; raw animId=" +
              (clip.nativeAnimId ?? ""),
          });
        if (
          kernel.findClip(mesh, clip.name) &&
          !Object.keys(kernel.findClip(mesh, clip.name)!.tracks).length &&
          mesh.bones.length
        )
          scene.issues.push({
            code: "ANIMATION_CLIP_STATIC_KEYS",
            object: actor.id,
            detail: clip.name + ": no decoded bone keys; default transforms only.",
          });
        if (!kernel.findClip(mesh, clip.name))
          scene.issues.push({
            code: "ANIMATION_CLIP_MISSING",
            object: actor.id,
            detail: clip.name,
          });
        else if (!scene.ticksPerSecond && !clip.originalDuration)
          scene.issues.push({
            code: "ANIMATION_TIME_UNRESOLVED",
            object: actor.id,
            detail: clip.name + ": need originalDuration or ticksPerSecond.",
          });
      }
    }
    if (
      Object.values(scene.models).reduce((n, m) => n + meshResidentBytes(m), 0) >
      384 * 1024 * 1024
    )
      throw new Error("CUTSCENE_PREVIEW_SCENE_MEMORY_BUDGET");
    for (const a of scene.actors) {
      const mesh = a.model ? scene.models[a.model] : undefined;
      for (const c of mesh?.modelCameras ?? [])
        scene.cameras.push({
          id: "m3:" + a.id + ":" + c.index,
          name: a.name + " / " + c.name,
          eye: [0, 0, 0],
          target: [0, 1, 0],
          roll: 0,
          fov: (c.fieldOfView * 180) / Math.PI,
          vertical: c.useVerticalFov,
          near: Math.max(0.001, c.nearClip),
          far: Math.max(1, c.farClip),
          curves: [],
          rigObject: a.id,
          rigCamera: c.index,
          rigBone: c.boneIndex,
        });
      for (const r of mesh?.nativeFeatures?.rttLayers ?? [])
        if (!scene.rtt?.some((x) => x.channel === r.channel))
          scene.issues.push({
            code: "RTT_CHANNEL_UNBOUND",
            object: a.id,
            detail: String(r.channel),
          });
    }
    if (
      (scene.lights?.length ?? 0) +
        Object.values(scene.models).reduce((n, m) => n + (m.modelLights?.length ?? 0), 0) >
      8
    )
      scene.issues.push({
        code: "LOCAL_LIGHT_BUDGET",
        detail:
          "GPU selects up to 32 active lights by intensity/range relative to camera (8 on limited uniform hardware); clustered/native engine lighting remains unvalidated.",
      });
    for (const r of scene.rtt ?? [])
      if (scene.cameras.some((c) => c.id === r.object && !c.rigObject))
        scene.issues.push({
          code: "RTT_CAMERA_NODE_PREVIEW_EXTENSION",
          detail:
            "Native SC2 RTT requires an embedded M3 camera; direct camera nodes are a preview-only convenience.",
        });
    for (const r of scene.rtt ?? [])
      if (
        !scene.cameras.some(
          (c) => c.id === r.object || (c.rigObject === r.object && c.rigCamera === r.cameraIndex),
        )
      )
        scene.issues.push({
          code: "RTT_CAMERA_UNRESOLVED",
          detail: r.object + ":" + r.cameraIndex,
        });
    scene.postprocess = request.postprocess ?? true;
    scene.lookAtTypes = resolveLookAtStyles(gameUiTexts);
    scene.lighting = resolvePreviewLighting(lightTexts, request.lightPreset ?? "DefaultLight");
    if (!scene.lighting.found)
      scene.issues.push({ code: "LIGHT_PRESET_FALLBACK", detail: scene.lighting.requested ?? "" });
    scene.lightPresets = {};
    for (const event of scene.activeLights ?? [])
      if (event.preset)
        scene.lightPresets[event.preset + "#" + event.index] = resolvePreviewLighting(
          lightTexts,
          event.preset,
          event.index,
        );
    const environments = new Map<string, number[][]>(),
      ambientCubes = new Map<
        string,
        NonNullable<import("../lighting/types.js").GlobalLighting["environmentCube"]>
      >();
    for (const light of [
      scene.lighting,
      ...Object.values(scene.lightPresets),
      ...(scene.environmentLights ?? []),
    ])
      if (light.environmentMap) {
        const logical = safeCascPath(light.environmentMap);
        let sh = environments.get(logical);
        if (!sh) {
          const data = await readMedia(logical);
          if (data)
            try {
              sh = environmentIrradiance(data.bytes);
              environments.set(logical, sh);
              ambientCubes.set(logical, decodeAmbientCube(data.bytes));
            } catch (e) {
              scene.issues.push({
                code: "ENVIRONMENT_MAP_UNSUPPORTED",
                detail: logical + ": " + String(e),
              });
            }
          else scene.issues.push({ code: "ENVIRONMENT_MAP_MISSING", detail: logical });
        }
        light.environmentSH = sh;
        light.environmentCube = ambientCubes.get(logical);
      }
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
    let remainingTextures = texturePaths.size;
    for (const original of orderedTextures) {
      remainingTextures--;
      const logical = safeCascPath(original);
      let data: Buffer | undefined;
      for (const file of ["Base.SC2Assets/" + logical, logical])
        try {
          const full = this.workspace.resolveUserPath(file),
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
            this.workspace.resolveUserPath(".sc2mcp-cutscene-preview/video-cache"),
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
            cached = this.thumbnails.get(key);
          if (cached) return cached;
          const next = await cachedThumbnail(
            this.workspace.resolveUserPath(".sc2mcp-cutscene-preview/texture-cache"),
            digest + "-" + size + "-v1" + cubeCacheRevision,
            () => {
              image ??= decodePreviewDds(data!);
              return { ...pngThumbnail(image, size), format: image.format };
            },
          );
          while (
            this.thumbnailBytes + next.bytes.length > 64 * 1024 * 1024 &&
            this.thumbnails.size
          ) {
            const first = this.thumbnails.keys().next().value!;
            this.thumbnailBytes -= this.thumbnails.get(first)!.bytes.length;
            this.thumbnails.delete(first);
          }
          this.thumbnails.set(key, next);
          this.thumbnailBytes += next.bytes.length;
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
      this.workspace.resolveUserPath(".sc2mcp-cutscene-preview/texture-cache"),
    );
    if (scene.references.length > 2048) throw new Error("CUTSCENE_PREVIEW_REFERENCE_BUDGET");
    const identity = sha(
        JSON.stringify({
          request,
          refs: scene.references,
          renderer: "cutscene-preview-webgl2-v54-native-detail-normal-uv",
        }),
      ),
      stem = ".sc2mcp-cutscene-preview/" + identity,
      pngFile = this.workspace.resolveUserPath(stem + ".png"),
      htmlFile = this.workspace.resolveUserPath(stem + ".html"),
      reportFile = this.workspace.resolveUserPath(stem + ".json");
    await fs.mkdir(path.dirname(pngFile), { recursive: true });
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
      await sharp({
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
        .toFile(pngFile);
    }
    const report = {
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
        modelResidentBytes: Object.values(scene.models).reduce(
          (n, m) => n + meshResidentBytes(m),
          0,
        ),
        texturePreviewBytes: textureBudget,
        texturePixels,
        cubePreviewBytes,
        cubeDecodedBytes,
        textureAssets: Object.keys(scene.textures).length,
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
        videos: Object.keys(scene.videos).length,
        textures: Object.keys(scene.textures).length,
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
    const html = previewPage(scene, orbitCamera(scene), camera, mode);
    const htmlBytes = Buffer.byteLength(html);
    if (htmlBytes > 384 * 1024 * 1024)
      throw new Error("CUTSCENE_PREVIEW_HTML_BUDGET: " + htmlBytes + " > 402653184");
    await source.verify();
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
    await fs.writeFile(htmlFile, html);
    await fs.writeFile(reportFile, JSON.stringify(report, null, 2));
    return {
      htmlFile,
      pngFile: snapshots.length ? pngFile : undefined,
      reportFile,
      actorCount: scene.actors.length,
      loadedModels: Object.keys(scene.models).length,
      cameraCount: scene.cameras.length,
      frameCount: snapshots.length,
      issueCount: scene.issues.length,
      timeUnit: scene.timeUnit,
      duration: scene.duration,
      durationMs: Math.round(performance.now() - start),
      engineValidated: false,
    };
  }
}
