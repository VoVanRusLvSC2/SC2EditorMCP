import { environmentIrradiance } from "./environmentMap.js";
import { resolveLookAtStyles } from "./lookAtStyles.js";
import { resolvePreviewLighting } from "./lighting.js";
import { safeCascPath } from "../../core/formats/cascPath.js";

import type { CutscenePreviewRequest, MediaReader, PreviewResources } from "./previewResources.js";
export async function preparePreviewEnvironment(
  scene: PreviewResources["scene"],
  request: CutscenePreviewRequest,
  gameUiTexts: string[],
  lightTexts: string[],
  readMedia: MediaReader,
) {
  for (const a of scene.actors) {
    const mesh = a.model ? scene.models[a.model] : undefined;
    for (const c of mesh?.modelCameras ?? [])
      scene.cameras.push({
        id: "m3:" + a.id + ":" + c.index,
        name: a.name + " / " + c.name,
        eye: [0, 0, 0],
        target: [0, 1, 0],
        roll: 0,
        fov: (c.fieldOfView * 180) / Math.PI,
        vertical: c.useVerticalFov,
        near: Math.max(0.001, c.nearClip),
        far: Math.max(1, c.farClip),
        curves: [],
        rigObject: a.id,
        rigCamera: c.index,
        rigBone: c.boneIndex,
      });
    for (const r of mesh?.nativeFeatures?.rttLayers ?? [])
      if (!scene.rtt?.some((x) => x.channel === r.channel))
        scene.issues.push({
          code: "RTT_CHANNEL_UNBOUND",
          object: a.id,
          detail: String(r.channel),
        });
  }
  if (
    (scene.lights?.length ?? 0) +
      Object.values(scene.models).reduce((n, m) => n + (m.modelLights?.length ?? 0), 0) >
    8
  )
    scene.issues.push({
      code: "LOCAL_LIGHT_BUDGET",
      detail:
        "GPU selects up to 32 active lights by intensity/range relative to camera (8 on limited uniform hardware); clustered/native engine lighting remains unvalidated.",
    });
  for (const r of scene.rtt ?? [])
    if (scene.cameras.some((c) => c.id === r.object && !c.rigObject))
      scene.issues.push({
        code: "RTT_CAMERA_NODE_PREVIEW_EXTENSION",
        detail:
          "Native SC2 RTT requires an embedded M3 camera; direct camera nodes are a preview-only convenience.",
      });
  for (const r of scene.rtt ?? [])
    if (
      !scene.cameras.some(
        (c) => c.id === r.object || (c.rigObject === r.object && c.rigCamera === r.cameraIndex),
      )
    )
      scene.issues.push({
        code: "RTT_CAMERA_UNRESOLVED",
        detail: r.object + ":" + r.cameraIndex,
      });
  scene.postprocess = request.postprocess ?? true;
  if (request.displayGain !== undefined) {
    const gain = request.displayGain;
    if (!scene.postprocess || !Number.isFinite(gain) || gain < 0.25 || gain > 4)
      throw new Error("displayGain requires postprocessing and a finite multiplier from 0.25 to 4");
    scene.displayGain = gain;
  } else delete scene.displayGain;
  const reflection = request.reflectionStrength ?? 0;
  if (!Number.isFinite(reflection) || reflection < 0 || reflection > 1 || (reflection > 0 && !scene.postprocess))
    throw new Error("reflectionStrength requires WebGL postprocessing and a finite multiplier from 0 to 1");
  if (reflection) scene.reflectionStrength = reflection;
  else delete scene.reflectionStrength;
  scene.lookAtTypes = resolveLookAtStyles(gameUiTexts);
  const level=request.lightQuality;
  if(level!==undefined){
    const allowed=(item:{minimumLightLevel?:number;maximumLightLevel?:number})=>
      level>=(item.minimumLightLevel??0)&&level<=(item.maximumLightLevel??4);
    const previous=(scene.lights?.length??0)+(scene.activeLights?.length??0);
    scene.lights=scene.lights?.filter(allowed);
    scene.activeLights=scene.activeLights?.filter(allowed);
    const skipped=previous-(scene.lights?.length??0)-(scene.activeLights?.length??0);
    if(skipped)scene.issues.push({code:"LIGHT_QUALITY_FILTERED",detail:String(skipped)});
  }
  scene.lighting = resolvePreviewLighting(lightTexts, request.lightPreset ?? "DefaultLight",0,level);
  if (!scene.lighting.found)
    scene.issues.push({ code: "LIGHT_PRESET_FALLBACK", detail: scene.lighting.requested ?? "" });
  scene.lightPresets = {};
  for (const event of scene.activeLights ?? [])
    if (event.preset)
      scene.lightPresets[event.preset + "#" + event.index] = resolvePreviewLighting(
        lightTexts,
        event.preset,
        event.index,level,
      );
  for(const light of [scene.lighting,...Object.values(scene.lightPresets)]){
    if(light.selection?.empty)scene.issues.push({code:"LIGHT_PRESET_EMPTY",detail:light.preset});
    else if(light!==scene.lighting&&!light.found)scene.issues.push({code:"LIGHT_PRESET_FALLBACK",detail:light.requested??""});
  }
  const environments = new Map<string, number[][]>(),
    ambientCubes = new Map<
      string,
      NonNullable<import("../lighting/types.js").GlobalLighting["environmentCube"]>
    >();
  for (const light of [
    scene.lighting,
    ...Object.values(scene.lightPresets),
    ...(scene.environmentLights ?? []),
  ])
    if (light.environmentMap) {
      const logical = safeCascPath(light.environmentMap);
      let sh = environments.get(logical);
      if (!sh) {
        const data = await readMedia(logical);
        if (data)
          try {
            sh = environmentIrradiance(data.bytes);
            environments.set(logical, sh);
            const { decodeAmbientCube } = await import("../lighting/cube.js");
            ambientCubes.set(logical, decodeAmbientCube(data.bytes));
          } catch (e) {
            scene.issues.push({
              code: "ENVIRONMENT_MAP_UNSUPPORTED",
              detail: logical + ": " + String(e),
            });
          }
        else scene.issues.push({ code: "ENVIRONMENT_MAP_MISSING", detail: logical });
      }
      light.environmentSH = sh;
      light.environmentCube = ambientCubes.get(logical);
    }
}
