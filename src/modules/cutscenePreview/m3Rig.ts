import { readM3Clips } from "./m3Clips.js";
import { readM3Geometry } from "../assets/m3.js";
import type { AnimRef, Bone, PreviewMesh } from "./types.js";
/** Independently implemented MD34 reader. Offsets cross-checked against M3Studio
 * structures.xml (SC2Mapster format researchers credited there). No importer code copied. */
export function readM3Rig(b: Buffer, wantedNames?: string[]): Omit<PreviewMesh, "source" | "sha256"> {
  const issues: PreviewMesh["issues"] = [];
  if (b.length < 24 || b.toString("ascii", 0, 4) !== "43DM") throw new Error("M3_GEOMETRY_REQUIRES_MD34");
  const off = b.readUInt32LE(4),
    count = b.readUInt32LE(8);
  if (!count || count > 10000 || off < 24 || off + count * 16 > b.length) throw new Error("M3_INDEX_BOUNDS");
  const sections = Array.from({ length: count }, (_, i) => {
    const at = off + i * 16;
    return {
      tag: b
        .toString("ascii", at, at + 4)
        .split("")
        .reverse()
        .join(""),
      offset: b.readUInt32LE(at + 4),
      count: b.readUInt32LE(at + 8),
      version: b.readUInt32LE(at + 12),
    };
  });
  const range = (at: number, size: number) => {
    if (
      !Number.isSafeInteger(at) ||
      !Number.isSafeInteger(size) ||
      at < 0 ||
      size < 0 ||
      at + size > b.length
    )
      throw new Error("CUTSCENE_M3_BOUNDS");
  };
  const ref = (at: number, tag: string, stride: number) => {
    range(at, 12);
    const n = b.readUInt32LE(at);
    if (!n) return undefined;
    const s = sections[b.readUInt32LE(at + 4)];
    if (!s || s.tag !== tag || n > s.count) throw new Error("CUTSCENE_M3_REFERENCE: " + tag);
    range(s.offset, n * stride);
    return { ...s, count: n };
  };
  const model = ref(12, "MODL", 124)!;
  if (!model || model.count !== 1 || ![20, 21, 23, 25, 26, 28, 29, 30].includes(model.version))
    throw new Error("M3_MODEL_VERSION_UNSUPPORTED");
  const empty = b.readUInt32LE(model.offset + 100) === 0,
    g = empty
      ? { positions: [], indices: [], vertexCount: 0, stride: 0, bounds: { min: [0, 0, 0], max: [0, 0, 0] } }
      : readM3Geometry(b),
    boneSection = ref(model.offset + 80, "BONE", 160);
  if (boneSection && (boneSection.version !== 1 || boneSection.count > 1024))
    throw new Error("CUTSCENE_M3_BONES_UNSUPPORTED");
  const floats = (at: number, n: number) => {
    range(at, n * 4);
    return Array.from({ length: n }, (_, i) => {
      const v = b.readFloatLE(at + i * 4);
      if (!Number.isFinite(v) || Math.abs(v) > 1e9) throw new Error("CUTSCENE_M3_FLOAT");
      return v;
    });
  };
  const string = (at: number) => {
    const s = ref(at, "CHAR", 1);
    if (!s) return "";
    if (s.count > 4096) throw new Error("CUTSCENE_M3_STRING_BUDGET");
    return b.toString("utf8", s.offset, s.offset + s.count).replace(/\0.*$/s, "");
  };
  const animRef = (at: number, n: number): AnimRef => {
    const rawHeaderU16 = b.readUInt16LE(at),
      flags = b.readUInt16LE(at + 2),
      effectiveFlags = flags | (rawHeaderU16 === 0 ? 0x10 : 0);
    return {
      interpolation: rawHeaderU16,
      rawHeaderU16,
      flags,
      effectiveFlags,
      effectiveInterpolation: effectiveFlags & 0x10 ? 0 : 1,
      id: b.readUInt32LE(at + 4),
      value: floats(at + 8, n),
    };
  };
  const bones: Bone[] = Array.from({ length: boneSection?.count ?? 0 }, (_, i) => {
    const at = boneSection!.offset + i * 160,
      parent = b.readInt16LE(at + 20);
    if (parent >= boneSection!.count || parent < -1 || parent === i)
      throw new Error("CUTSCENE_M3_BONE_PARENT");
    return {
      name: string(at + 4),
      flags: b.readUInt32LE(at + 16),
      parent,
      position: animRef(at + 24, 3),
      rotation: animRef(at + 60, 4),
      scale: animRef(at + 104, 3),
      batching: {
        interpolation: 0,
        rawHeaderU16: b.readUInt16LE(at + 140),
        flags: b.readUInt16LE(at + 142),
        id: b.readUInt32LE(at + 144),
        value: [b.readUInt32LE(at + 148)],
      },
    };
  });
  const bind = sections.find((s) => s.tag === "IREF");
  if (!empty && bones.length && (!bind || bind.version !== 0 || bind.count < bones.length))
    throw new Error("CUTSCENE_M3_BIND_MISSING");
  const inverseBind = bones.map((_, i) =>
    bind ? floats(bind.offset + i * 64, 16) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  );
  if (empty) {
    const emptyDiv = ref(model.offset + 112, "DIV_", 52);
    if (emptyDiv && (b.readUInt32LE(emptyDiv.offset) !== 0 || b.readUInt32LE(emptyDiv.offset + 12) !== 0))
      throw new Error("M3_EMPTY_GEOMETRY_REFERENCE_CONFLICT");
    return {
      positions: [],
      indices: [],
      weights: [],
      joints: [],
      bones,
      inverseBind,
      clips: readM3Clips(b, wantedNames, true),
      bounds: g.bounds,
      issues,
      pose: "native-bind-geometry",
    };
  }
  const verts = ref(model.offset + 100, "U8__", 1)!,
    div = ref(model.offset + 112, "DIV_", 52)!,
    regs = ref(div.offset + 12, "REGN", 1)!,
    lookup = ref(model.offset + 124, "U16_", 2),
    regSize = ({ 2: 28, 3: 36, 4: 40, 5: 48 } as Record<number, number>)[regs.version];
  range(regs.offset, regs.count * regSize);
  const weights = new Array(g.vertexCount * 4).fill(0) as number[],
    joints = new Array(g.vertexCount * 4).fill(-1) as number[];
  for (let i = 0; i < regs.count; i++) {
    const at = regs.offset + i * regSize,
      old = regs.version === 2,
      first = old ? b.readUInt16LE(at + 4) : b.readUInt32LE(at + 8),
      n = old ? b.readUInt16LE(at + 6) : b.readUInt32LE(at + 12),
      firstLookup = b.readUInt16LE(at + (old ? 18 : 26)),
      lookupCount = b.readUInt16LE(at + (old ? 20 : 28));
    if (first + n > g.vertexCount) throw new Error("CUTSCENE_M3_SKIN_REGION");
    for (let v = first; v < first + n; v++)
      for (let c = 0; c < 4; c++) {
        const weight = b[verts.offset + v * g.stride + 12 + c],
          local = b[verts.offset + v * g.stride + 16 + c];
        if (!weight) continue;
        if (!lookup || local >= lookupCount || firstLookup + local >= lookup.count)
          throw new Error("CUTSCENE_M3_SKIN_LOOKUP");
        const joint = b.readUInt16LE(lookup.offset + (firstLookup + local) * 2);
        if (joint >= bones.length) throw new Error("CUTSCENE_M3_SKIN_BONE");
        weights[v * 4 + c] = weight / 255;
        joints[v * 4 + c] = joint;
      }
  }
  if (div.count > 1)
    issues.push({
      code: "FIRST_MESH_DIVISION_ONLY",
      detail: "Only the first native mesh division is rendered.",
    });
  if (
    bones.some((b) =>
      [b.position, b.rotation, b.scale].some((r) => r.interpolation !== 0 && r.interpolation !== 1),
    )
  )
    issues.push({
      code: "BONE_INTERPOLATION_UNSUPPORTED",
      detail: "Unknown animation header interpolation keeps default values.",
    });
  const clips = readM3Clips(b, wantedNames, true);
  if (bones.some((b) => b.parent >= 0 && (b.flags & 7) !== 0))
    issues.push({
      code: "BONE_INHERITANCE_FLAGS_UNVERIFIED",
      detail:
        "Nonzero low inheritance bits use ordinary parent transforms; exact native mapping remains unverified. Blender exporters and installed ordinary rigs use zero.",
    });
  return {
    positions: g.positions,
    indices: g.indices,
    weights,
    joints,
    bones,
    inverseBind,
    clips,
    bounds: g.bounds,
    issues,
    pose: "native-bind-geometry",
  };
}
