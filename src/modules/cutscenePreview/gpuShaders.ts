/** Embedded in the standalone viewer. Keep these transforms free of host dependencies. */
export function skinVertexShader(vs:string,nativeEnvironment:boolean){
 const main=vs.search(/void main\s*\(\)\s*\{/);if(main<0)throw new Error('CUTSCENE_VERTEX_MAIN');let header=vs.slice(0,main),body=vs.slice(main);
 body=body.replace(/\ba_position\b/g,'previewPosition').replace(/\ba_normal\b/g,'previewNormal').replace(/\ba_tangent\b/g,'previewTangent');
 const skinning=`layout(location=3) in vec4 a_weights;layout(location=4) in vec4 a_joints;uniform sampler2D palette;uniform bool animated;
 mat4 previewBone(float j){int y=int(max(j,0.));return mat4(texelFetch(palette,ivec2(0,y),0),texelFetch(palette,ivec2(1,y),0),texelFetch(palette,ivec2(2,y),0),texelFetch(palette,ivec2(3,y),0));}
 `;
 body=body.replace(/void main\s*\(\)\s*\{/,`void main(){mat4 skin=mat4(1.);float total=dot(a_weights,vec4(1.));if(animated&&total>0.)skin=(previewBone(a_joints.x)*a_weights.x+previewBone(a_joints.y)*a_weights.y+previewBone(a_joints.z)*a_weights.z+previewBone(a_joints.w)*a_weights.w)/total;
 mat3 sn=abs(determinant(mat3(skin)))>1e-8?transpose(inverse(mat3(skin))):mat3(1.);vec3 previewPosition=(skin*vec4(a_position,1.)).xyz;vec3 previewNormal=normalize(sn*a_normal);vec4 previewTangent=vec4(normalize(mat3(skin)*a_tangent.xyz),a_tangent.w);`);
 const simple=header.includes('uniform vec3 u_lightPosition;');if(simple){
 header+='uniform vec3 u_lightDirection, u_sceneFillViewDirection0, u_sceneFillViewDirection1;out vec3 v_sceneFillDir0, v_sceneFillDir1;\n';
 body=body.replace('vec3 lightDir = normalize(u_lightPosition - positionMv);','vec3 lightDir = normalize(u_lightDirection);');
 body=body.replace('vec3 normal = normalize(mv * sourceNormal);','vec3 normal = normalize(transpose(inverse(mv)) * sourceNormal);');
 body=body.replace('vec3 tangent = normalize(mv * sourceTangent);','vec3 rawT=mv*sourceTangent;vec3 tangent=normalize(rawT-normalize(transpose(inverse(mv))*sourceNormal)*dot(normalize(transpose(inverse(mv))*sourceNormal),rawT));');
 body=body.replace('vec3 halfVec = normalize(eyeVec - u_lightPosition);','vec3 halfVec = -normalize(eyeVec + lightDir);');
 body=body.replace('v_normal = normal;','v_normal = vec3(0.0,0.0,1.0);v_sceneFillDir0=toTangentSpace(normalize(u_sceneFillViewDirection0),tangent,binormal,normal);v_sceneFillDir1=toTangentSpace(normalize(u_sceneFillViewDirection1),tangent,binormal,normal);');
 }
 header+='out vec3 v_previewWorldTangent,v_previewWorldBitangent,v_previewWorldNormal;\n';if(nativeEnvironment)header+='uniform vec3 u_previewEnvironmentEye;out vec3 v_previewEnvironmentIncident;\n';
 const end=body.lastIndexOf('}');body=body.slice(0,end)+`vec3 wn=normalize(transpose(inverse(mat3(u_model)))*previewNormal),wt=mat3(u_model)*previewTangent.xyz;wt=normalize(wt-wn*dot(wn,wt));v_previewWorldNormal=wn;v_previewWorldTangent=wt;v_previewWorldBitangent=cross(wn,wt)*previewTangent.w*sign(determinant(mat3(u_model)));${nativeEnvironment?'v_previewEnvironmentIncident=normalize((u_model*vec4(previewPosition,1.)).xyz-u_previewEnvironmentEye);':''}`+body.slice(end);
 // Composite passes use different fragment variants over the same vertices.
 // Keep their clip positions identical so equal-depth overlays cannot stipple.
 vs=header+'invariant gl_Position;\n'+skinning+body;
 return vs;
}

export function lightFragmentShader(fragment:string,worldLighting:boolean,lightLimit:number,lightingMath:{shader:(world:boolean)=>string},shadows=false,reflections=false){
 fragment=fragment.replace('precision highp float;','precision highp float;\nin vec3 v_sceneFillDir0, v_sceneFillDir1;uniform vec3 u_previewFillColor0,u_previewFillColor1,u_previewSpecColor,u_previewFillWorld0,u_previewFillWorld1;');
 const fill0=worldLighting?'u_previewFillWorld0':'normalize(v_sceneFillDir0)',fill1=worldLighting?'u_previewFillWorld1':'normalize(v_sceneFillDir1)',doubleLambert=fragment.includes('float lambert = clamp(-1.0 + 2.0 * dot(');
 const fillLambert=(direction:string)=>doubleLambert?`clamp(-1.0 + 2.0 * dot(normal,${direction}),0.0,1.0)`:`clamp(dot(normal,${direction}),0.0,1.0)`;
 fragment=fragment.replace('u_sceneAmbientColor * ambientOcclusion + u_sceneLightColor * lambert',`(previewAmbient(normal) + u_previewFillColor0 * ${fillLambert(fill0)} + u_previewFillColor1 * ${fillLambert(fill1)}) * ambientOcclusion + u_sceneLightColor * lambert`).replace('spec * u_sceneLightColor','spec * u_previewSpecColor');
 fragment=fragment.replace('precision highp float;',`precision highp float;
 in vec3 v_previewWorldTangent,v_previewWorldBitangent,v_previewWorldNormal;
 uniform vec3 u_previewEnvironmentSH[9];uniform vec4 u_previewTintOpacity,u_previewHalo;uniform vec4 u_previewFog;uniform vec2 u_previewFogHeight;uniform vec3 u_previewFogEye;uniform float u_previewUnfogged,u_previewLocalCount,u_previewTransparent;
 ${shadows?'uniform highp sampler2DArray u_localDepth;':''}
 uniform vec4 u_previewLocalPosition[${lightLimit}],u_previewLocalDirection[${lightLimit}],u_previewLocalColor[${lightLimit}],u_previewLocalSpecular[${lightLimit}],u_previewLocalOptions[${lightLimit}];

 `);
 const globalFunction=lightingMath.shader(worldLighting);
 // Accumulate incident local lighting before the material/reflection layers.
 // Sample gloss and specular once per fragment instead of once per light.
 const localFunction=`${shadows?`
 // Project each PCF tap onto its own face so that taps cross cube seams.
 float readDepth(vec3 ray,float slot,out vec3 center) {
   vec3 a=abs(ray);vec2 xy;float face;
   if(a.x>=max(a.y,a.z)){
     face=ray.x>0.?0.:1.;
     xy=vec2(ray.x>0.?-ray.z:ray.z,-ray.y)/a.x;
   }else if(a.y>=a.z){
     face=ray.y>0.?2.:3.;
     xy=vec2(ray.x,ray.y>0.?ray.z:-ray.z)/a.y;
   }else{
     face=ray.z>0.?4.:5.;
     xy=vec2(ray.z>0.?ray.x:-ray.x,-ray.y)/a.z;
   }
   // Recover the world ray through the exact stored texel. At sloped
   // receivers a constant radial bias makes the filters shadow their own face.
   int side=textureSize(u_localDepth,0).x;
   ivec2 cell=clamp(ivec2((xy*.5+.5)*float(side)),ivec2(0),ivec2(side-1));
   vec2 q=(vec2(cell)+.5)*(2./float(side))-1.;
   center=normalize(face==0.?vec3(1.,-q.y,-q.x):face==1.?vec3(-1.,-q.y,q.x):
     face==2.?vec3(q.x,1.,q.y):face==3.?vec3(q.x,-1.,-q.y):
     face==4.?vec3(q.x,-q.y,1.):vec3(-q.x,-q.y,-1.));
   return texelFetch(u_localDepth,ivec3(cell,int(6.*(slot-1.)+face)),0).r;
 }
 `:''}
 void previewLocalLight(vec3 normalValue,float power,out vec3 diffuseLight,out vec3 specularLight){
 vec3 n=${worldLighting?'normalize(normalValue)':'normalize(mat3(v_previewWorldTangent,v_previewWorldBitangent,v_previewWorldNormal)*normalValue)'},eye=normalize(u_previewFogEye-v_worldPosition);
 diffuseLight=vec3(0.);specularLight=vec3(0.);
 ${shadows?'vec3 plane=cross(dFdx(v_worldPosition),dFdy(v_worldPosition));plane/=max(length(plane),1.e-16);':''}
 for(int i=0;i<${lightLimit};i++){
  if(float(i)>=u_previewLocalCount)break;
  vec4 p=u_previewLocalPosition[i],d=u_previewLocalDirection[i],c=u_previewLocalColor[i],o=u_previewLocalOptions[i];
  bool visible=u_previewTransparent>.5?o.w>=2.:mod(o.w,2.)>0.;if(!visible)continue;
  vec3 delta=p.xyz-v_worldPosition;float distance=length(delta),weight=1.;vec3 l=p.w<.5?-normalize(d.xyz):delta/max(distance,1e-6);
  if(p.w>.5){float radial=clamp((1.-clamp(distance/c.w,0.,1.))*o.x,0.,1.);weight=radial*radial;}
  if(p.w>1.5){float angular=clamp(clamp((clamp(dot(normalize(d.xyz),-l),0.,1.)+o.y)*o.z,0.,1.)*d.w,0.,1.);weight*=angular*angular;}
  if(weight<=0.)continue;
  ${shadows?`float slot=u_previewLocalSpecular[i].w;if(slot>0. && distance>0.){
   vec3 tangent=normalize(cross(l,abs(l.z)>.9?vec3(0.,1.,0.):vec3(0.,0.,1.)));
   vec3 bitangent=cross(l,tangent);
   float depth=distance/c.w;
   float originDot=dot(plane,-l);
   float bias=.00008+.00085*depth;
   float coverage=0.;
   for(int a=-1;a<=1;a++)for(int b=-1;b<=1;b++){
    vec3 ray=-l+(float(a)*tangent+float(b)*bitangent)*.003;
    vec3 center;
    float stored=readDepth(ray,slot,center);
    float hitDot=dot(plane,center);
    float slope=hitDot*originDot>0.0001?clamp(originDot/hitDot,.95,1.05):.995;
    coverage+=step(depth*slope-bias,stored);
   }
   weight*=coverage/9.;
  }`:''}
  float lambert=clamp(${doubleLambert?'-1.+2.*dot(n,l)':'dot(n,l)'},0.,1.);
  float factor=lambert>0.?pow(max(clamp(dot(n,normalize(eye+l)),0.,1.),.0001),max(power,0.)):0.;
  diffuseLight+=c.rgb*lambert*weight;specularLight+=u_previewLocalSpecular[i].rgb*factor*weight;
 }
}`;
 fragment=fragment.replace(/void main\s*\(\)\s*\{/,globalFunction+'\n'+localFunction+'\nvoid main(){');
 if(reflections){
  fragment=fragment.replace('out vec4 materialColor;', 'layout(location=0) out vec4 materialColor;layout(location=1) out vec4 previewSurface;');
  fragment=fragment.replace(/void main\s*\(\s*\)\s*\{/,'void main(){previewSurface=vec4(0.);');
 }
 if(fragment.includes('  vec3 lightSpecular = useLightmap ? vec3(0.0) : spec * u_previewSpecColor;')){
  const hasSpec=fragment.includes('vec4 specColor = computeLayer_specular();'),hasGloss=fragment.includes('vec4 computeLayer_gloss(');
  const glossAlpha=fragment.includes('float g_previewEnvironmentGloss=1.;')?'g_previewEnvironmentGloss':'computeLayer_gloss().a',power=hasSpec?'specPower':hasGloss?'u_specularity*pow('+glossAlpha+',2.)':'u_specularity';
  const specTint=hasSpec?(fragment.includes('vec3 spec = vec3(specColor.a)')?'vec3(specColor.a)':'specColor.rgb')+'*u_specMult*specEnergy':'vec3(0.)';
  const surfNormal=worldLighting?'normal':'mat3(v_previewWorldTangent,v_previewWorldBitangent,v_previewWorldNormal)*normal';
  const surface=reflections&&hasSpec?
   `if(!useLightmap){vec3 glossColor=clamp(${specTint},vec3(0.),vec3(1.));
     previewSurface=vec4(normalize(${surfNormal})*.5+.5,max(glossColor.r,max(glossColor.g,glossColor.b))*clamp(sqrt(max(0.,${power})/32.),.1,1.));}`:'';
  fragment=fragment.replace('  vec3 lightDiffuse =',`  vec3 previewLocalDiffuse,previewLocalSpecular;previewLocalLight(normal,${power},previewLocalDiffuse,previewLocalSpecular);${surface}\n  vec3 lightDiffuse =`);
  fragment=fragment.replace('  vec3 shaded = color * lightDiffuse + lightSpecular;',`  if(!useLightmap){lightDiffuse+=previewLocalDiffuse;lightSpecular+=${specTint}*previewLocalSpecular;}\n  vec3 shaded = color * lightDiffuse + lightSpecular;`);
  // psmaterial.fx: environment uses incident specular, independently of the material texture.
  const halfVector=fragment.includes('vec3 sceneSignedHalfVector()')?'sceneSignedHalfVector()':fragment.includes('vec3 sceneObjectHalfVector()')?'sceneObjectHalfVector()':'v_halfVec';
  const rawKey=`(lambert>0.?pow(max(clamp(-dot(${halfVector},normal),0.,1.),.0001),${power}):0.)`;
  fragment=fragment.replace('(useLightmap ? vec3(0.0) : spec) * u_environmentMultipliers.z',`(useLightmap?vec3(0.):u_previewSpecColor*${rawKey}+previewLocalSpecular)*u_environmentMultipliers.z`);
 }
 const fogEnd=fragment.lastIndexOf('}');fragment=fragment.slice(0,fogEnd)+`materialColor.rgb*=u_previewTintOpacity.rgb;
 // A black actor can still have an emissive silhouette. Opacity and fog apply to both.
 if(u_previewHalo.w>0.){
 float edge=1.-clamp(abs(dot(normalize(v_previewWorldNormal),normalize(u_previewFogEye-v_worldPosition))),0.,1.);
 materialColor.rgb+=u_previewHalo.rgb*pow(edge,clamp(4./u_previewHalo.w,.25,32.));
}
 materialColor.a*=u_previewTintOpacity.a;if(materialColor.a<=0.)discard;if(u_previewFog.a>0.&&u_previewUnfogged<.5){vec3 fogVector=v_worldPosition-u_previewFogEye;float density=u_previewFog.a*length(fogVector)*exp(clamp((u_previewFogHeight.y-u_previewFogEye.z)*u_previewFogHeight.x,-88.,88.));if(abs(fogVector.z)>.01){float slope=u_previewFogHeight.x*fogVector.z;if(slope==0.)density=0.;else{float bounded=clamp(slope,-88.,88.);density*=(1.-exp(-bounded))/bounded;}}float f=clamp(density,0.,1.);materialColor.rgb=mix(materialColor.rgb,u_previewFog.rgb,f);}`+fragment.slice(fogEnd);
 return fragment;
}
