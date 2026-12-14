import { readRigMetadata } from "./rigMetadata.js";
import { attachNativeFeatures } from "./nativeFeatures.js";
import { collectNativeMaterialBindings, nativeAnimationReference } from "./nativeBindings.js";
import { promises as fs } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import type {
  PreviewMesh,
  SurfaceMaterial,
  MeshBatch,
  ModelEffects,
  NativeFeatures,
  ModelCamera,
  ModelLight,
  AnimRef,
  NativeMaterialBinding,
  NativeAnimationHeader,
} from "./types.js";
const root = new URL("../../../vendor/blizzard-models/", import.meta.url);
let runtime:
  | Promise<{
      decode: (bytes: Buffer) => Promise<NativeRender>;
      rig: (bytes: Buffer) => Promise<NativeRigInfo>;
      headers: (bytes: Buffer) => Promise<NativeAnimationHeader[]>;
    }>
  | undefined;
export interface NativeRigInfo {
  attachmentPoints: import("./types.js").ModelAttachment[];
  lookAtGroups: import("./types.js").ModelLookGroup[];
  bones: Array<{ index: number; name: string }>;
}
interface NativeMesh {
  name: string;
  batchBone?: number;
  positions: Float32Array;
  indices: Uint16Array;
  normals?: Float32Array;
  tangents?: Float32Array;
  uvs?: Float32Array;
  uvs1?: Float32Array;
  uvs2?: Float32Array;
  uvs3?: Float32Array;
  colors?: Float32Array;
  boneIndices?: Uint16Array;
  boneWeights?: Float32Array;
  materialIndex: number;
}
interface NativeRender {
  meshes: NativeMesh[];
  materials: SurfaceMaterial[];
  effects: ModelEffects;
  extra?: {
    rig: ReturnType<typeof readRigMetadata>;
    features: NativeFeatures;
    lights: ModelLight[];
    cameras: ModelCamera[];
    materialBindings: NativeMaterialBinding[];
    boneReferences: Array<Record<string, AnimRef>>;
  };
  metadata?: {
    materialDiagnostics?: Array<{ code: string; message: string }>;
    m3EffectDiagnostics?: Array<{ code: string; message: string }>;
  };
}
/** User-supplied GPL-2.0-only Modkit M3 native library; provenance and sources in vendor. */
async function getRuntime() {
  return (runtime ??= (async () => {
    const platform = await import(new URL("dist/m3/native/platform.js", root).href),
      binary = await import(new URL("dist/m3/native/binary/sections.js", root).href),
      model = await import(new URL("dist/m3/native/model.js", root).href),
      animation = await import(new URL("dist/m3/native/animation/tracks.js", root).href),
      batchHelpers = await import(new URL("dist/m3/native/builder/material-helpers.js", root).href),
      standardBuilder = await import(
        new URL("dist/m3/native/builder/standard-material.js", root).href
      );
    platform.installM3PlatformAdapters({ DOMParser });
    const schema = await fs.readFile(new URL("src/m3/native/structures.xml", root), "utf8");
    const headers = async (bytes: Buffer): Promise<NativeAnimationHeader[]> => {
      const sections = await binary.M3SectionList.load(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          schema,
        ),
        native = sections.model;
      if (!native) throw new Error("M3_NATIVE_HEADER_MODEL");
      const registered = new Set<number>();
      const collectionRef = native.sequence_transformation_collections,
        collections = (sections.getSectionByReference(collectionRef)?.content ?? []).slice(
          0,
          collectionRef?.entries ?? 0,
        );
      for (const collection of collections) {
        const idRef = collection.anim_ids,
          ids = (sections.getSectionByReference(idRef)?.content ?? []).slice(
            0,
            idRef?.entries ?? 0,
          );
        for (const id of ids)
          if (typeof id === "number" && id !== 0x65bd3215 && id !== 0xffffffff) registered.add(id);
      }
      if (registered.size > 65534) throw new Error("M3_NATIVE_HEADER_ROW_BUDGET");
      const result: NativeAnimationHeader[] = [];
      for (const section of sections) {
        let offset = 0;
        const fields: Array<{ field: string; offset: number }> = [];
        for (const [field, raw] of Object.entries(section.desc.fields ?? {})) {
          const descriptor = raw as { size: number; desc?: { history?: { name?: string } } };
          if (descriptor.desc?.history?.name?.endsWith("AnimationReference"))
            fields.push({ field, offset });
          offset += descriptor.size;
        }
        if (!fields.length) continue;
        for (let entry = 0; entry < section.content.length; entry++) {
          const element = section.content[entry];
          for (const field of fields) {
            const header = element?.[field.field]?.header;
            if (!header || header.id === 0xffffffff) continue;
            const fileOffset = section.indexEntry.offset + entry * section.desc.size + field.offset;
            result.push({
              id: header.id,
              rawHeaderU16: header.interpolation,
              flags: header.flags,
              mapped: registered.has(header.id),
              sectionTag: section.desc.history.name,
              property: field.field,
              fileOffset,
            });
            if (result.length > 100000) throw new Error("M3_NATIVE_HEADER_REFERENCE_BUDGET");
          }
        }
      }
      return result;
    };
    return {
      headers,
      rig: async (bytes: Buffer): Promise<NativeRigInfo> => {
        const sections = await binary.M3SectionList.load(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          schema,
        );
        const native = new model.M3Model(sections);
        return {
          ...readRigMetadata(native.model, sections, native.attachmentPoints, native.turrets),
          bones: native.bones.map((b: { name: string }, index: number) => ({
            index,
            name: b.name,
          })),
        };
      },
      decode: async (bytes: Buffer): Promise<NativeRender> => {
        const sections = await binary.M3SectionList.load(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          schema,
        );
        const native = new model.M3Model(sections),
          render = native.toRenderModel(),
          tracks = new animation.M3AnimationReferenceTrackExtractor(native.model, sections);
        // A native RTT layer is enabled by its channel even with no bitmap. Restore only
        // the omitted conversion through a temporary COLOR selector, then the adapter
        // replaces that selector with rtt://. Raw sections and game bytes stay untouched.
        const restoreLayer = (raw: Record<string, unknown>, field: string, slot: string) => {
          const reference = raw[field],
            original = sections.getSectionByReference(reference);
          if (!original?.content?.[0]) return undefined;
          const overlay = {
            getSectionByReference: (ref: unknown) =>
              ref === reference
                ? {
                    ...original,
                    content: [
                      {
                        ...original.content[0],
                        flags: Number(original.content[0].flags ?? 0) | 0x400,
                      },
                      ...original.content.slice(1),
                    ],
                  }
                : sections.getSectionByReference(ref),
          };
          const converted = standardBuilder.convertStandardMaterial(overlay, raw, tracks);
          return converted.layers[slot];
        };
        const extra = attachNativeFeatures(
          native.model,
          sections,
          render.materials,
          native.lights,
          native.cameras,
          restoreLayer,
        );
        for (const [kind, list, fields] of [
          [
            "lights",
            extra.lights,
            {
              color: "color",
              intensity: "intensity",
              specularColor: "spec_color",
              specularIntensity: "spec_intensity",
              attenuationNear: "attenuation_near",
              attenuationFar: "attenuation_far",
              hotspot: "hotspot",
              falloff: "falloff",
            },
          ],
          [
            "cameras",
            extra.cameras,
            {
              fieldOfView: "field_of_view",
              nearClip: "near_clip",
              farClip: "far_clip",
              focalDepth: "focus_distance",
              depthOfField: "depth_of_field",
              fStop: "bokeh_f_stop",
              maxCoC: "bokeh_max_coc_diameter",
            },
          ],
        ] as const) {
          const raw = sections.getSectionByReference(native.model[kind])?.content ?? [];
          list.forEach((item, i) => {
            const animated: Record<string, import("./types.js").NativeAnimatedValue> = {};
            for (const [property, field] of Object.entries(fields)) {
              const seq = tracks.extract(raw[i]?.[field]),
                ref = nativeAnimationReference(raw[i]?.[field]);
              if (ref && (item as unknown as Record<string, unknown>)[property] === undefined)
                (item as unknown as Record<string, unknown>)[property] =
                  ref.value.length === 1 ? ref.value[0] : ref.value;
              if (ref || seq.length)
                animated[property] = {
                  value: (item as unknown as Record<string, number | number[]>)[property],
                  ...(ref ? { ref } : {}),
                  ...(seq.length ? { sequenceTracks: seq } : {}),
                };
            }
            item.animated = animated;
          });
        }
        const division = sections.getSectionByReference(native.model.divisions)?.content?.[0],
          rawBatches = sections.getSectionByReference(division?.batches)?.content ?? [];
        for (const mesh of render.meshes) {
          const match = mesh.name.match(/^M3_Region_(\d+)(?:_Batch_(\d+))?$/);
          if (!match || !division) continue;
          const candidates = batchHelpers
              .getAllRegionBatches(native.model, sections, division, Number(match[1]))
              .filter((b: { geometryVisible: boolean }) => b.geometryVisible),
            batch =
              match[2] === undefined
                ? candidates[0]
                : candidates.find((b: { batchIndex: number }) => b.batchIndex === Number(match[2]));
          const bone = rawBatches[batch?.batchIndex]?.bone;
          if (Number.isInteger(bone) && bone >= 0 && bone < native.bones.length)
            mesh.batchBone = bone;
        }
        const materialBindings = collectNativeMaterialBindings(
            native.model,
            sections,
            render.materials,
          ),
          rawBones = sections.getSectionByReference(native.model.bones)?.content ?? [],
          boneReferences = rawBones.map((bone: Record<string, unknown>) =>
            Object.fromEntries(
              ["location", "rotation", "scale", "batching"].flatMap((property) => {
                const ref = nativeAnimationReference(bone[property]);
                return ref ? [[property, ref]] : [];
              }),
            ),
          );
        return {
          ...render,
          extra: {
            ...extra,
            materialBindings,
            boneReferences,
            rig: readRigMetadata(native.model, sections, native.attachmentPoints, native.turrets),
          },
        };
      },
    };
  })());
}
export async function enrichM3(mesh: PreviewMesh, bytes: Buffer) {
  // Bound the generic decoder before allocation; unlike a full editing host we only consume previews.
  validateNativeRenderBounds(bytes);
  const data = await (await getRuntime()).decode(bytes),
    positions: number[] = [],
    indices: number[] = [],
    normals: number[] = [],
    tangents: number[] = [],
    colors: number[] = [],
    uvSets: number[][] = [[], [], [], []],
    weights: number[] = [],
    joints: number[] = [],
    batches: MeshBatch[] = [];
  // Region buffers are shared across material passes by the supplied decoder.
  const shared = new Map<Float32Array, { first: number; count: number }>();
  for (const m of data.meshes) {
    let range = shared.get(m.positions);
    if (!range) {
      const first = positions.length / 3,
        n = m.positions.length / 3;
      if (first + n > 500000) throw new Error("M3_NATIVE_VERTEX_BUDGET");
      for (const x of m.positions) positions.push(x);
      for (let v = 0; v < n; v++) {
        normals.push(...Array.from(m.normals?.subarray(v * 3, v * 3 + 3) ?? [0, 0, 1]));
        tangents.push(...Array.from(m.tangents?.subarray(v * 4, v * 4 + 4) ?? [1, 0, 0, 1]));
        colors.push(...Array.from(m.colors?.subarray(v * 4, v * 4 + 4) ?? [1, 1, 1, 1]));
        for (let u = 0; u < 4; u++) {
          const arr = [m.uvs, m.uvs1, m.uvs2, m.uvs3][u] ?? m.uvs;
          uvSets[u].push(...Array.from(arr?.subarray(v * 2, v * 2 + 2) ?? [0, 0]));
        }
        for (let c = 0; c < 4; c++) {
          const w = m.boneWeights?.[v * 4 + c] ?? 0,
            j = m.boneIndices?.[v * 4 + c] ?? 0;
          if (w && j >= mesh.bones.length) throw new Error("M3_NATIVE_SKIN_JOINT");
          weights.push(w);
          joints.push(j);
        }
      }
      range = { first, count: n };
      shared.set(m.positions, range);
    }
    const start = indices.length;
    for (const i of m.indices) {
      if (i >= range.count) throw new Error("M3_NATIVE_FACE_BOUNDS");
      indices.push(i + range.first);
    }
    batches.push({ start, count: m.indices.length, material: m.materialIndex, bone: m.batchBone });
    if (indices.length > 3000000) throw new Error("M3_NATIVE_TRIANGLE_BUDGET");
  }
  if (positions.length) {
    Object.assign(mesh, {
      positions,
      indices,
      normals,
      tangents,
      colors,
      uvSets,
      weights,
      joints,
      batches,
    });
  }
  mesh.materials = data.materials;
  mesh.effects = data.effects;
  if (data.extra) {
    Object.assign(mesh, data.extra.rig);
    mesh.materialBindings = data.extra.materialBindings;
    data.extra.boneReferences.forEach((refs, i) => {
      const bone = mesh.bones[i];
      if (!bone) return;
      for (const [property, target] of [
        ["location", bone.position],
        ["rotation", bone.rotation],
        ["scale", bone.scale],
        ["batching", bone.batching],
      ] as const) {
        const raw = refs[property];
        if (raw && target && raw.id === target.id) {
          target.rawHeaderU16 = raw.rawHeaderU16;
          target.flags = raw.flags;
        }
      }
    });
    mesh.nativeFeatures = data.extra.features;
    mesh.modelLights = data.extra.lights;
    mesh.modelCameras = data.extra.cameras;
    for (const flag of data.extra.features.unsupportedMaterialFlags)
      mesh.issues.push({ code: "M3_MATERIAL_FLAG_UNIMPLEMENTED", detail: flag });
    if (data.extra.features.videoLayers)
      mesh.issues.push({
        code: "M3_VIDEO_TIMING_PARTIAL",
        detail:
          String(data.extra.features.videoLayers) +
          " native video layers; bounded WebM preview uses clip time, exact flags/frame rate require comparison.",
      });
  }
  for (const d of [
    ...(data.metadata?.materialDiagnostics ?? []),
    ...(data.metadata?.m3EffectDiagnostics ?? []),
  ])
    mesh.issues.push({ code: d.code, detail: d.message });
  return mesh;
}

/** U8__ counts bytes, not decoded objects (KorhalSet_Close has 4,204,376 vertex bytes). */
export function validateNativeRenderBounds(bytes: Buffer) {
  if (bytes.length < 32 || bytes.length > 32 * 1024 * 1024)
    throw new Error("M3_NATIVE_BYTE_BUDGET");
  const at = bytes.readUInt32LE(4),
    count = bytes.readUInt32LE(8);
  if (count > 100000 || at + count * 16 > bytes.length) throw new Error("M3_NATIVE_INDEX_BUDGET");
  for (let i = 0; i < count; i++) {
    const p = at + i * 16,
      offset = bytes.readUInt32LE(p + 4),
      n = bytes.readUInt32LE(p + 8),
      byteArray = bytes.toString("ascii", p, p + 4) === "__8U";
    if (offset > bytes.length || (byteArray ? offset + n > bytes.length : n > 4000000))
      throw new Error("M3_NATIVE_SECTION_BUDGET");
  }
}

/** Metadata-only: no mesh expansion, texture decoding or HTML generation. */
export async function inspectNativeRig(bytes: Buffer) {
  if (bytes.length < 32 || bytes.length > 32 * 1024 * 1024) throw new Error("M3_RIG_BYTE_BUDGET");
  const at = bytes.readUInt32LE(4),
    count = bytes.readUInt32LE(8);
  if (count > 100000 || at + count * 16 > bytes.length) throw new Error("M3_RIG_INDEX_BUDGET");
  return (await getRuntime()).rig(bytes);
}

/** Header-only result. Uses all incoming STCs, independently of selected clip names. */
export async function inspectNativeAnimationHeaders(bytes: Buffer) {
  if (bytes.length < 32 || bytes.length > 32 * 1024 * 1024)
    throw new Error("M3_HEADER_BYTE_BUDGET");
  const at = bytes.readUInt32LE(4),
    count = bytes.readUInt32LE(8);
  if (count > 250000 || at + count * 16 > bytes.length) throw new Error("M3_HEADER_INDEX_BUDGET");
  return (await getRuntime()).headers(bytes);
}

export async function inspectNativeMaterials(bytes: Buffer) {
  validateNativeRenderBounds(bytes);
  const data = await (await getRuntime()).decode(bytes);
  return {
    materials: data.materials,
    effects: [...(data.effects?.particles ?? []), ...(data.effects?.ribbons ?? [])].map(
      (e) => e.texturePath,
    ),
    issues: [
      ...(data.metadata?.materialDiagnostics ?? []),
      ...(data.metadata?.m3EffectDiagnostics ?? []),
    ],
  };
}
