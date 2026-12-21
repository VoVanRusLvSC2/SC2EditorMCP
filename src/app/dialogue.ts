import type { Project } from "./project.js";
import { catalog, type Source } from "./dialogueCatalog.js";
import { resolvedModel } from "../modules/cutscenePreview/modelCatalog.js";
import { readM3Rig } from "../modules/cutscenePreview/m3Rig.js";
import { readSc2Fxa } from "../modules/cutscenePreview/fxa.js";
import { readSc2Fxe } from "../modules/cutscenePreview/fxe.js";
import { createFacialKernel } from "../modules/cutscenePreview/facialRuntime.js";
import { readAudioMetadata } from "../modules/cutscenePreview/audioMetadata.js";
import { prepareWaveAudio } from "../modules/cutscenePreview/waveAudio.js";
import { generateCutsceneTrigger } from "../modules/cutscene/runtime.js";
import type { CutsceneComposeSpec, CutsceneOperation } from "../modules/cutscene/types.js";
import { sha } from "../modules/cutscenePreview/previewResources.js";

interface Request extends Source {
  lines: Array<{ conversation: string; line: string; portrait?: string; reaction?: string }>;
  gapMs: number;
  allowSilentFace: boolean;
}
type Resources = Awaited<ReturnType<typeof catalog>>;
export async function search(
  project: Project,
  a: Source & { search: string; offset: number; limit: number },
  lines: boolean,
) {
  const { index, hit, revision, build, missing, verify } = await catalog(project, a);
  const items: unknown[] = [];
  let total = 0;
  const add = (value: unknown) => {
    if (!JSON.stringify(value).toLowerCase().includes(a.search.toLowerCase())) return;
    if (total++ >= a.offset && items.length < a.limit) items.push(value);
  };
  if (lines) {
    for (const [conversation, data] of index.conversations)
      for (const [line, fields] of data.lines)
        if (fields.removed !== "1") add(index.line(conversation, line));
  } else {
    for (const id of new Set([...index.characters.keys(), ...index.actors.keys()])) {
      const character = index.character(id);
      if (index.characters.has(id) || character.portrait) add(character);
    }
    for (const id of index.models.keys()) {
      const model = resolvedModel(index.models, id);
      if (model.facial) add({ portrait: id, ...model });
    }
  }
  await verify();
  return {
    locale: a.locale,
    build,
    revision,
    cacheHit: hit,
    missing,
    total,
    items,
    nextOffset: a.offset + items.length < total ? a.offset + items.length : null,
  };
}

async function inspectLine(
  resources: Resources,
  input: Request["lines"][number],
  allowSilentFace: boolean,
) {
  const { index, media } = resources;
  const line = index.line(input.conversation, input.line);
  const speaker = line.speaker;
  if (!speaker || !line.soundLink || !line.asset || !line.subtitle?.trim()) {
    const missing: string[] = [];
    if (!speaker) missing.push("speaker");
    if (!line.soundLink) missing.push("soundLink");
    if (!line.asset) missing.push("audio asset");
    if (!line.subtitle?.trim()) missing.push("localized subtitle");
    throw Error("DIALOGUE_SPEAKER_AUDIO_OR_SUBTITLE_MISSING: " + missing.join(", "));
  }
  if (line.loop || !Number.isFinite(line.pitch) || line.pitch <= 0)
    throw Error("DIALOGUE_INVALID_PLAYBACK");
  const portrait = input.portrait ?? index.character(speaker).portrait;
  if (!portrait) throw Error("DIALOGUE_PORTRAIT_REQUIRED");
  const model = resolvedModel(index.models, portrait);
  if (!model.asset) throw Error("DIALOGUE_MODEL_MISSING");
  const audio = await media(line.asset);
  const raw = audio.toString("ascii", 0, 4) === "RIFF" ? prepareWaveAudio(audio).bytes : audio;
  const duration = Math.round((1000 * (readAudioMetadata(raw)?.duration ?? 0)) / line.pitch);
  if (!(duration > 0 && duration <= 120000)) throw Error("DIALOGUE_AUDIO_DURATION");
  const bytes = await media(model.asset);
  const rig = { ...readM3Rig(bytes), source: model.asset, sha256: sha(bytes) };
  if (!rig.positions.length && !rig.bones.length) throw Error("DIALOGUE_EMPTY_PORTRAIT");
  const animations = rig.clips.map((c) => c.name);
  const reaction =
    input.reaction ?? animations.find((name) => /^(stand|idle)( ?0?1)?$/i.test(name));
  if (reaction && !animations.includes(reaction)) throw Error("DIALOGUE_ANIMATION_MISSING");
  const common = {
    ...line,
    speaker,
    portrait,
    model: model.asset,
    fxa: model.facial,
    duration,
    reaction,
    animations: animations.slice(0, 40),
  };
  try {
    if (!model.facial || !line.clip) throw Error("DIALOGUE_FACE_MISSING");
    const controller = readSc2Fxa(await media(model.facial));
    const extra = line.fxe ? readSc2Fxe(await media(line.fxe)).clips : [];
    const clip = [...controller.clips, ...extra].find(
      (c) => c.name === line.clip && c.group === line.group,
    );
    if (!clip || !clip.curves.some((c) => c.keys.length)) throw Error("DIALOGUE_CLIP_MISSING");
    if (
      !controller.bones.length ||
      controller.unsupported.length ||
      clip.curves.some((c) => c.keys.length && !controller.nodes.some((n) => n.name === c.name))
    )
      throw Error("DIALOGUE_FACE_GRAPH_UNSUPPORTED");
    const kernel = createFacialKernel();
    const check = kernel.compatibility(controller, rig);
    if (!check.compatible) throw Error("DIALOGUE_FACE_BONES_MISSING");
    if (!controller.clips.includes(clip)) controller.clips.push(clip);
    const samples = [0.1, 0.25, 0.4, 0.5, 0.65, 0.8, 0.9].map((ratio) =>
      kernel.sample(controller, clip.name, clip.group, (duration * ratio) / 1000, rig),
    );
    if (!samples.some((sample) => sample && sample.driven > 0))
      throw Error("DIALOGUE_FACE_SAMPLE_FAILED");
    const faceMs = Math.round(1000 * Math.max(...clip.curves.map((c) => c.keys.at(-1)?.[0] ?? 0)));
    if (Math.abs(faceMs - duration) > Math.max(500, duration * 0.15))
      throw Error("DIALOGUE_FACE_TIMING_MISMATCH");
    return {
      ...common,
      face: true,
      drivenBones: Math.max(...samples.map((x) => x?.driven ?? 0)),
      faceMs,
      referencePoseExact: check.referencePoseExact,
    };
  } catch (e) {
    if (!allowSilentFace || /BUILD_CHANGED|BUDGET/.test(String(e))) throw e;
    return { ...common, face: false, warning: String(e) };
  }
}
export async function plan(project: Project, a: Request) {
  const resources = await catalog(project, a);
  const shots = [];
  const errors: Array<{ index: number; reason: string }> = [];
  let start = 0;
  const cast = new Map<string, string>();
  for (const [index, input] of a.lines.entries()) {
    try {
      const item = await inspectLine(resources, input, a.allowSilentFace);
      if (cast.has(item.speaker) && cast.get(item.speaker) !== item.portrait)
        throw Error("DIALOGUE_PORTRAIT_CHANGED");
      cast.set(item.speaker, item.portrait);
      if (cast.size > 2) throw Error("DIALOGUE_TWO_SPEAKERS_MAX");
      shots.push({ ...item, start, end: start + item.duration });
      start += item.duration + a.gapMs;
    } catch (e) {
      errors.push({ index, reason: String(e) });
    }
  }
  const mediaRevision = await resources.verify();
  const duration = shots.at(-1)?.end ?? 0;
  const revision = sha(JSON.stringify([mediaRevision, a.lines, a.gapMs, a.allowSilentFace]));
  return {
    passed: !errors.length,
    revision,
    build: resources.build,
    locale: a.locale,
    duration,
    shots,
    errors,
    missing: resources.missing,
    controlTarget:
      !errors.length &&
      cast.size === 2 &&
      shots.length >= 8 &&
      duration >= 45000 &&
      duration <= 90000 &&
      shots.every((x) => x.face),
    engineValidated: false,
  };
}

type Shot = Pick<
  Awaited<ReturnType<typeof inspectLine>>,
  | "speaker"
  | "portrait"
  | "reaction"
  | "conversation"
  | "line"
  | "soundLink"
  | "face"
  | "clip"
  | "group"
  | "duration"
> & { start: number };
export function stage(file: string, shots: Shot[]): CutsceneComposeSpec {
  const operations: CutsceneOperation[] = [];
  const cast = [...new Set(shots.map((x) => x.speaker))];
  const duration = Math.max(...shots.map((s) => s.start + s.duration));
  for (const [i, speaker] of cast.entries()) {
    const portrait = shots.find((x) => x.speaker === speaker)!.portrait;
    const x = cast.length === 1 ? 0 : i ? 1 : -1;
    operations.push(
      {
        op: "actor.add",
        as: "p" + i,
        name: speaker,
        modelLink: portrait,
        position: [x, 0, 0],
        duration,
      },
      {
        op: "camera.create",
        as: "c" + i,
        id: "Close " + i,
        nativeType: "CCutsceneNodeTargetCamera",
        properties: {
          eyePositionX: x,
          eyePositionY: -3,
          eyePositionZ: 1.5,
          targetPositionX: x,
          targetPositionY: 0,
          targetPositionZ: 1.5,
          fov: 32,
        },
      },
    );
    const reaction = shots.find((x) => x.speaker === speaker && x.reaction)?.reaction;
    if (reaction) {
      operations.push({
        op: "animation.layer.add",
        object: "@p" + i,
        as: "idle" + i,
        name: "Listening",
      });
      for (const shot of shots)
        if (shot.speaker !== speaker)
          operations.push({
            op: "animation.add",
            layer: "@idle" + i,
            anim: reaction,
            start: shot.start,
            duration: shot.duration,
            looping: true,
            blendTime: 120,
            blendOutTime: 120,
          });
    }
  }
  for (const shot of shots) {
    const i = cast.indexOf(shot.speaker);
    operations.push(
      { op: "shot.add", camera: "@c" + i, start: String(shot.start) },
      {
        op: "speech.add",
        object: "@p" + i,
        soundLink: shot.soundLink,
        conversationLink: shot.conversation,
        conversationLine: shot.line,
        ...(shot.face ? { facialAnim: shot.clip, facialGroup: shot.group } : {}),
        start: shot.start,
        duration: shot.duration,
      },
    );
  }
  return {
    file,
    name: "Intermission",
    director: {
      nativeType: "CCutsceneNodeDirector",
      attrs: { name: "Director" },
      children: [{ nativeType: "CCutsceneNodeActiveCamera", attrs: { name: "Camera" } }],
    },
    operations,
  };
}
export async function validate(project: Project, a: Request) {
  const report = await plan(project, a);
  if (!report.passed) return report;
  const native = await project.cutscene.compose(
    stage("Base.SC2Data/Cutscenes/Check_" + report.revision + ".SC2Cutscene", report.shots),
    { dryRun: true },
  );
  return { ...report, passed: native.accepted, validation: native.validation };
}
export async function compose(
  project: Project,
  a: Request & { file: string; dryRun: boolean; expectedRevision?: string },
) {
  const report = await plan(project, a);
  if (!report.passed) return { ...report, accepted: false };
  if (a.expectedRevision && a.expectedRevision !== report.revision)
    throw Error("DIALOGUE_REVISION_CHANGED");
  const { source: _, ...native } = await project.cutscene.compose(stage(a.file, report.shots), {
    dryRun: a.dryRun,
    stage: true,
  });
  return {
    ...native,
    revision: report.revision,
    locale: report.locale,
    duration: report.duration,
    engineValidated: false,
  };
}

export async function bind(
  project: Project,
  a: {
    file: string;
    identifier: string;
    triggerId: string;
    skipTriggerId?: string;
    finishTriggerId?: string;
    dryRun: boolean;
  },
) {
  const validation = await project.cutscene.validate(a.file);
  if (!validation.valid) throw Error("DIALOGUE_INVALID_SCENE");
  const ids = [a.triggerId, a.skipTriggerId, a.finishTriggerId].filter(Boolean);
  if (new Set(ids).size !== ids.length) throw Error("DIALOGUE_DISTINCT_TRIGGERS_REQUIRED");
  const variable = "gv_dialogue_" + a.identifier;
  const schema = project.cutsceneSchema;
  const source = generateCutsceneTrigger(schema, {
    cutscenePath: a.file.slice("Base.SC2Data/".length).replaceAll("/", "\\"),
    variable,
    positionExpression: "Point(0.0, 0.0)",
    playersExpression: "PlayerGroupAll()",
    autoPlay: false,
  });
  if (
    !schema.data.runtime.functions.some(
      (f) => f.name === "CutsceneStop" && /CutsceneStop\s*\(\s*int\b/.test(f.signature),
    )
  )
    throw Error("DIALOGUE_STOP_UNCONFIRMED");
  const stop =
    "if (" + variable + " != -1) { CutsceneStop(" + variable + "); " + variable + " = -1; }";
  const folder = "DIALOGUE";
  const action = (triggerId: string, suffix: string, code: string) => ({
    kind: "action" as const,
    identifier: a.identifier + suffix,
    folder,
    triggerId,
    code,
  });
  return project.trigger.customScripts({
    genre: "mission",
    stage: true,
    dryRun: a.dryRun,
    items: [
      {
        kind: "declaration",
        folder,
        identifier: a.identifier + "State",
        code: "int " + variable + " = -1;",
      },
      action(a.triggerId, "Start", stop + "\n" + source.source),
      ...(a.skipTriggerId ? [action(a.skipTriggerId, "Skip", stop)] : []),
      ...(a.finishTriggerId ? [action(a.finishTriggerId, "Finish", stop)] : []),
    ],
  });
}
