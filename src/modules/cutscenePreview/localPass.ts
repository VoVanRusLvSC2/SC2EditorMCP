import type { createEnvironmentKernel } from "./environment.js";
import type { createLightingKernel } from "./lighting.js";
import type { createPreviewKernel } from "./kernel.js";
import type { PreviewMesh } from "./types.js";

type Lamp = ReturnType<ReturnType<typeof createEnvironmentKernel>["lights"]>[number];
type Actor = ReturnType<ReturnType<typeof createPreviewKernel>["sample"]>["actors"][number];
interface BufferSet {
  vao: WebGLVertexArrayObject;
  index: WebGLBuffer;
}
interface Palette {
  palette: WebGLTexture;
  paletteData: Float32Array;
  lastPose?: unknown;
}

// The viewer embeds this factory. No captured runtime imports.
export function createLocalPass(
  gl: WebGL2RenderingContext,
  math: ReturnType<typeof createLightingKernel>,
  limit: number,
  link: (vs: string, fs: string) => WebGLProgram,
  resource: (mesh: PreviewMesh) => BufferSet,
  actorPalette: (mesh: PreviewMesh, id: string) => Palette,
  bindTexture: (unit: number, t: WebGLTexture) => void,
  unit: number,
  enabled: boolean,
) {
  function prepare(lights: Lamp[]) {
    let skippedSpotLights = 0,
      skippedRadialLights = 0;
    const validLights = lights.flatMap((light) => {
      const spot = light.type === 2 ? math.spotParameters(light.hotspot, light.falloff) : undefined,
        radial = math.pointParameters(light.near, light.range);
      if (light.type === 2 && !spot) {
        skippedSpotLights++;
        return [];
      }
      if (!radial) {
        skippedRadialLights++;
        return [];
      }
      return [{ ...light, spot, radial }];
    });
    const localLights = validLights.slice(0, limit);
    const vectors = () => new Array<number>(limit * 4).fill(0);
    const localPosition = vectors(),
      localDirection = vectors(),
      localColor = vectors(),
      localSpecular = vectors(),
      localOptions = vectors();
    localLights.forEach((l, i) => {
      localPosition.splice(i * 4, 4, ...l.position, l.type);
      localDirection.splice(i * 4, 4, ...l.direction, l.spot?.hotspotMultiplier ?? 0);
      localColor.splice(i * 4, 4, ...l.color, l.radial.range);
      localSpecular.splice(i * 4, 4, ...l.specular, 0);
      localOptions.splice(
        i * 4,
        4,
        l.radial.multiplier,
        l.spot?.bias ?? 0,
        l.spot?.scale ?? 0,
        Number(l.opaque) + Number(l.transparent) * 2,
      );
    });
    const casters = localLights.filter(
      (l) =>
        l.shadowCasting &&
        l.type !== 0 &&
        l.range > 0 &&
        [...l.color, ...l.specular].some((x) => x > 0),
    );
    return {
      localPosition,
      localDirection,
      localColor,
      localSpecular,
      localOptions,
      skippedSpotLights,
      skippedRadialLights,
      localLights,
      validLights,
      casters,
    };
  }
  const size = 512;
  const maxShadows = 8;
  function createDepth() {
    const p = link(
      `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=3) in vec4 weights;
layout(location=4) in vec4 joints;
uniform mat4 world;
uniform bool animated;
uniform sampler2D palette;
uniform vec3 origin;
uniform int face;
uniform float span;
out vec3 delta;
mat4 bone(float j){
 int y=int(j);
 return mat4(texelFetch(palette,ivec2(0,y),0),texelFetch(palette,ivec2(1,y),0),texelFetch(palette,ivec2(2,y),0),texelFetch(palette,ivec2(3,y),0));
}
void main(){
 float total=dot(weights,vec4(1.));
 mat4 skin=mat4(1.);
 if(animated && total>0.)skin=(bone(joints.x)*weights.x+bone(joints.y)*weights.y+bone(joints.z)*weights.z+bone(joints.w)*weights.w)/total;
 delta=(world*skin*vec4(position,1.)).xyz-origin;
 vec3 v=delta/span;
 vec3 d=face==0?vec3(-v.z,-v.y,v.x):face==1?vec3(v.z,-v.y,-v.x):
  face==2?vec3(v.x,v.z,v.y):face==3?vec3(v.x,-v.z,-v.y):
  face==4?vec3(v.x,-v.y,v.z):vec3(-v.x,-v.y,-v.z);
 float nearPlane=0.0002;
 gl_Position=vec4(d.xy,((1.+nearPlane)*d.z-2.*nearPlane)/(1.-nearPlane),d.z);
}`,
      `#version 300 es
precision highp float;
in vec3 delta;
uniform float span;
void main(){gl_FragDepth=length(delta)/span;}`,
    );
    const loc = (name: string) => gl.getUniformLocation(p, name);
    return {
      p,
      tex: null as WebGLTexture | null,
      fbo: gl.createFramebuffer()!,
      capacity: -1,
      world: loc("world"),
      face: loc("face"),
      origin: loc("origin"),
      span: loc("span"),
      animated: loc("animated"),
    };
  }
  let depth: ReturnType<typeof createDepth> | undefined;
  function render(lamps: ReturnType<typeof prepare>, actors: Actor[], solo?: string) {
    const result = { index: -1, indices: [] as number[], draws: 0, bytes: 0, uploads: 0 };
    if (!enabled) return result;
    const count = Math.min(maxShadows, lamps.casters.length);
    depth ??= createDepth();
    const d = depth;
    const previous = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + unit);
    try {
      if (count > d.capacity) {
        if (d.tex) gl.deleteTexture(d.tex);
        d.tex = gl.createTexture();
        d.capacity = count;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.tex);
        // Keep a complete sampler even before the first active shadow.
        const side = count ? size : 1;
        gl.texStorage3D(
          gl.TEXTURE_2D_ARRAY,
          1,
          gl.DEPTH_COMPONENT24,
          side,
          side,
          Math.max(1, count * 6),
        );
        for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
          gl.texParameteri(gl.TEXTURE_2D_ARRAY, axis, gl.CLAMP_TO_EDGE);
        for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
          gl.texParameteri(gl.TEXTURE_2D_ARRAY, filter, gl.NEAREST);
      } else gl.bindTexture(gl.TEXTURE_2D_ARRAY, d.tex);
    } finally {
      gl.activeTexture(previous);
    }
    result.bytes = d.capacity ? d.capacity * 6 * size * size * 4 : 4;
    for (let i = 3; i < lamps.localSpecular.length; i += 4) lamps.localSpecular[i] = 0;
    if (!count) return result;
    const saved = gl.getParameter(gl.FRAMEBUFFER_BINDING),
      viewport = gl.getParameter(gl.VIEWPORT);
    const items = actors.flatMap((entry) => {
      const mesh = entry.mesh;
      if (
        !mesh ||
        !entry.pose ||
        !entry.visible ||
        entry.opacity < 0.995 ||
        (solo && entry.actor.id !== solo)
      )
        return [];
      const batches = (
        mesh.batches ?? [{ start: 0, count: mesh.indices.length, material: -1 }]
      ).filter((batch, i) => {
        const mat = mesh.materials?.[batch.material]?.standard;
        return entry.pose!.batchVisibility[i] !== false && !mat?.blendMode && !mat?.unshaded;
      });
      if (!batches.length) return [];
      const buffer = resource(mesh),
        pal = actorPalette(mesh, entry.actor.id);
      if (pal.lastPose !== entry.pose) {
        entry.pose.matrices.forEach((m, i) => pal.paletteData.set(m, i * 16));
        bindTexture(0, pal.palette);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          4,
          Math.max(1, mesh.bones.length),
          gl.RGBA,
          gl.FLOAT,
          pal.paletteData,
        );
        result.uploads += pal.paletteData.byteLength;
        pal.lastPose = entry.pose;
      }
      return [{ entry, buffer, pal, batches }];
    });
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      gl.viewport(0, 0, size, size);
      gl.useProgram(d.p);
      for (let slot = 0; slot < count; slot++) {
        const light = lamps.casters[slot];
        gl.uniform3fv(d.origin, light.position);
        gl.uniform1f(d.span, light.radial.range);
        for (let f = 0; f < 6; f++) {
          gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, d.tex, 0, slot * 6 + f);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return result;
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.uniform1i(d.face, f);
          for (const { entry, buffer, pal, batches } of items) {
            gl.bindVertexArray(buffer.vao);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer.index);
            bindTexture(0, pal.palette);
            gl.uniformMatrix4fv(d.world, false, entry.matrix);
            gl.uniform1i(d.animated, entry.pose?.clip ? 1 : 0);
            for (const b of batches) {
              gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, b.start * 4);
              result.draws++;
            }
          }
        }
        const index = lamps.localLights.indexOf(light);
        if (slot === 0) result.index = index;
        result.indices.push(index);
        // The unused W of each incident specular vector stores a 1-based depth slot.
        lamps.localSpecular[index * 4 + 3] = slot + 1;
      }
      return result;
    } finally {
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, saved);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    }
  }
  return { prepare, render };
}
