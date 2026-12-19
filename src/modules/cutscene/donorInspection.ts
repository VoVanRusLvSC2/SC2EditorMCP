import { createHash } from "node:crypto";
import type { CutsceneDocument } from "./document.js";
import type { CutsceneWorkspace } from "./workspace.js";
import { localModelLookup } from "./localModelLookup.js";
import { modelPath } from "./customModels.js";

interface Donor {
  status:
    | "verified-local"
    | "missing-local"
    | "invalid-local"
    | "invalid-path"
    | "unreadable"
    | "catalog"
    | "budget";
  clips?: string[];
  materials?: string[];
  blendModes?: number[];
  staged?: boolean;
}
export async function inspectDonors(
  workspace: CutsceneWorkspace,
  doc: CutsceneDocument,
  items: Array<{ id?: string; kind: string; properties: Record<string, string>; issues: string[] }>,
) {
  const cache = new Map<string, Donor>();
  const tracks = new Map(
    doc.nodes.filter((n) => n.tag === "CCutsceneNodeModelMaterial").map((n) => [n.attrs.guid, n]),
  );
  const resolve = localModelLookup((file) => workspace.workspace.readRaw(file));
  let bytes = 0;
  async function check(name: string): Promise<Donor> {
    if (!/\.m3$/i.test(name)) {
      let source;
      try {
        source = await resolve(name);
      } catch {
        return { status: "unreadable" };
      }
      if (!source) return { status: "catalog" };
      name = source;
    }
    let path: string;
    try {
      path = modelPath(name);
    } catch {
      return { status: "invalid-path" };
    }
    if (cache.size >= 32 || bytes >= 64 * 1024 * 1024) return { status: "budget" };
    const file = await workspace.workspace.binary
      .read("Base.SC2Assets/" + path)
      .catch(() => undefined);
    if (!file) return { status: "unreadable" };
    if (!file.exists && !file.staged) return { status: "missing-local" };
    bytes += file.bytes.length;
    if (bytes > 64 * 1024 * 1024) return { status: "budget" };
    try {
      const [{ readM3Rig }, { enrichM3 }] = await Promise.all([
        import("../cutscenePreview/m3Rig.js"),
        import("../cutscenePreview/nativeAdapter.js"),
      ]);
      const mesh = {
        ...readM3Rig(file.bytes),
        source: path,
        sha256: createHash("sha256").update(file.bytes).digest("hex"),
      };
      await enrichM3(mesh, file.bytes);
      return {
        status: "verified-local",
        clips: mesh.clips.map((c) => c.name),
        materials: (mesh.materials ?? []).map((m) => m.name),
        blendModes: (mesh.materials ?? []).flatMap(
          (m) =>
            m.composite?.passes.map((pass) => pass.material.blendMode) ??
            (m.standard ? [m.standard.blendMode] : []),
        ),
        staged: file.staged,
      };
    } catch {
      return { status: "invalid-local" };
    }
  }
  for (const item of items) {
    if (item.kind !== "CCutsceneNodeModelMaterial") continue;
    const name = item.properties.modelMaterialModel;
    if (!name) continue;
    if (!cache.has(name)) cache.set(name, await check(name));
    const result = cache.get(name)!;
    if (result.status === "catalog") continue;
    if (result.status !== "verified-local") {
      item.issues.push("MATERIAL_" + result.status.toUpperCase().replaceAll("-", "_"));
      continue;
    }
    if (result.materials?.length !== 1) item.issues.push("MODEL_MATERIAL_AMBIGUOUS");
    if (item.properties.modelMaterialType === "Replacement") {
      if (!result.blendModes?.length) item.issues.push("REPLACEMENT_BLEND_UNKNOWN");
      else if (result.blendModes.every((mode) => mode !== 0))
        item.issues.push("REPLACEMENT_NO_OPAQUE_PASS");
    }
    const track = tracks.get(item.id ?? "");
    if (
      track?.childIds.some((id) => {
        const node = doc.nodes[id];
        return (
          node.tag === "CCutsceneElementModelMaterial" && !result.clips?.includes(node.attrs.anim)
        );
      })
    )
      item.issues.push("MODEL_MATERIAL_CLIP_MISSING");
  }
  return Array.from(cache, ([model, info]) => ({ model, ...info }));
}
