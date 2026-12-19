import { readSc2Fxe } from "./fxe.js";
import { packMeshGeometry, meshResidentBytes } from "./meshMemory.js";
import { readSc2Fxa } from "./fxa.js";
import { createFacialKernel } from "./facialRuntime.js";
import { resolvedModel } from "./modelCatalog.js";
import { cloneModelAnimationReferences, mergeNativeAnimationHeaders } from "./nativeBindings.js";
import { readM3Clips, mergeM3Clips } from "./m3Clips.js";
import { createPreviewKernel } from "./kernel.js";
import { promises as fs } from "node:fs";
import { safeCascPath } from "../../core/formats/cascPath.js";
import { readM3Rig } from "./m3Rig.js";
import { readM3Geometry } from "../assets/m3.js";
import type { PreviewMesh } from "./types.js";
import { enrichM3, inspectNativeAnimationHeaders } from "./nativeAdapter.js";
import type { ModelEntry } from "./modelCatalog.js";
import {
  sha,
  type MediaReader,
  type PreviewResources,
  type CutscenePreviewRequest,
} from "./previewResources.js";

type Scene = PreviewResources["scene"];
type Actor = Scene["actors"][number];
interface ActorInputs {
  resources: PreviewResources;
  catalogs: Map<string, ModelEntry>;
  needed: Map<string, Set<string>>;
  request: CutscenePreviewRequest;
}

function animationSession() {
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

  return { bundles, headerBundles, headerMergeEvidence, applyBundleHeaders };
}

/** Decoded meshes are retained by content. Scene-specific animation and face bindings are not. */
export class PreviewActors {
  private models = new Map<string, { mesh: PreviewMesh; size: number }>();
  private modelBytes = 0;

  async prepare(
    resources: PreviewResources,
    request: CutscenePreviewRequest,
    catalogs: Map<string, ModelEntry>,
    readMedia: MediaReader,
    locale: string,
  ) {
    const { scene } = resources;
    const needed = new Map<string, Set<string>>();
    for (const a of scene.actors)
      if (a.model) {
        const n = needed.get(a.model) ?? new Set<string>();
        for (const c of a.clips) n.add(c.name);
        needed.set(a.model, n);
      }

    const materialRequests=scene.actors.flatMap(owner=>(owner.materialTracks??[]).map(track=>({owner,track})));
    if(materialRequests.length>128)throw Error('CUTSCENE_MATERIAL_TRACK_BUDGET');
    for(const {track} of materialRequests){
      if(!track.model||!["Replacement","Glaze"].includes(track.mode))continue;
      const names=needed.get(track.model)??new Set<string>();
      for(const c of track.clips) names.add(c.anim);
      needed.set(track.model,names);
    }
    const inputs = { resources, request, catalogs, needed };
    const session = animationSession();
    const kernel = createPreviewKernel(createFacialKernel());
    for (const actor of scene.actors) {
      const model = await this.resolveActor(inputs, actor);
      if (!model) continue;
      const { original, safe } = model;
      const mesh = await attachAnimationBundles(inputs, actor, model, session);
      await attachFacialAnimation(
        scene,
        actor,
        mesh,
        scene.models[safe],
        resolvedModel(catalogs, original).facial,
        readMedia,
        locale,
      );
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
    for(const {owner,track} of materialRequests){
      if(!track.model||!["Replacement","Glaze"].includes(track.mode)||track.scopeEnabled===false)continue;
      const donor:Actor={...owner,id:track.sourceObjectId??owner.id,model:track.model,rawModel:/\.m3$/i.test(track.model),clips:[],animationBundles:[],materialTracks:undefined};
      const model=await this.resolveActor(inputs,donor);
      if(!model)continue;
      const mesh=scene.models[model.safe]??model.mesh;
      if(mesh.materials?.length!==1){
       scene.issues.push({code:"MODEL_MATERIAL_AMBIGUOUS",object:donor.id,detail:"Exactly one donor material required"});
       continue;
      }
      for(const clip of track.clips)if(!kernel.findClip(mesh,clip.anim))scene.issues.push({code:"MODEL_MATERIAL_CLIP_MISSING",object:donor.id,detail:clip.anim});
      scene.models[model.safe]=mesh;
      track.resolved=model.safe;
    }
    if (
      Object.values(scene.models).reduce((n, m) => n + meshResidentBytes(m), 0) >
      384 * 1024 * 1024
    )
      throw new Error("CUTSCENE_PREVIEW_SCENE_MEMORY_BUDGET");

    return session.headerMergeEvidence;
  }
  private async resolveActor({ resources, request, catalogs, needed }: ActorInputs, actor: Actor) {
    const { scene, workspace, localRefs, readGame, packages, locateAsset } = resources;
    const original = actor.model;
    if (!original) return undefined;
    if (actor.scopeEnabled === false) {
      scene.issues.push({
        code: "ACTOR_DISABLED_NOT_LOADED",
        object: actor.id,
        detail: actor.name + ": permanently disabled in source; resources omitted.",
      });
      actor.model = undefined;
      return undefined;
    }
    const asset =
      request.assetOverrides?.[original] ??
      (/\.m3$/i.test(original) ? original : resolvedModel(catalogs, original).asset);
    if (!asset) {
      scene.issues.push({ code: "MODEL_LINK_UNRESOLVED", object: actor.id, detail: original });
      actor.model = undefined;
      return undefined;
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
      return undefined;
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
      const full = workspace.resolveUserPath(file);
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
      return undefined;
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
          return undefined;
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

      // Another request may have finished decoding this content during enrichment.
      const previous = this.models.get(key);
      if (previous) {
        this.models.delete(key);
        this.modelBytes -= previous.size;
      }
      while (this.models.size >= 64 || this.modelBytes + size > 192 * 1024 * 1024) {
        const first = this.models.keys().next().value!;
        this.modelBytes -= this.models.get(first)!.size;
        this.models.delete(first);
      }
      this.models.set(key, { mesh, size });
      this.modelBytes += size;
    }

    return { mesh, safe, original };
  }
}

async function attachAnimationBundles(
  { resources, needed, catalogs }: ActorInputs,
  actor: Actor,
  { mesh, original, safe }: { mesh: PreviewMesh; original: string; safe: string },
  session: ReturnType<typeof animationSession>,
) {
  const { scene, workspace, localRefs, readGame, packages } = resources;
  const { bundles, headerBundles, applyBundleHeaders } = session;
  const names = needed.get(original) ?? new Set<string>();
  mesh = {
    ...cloneModelAnimationReferences(scene.models[safe] ?? mesh),
    clips: mesh.clips.map((c) => ({ ...c, tracks: { ...c.tracks } })),
  };
  mergeNativeAnimationHeaders(mesh, []);
  const explicitBundles = (actor.animationBundles ?? []).filter((b) => b.enabled !== false),
    paths = [
      ...new Set([
        ...resolvedModel(catalogs, original).bundles,
        ...explicitBundles.map((b) => b.file),
      ]),
    ];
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
          const full = workspace.resolveUserPath(file),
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

  return mesh;
}
async function attachFacialAnimation(
  scene: Scene,
  actor: Actor,
  mesh: PreviewMesh,
  previousModel: PreviewMesh | undefined,
  facialPath: string | undefined,
  readMedia: MediaReader,
  locale: string,
) {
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
                check.mismatch.join(", ") + ": facial deltas applied to current M3 reference pose",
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
}
