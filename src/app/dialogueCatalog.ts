import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import type { Project } from "./project.js";
import { scanXml } from "../core/xmlScanner.js";
import { safeCascPath } from "../core/formats/cascPath.js";
import { addModelCatalog, localCatalogFiles } from "../modules/cutscenePreview/previewCatalogs.js";
import { resolvedModel, type ModelEntry } from "../modules/cutscenePreview/modelCatalog.js";
import {
  addSoundCatalog,
  resolvedSound,
  type SoundEntry,
} from "../modules/cutscenePreview/soundCatalog.js";
import {
  addConversationCatalog,
  conversationLine,
  type ConversationEntry,
} from "../modules/cutscenePreview/conversationCatalog.js";
import { resolveGameMedia } from "../modules/cutscenePreview/mediaSource.js";
import { sha } from "../modules/cutscenePreview/previewResources.js";

export interface Source {
  locale: "enUS" | "ruRU";
  packages: string[];
}
type Link = { parent?: string; fields: Record<string, string> };
export class DialogueIndex {
  readonly models = new Map<string, ModelEntry>();
  readonly actors = new Map<string, Link>();
  readonly characters = new Map<string, Link>();
  readonly sounds = new Map<string, SoundEntry>();
  readonly conversations = new Map<string, ConversationEntry>();
  readonly strings = new Map<string, string>();
  add(text: string) {
    if (text.includes("<CConversation")) addConversationCatalog(this.conversations, text);
    if (text.includes("<CModel")) addModelCatalog(this.models, text);
    if (text.includes("<CSound")) addSoundCatalog(this.sounds, text);
    if (!/<C(?:Actor|Character)/.test(text)) return;
    const xml = scanXml(text);
    if (xml.diagnostics.some((x) => x.severity === "error")) throw Error("DIALOGUE_CATALOG_XML");
    for (const n of xml.nodes) {
      const table =
        n.tag === "CCharacter"
          ? this.characters
          : n.tag.startsWith("CActor")
            ? this.actors
            : undefined;
      if (!table || !n.attrs.id) continue;
      const old = table.get(n.attrs.id);
      const fields = { ...old?.fields };
      const variants = n.childIds
        .map((id) => xml.nodes[id])
        .filter(
          (node) => node.tag === "Variations" && node.attrs.Model && node.attrs.removed !== "1",
        );
      if (variants.length) {
        const defaults = variants.filter((node) =>
          node.childIds.some(
            (id) =>
              xml.nodes[id].tag === "DefaultCategories" && xml.nodes[id].attrs.value === "Default",
          ),
        );
        const unique = new Set(
          (defaults.length ? defaults : variants).map((node) => node.attrs.Model),
        );
        if (unique.size === 1) fields.Variation = [...unique][0];
        else delete fields.Variation;
      }
      for (const id of n.childIds) {
        const child = xml.nodes[id];
        if (
          ["Portrait", "PortraitModel", "Actor", "Model", "Name"].includes(child.tag) &&
          child.attrs.value !== undefined
        )
          fields[child.tag] = child.attrs.value;
      }
      table.set(n.attrs.id, { parent: n.attrs.parent ?? old?.parent, fields });
    }
  }
  localize(text: string) {
    for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const at = line.indexOf("=");
      if (at > 0) this.strings.set(line.slice(0, at), line.slice(at + 1));
    }
  }
  private fields(table: Map<string, Link>, id: string) {
    const seen = new Set<string>();
    let values: Link["fields"] = {};
    while (id && table.has(id)) {
      if (seen.has(id) || seen.size >= 32) throw Error("DIALOGUE_PARENT_CYCLE");
      seen.add(id);
      const entry = table.get(id)!;
      values = { ...entry.fields, ...values };
      id = entry.parent ?? "";
    }
    return values;
  }
  character(id: string) {
    const c = this.fields(this.characters, id);
    const actor = c.Actor ?? id,
      a = this.fields(this.actors, actor);
    const ref = c.PortraitModel ?? c.Portrait ?? c.Variation ?? a.PortraitModel ?? a.Portrait;
    const portrait = ref
      ? this.models.has(ref)
        ? ref
        : (this.fields(this.actors, ref).Model ?? ref)
      : a.Model;
    return {
      id,
      name: this.strings.get(c.Name ?? "Character/Name/" + id),
      actor,
      portrait,
      model: portrait ? resolvedModel(this.models, portrait).asset : undefined,
    };
  }
  line(conversation: string, line: string) {
    const data = conversationLine(this.conversations, conversation, line);
    if (!data) throw Error("DIALOGUE_LINE_MISSING");
    const speaker = data.SpeakerCharacter || data["Objects:Speaker"] || data.DefaultSpeaker2;
    const soundLink = data.Sound ?? "";
    const sound = resolvedSound(this.sounds, soundLink);
    const subtitleKey = data.Text || sound.subtitle;
    return {
      conversation,
      line,
      speaker,
      soundLink,
      asset: sound.asset,
      subtitleKey,
      subtitle: subtitleKey ? this.strings.get(subtitleKey) : undefined,
      clip: data.FacialAnim || sound.facialAnim,
      group: sound.facialGroup,
      fxe: sound.facialFile,
      pitch: sound.pitch,
      loop: sound.loop,
    };
  }
}
const cache = new WeakMap<Project, { revision: string; index: DialogueIndex }>();
export async function catalog(project: Project, source: Source) {
  const { workspace } = project;
  const files: Array<{ file: string; text: string }> = [];
  const missing: string[] = [];
  let total = 0;
  const build = source.packages.length
    ? (await project.casc.refreshBuild()).build.buildKey
    : undefined;
  const readGame = async (file: string) => {
    const data = await project.casc.readLimited(file, 32 * 1024 * 1024);
    if (data.metadata.buildKey !== build) throw Error("DIALOGUE_BUILD_CHANGED");
    return data.bytes;
  };
  const include = (file: string, text: string) => {
    total += Buffer.byteLength(text);
    if (total > 64 * 1024 * 1024 || files.length >= 512) throw Error("DIALOGUE_CATALOG_BUDGET");
    files.push({ file, text });
  };
  const game = async (file: string) => {
    try {
      include(file, (await readGame(file)).toString("utf8"));
    } catch (e) {
      if (/BUDGET|BUILD_CHANGED/.test(String(e))) throw e;
      missing.push(file);
    }
  };
  const dir = "Base.SC2Data/GameData";
  for (const name of await localCatalogFiles(workspace)) {
    const file = dir + "/" + name;
    include(file, (await workspace.readRaw(file)).text);
  }
  for (const table of ["GameStrings", "ConversationStrings"]) {
    const file = source.locale + ".SC2Data/LocalizedData/" + table + ".txt";
    include(file, (await workspace.readRaw(file)).text);
  }
  const revision = sha(
    JSON.stringify([
      build,
      source.packages,
      source.locale,
      files.map((x) => [x.file, sha(x.text)]),
    ]),
  );
  const saved = cache.get(project);
  const hit = saved?.revision === revision;
  const index = hit ? saved.index : new DialogueIndex();
  if (!hit) {
    const overlays = files.splice(0);
    for (const pack of source.packages) {
      for (const name of ["actor", "character", "model", "conversation", "sound"])
        await game(pack + "/base.sc2data/gamedata/" + name + "data.xml");
      for (const name of ["gamestrings", "conversationstrings"])
        await game(
          pack + "/" + source.locale.toLowerCase() + ".sc2data/localizeddata/" + name + ".txt",
        );
    }
    files.push(...overlays);
    for (const f of files)
      if (f.file.endsWith(".txt")) index.localize(f.text);
      else index.add(f.text);
    if (!missing.length) cache.set(project, { revision, index });
  }
  const digest = createHash("sha256").update(revision);
  const localMedia = new Map<string, string>();
  const loadMedia = async (logical: string) => {
    const safe = safeCascPath(logical);
    for (const file of ["Base.SC2Assets/" + safe, safe]) {
      try {
        const path = workspace.resolveUserPath(file);
        if ((await fs.stat(path)).size > 16 * 1024 * 1024) throw Error("DIALOGUE_MEDIA_BUDGET");
        const bytes = await fs.readFile(path);
        localMedia.set(file, sha(bytes));
        return bytes;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
    const game = await resolveGameMedia(
      safe,
      source.packages,
      source.locale,
      readGame,
      async () => undefined,
    );
    if (!game) throw Error("DIALOGUE_MEDIA_MISSING: " + safe);

    return game.bytes;
  };
  const buffered = new Map<string, Buffer>();
  let retained = 0;
  const media = async (logical: string) => {
    const bytes = buffered.get(logical) ?? (await loadMedia(logical));
    if (!buffered.has(logical) && retained + bytes.length <= 32 * 1024 * 1024) {
      buffered.set(logical, bytes);
      retained += bytes.length;
    }
    digest.update(sha(bytes));
    return bytes;
  };
  const verify = async () => {
    for (const [file, expected] of localMedia) {
      const path = workspace.resolveUserPath(file);
      if (
        (await fs.stat(path)).size > 16 * 1024 * 1024 ||
        sha(await fs.readFile(path)) !== expected
      )
        throw Error("DIALOGUE_MEDIA_CHANGED");
    }
    if (build && (await project.casc.refreshBuild()).build.buildKey !== build)
      throw Error("DIALOGUE_BUILD_CHANGED");
    return digest.digest("hex");
  };
  return { index, revision, hit, build, missing, media, verify };
}
