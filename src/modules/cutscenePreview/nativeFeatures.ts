import type { NativeFeatures, SurfaceMaterial, ModelLight, ModelCamera } from "./types.js";
export interface NativeSectionReader {
  getSectionByReference: (ref: unknown) => { content: unknown[] } | null | undefined;
}
/** Extra native data the supplied surface converter does not carry to RenderModel. */
export function attachNativeFeatures(
  root: Record<string, unknown>,
  sections: NativeSectionReader,
  materials: SurfaceMaterial[],
  lights: ModelLight[],
  cameras: ModelCamera[],
  restoreLayer?: (
    raw: Record<string, unknown>,
    field: string,
    slot: string,
  ) => NonNullable<SurfaceMaterial["standard"]>["layers"][string],
) {
  const list = (ref: unknown) =>
    (sections.getSectionByReference(ref)?.content as Record<string, unknown>[]) ?? [];
  const standards = list(root.materials_standard),
    refs = list(root.material_references),
    features: NativeFeatures = {
      rttLayers: [],
      videoLayers: 0,
      unfoggedMaterials: [],
      unsupportedMaterialFlags: [],
    };
  const slots: Record<string, string> = {
    layer_diff: "diffuse",
    layer_decal: "decal",
    layer_spec: "specular",
    layer_gloss: "gloss",
    layer_emis1: "emissive1",
    layer_emis2: "emissive2",
    layer_envi: "envi",
    layer_envi_mask: "enviMask",
    layer_alpha1: "alpha1",
    layer_alpha2: "alpha2",
    layer_norm: "normal",
    layer_height: "height",
    layer_light: "lightMap",
    layer_ao: "ao",
    layer_norm_blend1: "normalBlend1",
    layer_norm_blend2: "normalBlend2",
    layer_norm_blend1_mask: "normalBlend1Mask",
    layer_norm_blend2_mask: "normalBlend2Mask",
  };
  function apply(
    standard: NonNullable<SurfaceMaterial["standard"]>,
    raw: Record<string, unknown>,
    material: number,
  ) {
    const flags = Number(raw.flags ?? 0);
    standard.unfogged = Boolean(flags & 4);
    if (standard.unfogged) features.unfoggedMaterials.push(material);
    for (const [bit, name] of [
      [0x100, "depth-prepass"],
      [0x2000, "depth-fog"],
      [0x8000, "transparent-depth-effects"],
    ] as const)
      if (flags & bit) features.unsupportedMaterialFlags.push(material + ":" + name);
    for (const [field, slot] of Object.entries(slots)) {
      const layer = list(raw[field])[0];
      if (!layer) continue;
      if (Number(layer.flags ?? 0) & 0x200) features.videoLayers++;
      const channel = Number(layer.video_channel ?? -1);
      if (channel < 0) continue;
      if (channel > 6 || !Number.isInteger(channel)) {
        features.unsupportedMaterialFlags.push(material + ":invalid-rtt-channel");
        continue;
      }
      features.rttLayers.push({ material, slot, channel });
      let converted = standard.layers[slot];
      if (!converted && restoreLayer) {
        converted = restoreLayer(raw, field, slot);
        if (converted) standard.layers[slot] = converted;
      }
      if (converted) {
        converted.rttChannel = channel;
        converted.texturePath = "rtt://" + channel;
        delete converted.constantColor;
      } else features.unsupportedMaterialFlags.push(material + ":rtt-layer-conversion-missing:" + slot);
    }
  }
  materials.forEach((m, index) => {
    const ref = refs[index];
    if (Number(ref?.type) === 1 && m.standard) {
      const raw = standards[Number(ref.material_index)];
      if (raw) apply(m.standard, raw, index);
    }
    if (Number(ref?.type) === 3 && m.composite) {
      const composites = list(root.materials_composite),
        cmp = composites[Number(ref.material_index)];
      const passes = cmp ? list(cmp.sections) : [];
      if (passes.length !== m.composite.passes.length) {
        features.unsupportedMaterialFlags.push(index + ":composite-native-map-ambiguous");
        return;
      }
      for (let i = 0; i < m.composite.passes.length; i++) {
        const child = refs[Number(passes[i]?.material_reference_index)],
          raw = Number(child?.type) === 1 ? standards[Number(child.material_index)] : undefined;
        if (raw) apply(m.composite.passes[i].material, raw, index);
      }
    }
  });
  const scalar = (raw: unknown, def = 0) => {
    if (typeof raw === "number") return raw;
    const value = (raw as { default?: unknown } | undefined)?.default;
    return typeof value === "number" && Number.isFinite(value) ? value : def;
  };
  const rawLights = list(root.lights);
  lights = lights.map((l, i) => ({
    ...l,
    attenuationFar: scalar(rawLights[i]?.attenuation_far, l.attenuationFar),
  }));
  return { features, lights, cameras };
}
