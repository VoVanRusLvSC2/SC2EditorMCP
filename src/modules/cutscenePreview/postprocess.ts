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
  uniform highp sampler2D surfaceImage;
 uniform float reflectionStrength;
 uniform vec2 tangentHalfFov;
 uniform mat4 worldToView;
 vec3 reflectVisible(vec3 source,float z){
   if(reflectionStrength<=0.||z>clips.y*.995)return source;
   vec4 layer=texture(surfaceImage,uv);
   if(layer.a<=.001)return source;
   vec3 normal=normalize(mat3(worldToView)*(layer.xyz*2.-1.));
   vec3 start=vec3((uv*2.-1.)*tangentHalfFov*z,z);
   vec3 incident=normalize(start);
   if(dot(normal,incident)>0.)normal=-normal;
   vec3 direction=reflect(incident,normal);
   float footprint=z*max(tangentHalfFov.x*pixel.x,tangentHalfFov.y*pixel.y)*2.;
   // Reject self intersections and limit traversal to visible geometry.
   float base=max(.0005,footprint);
   start+=normal*base*1.5;
   float t0=base;
   for(int i=1;i<=36;i++){
     float t=base*(1.+float(i)*(1.55+.24*float(i)));
     vec3 q=start+t*direction;
     if(q.z<=clips.x||q.z>=clips.y)break;
     vec2 st=(q.xy/q.z/tangentHalfFov+1.)*.5;
     if(any(lessThanEqual(st,vec2(0.)))||any(greaterThanEqual(st,vec2(1.))))break;
     float sceneZ=depthAt(st);
     if(q.z>=sceneZ){
       float last=t0,upper=t;
       for(int j=0;j<5;j++){
         float stepMid=(last+upper)*.5;
         q=start+direction*stepMid;
         st=(q.xy/q.z/tangentHalfFov+1.)*.5;
         if(q.z<depthAt(st))last=stepMid;
         else upper=stepMid;
       }
       q=start+direction*upper;
       st=(q.xy/q.z/tangentHalfFov+1.)*.5;
       float separation=q.z-depthAt(st);
       if(separation<0.||separation>max(4.*base,q.z*.005))break;
       float edge=1.-max(abs(2.*st.x-1.),abs(2.*st.y-1.));
       float confidence=smoothstep(.01,.12,edge)*smoothstep(3.,10.,length((uv-st)/pixel))*(1.-smoothstep(180.,370.,upper/base));
       float grazing=pow(clamp(1.+dot(normal,incident),0.,1.),5.);
       float response=mix(.28,1.,grazing)*reflectionStrength*confidence*layer.a;
       return mix(source,textureLod(image,st,0.).rgb,response);
     }
     t0=t;
   }
   return source;
 }
 uniform vec4 focusEdges;
 float blurRadius(float z){
   if(optics.w<=0.||optics.z<=0.)return 0.;
   if(focusEdges.y>focusEdges.x||focusEdges.w>focusEdges.z){
     float nearBlur=focusEdges.y>focusEdges.x ? 1.-smoothstep(focusEdges.x,focusEdges.y,z):0.;
     float farBlur=focusEdges.w>focusEdges.z ? smoothstep(focusEdges.z,focusEdges.w,z):0.;
     return max(nearBlur,farBlur)*optics.z;
   }
   return clamp(abs(z-optics.x)/max(z,.01)/max(optics.y,.1)*optics.z,0.,optics.z)*min(optics.w,1.);
 }
 vec3 focusColor(vec3 source,float z){
   if(optics.w<=0.||optics.z<=0.)return source;
   float radius=blurRadius(z);
   // Find overlapping, out-of-focus foreground at the silhouette. This is
   // needed even on a sharp background, whose own blur radius can be zero.
   float span=radius;
   for(int i=0;i<12;i++){
     float a=2.39996323*float(i),r=(.24+.064*float(i))*optics.z;
     vec2 st=uv+vec2(cos(a),sin(a))*r*pixel;
     float sampleZ=depthAt(st);
     if(sampleZ<z*.997)span=max(span,blurRadius(sampleZ));
   }
   if(span<.35)return source;
   vec3 foreground=vec3(0.),same=source,behind=vec3(0.);
   float cover=0.,surface=1.,back=0.;
   // The foreground covers a fraction of the aperture. Keep sharper objects
   // out of the distant layer, including at the boundary of the focus band.
   const int count=64;
   for(int i=0;i<count;i++){
     float a=2.39996323*float(i),r=sqrt((float(i)+.5)/float(count))*span;
     vec2 st=uv+vec2(cos(a),sin(a))*r*pixel;
     float sampleZ=depthAt(st);
     vec3 tap=textureLod(image,st,0.).rgb;
     float w=1.-smoothstep(max(0.,radius-.5),radius+.5,r);
     float sampleRadius=blurRadius(sampleZ);
     float difference=(sampleZ-z)/max(z,.01);
     float closer=smoothstep(.003,.035,-difference);
     float farther=smoothstep(.003,.035,difference);
     float incoming=closer*(1.-smoothstep(max(0.,sampleRadius-.5),sampleRadius+.5,r));
     float outgoing=farther*w;
     float weight=(1.-closer-farther)*w;
     same+=tap*weight;surface+=weight;
     foreground+=tap*incoming;cover+=incoming;
     behind+=tap*outgoing;back+=outgoing;
   }
   vec3 c=same/surface;
   bool foregroundBlur=focusEdges.y>focusEdges.x?z<focusEdges.y:z<optics.x;
   if(foregroundBlur && back>0.)c=mix(c,behind/back,clamp(back/float(count),0.,1.));
   if(cover>0.)c=mix(c,foreground/cover,clamp(cover/float(count),0.,1.));
   return c;
 }
 vec3 unprojectScene(vec2 st,float z){return vec3((st*2.-1.)*tangentHalfFov*z,z);}
 vec3 deltaAt(vec2 offset,vec3 center){
   vec3 a=unprojectScene(uv+offset,depthAt(uv+offset))-center;
   vec3 b=center-unprojectScene(uv-offset,depthAt(uv-offset));
   return abs(a.z)<abs(b.z)?a:b;
 }
 float visibility(float z){
   if(ao.w<=0.||z>=clips.y*.995)return 1.;
   vec3 center=unprojectScene(uv,z);
   float projected=ao.x/max(z*2.*tangentHalfFov.y*pixel.y,1.e-6);
   if(projected<=1.)return 1.;
   vec3 n=cross(deltaAt(vec2(0.,pixel.y),center),deltaAt(vec2(pixel.x,0.),center));
   if(dot(n,n)<1.e-22)return 1.;
   n=normalize(n);
   if(dot(center,n)>0.)n=-n;
   float sum=0.,valid=0.;
   for(int i=0;i<16;i++){
     float a=float(i)*2.39996323;
     float r=min(projected,48.)*(.09+.91*(float(i)+.5)/16.);
     vec2 st=uv+vec2(cos(a),sin(a))*pixel*r;
     if(any(lessThan(st,vec2(0.)))||any(greaterThan(st,vec2(1.))))continue;
     vec3 toSample=unprojectScene(st,depthAt(st))-center;
     float distance=length(toSample);
     float horizon=max(0.,dot(n,toSample)/max(distance,.00001)-clamp(ao.y,0.,1.));
     sum+=horizon*(1.-smoothstep(ao.x*.45,ao.x,distance));
     valid+=1.;
   }
   return clamp(1.-smoothstep(1.,3.,projected)*sum/max(valid,1.)*max(0.,ao.z),.2,1.);
 }
 ${tone.shader()}
 ${colorMath.shader()}
 void main(){vec3 c=texture(image,uv).rgb;if(stage==1){vec3 b=vec3(0.);float weight=0.;for(int i=-4;i<=4;i++){float w=exp(-float(i*i)/8.);vec3 t=texture(image,uv+axis*float(i)).rgb;t*=max(0.,max(max(t.r,t.g),t.b)-hdr.y)/max(.0001,max(max(t.r,t.g),t.b));b+=t*w;weight+=w;}color=vec4(b/weight,1.);return;}if(stage==2){vec3 b=vec3(0.);float weight=0.;for(int i=-4;i<=4;i++){float w=exp(-float(i*i)/8.);b+=texture(image,uv+axis*float(i)).rgb*w;weight+=w;}color=vec4(b/weight,1.);return;}
 float z=depthAt(uv);
 c=focusColor(reflectVisible(c,z),z)*visibility(z);
 c+=texture(bloomImage,uv).rgb*hdr.z;float luma=dot(c,vec3(.35,.5,.125));if(luma>0.){if(toneControls.y>0.&&toneOperator!=0)c=mix(c,vec3(luma),clamp((luma-1.5)/luma,0.,1.));c=globalTone(luma,toneOperator,hdr.x,toneControls.x,hdr.w)*c/luma;}else c=vec3(0.);
 c=previewColorMap(c);color=vec4(clamp(c*displayGain,0.,1.),1.);}`;
 const compile=(type:number,text:string)=>{const s=gl.createShader(type)!;gl.shaderSource(s,text);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('POSTPROCESS_SHADER: '+gl.getShaderInfoLog(s));return s;},program=gl.createProgram()!;for(const [type,text]of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]as const){const s=compile(type,text);gl.attachShader(program,s);gl.deleteShader(s);}gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('POSTPROCESS_LINK');const uniforms=new Map<string,WebGLUniformLocation|null>(),location=(name:string)=>{if(!uniforms.has(name))uniforms.set(name,gl.getUniformLocation(program,name));return uniforms.get(name)!;};
 const floatColor=!!gl.getExtension('EXT_color_buffer_float');let width=0,height=0,strength=0,active=false;let surfaceTexture:WebGLTexture|undefined;type Target={framebuffer:WebGLFramebuffer;color:WebGLTexture;depth?:WebGLTexture;width:number;height:number};let scene:Target|undefined,a:Target|undefined,b:Target|undefined;
 const colorTexture=gl.createTexture()!;let colorKey:string|undefined;
 // A complete placeholder keeps unknown-source previews valid even with the
 // active3D sampler disabled. Linear/clamp is explicitly a preview policy.
 gl.activeTexture(gl.TEXTURE0+3);gl.bindSampler(3,null);gl.bindTexture(gl.TEXTURE_3D,colorTexture);gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_3D,param,gl.LINEAR);for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,param,gl.CLAMP_TO_EDGE);
 function target(w:number,h:number,depth=false):Target{const texture=gl.createTexture()!,framebuffer=gl.createFramebuffer()!;gl.bindTexture(gl.TEXTURE_2D,texture);gl.texImage2D(gl.TEXTURE_2D,0,floatColor?gl.RGBA16F:gl.RGBA8,w,h,0,gl.RGBA,floatColor?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);let d:WebGLTexture|undefined;if(depth){d=gl.createTexture()!;gl.bindTexture(gl.TEXTURE_2D,d);gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,w,h,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,d,0);}if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('POSTPROCESS_FRAMEBUFFER');return {framebuffer,color:texture,depth:d,width:w,height:h};}
 function remove(t:Target|undefined){if(t){gl.deleteFramebuffer(t.framebuffer);gl.deleteTexture(t.color);if(t.depth)gl.deleteTexture(t.depth);}}
 function begin(w:number,h:number,reflectionStrength=0){
  if(w>1920||h>1080)throw new Error('POSTPROCESS_PIXEL_BUDGET');
  if(width!==w||height!==h||!!reflectionStrength!==!!strength){
   remove(scene);remove(a);remove(b);
   if(surfaceTexture)gl.deleteTexture(surfaceTexture);
   surfaceTexture=undefined;
   width=w;height=h;
   scene=target(w,h,true);a=target(Math.max(1,Math.ceil(w/4)),Math.max(1,Math.ceil(h/4)));b=target(a.width,a.height);
   if(reflectionStrength){
    surfaceTexture=gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D,surfaceTexture);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);
    for(const filter of [gl.TEXTURE_MAG_FILTER,gl.TEXTURE_MIN_FILTER])gl.texParameteri(gl.TEXTURE_2D,filter,gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,scene.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,surfaceTexture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('POSTPROCESS_SURFACE');
   }
  }
  strength=reflectionStrength;
  gl.bindFramebuffer(gl.FRAMEBUFFER,scene!.framebuffer);
  if(surfaceTexture){
   surface(true);
   gl.clearBufferfv(gl.COLOR,1,new Float32Array(4));
   surface(false);
  }
 }
 function surface(draw:boolean){
  if(!surfaceTexture||active===draw)return;
  gl.drawBuffers(draw?[gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]:[gl.COLOR_ATTACHMENT0]);
  active=draw;
 }
 function finish(light:PreviewLighting,camera:SceneCamera,displayGain=1,view?:number[]):{passes:number;floatColor:boolean;colorization?:{enabled:boolean;diagnostic?:string}}{const p=light.parameters??{},controls=tone.controls(light),mapping=colorMath.prepare(light),o=camera.optics??{},uniform=(name:string,values:number[])=>{const l=location(name);if(values.length===2)gl.uniform2fv(l,new Float32Array(values));else gl.uniform4fv(l,new Float32Array(values));},bind=(unit:number,texture:WebGLTexture)=>{gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);};gl.bindVertexArray(null);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.depthMask(false);gl.useProgram(program);gl.uniform1f(location('displayGain'),displayGain);uniform('hdr',[controls.exposure,p.HDRBloomThreshold??1.5,p.HDRBloomMultiplier??.15,controls.whitePoint]);uniform('clips',[camera.near,camera.far]);uniform('toneControls',[controls.contrast,controls.whiteShift?1:0]);gl.uniform1i(location('toneOperator'),controls.operator);const edges=(from?:number,to?:number)=>from!==undefined&&to!==undefined&&from>=0&&to>=0?[Math.min(from,to),Math.max(from,to)]:[0,0];
 const near=edges(o.falloffStartNear,o.falloffEndNear),far=edges(o.falloffStart,o.falloffEnd);
 const radius=o.maxcoc??((near[1]>near[0]||far[1]>far[0])&&(o.depthOfField??0)>0?8:0);
 // A physical lens uses its animated focal plane even if legacy falloff
 // distances are also present. Keep the bands for cameras without a lens.
 const lens=o.doftype===2&&(o.focalDepth??0)>0;
 uniform('focusEdges',lens?[0,0,0,0]:[...near,...far]);
 uniform('optics',[o.focalDepth??Math.hypot(...camera.eye.map((n,i)=>n-camera.target[i])),o.fstop??4,Math.max(0,Math.min(24,radius)),o.depthOfField??(radius>0?1:0)]);
 uniform('ao',[p.AOOcclusionRadius??0,p.AONoOcclusion??.02,p.AOOcclusionPower??1,(p.AOOcclusionRadius??0)>0?1:0]);
 gl.activeTexture(gl.TEXTURE0+3);gl.bindSampler(3,null);gl.bindTexture(gl.TEXTURE_3D,colorTexture);gl.uniform1i(location('colorMap'),3);gl.uniform1i(location('colorMapEnabled'),mapping.enabled?1:0);
 if(mapping.lut&&mapping.lut.key!==colorKey){gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,16,16,16,0,gl.RGBA,gl.UNSIGNED_BYTE,mapping.lut.data);colorKey=mapping.lut.key;}
 const f=Math.tan(camera.fov*Math.PI/360),aspect=width/height;
 uniform('tangentHalfFov',camera.vertical?[f*aspect,f]:[f,f/aspect]);
 gl.uniform1f(location('reflectionStrength'),view?strength:0);
 if(view)gl.uniformMatrix4fv(location('worldToView'),false,new Float32Array(view));
 gl.bindSampler(4,null);
 bind(4,surfaceTexture??scene!.color);
 gl.uniform1i(location('surfaceImage'),4);
 bind(1,scene!.depth!);gl.uniform1i(location('image'),0);gl.uniform1i(location('depthImage'),1);gl.uniform1i(location('bloomImage'),2);
 const pass=(stage:number,input:WebGLTexture,out:Target|undefined,axis:number[])=>{gl.bindFramebuffer(gl.FRAMEBUFFER,out?.framebuffer??null);gl.viewport(0,0,out?.width??width,out?.height??height);bind(0,input);uniform('axis',axis);uniform('pixel',[1/width,1/height]);gl.uniform1i(location('stage'),stage);gl.drawArrays(gl.TRIANGLES,0,3);};bind(2,scene!.color);pass(1,scene!.color,a,[1/a!.width,0]);pass(2,a!.color,b,[0,1/b!.height]);bind(2,b!.color);pass(0,scene!.color,undefined,[0,0]);gl.depthMask(true);return {passes:3,floatColor,colorization:{enabled:mapping.enabled,diagnostic:mapping.diagnostic}};}
 return {begin,finish,surface,dispose:()=>{if(surfaceTexture)gl.deleteTexture(surfaceTexture);remove(scene);remove(a);remove(b);gl.deleteTexture(colorTexture);gl.deleteProgram(program);}};
}
