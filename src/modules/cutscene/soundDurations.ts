import { stat } from "node:fs/promises";
import type { Workspace } from "../../core/workspace.js";
import { readAudioMetadata } from "../../core/formats/audioMetadata.js";
import { safeCascPath } from "../../core/formats/cascPath.js";
import {
  addSoundCatalog,
  resolvedSound,
  type SoundEntry,
} from "../../core/formats/soundCatalog.js";
import type { CutsceneOperation } from "./types.js";

type Measurement =
  { source: "local" | "provided"; ticks: number } | { source: "unresolved"; reason: string };
const limit = 16 * 1024 * 1024;
const invalid = (reason: string): Measurement => ({ source: "unresolved", reason });

// The native sound node stores the full source length in ms. The child
// block may be trimmed, stretched or locked to the end of the scene.
async function measure(workspace: Workspace, path: string): Promise<Measurement> {
  const size = await stat(workspace.resolveUserPath(path)).catch((e) => {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  });
  if (size && (!size.isFile() || size.size > limit)) return invalid("SOUND_ASSET_BUDGET");
  const file = await workspace.binary.read(path);
  if (!file.staged && !file.exists) return invalid("SOUND_ASSET_NOT_LOCAL");
  if (file.bytes.length > limit) return invalid("SOUND_ASSET_BUDGET");
  const meta = readAudioMetadata(file.bytes);
  if (!meta?.frames) return invalid("SOUND_METADATA_UNAVAILABLE");
  const ticks = Math.round(meta.duration * 1000);
  return ticks > 0 && ticks <= 1e9 ? { source: "local", ticks } : invalid("SOUND_DURATION_RANGE");
}

async function localCatalog(workspace: Workspace) {
  const catalog = new Map<string, SoundEntry>();
  const file = await workspace.readRaw("Base.SC2Data/GameData/SoundData.xml");
  if (file.staged || file.exists) addSoundCatalog(catalog, file.text);
  return catalog;
}

export async function prepareSoundDurations(workspace: Workspace, input: CutsceneOperation[]) {
  const operations = input.slice();
  const soundDurations: Array<{ index: number; soundLink?: string } & Measurement> = [];
  let catalog: Promise<Map<string, SoundEntry>> | undefined;
  const cache = new Map<string, Measurement>();
  async function resolve(link: string, variation: number): Promise<Measurement> {
    const sounds = await (catalog ??= localCatalog(workspace));
    if (!sounds.has(link)) return invalid("SOUND_CATALOG_NOT_LOCAL");
    const sound = resolvedSound(sounds, link, variation);
    if (!sound.asset || sound.singleVariationFallback) return invalid("SOUND_VARIATION_UNRESOLVED");
    const logical = sound.asset.replaceAll("\\", "/");
    safeCascPath(logical);
    if (!/^Assets\/.+\.(wav|ogg)$/i.test(logical)) return invalid("SOUND_FORMAT_UNSUPPORTED");
    const file = "Base.SC2Assets/" + logical;
    const known = cache.get(file);
    if (known) return known;
    const result = await measure(workspace, file);
    cache.set(file, result);
    return result;
  }

  for (const [index, op] of input.entries()) {
    if (op.op !== "sound.add" && op.op !== "sound.update") continue;
    if (
      op.op === "sound.update" &&
      op.assetDuration === undefined &&
      op.soundLink === undefined &&
      op.variation === undefined
    )
      continue;
    let result: Measurement;
    if (op.assetDuration !== undefined) {
      if (!Number.isSafeInteger(op.assetDuration) || op.assetDuration < 1 || op.assetDuration > 1e9)
        throw new Error("CUTSCENE_SOUND_ASSET_DURATION");
      result = { source: "provided", ticks: op.assetDuration };
    } else if (!op.soundLink || (op.op === "sound.update" && op.variation === undefined)) {
      result = invalid("SOUND_UPDATE_NEEDS_LINK_AND_VARIATION");
    } else {
      try {
        result = await resolve(op.soundLink, op.variation ?? 0);
      } catch {
        // A missing private package or malformed unrelated local catalog
        // must not prevent authoring a sound by a known external id.
        result = invalid("SOUND_METADATA_READ_FAILED");
      }
    }
    soundDurations.push({ index, soundLink: op.soundLink, ...result });
    if (result.source === "local") operations[index] = { ...op, assetDuration: result.ticks };
  }
  return { operations, soundDurations };
}
