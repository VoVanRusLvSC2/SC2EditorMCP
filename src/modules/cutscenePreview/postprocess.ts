import type {PreviewLighting,SceneCamera} from './types.js';
import {createGlobalToneMath} from '../lighting/tone.js';
import {createGlobalColorizationMath} from '../lighting/colorization.js';
/** Bounded preview frame graph. Uses SC2 controls; Source-derived SC2 tone operators; full DOF/AO pass selection remains unverified. */
export function createPostprocess(gl:WebGL2RenderingContext,tone:ReturnType<typeof createGlobalToneMath>=createGlobalToneMath(),colorMath:ReturnType<typeof createGlobalColorizationMath>=createGlobalColorizationMath()){
 const vertex=`#version 300 es
precision highp float;out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
 const fragment=`#version 300 es
precision highp float;in vec2 uv;out vec4 color;uniform sampler2D image,depthImage,bloomImage;uniform float displayGain;uniform vec2 pixel,axis,clips;uniform vec4 hdr,optics,ao;uniform int stage,toneOperator;uniform vec2 toneControls;
 float depthAt(vec2 p){float d=texture(depthImage,p).r*2.-1.;return 2.*clips.x*clips.y/max(1e-6,clips.y+clips.x-d*(clips.y-clips.x));}
 ${tone.shader()}
 ${colorMath.shader()}
 void main(){vec3 c=texture(image,uv).rgb;if(stage==1){vec3 b=vec3(0.);float weight=0.;for(int i=-4;i<=4;i++){float w=exp(-float(i*i)/8.);vec3 t=texture(image,uv+axis*float(i)).rgb;t*=max(0.,max(max(t.r,t.g),t.b)-hdr.y)/max(.0001,max(max(t.r,t.g),t.b));b+=t*w;weight+=w;}color=vec4(b/weight,1.);return;}if(stage==2){vec3 b=vec3(0.);float weight=0.;for(int i=-4;i<=4;i++){float w=exp(-float(i*i)/8.);b+=texture(image,uv+axis*float(i)).rgb*w;weight+=w;}color=vec4(b/weight,1.);return;}
 float z=depthAt(uv);if(optics.w>0.){float radius=clamp(abs(z-optics.x)/max(z,.01)/max(optics.y,.1)*optics.z,0.,optics.z);vec3 sum=c;for(int i=0;i<8;i++){float a=float(i)*.785398;sum+=texture(image,uv+vec2(cos(a),sin(a))*pixel*radius).rgb;}c=sum/9.;}
 // Reduce distant subpixel self-occlusion on smoothly varying surfaces.
 if(ao.w>0.&&z<clips.y*.99){
  float projected=ao.x/max(z,.01)/pixel.y;
  float radius=clamp(projected,1.,24.);
  float occ=0.;
  for(int i=0;i<4;i++){
   float a=float(i)*.785398;
   vec2 stepUV=vec2(cos(a),sin(a))*pixel*radius;
   float left=z-depthAt(uv-stepUV),right=z-depthAt(uv+stepUV);
   float slope=min(abs(left),abs(right));
   vec2 delta=vec2(left,right);
   vec2 weight=exp(-abs(delta)/max(.001,ao.x));
   float bias=max(ao.y,slope+.001);
   occ+=dot(smoothstep(vec2(bias),vec2(bias+.25*ao.x),delta),weight);
  }
  c*=clamp(1.-smoothstep(1.,3.,projected)*occ/8.*ao.z,.2,1.);
 }
 c+=texture(bloomImage,uv).rgb*hdr.z;float luma=dot(c,vec3(.35,.5,.125));if(luma>0.){if(toneControls.y>0.&&toneOperator!=0)c=mix(c,vec3(luma),clamp((luma-1.5)/luma,0.,1.));c=globalTone(luma,toneOperator,hdr.x,toneControls.x,hdr.w)*c/luma;}else c=vec3(0.);
 c=previewColorMap(c);color=vec4(clamp(c*displayGain,0.,1.),1.);}`;
 const compile=(type:number,text:string)=>{const s=gl.createShader(type)!;gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('POSTPROCESS_SHADER: '+gl.getShaderInfoLog(s));return s;},program=gl.createProgram()!;for(const [type,text]of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]as const){const s=compile(type,text);gl.attachShader(program,s);gl.deleteShader(s);}gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('POSTPROCESS_LINK');const uniforms=new Map<string,WebGLUniformLocation|null>(),location=(name:string)=>{if(!uniforms.has(name))uniforms.set(name,gl.getUniformLocation(program,name));return uniforms.get(name)!;};
 const floatColor=!!gl.getExtension('EXT_color_buffer_float');let width=0,height=0;type Target={framebuffer:WebGLFramebuffer;color:WebGLTexture;depth?:WebGLTexture;width:number;height:number};let scene:Target|undefined,a:Target|undefined,b:Target|undefined;
 const colorTexture=gl.createTexture()!;let colorKey:string|undefined;
 // A complete placeholder keeps unknown-source previews valid even with the
 // active3D sampler disabled. Linear/clamp is explicitly a preview policy.
 gl.activeTexture(gl.TEXTURE0+3);gl.bindSampler(3,null);gl.bindTexture(gl.TEXTURE_3D,colorTexture);gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_3D,param,gl.LINEAR);for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,param,gl.CLAMP_TO_EDGE);
 function target(w:number,h:number,depth=false):Target{const texture=gl.createTexture()!,framebuffer=gl.createFramebuffer()!;gl.bindTexture(gl.TEXTURE_2D,texture);gl.texImage2D(gl.TEXTURE_2D,0,floatColor?gl.RGBA16F:gl.RGBA8,w,h,0,gl.RGBA,floatColor?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);let d:WebGLTexture|undefined;if(depth){d=gl.createTexture()!;gl.bindTexture(gl.TEXTURE_2D,d);gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,w,h,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,d,0);}if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('POSTPROCESS_FRAMEBUFFER');return {framebuffer,color:texture,depth:d,width:w,height:h};}
 function remove(t:Target|undefined){if(t){gl.deleteFramebuffer(t.framebuffer);gl.deleteTexture(t.color);if(t.depth)gl.deleteTexture(t.depth);}}
 function begin(w:number,h:number){if(w>1920||h>1080)throw new Error('POSTPROCESS_PIXEL_BUDGET');if(width!==w||height!==h){remove(scene);remove(a);remove(b);width=w;height=h;scene=target(w,h,true);a=target(Math.max(1,Math.ceil(w/4)),Math.max(1,Math.ceil(h/4)));b=target(a.width,a.height);}gl.bindFramebuffer(gl.FRAMEBUFFER,scene!.framebuffer);}
 function finish(light:PreviewLighting,camera:SceneCamera,displayGain=1):{passes:number;floatColor:boolean;colorization?:{enabled:boolean;diagnostic?:string}}{const p=light.parameters??{},controls=tone.controls(light),mapping=colorMath.prepare(light),o=camera.optics??{},uniform=(name:string,values:number[])=>{const l=location(name);if(values.length===2)gl.uniform2fv(l,new Float32Array(values));else gl.uniform4fv(l,new Float32Array(values));},bind=(unit:number,texture:WebGLTexture)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);};gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.depthMask(false);gl.useProgram(program);gl.uniform1f(location('displayGain'),displayGain);uniform('hdr',[controls.exposure,p.HDRBloomThreshold??1.5,p.HDRBloomMultiplier??.15,controls.whitePoint]);uniform('clips',[camera.near,camera.far]);uniform('toneControls',[controls.contrast,controls.whiteShift?1:0]);gl.uniform1i(location('toneOperator'),controls.operator);uniform('optics',[o.focalDepth??Math.hypot(...camera.eye.map((n,i)=>n-camera.target[i])),o.fstop??4,Math.min(24,o.maxcoc??0),o.depthOfField??((o.maxcoc??0)>0?1:0)]);uniform('ao',[p.AOOcclusionRadius??0,p.AONoOcclusion??.02,p.AOOcclusionPower??1,(p.AOOcclusionRadius??0)>0?1:0]);
 gl.activeTexture(gl.TEXTURE0+3);gl.bindSampler(3,null);gl.bindTexture(gl.TEXTURE_3D,colorTexture);gl.uniform1i(location('colorMap'),3);gl.uniform1i(location('colorMapEnabled'),mapping.enabled?1:0);
 if(mapping.lut&&mapping.lut.key!==colorKey){gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,16,16,16,0,gl.RGBA,gl.UNSIGNED_BYTE,mapping.lut.data);colorKey=mapping.lut.key;}
 bind(1,scene!.depth!);gl.uniform1i(location('image'),0);gl.uniform1i(location('depthImage'),1);gl.uniform1i(location('bloomImage'),2);
 const pass=(stage:number,input:WebGLTexture,out:Target|undefined,axis:number[])=>{gl.bindFramebuffer(gl.FRAMEBUFFER,out?.framebuffer??null);gl.viewport(0,0,out?.width??width,out?.height??height);bind(0,input);uniform('axis',axis);uniform('pixel',[1/width,1/height]);gl.uniform1i(location('stage'),stage);gl.drawArrays(gl.TRIANGLES,0,3);};bind(2,scene!.color);pass(1,scene!.color,a,[1/a!.width,0]);pass(2,a!.color,b,[0,1/b!.height]);bind(2,b!.color);pass(0,scene!.color,undefined,[0,0]);gl.depthMask(true);return {passes:3,floatColor,colorization:{enabled:mapping.enabled,diagnostic:mapping.diagnostic}};}
 return {begin,finish,dispose:()=>{remove(scene);remove(a);remove(b);gl.deleteTexture(colorTexture);gl.deleteProgram(program);}};
}
