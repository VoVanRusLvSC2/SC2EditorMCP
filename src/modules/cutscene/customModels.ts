import type { CutsceneOperation, NativeNodeSpec, LocalModelOptions, PointSource } from "./types.js";
import { readM3Metadata, type NativeModelSequence } from "./assets.js";

export interface ModelBinding {
  path: string;
  role: NonNullable<LocalModelOptions["role"]>;
  sequence?: NativeModelSequence;
  playback: NonNullable<LocalModelOptions["playback"]>;
}

type ReadModel = (file: string) => Promise<{ bytes: Buffer; exists: boolean; staged: boolean }>;

export function modelPath(raw?: string): string {
  const path = raw?.replaceAll("\\", "/");
  if (
    !path ||
    !/^Assets\/.+\.m3$/i.test(path) ||
    path
      .split("/")
      .some((part) => !part || /:|[. ]$/.test(part) || [...part].some((c) => c.charCodeAt(0) < 32))
  ) {
    throw new Error("CUTSCENE_LOCAL_MODEL_PATH: use Assets/.../*.m3 under Base.SC2Assets");
  }
  return path;
}

/** Resolve clips once per file against the same binary workspace used for the scene, including drafts. */
export async function prepareModels(
  operations: CutsceneOperation[],
  read: ReadModel,
  resolve?: (id: string) => Promise<string | undefined>,
) {
  const cache = new Map<string, NativeModelSequence[]>();
  const bindings = new Map<CutsceneOperation, ModelBinding>();
  for (const op of operations) {
    if (op.op !== "actor.add" || !op.localModel) continue;
    const link = op.modelLink ?? op.asset?.id;
    const direct = op.modelPath ?? op.asset?.path;
    if (
      (link && direct) ||
      op.properties?.modelPath !== undefined ||
      op.properties?.modelLink !== undefined ||
      op.lockedToEnd
    )
      throw new Error("CUTSCENE_LOCAL_MODEL_REQUIRES_PATH_AND_FIXED_DURATION");
    const local = link ? await resolve?.(link) : direct;
    if (link && !local) throw new Error("CUTSCENE_LOCAL_CATALOG_UNRESOLVED: " + link);
    const path = modelPath(local);
    let clips = cache.get(path);
    if (!clips) {
      const file = await read("Base.SC2Assets/" + path);
      if (!file.exists && !file.staged) throw new Error("CUTSCENE_LOCAL_MODEL_MISSING: " + path);
      const sequences: NativeModelSequence[] = [];
      const metadata = readM3Metadata(file.bytes, sequences);
      if (
        !metadata.valid ||
        file.bytes.toString("ascii", 0, 4) !== "43DM" ||
        !file.bytes.readUInt32LE(8)
      )
        throw new Error("CUTSCENE_LOCAL_MODEL_INVALID: " + path);
      cache.set(path, sequences);
      clips = sequences;
    }
    const { clip, role = "subject", playback = "once" } = op.localModel;
    const matches = clips.filter((c) => c.name === clip);
    if (clip !== null && (matches.length !== 1 || matches[0].end <= matches[0].start))
      throw new Error(
        "CUTSCENE_LOCAL_CLIP_UNRESOLVED: " +
          path +
          " / " +
          clip +
          ". Choose an exact, unique SEQS name. Available: " +
          clips.map((c) => c.name).join(", "),
      );
    if (clip === null && op.localModel.playback)
      throw new Error("CUTSCENE_STATIC_MODEL_HAS_NO_PLAYBACK");
    bindings.set(op, { path, role, sequence: matches[0], playback });
  }
  return bindings;
}

export function clipLayer(binding: ModelBinding, duration?: string): NativeNodeSpec {
  const seq = binding.sequence!;
  const length = seq.end - seq.start;
  const ticks = duration === undefined ? length : Number(duration);
  if (!Number.isSafeInteger(ticks) || ticks <= 0) throw new Error("CUTSCENE_INVALID_CLIP_DURATION");
  const once = binding.playback === "once";
  return {
    nativeType: "CCutsceneNodeAnimLayer",
    attrs: { name: "Animation Layer", enabled: true },
    children: [
      {
        nativeType: "CCutsceneElementAnim",
        attrs: {
          anim: seq.name,
          start: 0,
          duration: once ? Math.min(ticks, length) : ticks,
          originalDuration: length,
          looping: binding.playback === "loop",
          timeScale: binding.playback === "stretch" ? length / ticks : 1,
          weight: 1,
          blendTime: 0,
          blendOutTime: 0,
        },
      },
    ],
  };
}

export function pointProperties(p: PointSource) {
  const { position, color, range, near = 0, intensity = 1, specular = 0 } = p;
  if (
    position.length !== 3 ||
    color.length !== 3 ||
    ![...position, ...color, range, near, intensity, specular].every(Number.isFinite) ||
    color.some((c) => c < 0 || c > 1) ||
    near < 0 ||
    range <= near ||
    intensity < 0 ||
    specular < 0
  )
    throw new Error(
      "CUTSCENE_INVALID_POINT_LIGHT: use RGB 0..1, nonnegative energy and 0 <= near < range",
    );
  if (
    p.minimumLightLevel !== undefined &&
    (!Number.isInteger(p.minimumLightLevel) || p.minimumLightLevel < 0 || p.minimumLightLevel > 4)
  )
    throw Error("CUTSCENE_LIGHT_QUALITY");
  const shine = p.specularColor ?? color;
  if (shine.length !== 3 || shine.some((c) => !Number.isFinite(c) || c < 0 || c > 1))
    throw Error("CUTSCENE_INVALID_SPECULAR_COLOR");
  return {
    type: 1,
    ...(p.minimumLightLevel === undefined ? {} : { minimumLightLevel: p.minimumLightLevel }),
    position: position.map((v) => v.toFixed(6)).join(","),
    range,
    attenuationStart: near,
    colorR: color[0],
    colorG: color[1],
    colorB: color[2],
    colorMultiplier: intensity,
    specular: specular > 0,
    specularColorMultiplier: specular,
    specularColorR: shine[0],
    specularColorG: shine[1],
    specularColorB: shine[2],
    ...(p.shadow === undefined ? {} : { shadowCasting: p.shadow }),
    lightOpaque: p.opaque ?? true,
    lightTransparent: p.transparent ?? true,
  };
}
