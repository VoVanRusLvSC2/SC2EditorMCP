import path from "node:path";
import { createHash } from "node:crypto";
import type { Workspace } from "../../core/workspace.js";
import type { CascWorkspace } from "../casc/workspace.js";
import { safeCascPath } from "../../core/formats/cascPath.js";
import { CutsceneDocument } from "../cutscene/document.js";
import type { NativeNodeSpec } from "../cutscene/types.js";
import type { PreviewIssue } from "./types.js";
export function sceneSourcePackages(file: string) {
  if (!file.startsWith("casc:")) return undefined;
  const source = safeCascPath(file.slice(5)),
    pack = source.match(/^((?:mods|campaigns)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.sc2(?:mod|campaign))\//)?.[1],
    base = ["mods/core.sc2mod", "mods/liberty.sc2mod"];
  if (/nova/.test(source))
    return [
      ...base,
      "mods/swarm.sc2mod",
      "mods/void.sc2mod",
      "campaigns/void.sc2campaign",
      "campaigns/voidstory.sc2campaign",
      "mods/missionpacks/novacampaign.sc2mod",
      "mods/novastoryassets.sc2mod",
    ];
  // Story catalogs extend older campaign CModel definitions (for example SMRaynorMarine).
  // Keep dependency layers before the scene package so current overrides win.
  // LotV still references HotS portrait CModels (KerriganPrimalPortrait), not
  // only Swarm's gameplay mod. Keep that campaign without dropping Liberty story.
  if (/campaigns\/.*void/.test(source))
    base.push(
      "campaigns/liberty.sc2campaign",
      "campaigns/libertystory.sc2campaign",
      "mods/swarm.sc2mod",
      "campaigns/swarm.sc2campaign",
      "mods/void.sc2mod",
      "campaigns/void.sc2campaign",
    );
  else if (/campaigns\/.*swarm/.test(source))
    base.push(
      "campaigns/liberty.sc2campaign",
      "campaigns/libertystory.sc2campaign",
      "mods/swarm.sc2mod",
      "campaigns/swarm.sc2campaign",
      "campaigns/swarmstoryutil.sc2mod",
    );
  else if (/void/.test(source)) base.push("mods/swarm.sc2mod", "mods/void.sc2mod");
  else if (/swarm/.test(source)) base.push("mods/swarm.sc2mod");
  return [...new Set([...base, ...(pack ? [pack] : [])])];
}
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
/** Resolves read-only references into a GUID-isolated runtime copy. Originals stay untouched. */
export async function expandSceneReferences(
  text: string,
  file: string,
  read: (from: string, reference: string) => Promise<{ file: string; text: string }>,
  stack: string[] = [],
): Promise<{ text: string; issues: PreviewIssue[]; expanded: number }> {
  if (stack.length > 8) throw new Error("CUTSCENE_REFERENCE_CYCLE");
  const doc = new CutsceneDocument(text, file),
    issues: PreviewIssue[] = [];
  const aliases = new Map<string, string[]>();
  for (const n of doc.nodes)
    if (n.attrs.referenceFile && n.attrs.referenceGuid && n.attrs.guid) {
      const key = n.attrs.referenceFile + "#" + n.attrs.referenceGuid;
      aliases.set(key, [...(aliases.get(key) ?? []), n.attrs.guid]);
    }
  let expanded = 0;
  for (let pass = 0; pass < 64; pass++) {
    const local = doc.nodes.find((n) => n.attrs.referenceFile);
    if (!local) return { text: doc.source, issues, expanded };
    const reference = await read(file, local.attrs.referenceFile),
      identity = reference.file + "#" + local.attrs.referenceGuid;
    if (stack.includes(identity)) throw new Error("CUTSCENE_REFERENCE_CYCLE");
    const original = new CutsceneDocument(reference.text, reference.file),
      selected = original.nodes.find((n) => n.attrs.guid === local.attrs.referenceGuid);
    if (!selected) throw new Error("CUTSCENE_REFERENCE_GUID_MISSING: " + local.attrs.referenceGuid);
    const nested = await expandSceneReferences(
        "<CutsceneState>" + reference.text.slice(selected.start, selected.end) + "</CutsceneState>",
        reference.file,
        read,
        [...stack, identity],
      ),
      source = new CutsceneDocument(nested.text, reference.file),
      target = source.nodes.find((n) => n.attrs.guid === local.attrs.referenceGuid);
    if (!target) throw new Error("CUTSCENE_REFERENCE_GUID_MISSING: " + local.attrs.referenceGuid);
    if (target.tag !== local.tag) throw new Error("CUTSCENE_REFERENCE_TYPE_MISMATCH");
    const scope = local.attrs.guid ?? String(local.id),
      mapping = new Map<string, string>();
    const descendants = (id: number): number[] => [id, ...source.nodes[id].childIds.flatMap(descendants)];
    for (const id of descendants(target.id)) {
      const guid = source.nodes[id].attrs.guid;
      if (guid)
        mapping.set(
          guid,
          id === target.id && local.attrs.guid
            ? local.attrs.guid
            : BigInt(
                "0x" + digest(file + "|" + scope + "|" + reference.file + "|" + guid).slice(0, 16),
              ).toString(),
        );
    }
    const clone = (id: number): NativeNodeSpec => {
      const node = source.nodes[id],
        attrs = { ...node.attrs };
      for (const [key, value] of Object.entries(attrs))
        if (/guid$/i.test(key)) {
          if (mapping.has(value)) attrs[key] = mapping.get(value)!;
          else {
            const candidates = aliases.get(local.attrs.referenceFile + "#" + value);
            if (candidates?.length === 1) attrs[key] = candidates[0];
            else if (candidates && candidates.length > 1)
              issues.push({
                code: "CUTSCENE_REFERENCE_ALIAS_AMBIGUOUS",
                object: local.attrs.guid,
                detail: value,
              });
          }
        }
      delete attrs.referenceFile;
      delete attrs.referenceGuid;
      return { nativeType: node.tag, attrs, children: node.childIds.map(clone) };
    };
    const spec = clone(target.id);
    spec.attrs = { ...spec.attrs, ...local.attrs };
    delete spec.attrs.referenceFile;
    delete spec.attrs.referenceGuid;
    spec.attrs.guid = scope;
    const scratch = new CutsceneDocument("<CutsceneState/>", "reference-runtime");
    const selector = scratch.addNode(undefined, spec),
      node = scratch.resolve(selector);
    doc.rawPatch(local.start, local.end, scratch.source.slice(node.start, node.end));
    expanded += 1 + nested.expanded;
    issues.push(...nested.issues);
    if (Buffer.byteLength(doc.source) > 16 * 1024 * 1024)
      throw new Error("CUTSCENE_REFERENCE_EXPANSION_BUDGET");
  }
  throw new Error("CUTSCENE_REFERENCE_COUNT_BUDGET");
}
export async function loadPreviewSource(
  file: string,
  workspace: Workspace,
  casc: CascWorkspace,
  packages?: string[],
) {
  const references: Array<{ file: string; sha256: string; size: number }> = [],
    local = new Map<string, string>();
  let build: string | undefined;
  const load = async (key: string) => {
    if (key.startsWith("casc:")) {
      const logical = safeCascPath(key.slice(5));
      if (!logical.endsWith(".sc2cutscene")) throw new Error("CUTSCENE_SOURCE_EXTENSION");
      const r = await casc.read(logical);
      if (r.bytes.length > 4 * 1024 * 1024) throw new Error("CUTSCENE_SOURCE_BYTE_BUDGET");
      if (build && build !== r.metadata.buildKey) throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
      build = r.metadata.buildKey;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(r.bytes);
      references.push({ file: key, sha256: digest(text), size: r.bytes.length });
      return { file: key, text, exists: true, staged: false };
    }
    const r = await workspace.readRaw(key);
    if (!r.exists && !r.staged) throw new Error("CUTSCENE_PREVIEW_FILE_MISSING");
    local.set(r.file, digest(r.text));
    references.push({ file: r.file, sha256: digest(r.text), size: Buffer.byteLength(r.text) });
    return r;
  };
  const raw = await load(file),
    expanded = await expandSceneReferences(raw.text, raw.file, async (from, reference) => {
      if (/^[a-z]+:/i.test(reference) || reference.startsWith("/"))
        throw new Error("CUTSCENE_REFERENCE_ABSOLUTE_REFUSED");
      const name = reference.replaceAll("\\", "/");
      if (from.startsWith("casc:")) {
        const logical = from.slice(5),
          match = logical.match(/^(.+?\.sc2(?:mod|campaign))\/base\.sc2data\/(.+)$/);
        if (!match) throw new Error("CUTSCENE_REFERENCE_CONTEXT");
        const relative = path.posix.normalize(
          /^cutscenes\//i.test(name) ? name : path.posix.join(path.posix.dirname(match[2]), name),
        );
        if (relative.startsWith("../")) throw new Error("CUTSCENE_REFERENCE_ESCAPE");
        for (const pack of [...new Set([match[1], ...[...(packages ?? [])].reverse()])])
          try {
            return await load("casc:" + pack + "/base.sc2data/" + relative.toLowerCase());
          } catch (e) {
            if (!String(e).includes("PATH_NOT_FOUND") && !String(e).includes("LOCAL_FILE_MISSING")) throw e;
          }
        throw new Error("CUTSCENE_REFERENCE_FILE_MISSING");
      }
      const relative = path.posix.normalize(
        /^Base\.SC2Data\//i.test(name)
          ? name
          : path.posix.join(path.posix.dirname(from.replaceAll("\\", "/")), name),
      );
      return load(relative);
    });
  return {
    raw,
    text: expanded.text,
    references,
    issues: expanded.issues,
    expandedReferences: expanded.expanded,
    build,
    verify: async () => {
      for (const [file, hash] of local)
        if (digest((await workspace.readRaw(file)).text) !== hash)
          throw new Error("CUTSCENE_PREVIEW_REFERENCE_CHANGED");
      if (build && (await casc.refreshBuild()).build.buildKey !== build)
        throw new Error("CUTSCENE_PREVIEW_BUILD_CHANGED");
    },
  };
}
