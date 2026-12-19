import { createMaterialPreviewAdapter } from "./materialPreview.js";
import { createLightingKernel } from "./lighting.js";
import sharp from "sharp";
import type { MaterialLibrary, MaterialSampleOptions } from "./materialRuntime.js";
import type { PreviewScene, StandardMaterial } from "./types.js";
let lib: Promise<MaterialLibrary> | undefined;
const cache = new Map<string, { data: Buffer; width: number; height: number }>();
let cacheBytes = 0;
export async function rasterMaterials(scene: PreviewScene) {
  const materialPreview = createMaterialPreviewAdapter(),
    lightingMath = createLightingKernel(),
    lighting = scene.lighting ?? lightingMath.fallback,
    ambient = lightingMath.ambientUniform(lighting);
  const library = await (lib ??= import(
      new URL("../../../vendor/blizzard-models/browser/material-entry.js", import.meta.url).href
    )),
    images = new Map<string, { data: Buffer; width: number; height: number }>();
  for (const [name, t] of Object.entries(scene.textures ?? {})) {
    const key = t.sha256 + "|" + t.width + "|" + t.height;
    let image = cache.get(key);
    if (!image) {
      const decoded = await sharp(Buffer.from(t.png.split(",")[1], "base64"))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      image = { data: decoded.data, width: decoded.info.width, height: decoded.info.height };
      while (cacheBytes + image.data.length > 96 * 1024 * 1024 && cache.size) {
        const first = cache.keys().next().value!;
        cacheBytes -= cache.get(first)!.data.length;
        cache.delete(first);
      }
      cache.set(key, image);
      cacheBytes += image.data.length;
    }
    images.set(name, image);
  }
  // Native MAT_.hdr_emis is a static float; the one-pass adapter merges sampled overrides before scene HDR.
  function prepare(
    standard: StandardMaterial,
    seconds: number,
    sequence: number,
    team: number[],
    options: MaterialSampleOptions = {},
    emissive: number[] = team,
    name = "",
  ) {
    standard = materialPreview.material(standard, name);
    const hdr = lightingMath.materialHDR(lighting, standard),
      propertyValues = { ...options.propertyValues, ...options.passPropertyValues?.[0] },
      rawEmis = propertyValues.emisMult ?? standard.emisMult,
      materialEmis = typeof rawEmis === "number" ? rawEmis : rawEmis.length === 1 ? rawEmis[0] : NaN,
      sampler = library.createStandardMaterialPrograms(
        { renderModel: { version: 1, standard } },
        { budget: { maxDepth: 64, maxNodes: 500000, maxBytes: 16000000 } },
      ),
      pass = sampler.sample(
        { time: seconds, sequenceTime: seconds, sequenceIndex: Math.max(0, sequence) },
        {
          teamColor: team.slice(0, 3),
          teamColorDiffuse: team.slice(0, 3),
          teamColorEmissive: emissive.slice(0, 3),
          ambient: [...ambient, 0],
          sceneLighting: true,
          normalMapFormats: new Map(
            Object.values(standard.layers)
              .filter((l) => l.texturePath)
              .map((l) => [
                l.texturePath!,
                scene.textures?.[l.texturePath!.toLowerCase().replaceAll("\\", "/")]?.format === "DXT5"
                  ? "dxt5nm"
                  : "rgb8",
              ]),
          ),
        },
        {
          propertyValues: materialPreview.shaderProperties(standard, {
            ...propertyValues,
            ...(hdr.ordinary ? { emisMult: materialEmis * hdr.emissive } : {}),
          }),
        },
      )[0];
    const layers = Object.entries(standard.layers);
    return {
      pass,
      shade: (
        uvSets: number[][],
        normal: number[],
        world: number[],
        vertexColor: number[],
        eye: number[],
      ) => {
        const texels: Record<string, number[]> = {};
        for (const [slot, l] of layers) {
          if (!l.texturePath) continue;
          const img = images.get(l.texturePath.toLowerCase().replaceAll("\\", "/"));
          if (!img) {
            texels[slot] = slot.startsWith("normal") ? [0.5, 0.5, 1, 0.5] : [1, 1, 1, 1];
            continue;
          }
          const q = uvSets[l.uvSource === 9 ? 2 : l.uvSource === 10 ? 3 : l.uvSource === 1 ? 1 : 0] ?? [0, 0],
            tiling = (pass.uniforms["u_" + slot + "UvTiling"] as number[]) ?? [1, 1],
            offset = (pass.uniforms["u_" + slot + "UvOffset"] as number[]) ?? [0, 0],
            angle = ((pass.uniforms["u_" + slot + "UvAngle"] as number[]) ?? [0, 0, 0])[2];
          let u = q[0] * tiling[0] + offset[0] - 0.5,
            v = q[1] * tiling[1] + offset[1] - 0.5;
          const a = u;
          u = a * Math.cos(angle) - v * Math.sin(angle) + 0.5;
          v = a * Math.sin(angle) + v * Math.cos(angle) + 0.5;
          const x = Math.max(
              0,
              Math.min(img.width - 1, Math.floor((l.wrapX ? ((u % 1) + 1) % 1 : u) * img.width)),
            ),
            y = Math.max(
              0,
              Math.min(img.height - 1, Math.floor((l.wrapY ? ((v % 1) + 1) % 1 : v) * img.height)),
            ),
            at = (y * img.width + x) * 4;
          texels[slot] = Array.from(img.data.subarray(at, at + 4), (x) => x / 255);
        }
        const n = Math.hypot(...normal) || 1,
          dir = world.map((v, i) => eye[i] - v),
          d = Math.hypot(...dir) || 1;
        const shaded = pass.shade({
          texels,
          normal: normal.map((v) => v / n),
          viewNormal: normal.map((v) => v / n),
          eyeToVertex: dir.map((v) => -v / d),
          viewDirection: dir.map((v) => v / d),
          lightDirection: lighting.directional[0].direction,
          sceneLighting: {
            ambientColor: ambient.map(
              (v, i) =>
                v * lightingMath.cube(lighting, normal)[i] +
                lighting.directional.slice(1).reduce(
                  (sum, l) =>
                    sum +
                    l.color[i] *
                      lightingMath.blinn(
                        normal.reduce((s, x, j) => s + (x / n) * l.direction[j], 0),
                        0,
                        0,
                        standard.doubleLambert,
                      ).diffuse,
                  0,
                ),
            ),
            lightColor: lighting.directional[0].color,
          },
          vertexColor,
        });
        if (!shaded.alphaTestPassed) return [0, 0, 0, 0];
        if (!standard.blendMode) shaded.rgba[3] = 1;
        return shaded.rgba;
      },
      blend: standard.blendMode,
    };
  }
  return { prepare };
}
