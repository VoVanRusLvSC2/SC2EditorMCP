import { resolveGameMedia } from "./mediaSource.js";
import { readAudioMetadata } from "./audioMetadata.js";
import {
  addConversationCatalog,
  conversationLine,
  selectedGameStrings,
  type ConversationEntry,
} from "./conversationCatalog.js";
import { prepareWaveAudio } from "./waveAudio.js";
import { addSoundCatalog, resolvedSound, type SoundEntry } from "./soundCatalog.js";
import { promises as fs } from "node:fs";
import { safeCascPath } from "../../core/formats/cascPath.js";
import { parsePreviewScene } from "./scene.js";

import {
  sha,
  type PreviewResources,
  type PreviewRef,
  type MediaReader,
  type CutscenePreviewRequest,
} from "./previewResources.js";

export async function preparePreviewSpeech(
  resources: PreviewResources,
  request: CutscenePreviewRequest,
  catalogRefs: PreviewRef[],
  text: string,
  file: string,
) {
  const { scene, workspace, packages, localRefs, readGame, locateAsset } = resources;
  const locale = request.locale ?? "enUS";
  if (!["enUS", "ruRU"].includes(locale)) throw new Error("CUTSCENE_MEDIA_LOCALE");
  const readMedia = async (logical: string) => {
    logical = safeCascPath(logical);
    for (const file of ["Base.SC2Assets/" + logical, logical])
      try {
        const stat = await fs.stat(workspace.resolveUserPath(file));
        if (stat.size > 16 * 1024 * 1024) throw new Error("CUTSCENE_MEDIA_BYTE_BUDGET");
        const bytes = await fs.readFile(workspace.resolveUserPath(file));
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
      addConversationCatalog(conversationCatalog, (await workspace.readRaw(ref.file)).text);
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
  const audioScene = Object.assign(scene, { audio: {} as NonNullable<typeof scene.audio> });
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
      addSoundCatalog(soundCatalog, (await workspace.readRaw(ref.file)).text);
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
        r = await workspace.readRaw(file);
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

  await loadSpeechSounds(audioScene, soundCatalog, readMedia, locale);
  updateSpeechTimings(audioScene, request, text, file);
  return { readMedia, locale, localizationRefs };
}

async function loadSpeechSounds(
  scene: PreviewResources["scene"] & { audio: NonNullable<PreviewResources["scene"]["audio"]> },
  soundCatalog: Map<string, SoundEntry>,
  readMedia: MediaReader,
  locale: string,
) {
  let audioBytes = 0;
  for (const speech of scene.speech ?? []) {
    if (!speech.soundLink || speech.scopeEnabled === false) continue;
    const sound = resolvedSound(soundCatalog, speech.soundLink, speech.variation),
      asset =
        sound.asset ?? (/\.(ogg|wav|mp3)$/i.test(speech.soundLink) ? speech.soundLink : undefined);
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
      format === "wav" ? prepareWaveAudio(data.bytes) : { bytes: data.bytes, sourceFormat: "ogg" };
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
}

function updateSpeechTimings(
  scene: PreviewResources["scene"] & { audio: NonNullable<PreviewResources["scene"]["audio"]> },
  request: CutscenePreviewRequest,
  text: string,
  file: string,
) {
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
      parsed = parsePreviewScene(text, file, { ...request, durationOverrides });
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
          !issues.some((j) => j.code === i.code && j.object === i.object && j.detail === i.detail),
      ),
    ];
    scene.audio = audio;
    scene.sha256 = sourceSha;
    scene.speech = parsed.speech?.map((s) => {
      const old = oldSpeech.get(s.id);
      return old ? { ...old, start: s.start, end: s.end } : s;
    });
  }
}
